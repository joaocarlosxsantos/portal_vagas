import { z } from "zod";
import type { JobSourceAdapter } from "./contracts";
import { fetchSourceJson, adapterError } from "./safe-http";
import { parseEnvelope, remoteOkEnvelope } from "./schemas";
import { htmlToText } from "./html-to-text";
import { companyName, normalizeJob, normalizeRecords } from "./normalization";

export const remoteokAdapter: JobSourceAdapter = {
  policy: { key: "remoteok", adapterType: "http_json", trustedHosts: ["remoteok.com"], ttlSeconds: 21_600, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    if (input.cursor !== null) throw adapterError("client_config", "invalid_cursor");
    const records = parseEnvelope(remoteOkEnvelope, await fetchSourceJson("remoteok", {}, input.signal));
    // The first row is Remote OK's legal notice, not a job.
    const jobs = records.slice(1, 101);
    const normalized = await normalizeRecords(remoteOkRecordSchema, jobs, (job) => normalizeJob("remoteok", {
      externalId: String(job.id), title: job.position, company: companyName(job.company),
      sourceJobUrl: job.url, applicationUrl: job.url, descriptionText: htmlToText(job.description ?? "", input.signal),
      publishedAt: job.date, workMode: "remote", stackTags: job.tags,
    }), input.signal);
    return { ...normalized, nextCursor: null, hasMore: false, scopeAuthoritative: false };
  },
};

// Keep the provider's first-row legal notice out of the job-record validator.
const remoteOkRecordSchema = z.object({
  id: z.union([z.string().trim().min(1).max(512), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)]),
  position: z.string().trim().min(1).max(300), company: z.string().trim().min(1).max(300).nullish(),
  url: z.string().max(2048), tags: z.array(z.string().trim().min(1).max(64)).max(100).nullish(),
  date: z.string().max(64).nullish(), description: z.string().max(100_000).nullish(),
});
