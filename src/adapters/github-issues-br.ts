import { z } from "zod";
import type { JobSourceAdapter } from "./contracts";
import { GITHUB_ISSUE_REPOSITORIES } from "./catalog";
import { fetchSourceJson, adapterError } from "./safe-http";
import { githubIssueRecord, githubIssuesEnvelope, parseEnvelope } from "./schemas";
import { normalizeJob, normalizeRecords } from "./normalization";

function parseCursor(cursor: Record<string, unknown> | null): { repository: number; page: number } {
  if (cursor === null) return { repository: 0, page: 1 };
  const parsed = githubCursorSchema.safeParse(cursor);
  if (!parsed.success || parsed.data.repository >= GITHUB_ISSUE_REPOSITORIES.length) {
    throw adapterError("client_config", "invalid_cursor");
  }
  return parsed.data;
}

const githubCursorSchema = z.object({
  repository: z.number().int().min(0).max(2),
  page: z.number().int().min(1).max(10),
}).strict();

export const githubIssuesBrAdapter: JobSourceAdapter = {
  policy: { key: "github-issues-br", adapterType: "github_issues", trustedHosts: ["api.github.com", "github.com"], ttlSeconds: 7200, attributionRequired: true, slowIngestOnly: false },
  async fetchBatch(input) {
    const cursor = parseCursor(input.cursor);
    const repository = GITHUB_ISSUE_REPOSITORIES[cursor.repository]!;
    const records = parseEnvelope(githubIssuesEnvelope, await fetchSourceJson("github-issues-br", {
      state: "open", sort: "updated", direction: "desc", per_page: 30, page: cursor.page,
    }, input.signal, repository));
    const usable = records.filter((record) => !(record && typeof record === "object" && "pull_request" in record));
    const normalized = await normalizeRecords(githubIssueRecord, usable, (issue) => {
      const expectedUrl = `https://github.com/${repository.owner}/${repository.repo}/issues/${issue.number}`;
      if (issue.html_url !== expectedUrl) throw adapterError("malformed", "invalid_source_url");
      const labels = (issue.labels ?? []).map((label) => typeof label === "string" ? label : label.name);
      return normalizeJob("github-issues-br", {
        externalId: `${repository.owner}/${repository.repo}#${issue.number}`,
        title: issue.title,
        company: null,
        sourceJobUrl: issue.html_url,
        applicationUrl: issue.html_url,
        descriptionText: issue.body_text ?? "",
        publishedAt: issue.created_at,
        evidence: { repository: `${repository.owner}/${repository.repo}`, labels, updatedAt: issue.updated_at },
      });
    }, input.signal);

    if (records.length === 30 && cursor.page === 10) throw adapterError("malformed", "pagination_incomplete");
    let nextCursor: Record<string, unknown> | null = null;
    let hasMore = false;
    if (records.length === 30) {
      nextCursor = { repository: cursor.repository, page: cursor.page + 1 };
      hasMore = true;
    } else if (cursor.repository + 1 < GITHUB_ISSUE_REPOSITORIES.length) {
      nextCursor = { repository: cursor.repository + 1, page: 1 };
      hasMore = true;
    }
    return { ...normalized, nextCursor, hasMore, scopeAuthoritative: false };
  },
};
