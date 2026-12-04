import { createHash } from "node:crypto";
import { z } from "zod";
import type { NormalizedJobDraft, SourceFetchResult } from "./contracts";
import { SOURCE_CATALOG, type ImplementedSourceKey } from "./catalog";
import { approvedUrl, canonicalizeUrl } from "./urls";
import { adapterError } from "./safe-http";
import { validateSafeExternalHttpsUrl } from "@/services/jobs/external-links";
import { extractTechnologyTags } from "@/services/jobs/stack-tags";

function validDate(raw?: string | null): Date | null {
  // Do not let Date.parse invent a timezone/day for incomplete provider dates.
  if (!raw || !z.iso.datetime({ offset: true }).safeParse(raw).success) return null;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function companyName(company: string | { name: string } | null | undefined): string | null {
  return typeof company === "string" ? company : company?.name ?? null;
}

export function normalizeJob(key: ImplementedSourceKey, input: {
  externalId: string; title: string; company: string | null; sourceJobUrl: string;
  applicationUrl: string | null; descriptionText: string; workMode?: string | null;
  publishedAt?: string | null; expiresAt?: string | null; location?: string | null;
  countries?: readonly string[] | null; stackTags?: readonly string[] | null;
  allowExternalApplicationUrl?: boolean;
  salaryMin?: string | null; salaryMax?: string | null; currency?: string | null;
  salaryPeriod?: NormalizedJobDraft["salaryPeriod"];
  companyId?: string | null;
  evidence?: Readonly<Record<string, unknown>>;
}): NormalizedJobDraft {
  const textFields = [input.externalId, input.title, input.company, input.descriptionText, input.workMode, input.location, input.companyId, ...(input.countries ?? []), ...(input.stackTags ?? [])];
  if (textFields.some((value) => typeof value === "string" && value.includes("\u0000"))) throw adapterError("malformed", "invalid_text_control");
  const policy = SOURCE_CATALOG[key];
  const sourceJobUrl = approvedUrl(input.sourceJobUrl, policy.links);
  if (!sourceJobUrl) throw adapterError("malformed", "invalid_source_url");
  const modes: Readonly<Record<string, NormalizedJobDraft["workMode"]>> = {
    remote: "remote", remoto: "remote", hybrid: "hybrid", hibrido: "hybrid", "híbrido": "hybrid", onsite: "onsite", presencial: "onsite", "on-site": "onsite",
  };
  const mode = input.workMode?.toLowerCase() ?? "";
  const draft: NormalizedJobDraft = {
    externalId: input.externalId, canonicalUrl: canonicalizeUrl(sourceJobUrl), sourceJobUrl,
    title: input.title, company: input.company, descriptionText: input.descriptionText,
    stackTags: extractTechnologyTags(
      input.stackTags,
      input.title,
      input.descriptionText
    ),
    contractType: "unknown", workMode: Object.hasOwn(modes, mode) ? modes[mode] : "unknown", seniority: "unknown",
    country: null, location: input.location ?? null,
    eligibleCountries: [...new Set(input.countries ?? [])].sort(),
    salaryMin: input.salaryMin ?? null, salaryMax: input.salaryMax ?? null, currency: input.currency ?? null, salaryPeriod: input.salaryPeriod ?? "unknown",
    publishedAt: validDate(input.publishedAt), expiresAt: validDate(input.expiresAt),
    applicationUrl: input.allowExternalApplicationUrl
      ? (input.applicationUrl && validateSafeExternalHttpsUrl(input.applicationUrl) ? input.applicationUrl : null)
      : approvedUrl(input.applicationUrl, policy.links),
    attributionText: policy.label, attributionUrl: sourceJobUrl,
    linkRelPolicy: "noopener_noreferrer", isClosed: false,
    extractionEvidence: { ...input.evidence, source: key, contract: "pr08a-v1", countryEvidence: input.countries?.length ? "provider_countries" : "unknown", ...(input.companyId ? { companyId: input.companyId } : {}) },
    contentHash: "",
  };
  const { contentHash: _hash, externalId: _id, extractionEvidence: _evidence, ...content } = draft;
  void _hash; void _id; void _evidence;
  draft.contentHash = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  return draft;
}

/** Reject each invalid record explicitly; a single bad record cannot erase good ones. */
export async function normalizeRecords<T>(schema: z.ZodType<T>, records: readonly unknown[], map: (record: T) => NormalizedJobDraft, signal?: AbortSignal): Promise<Pick<SourceFetchResult, "items" | "rejectedCount" | "rejectionReasons">> {
  const items: NormalizedJobDraft[] = [];
  let rejectedCount = 0;
  const rejectionReasons: Record<string, number> = {};
  const reject = (reason: string) => {
    rejectedCount++;
    rejectionReasons[reason] = (rejectionReasons[reason] ?? 0) + 1;
  };
  for (const raw of records) {
    signal?.throwIfAborted();
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      const safeField = typeof field === "string" && /^[a-z_]{1,40}$/.test(field)
        ? field
        : "record";
      reject(`schema_${safeField}_invalid`);
    }
    else {
      try { items.push(map(parsed.data)); } catch (error) {
        if (error instanceof Error && "category" in error && (error.category === "malformed" || error.category === "oversize")) {
          const candidate = error as Error & { errorCode?: unknown };
          const safeCode = typeof candidate.errorCode === "string" && /^[a-z0-9_]{1,48}$/.test(candidate.errorCode)
            ? candidate.errorCode
            : "invalid_record";
          reject(`normalization_${safeCode}`);
        }
        else throw error;
      }
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  signal?.throwIfAborted();
  return { items, rejectedCount, rejectionReasons };
}
