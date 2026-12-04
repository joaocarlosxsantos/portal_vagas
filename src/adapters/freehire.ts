import type { JobSourceAdapter } from "./contracts";
import { getScope } from "./catalog";
import { fetchSourceJson, adapterError } from "./safe-http";
import { batchLimit, freehireEnvelope, freehireRecord, parseCursor, parseEnvelope } from "./schemas";
import { companyName, normalizeJob, normalizeRecords } from "./normalization";

export const freehireAdapter: JobSourceAdapter = {
  policy: { key: "freehire", adapterType: "http_json", trustedHosts: ["freehire.me"], ttlSeconds: 7200, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    const scope = getScope(input.scopeKey);
    const offset = parseCursor(input.cursor, "offset");
    const limit = batchLimit(input.limit, 100);
    const envelope = parseEnvelope(freehireEnvelope, await fetchSourceJson("freehire", { q: scope.keyword, limit, offset, semantic_ratio: 0, include_description: "true", description_format: "text" }, input.signal));
    if (envelope.data.length > limit) throw adapterError("oversize", "page_oversize");
    const hasMore = offset + envelope.data.length < envelope.meta.total;
    if (hasMore && envelope.data.length === 0) throw adapterError("malformed", "pagination_stalled");
    return {
      ...await normalizeRecords(freehireRecord, envelope.data, (job) => normalizeJob("freehire", {
        externalId: job.external_id ?? job.public_slug, title: job.title, company: companyName(job.company),
        sourceJobUrl: `https://freehire.me/jobs/${encodeURIComponent(job.public_slug)}`,
        applicationUrl: job.apply_url ?? job.url ?? null, descriptionText: job.description ?? "",
        publishedAt: job.posted_at, workMode: job.work_mode, countries: job.countries, stackTags: job.skills,
      }), input.signal),
      hasMore, nextCursor: hasMore ? { offset: offset + envelope.data.length } : null, scopeAuthoritative: false,
    };
  },
};
