import "server-only";
import { HTMLElement, parse } from "node-html-parser";
import type { JobSourceAdapter, NormalizedJobDraft } from "./contracts";
import { adapterError, fetchProgramathorHtml } from "./safe-http";
import { htmlToText } from "./html-to-text";
import { normalizeJob } from "./normalization";

const BASE_URL = "https://programathor.com.br";
const MAX_DETAILS_PER_BATCH = 1;
const REQUEST_TIMEOUT_MS = 5000;
const PAGE_LINK = /^\/jobs-city\/remoto\?page=(\d+)$/;
const JOB_PATH = /^\/jobs\/(\d{1,12})-([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/;

interface ListingJob {
  id: string;
  slug: string;
  title: string;
  sourceJobUrl: string;
  contractType: NormalizedJobDraft["contractType"];
  seniority: NormalizedJobDraft["seniority"];
  workMode: NormalizedJobDraft["workMode"];
  stackTags: string[];
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function fromLabel(text: string, labels: readonly string[]): string | null {
  const normalized = cleanText(text).toLocaleLowerCase("pt-BR");
  return labels.find((label) => normalized.includes(label.toLocaleLowerCase("pt-BR"))) ?? null;
}

function mapContract(text: string): NormalizedJobDraft["contractType"] {
  const match = fromLabel(text, ["CLT", "PJ", "Estágio", "Freelance"]);
  if (match === "CLT") return "clt";
  if (match === "PJ") return "pj";
  if (match === "Freelance") return "freelance";
  if (match === "Estágio") return "other";
  return "unknown";
}

function mapSeniority(text: string): NormalizedJobDraft["seniority"] {
  const match = fromLabel(text, ["Júnior", "Pleno", "Sênior", "Lead", "Estágio"]);
  if (match === "Júnior") return "junior";
  if (match === "Pleno") return "mid";
  if (match === "Sênior") return "senior";
  if (match === "Lead") return "lead";
  if (match === "Estágio") return "intern";
  return "unknown";
}

function mapWorkMode(text: string): NormalizedJobDraft["workMode"] {
  const normalized = cleanText(text).toLocaleLowerCase("pt-BR");
  if (/\b(h[ií]brido|hybrid)\b/.test(normalized)) return "hybrid";
  if (/\b(remoto|home office|remote)\b/.test(normalized)) return "remote";
  if (/\b(presencial|on-site|onsite)\b/.test(normalized)) return "onsite";
  return "unknown";
}

function cardTitle(anchor: HTMLElement, slug: string): string {
  const heading = anchor.querySelector("h1, h2, h3, h4");
  const text = cleanText(heading?.textContent ?? anchor.textContent);
  if (text) return text.slice(0, 300);
  return slug.split("-").map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(" ").slice(0, 300);
}

function parseListing(html: string, currentPage: number): { jobs: ListingJob[]; nextPage: number | null } {
  const root = parse(html, { comment: false });
  const jobs: ListingJob[] = [];
  const seen = new Set<string>();
  for (const anchor of root.querySelectorAll('a[href^="/jobs/"]')) {
    const href = anchor.getAttribute("href") ?? "";
    const match = JOB_PATH.exec(href);
    if (!match || seen.has(match[1]!)) continue;
    seen.add(match[1]!);
    const text = cleanText(anchor.textContent);
    const tags = anchor.querySelectorAll('a[href^="/jobs-"]')
      .map((tag) => cleanText(tag.textContent).slice(0, 64))
      .filter(Boolean)
      .slice(0, 30);
    jobs.push({
      id: match[1]!, slug: match[2]!, title: cardTitle(anchor, match[2]!),
      sourceJobUrl: `${BASE_URL}${href.replace(/\/$/, "")}`,
      contractType: mapContract(text), seniority: mapSeniority(text), workMode: mapWorkMode(text),
      stackTags: [...new Set(tags)],
    });
  }
  if (!jobs.length && !root.querySelector("h1")) throw adapterError("malformed", "malformed_contract");
  const nextPages = root.querySelectorAll("a[href]").flatMap((anchor) => {
    const match = PAGE_LINK.exec(anchor.getAttribute("href") ?? "");
    const page = match ? Number(match[1]) : NaN;
    return Number.isInteger(page) && page > currentPage && page <= 100 ? [page] : [];
  });
  return { jobs, nextPage: nextPages.length ? Math.min(...nextPages) : null };
}

function publishedDateText(text: string): string | null {
  const match = /publicada\s+em\s+(\d{2})\/(\d{2})\/(\d{4})/i.exec(text);
  return match ? `${match[1]}/${match[2]}/${match[3]}` : null;
}

function detailDescription(root: ReturnType<typeof parse>): string {
  // Serialize the selected content once; rescanning every heading's suffix is quadratic.
  const container =
    root.querySelector("article, main") ??
    root.querySelector(".wrapper-content-job-show") ??
    root.querySelector(".line-height-2-4");
  return container ? htmlToText(container.innerHTML).slice(0, 100_000) : "";
}

function parseDetail(html: string, job: ListingJob): NormalizedJobDraft {
  const root = parse(html, { comment: false });
  const title = cleanText(root.querySelector("h1")?.textContent ?? "");
  if (!title) throw adapterError("malformed", "malformed_contract");
  const companyLink = root.querySelector('a[href^="/companies/"]');
  const companyHeading = companyLink?.querySelector("h2, h3");
  const company = cleanText(companyHeading?.textContent ?? companyLink?.textContent ?? "") || null;
  const detailText = cleanText(root.querySelector("main")?.textContent ?? root.querySelector("body")?.textContent ?? "");
  const descriptionStart = /descri[cç][aã]o da empresa|atividades e responsabilidades|requisitos/i.exec(detailText)?.index ?? detailText.length;
  const metadataText = detailText.slice(0, descriptionStart);
  const publishedDate = publishedDateText(metadataText);
  const modeText = mapWorkMode(metadataText);
  const descriptionText = detailDescription(root);
  if (!descriptionText) throw adapterError("malformed", "empty_description");
  const mapped = normalizeJob("programathor", {
    externalId: job.id, title: title.slice(0, 300), company,
    sourceJobUrl: job.sourceJobUrl, applicationUrl: job.sourceJobUrl,
    descriptionText,
    workMode: modeText === "unknown" ? job.workMode : modeText,
    stackTags: job.stackTags,
    evidence: { sourcePage: "public_job_detail", publishedDateText: publishedDate },
  });
  mapped.contractType = job.contractType;
  mapped.seniority = job.seniority;
  return mapped;
}


function waitWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal.removeEventListener("abort", abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener("abort", abort, { once: true });
  });
}

export const programathorAdapter: JobSourceAdapter = {
  policy: { key: "programathor", adapterType: "http_html", trustedHosts: ["programathor.com.br"], ttlSeconds: 86_400, attributionRequired: true, slowIngestOnly: true },
  async fetchBatch(input) {
    if (input.scopeKey !== "default") throw adapterError("client_config", "unknown_scope");
    let page = 1;
    let offset = 0;
    if (input.cursor !== null) {
      const keys = Object.keys(input.cursor);
      if (keys.some((key) => key !== "page" && key !== "offset") || !Object.hasOwn(input.cursor, "page") ||
          !Number.isInteger(input.cursor.page) || Number(input.cursor.page) < 1 || Number(input.cursor.page) > 100 ||
          (input.cursor.offset !== undefined && (!Number.isInteger(input.cursor.offset) || Number(input.cursor.offset) < 0 || Number(input.cursor.offset) > 100_000))) {
        throw adapterError("client_config", "invalid_cursor");
      }
      page = Number(input.cursor.page);
      offset = Number(input.cursor.offset ?? 0);
    }
    const listing = parseListing(await fetchProgramathorHtml({ kind: "listing", page }, input.signal, REQUEST_TIMEOUT_MS), page);
    const batchSize = Math.max(0, Math.min(input.limit, MAX_DETAILS_PER_BATCH));
    const selected = listing.jobs.slice(offset, offset + batchSize);
    const items: NormalizedJobDraft[] = [];
    let rejectedCount = 0;
    const rejectionReasons: Record<string, number> = {};
    for (const job of selected) {
      input.signal.throwIfAborted();
      await waitWithAbort(3000, input.signal);
      const detail = await fetchProgramathorHtml({ kind: "detail", id: job.id, slug: job.slug }, input.signal, REQUEST_TIMEOUT_MS);
      try {
        items.push(parseDetail(detail, job));
      } catch (error) {
        if (!(error instanceof Error) || !("category" in error) || !["malformed", "oversize"].includes(String(error.category))) throw error;
        rejectedCount++;
        const errorCode = "errorCode" in error && typeof error.errorCode === "string" ? error.errorCode : "invalid_record";
        const reason = `normalization_${errorCode}`;
        rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1;
      }
    }
    const processed = offset + selected.length;
    const nextCursor = processed < listing.jobs.length
      ? { page, offset: processed }
      : listing.nextPage === null ? null : { page: listing.nextPage, offset: 0 };
    return {
      items,
      nextCursor,
      hasMore: nextCursor !== null,
      scopeAuthoritative: false,
      rejectedCount,
      rejectionReasons,
    };
  },
};
