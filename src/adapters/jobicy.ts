import { z } from "zod";
import type { JobSourceAdapter } from "./contracts";
import { getScope } from "./catalog";
import { fetchSourceJson, adapterError } from "./safe-http";
import { SyncAdapterError } from "@/services/sync/retry";
import { batchLimit, jobicyEnvelope, jobicyRecord, parseEnvelope } from "./schemas";
import { htmlToText } from "./html-to-text";
import { normalizeJob, normalizeRecords } from "./normalization";

function parseCursor(cursor: Record<string, unknown> | null): string | null {
  if (cursor === null) return null;
  const parsed = z.object({ cursor: z.string().min(1).max(2048) }).strict().safeParse(cursor);
  if (!parsed.success) throw adapterError("client_config", "invalid_cursor");
  return parsed.data.cursor;
}

function salaryPeriod(value: string | null | undefined): "hour" | "month" | "year" | "unknown" {
  const normalized = value?.toLowerCase();
  if (["hour", "hourly", "per hour"].includes(normalized ?? "")) return "hour";
  if (["month", "monthly", "per month"].includes(normalized ?? "")) return "month";
  if (["year", "yearly", "annual", "annually", "per year"].includes(normalized ?? "")) return "year";
  return "unknown";
}

export const jobicyAdapter: JobSourceAdapter = {
  policy: { key: "jobicy", adapterType: "http_json", trustedHosts: ["jobicy.com"], ttlSeconds: 3_600, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    const scope = getScope(input.scopeKey);
    const cursor = parseCursor(input.cursor);
    const limit = batchLimit(input.limit, 100);
    const query: Record<string, string | number> = { count: limit, tag: scope.keyword, geo: scope.region };
    if (cursor) query.cursor = cursor;
    let payload: unknown;
    try {
      payload = await fetchSourceJson("jobicy", query, input.signal);
    } catch (error) {
      // Jobicy cursors expire after 24 hours. Restart a stale traversal from page one.
      if (!cursor || !(error instanceof SyncAdapterError) || error.httpStatus !== 400) throw error;
      delete query.cursor;
      payload = await fetchSourceJson("jobicy", query, input.signal);
    }
    const envelope = parseEnvelope(jobicyEnvelope, payload);
    if (envelope.jobs.length > limit) throw adapterError("oversize", "page_oversize");
    const nextCursor = envelope.nextCursor ?? null;
    if (envelope.hasMore === true && !nextCursor) throw adapterError("malformed", "pagination_incomplete");
    if (envelope.hasMore === false && nextCursor) throw adapterError("malformed", "pagination_conflict");
    if (nextCursor && envelope.jobs.length === 0) throw adapterError("malformed", "pagination_stalled");
    const normalized = await normalizeRecords(jobicyRecord, envelope.jobs, (job) => {
      const period = salaryPeriod(job.salaryPeriod);
      const hasSalary = period !== "unknown" && !!job.salaryCurrency && (job.salaryMin != null || job.salaryMax != null);
      return normalizeJob("jobicy", {
        externalId: job.id, title: job.jobTitle, company: job.companyName ?? null,
        sourceJobUrl: job.url, applicationUrl: job.url, descriptionText: htmlToText(job.jobDescription ?? "", input.signal),
        publishedAt: job.pubDate, expiresAt: job.expiryDate, location: job.jobGeo,
        salaryMin: hasSalary ? job.salaryMin ?? null : null,
        salaryMax: hasSalary ? job.salaryMax ?? null : null,
        currency: hasSalary ? job.salaryCurrency ?? null : null,
        salaryPeriod: hasSalary ? period : "unknown",
        evidence: { jobLevel: job.jobLevel ?? null, rollingWindowDays: 7 },
      });
    }, input.signal);
    // This API is a rolling seven-day window. Absence from it never closes a listing.
    return { ...normalized, nextCursor: nextCursor ? { cursor: nextCursor } : null, hasMore: nextCursor !== null, scopeAuthoritative: false };
  },
};
