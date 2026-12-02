import { DEMO_JOBS } from "@/fixtures/demo-jobs";
import type { DemoJobsResponseDto } from "@/services/jobs/dto";
import {
  normalizeStackTag,
  parseDemoJobsQuery,
  parseSearchTextWithAliases,
} from "@/services/jobs/schemas";

export function queryDemoJobs(urlSearchParams: URLSearchParams): DemoJobsResponseDto {
  const filters = parseDemoJobsQuery(urlSearchParams);
  const aliasParsed = filters.q
    ? parseSearchTextWithAliases(filters.q)
    : { rawQuery: "", aliasCanonicalTags: [], textQuery: "" };

  const items = DEMO_JOBS.filter((job) => {
    const normalizedJobTags = new Set(job.stackTags.map(normalizeStackTag));

    if (filters.workModes.length > 0 && !filters.workModes.includes(job.workMode)) {
      return false;
    }

    if (
      filters.stack.length > 0 &&
      !filters.stack.some((tag) => normalizedJobTags.has(tag))
    ) {
      return false;
    }

    for (const requiredAlias of aliasParsed.aliasCanonicalTags) {
      if (!normalizedJobTags.has(requiredAlias)) {
        return false;
      }
    }

    if (aliasParsed.textQuery.length > 0) {
      const searchable = [
        job.title,
        job.company ?? "",
        job.location ?? "",
        job.stackTags.join(" "),
      ]
        .join(" ")
        .toLowerCase();

      const terms = aliasParsed.textQuery
        .toLowerCase()
        .split(/\s+/)
        .filter((term) => term.length > 0 && term !== "and");

      const matchesTerms = terms.every((term) => searchable.includes(term));
      if (!matchesTerms) {
        return false;
      }
    }

    return true;
  });

  return {
    demo: true,
    items,
    total: items.length,
  };
}
