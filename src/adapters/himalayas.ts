import { z } from "zod";
import type { JobSourceAdapter } from "./contracts";
import { fetchSourceJson, adapterError } from "./safe-http";
import { himalayasEnvelope, himalayasRecord, parseEnvelope } from "./schemas";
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

export const himalayasAdapter: JobSourceAdapter = {
  policy: { key: "himalayas", adapterType: "http_json", trustedHosts: ["himalayas.app"], ttlSeconds: 21_600, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    const cursor = parseCursor(input.cursor);
    const limit = Math.min(20, Math.max(1, input.limit));
    const query: Record<string, string | number> = { limit };
    if (cursor) query.cursor = cursor;
    const envelope = parseEnvelope(himalayasEnvelope, await fetchSourceJson("himalayas", query, input.signal));
    if (envelope.jobs.length > limit) throw adapterError("oversize", "page_oversize");
    const nextCursor = envelope.nextCursor ?? null;
    if (nextCursor && envelope.jobs.length === 0) throw adapterError("malformed", "pagination_stalled");
    const normalized = await normalizeRecords(himalayasRecord, envelope.jobs, (job) => {
      const period = salaryPeriod(job.salaryPeriod);
      const currency = job.currency && /^[A-Z]{3}$/.test(job.currency) ? job.currency : null;
      const hasSalary = period !== "unknown" && currency !== null && (job.minSalary != null || job.maxSalary != null);
      return normalizeJob("himalayas", {
        externalId: job.guid,
        sourceJobUrl: job.guid,
        applicationUrl: job.applicationLink,
        allowExternalApplicationUrl: true,
        title: job.title,
        company: job.companyName ?? null,
        descriptionText: htmlToText(job.description ?? "", input.signal),
        // Spec identifies pubDate as last updated, not original publication.
        evidence: { updatedAt: job.pubDate ?? null, locationRestrictions: job.locationRestrictions ?? [], timezoneRestrictions: job.timezoneRestrictions ?? [] },
        expiresAt: job.expiryDate,
        salaryMin: hasSalary ? job.minSalary ?? null : null,
        salaryMax: hasSalary ? job.maxSalary ?? null : null,
        currency: hasSalary ? currency : null,
        salaryPeriod: hasSalary ? period : "unknown",
      });
    }, input.signal);
    return { ...normalized, nextCursor: nextCursor ? { cursor: nextCursor } : null, hasMore: nextCursor !== null, scopeAuthoritative: false };
  },
};
