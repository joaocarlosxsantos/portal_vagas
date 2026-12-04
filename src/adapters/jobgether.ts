import type { JobSourceAdapter } from "./contracts";
import { getScope } from "./catalog";
import { fetchSourceJson, adapterError } from "./safe-http";
import { batchLimit, jobgetherEnvelope, jobgetherRecord, parseCursor, parseEnvelope } from "./schemas";
import { htmlToText } from "./html-to-text";
import { companyName, normalizeJob, normalizeRecords } from "./normalization";

export const jobgetherAdapter: JobSourceAdapter = {
  policy: { key: "jobgether", adapterType: "http_json", trustedHosts: ["jobgether.com"], ttlSeconds: 7200, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    const scope = getScope(input.scopeKey);
    const page = parseCursor(input.cursor, "page");
    const limit = batchLimit(input.limit, 25);
    const envelope = parseEnvelope(jobgetherEnvelope, await fetchSourceJson("jobgether", { keyword: scope.keyword, locations: scope.region, sort: "date", limit, page }, input.signal));
    if (envelope.jobs.length > limit) throw adapterError("oversize", "page_oversize");
    if (envelope.pagination.hasMore && envelope.jobs.length === 0) throw adapterError("malformed", "pagination_stalled");
    // The provider's hard page ceiling is a valid bounded run, but never a full snapshot.
    const hasMore = envelope.pagination.hasMore && page < 10;
    return {
      ...await normalizeRecords(jobgetherRecord, envelope.jobs, (job) => normalizeJob("jobgether", {
        externalId: job.id, title: job.title, company: companyName(job.company),
        sourceJobUrl: job.url, applicationUrl: job.url, descriptionText: htmlToText(job.description ?? "", input.signal),
        publishedAt: job.postedAt, workMode: job.workMode, location: job.location, countries: job.countries,
      }), input.signal),
      hasMore, nextCursor: hasMore ? { page: page + 1 } : null, scopeAuthoritative: false,
    };
  },
};
