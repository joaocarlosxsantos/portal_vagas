import type { JobSourceAdapter } from "./contracts";
import { getScope } from "./catalog";
import { fetchSourceJson, adapterError } from "./safe-http";
import { batchLimit, gupyEnvelope, gupyRecord, parseCursor, parseEnvelope } from "./schemas";
import { htmlToText } from "./html-to-text";
import { normalizeJob, normalizeRecords } from "./normalization";

export const gupyAdapter: JobSourceAdapter = {
  policy: { key: "gupy", adapterType: "http_json", trustedHosts: ["portal.gupy.io"], ttlSeconds: 7200, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    const scope = getScope(input.scopeKey);
    const offset = parseCursor(input.cursor, "offset");
    const limit = batchLimit(input.limit, 100);
    const envelope = parseEnvelope(gupyEnvelope, await fetchSourceJson("gupy", { jobName: scope.keyword, limit, offset }, input.signal));
    if (envelope.data.length > limit) throw adapterError("oversize", "page_oversize");
    const hasMore = offset + envelope.data.length < envelope.pagination.total;
    if (hasMore && envelope.data.length === 0) throw adapterError("malformed", "pagination_stalled");
    return {
      ...await normalizeRecords(gupyRecord, envelope.data, (job) => normalizeJob("gupy", {
        externalId: job.id, title: job.name, company: job.careerPageName ?? null, companyId: job.companyId,
        sourceJobUrl: job.jobUrl, applicationUrl: job.jobUrl, descriptionText: htmlToText(job.description ?? "", input.signal),
        publishedAt: job.publishedDate, expiresAt: job.applicationDeadline, workMode: job.workplaceType,
      }), input.signal),
      hasMore, nextCursor: hasMore ? { offset: offset + envelope.data.length } : null, scopeAuthoritative: false,
    };
  },
};
