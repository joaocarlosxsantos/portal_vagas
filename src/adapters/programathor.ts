import "server-only";
import { HTMLElement, parse } from "node-html-parser";
import type { JobSourceAdapter, NormalizedJobDraft } from "./contracts";
import { adapterError, fetchProgramathorHtml } from "./safe-http";
import { htmlToText } from "./html-to-text";
import { normalizeJob } from "./normalization";

const BASE_URL = "https://programathor.com.br";
const MAX_DETAILS_PER_BATCH = 5;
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
  const sections: string[] = [];
  const headings = root.querySelectorAll("h2, h3, h4");
  for (const heading of headings) {
    const label = cleanText(heading.textContent).toLocaleLowerCase("pt-BR");
    if (!/(descri|atividades|responsabilidades|requisitos|qualifica|benef[ií]cios)/.test(label)) continue;
    const parent = heading.parentNode;
    const contents = parent?.childNodes ?? [];
    const index = contents.indexOf(heading);
    const following = contents.slice(index + 1).map((node) => node.toString()).join(" ");
    const text = htmlToText(following);
    if (text) sections.push(text);
  }
  if (sections.length) return [...new Set(sections)].join("\n\n").slice(0, 100_000);
  const article = root.querySelector("article, main");
  return article ? htmlToText(article.innerHTML).slice(0, 100_000) : "";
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
  const mapped = normalizeJob("programathor", {
    externalId: job.id, title: title.slice(0, 300), company,
    sourceJobUrl: job.sourceJobUrl, applicationUrl: job.sourceJobUrl,
    descriptionText: detailDescription(root),
    workMode: modeText === "unknown" ? job.workMode : modeText,
    stackTags: job.stackTags,
    evidence: { sourcePage: "public_job_detail", publishedDateText: publishedDate },
  });
  mapped.contractType = job.contractType;
  mapped.seniority = job.seniority;
  return mapped;
}

function fromListing(job: ListingJob): NormalizedJobDraft {
  return normalizeJob("programathor", {
    externalId: job.id, title: job.title, company: null,
    sourceJobUrl: job.sourceJobUrl, applicationUrl: job.sourceJobUrl,
    descriptionText: "", workMode: job.workMode, stackTags: job.stackTags,
    evidence: { sourcePage: "public_remote_listing", detailFetched: false },
  });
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
    if (input.cursor !== null) {
      const keys = Object.keys(input.cursor);
      if (keys.length !== 1 || keys[0] !== "page" || !Number.isInteger(input.cursor.page) || Number(input.cursor.page) < 2 || Number(input.cursor.page) > 100) {
        throw adapterError("client_config", "invalid_cursor");
      }
      page = Number(input.cursor.page);
    }
    const listing = parseListing(await fetchProgramathorHtml({ kind: "listing", page }, input.signal), page);
    const selected = listing.jobs.slice(0, Math.max(0, Math.min(input.limit, MAX_DETAILS_PER_BATCH)));
    const items = listing.jobs.map(fromListing);
    for (let index = 0; index < selected.length; index++) {
      input.signal.throwIfAborted();
      await waitWithAbort(3000, input.signal);
      const job = selected[index]!;
      const detail = await fetchProgramathorHtml({ kind: "detail", id: job.id, slug: job.slug }, input.signal);
      items[listing.jobs.indexOf(job)] = parseDetail(detail, job);
    }
    return {
      items,
      nextCursor: listing.nextPage === null ? null : { page: listing.nextPage },
      hasMore: listing.nextPage !== null,
      scopeAuthoritative: false,
    };
  },
};
