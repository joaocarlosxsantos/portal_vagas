import "server-only";
import { sql, type SQL } from "drizzle-orm";
import type {
  ApplicationStatus,
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  WorkMode,
} from "@/db/contracts";
import { formatJobSourceLabel } from "@/db/repositories/sources";
import type {
  JobDetailDto,
  JobSalaryDto,
  JobSummaryDto,
  JobSummaryMyActionDto,
  UserJobActionStateDto,
} from "@/services/jobs/dto";
import { buildValidatedExternalLink } from "@/services/jobs/external-links";
import { normalizeHistoricalStackTags } from "@/services/jobs/stack-tags";

export interface JobCatalogDbRow extends Record<string, unknown> {
  id: string;
  title: string;
  company: string | null;
  description_text?: string;
  stack_tags: string[] | null;
  contract_type: ContractType;
  work_mode: WorkMode;
  seniority: SeniorityLevel;
  location: string | null;
  country: string | null;
  eligible_countries: string[] | null;
  salary_min: string | null;
  salary_max: string | null;
  currency: string | null;
  salary_period: SalaryPeriod;
  published_at: Date | string | null;
  published_at_exact?: string | null;
  expires_at: Date | string | null;
  is_active: boolean;
  source_id: string;
  source_key: string;
  job_canonical_url: string;
  listing_canonical_url: string | null;
  listing_application_url: string | null;
  listing_attribution_text: string | null;
  listing_attribution_url: string | null;
  listing_link_rel_policy: string | null;
  action_saved_at: Date | string | null;
  action_apply_clicked_at: Date | string | null;
  action_status: ApplicationStatus | null;
  action_status_updated_at: Date | string | null;
  action_status_updated_at_exact?: string | null;
  action_archived_at: Date | string | null;
  relevance_rank?: string | null;
}

export interface ActionStateDbRow extends Record<string, unknown> {
  job_id: string;
  saved_at: Date | string | null;
  apply_clicked_at: Date | string | null;
  application_status: ApplicationStatus;
  status_updated_at: Date | string;
  archived_at: Date | string | null;
}

export function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function computeEffectiveIsActive(
  rowIsActive: boolean,
  expiresAtIso: string | null,
  referenceNow: Date
): boolean {
  if (!rowIsActive) {
    return false;
  }
  if (!expiresAtIso) {
    return true;
  }
  return new Date(expiresAtIso).getTime() > referenceNow.getTime();
}

export function mapSalaryDto(row: {
  salary_min: string | null;
  salary_max: string | null;
  currency: string | null;
  salary_period: SalaryPeriod;
}): JobSalaryDto | null {
  if (row.salary_min === null && row.salary_max === null) {
    return null;
  }
  if (!row.currency || row.salary_period === "unknown") {
    return null;
  }
  return {
    min: row.salary_min,
    max: row.salary_max,
    currency: row.currency,
    period: row.salary_period,
  };
}

export function mapMyActionDto(row: {
  action_saved_at: Date | string | null;
  action_apply_clicked_at: Date | string | null;
  action_status: ApplicationStatus | null;
  action_status_updated_at: Date | string | null;
  action_archived_at: Date | string | null;
}): JobSummaryMyActionDto | null {
  if (!row.action_status && !row.action_saved_at && !row.action_apply_clicked_at) {
    return null;
  }

  const savedAt = toIsoOrNull(row.action_saved_at);
  const applyClickedAt = toIsoOrNull(row.action_apply_clicked_at);
  const status = row.action_status ?? "none";

  if (savedAt === null && applyClickedAt === null && status === "none") {
    return null;
  }

  return {
    savedAt,
    applyClickedAt,
    status,
    statusUpdatedAt:
      toIsoOrNull(row.action_status_updated_at) ?? new Date(0).toISOString(),
    archivedAt: toIsoOrNull(row.action_archived_at),
  };
}

export function mapActionStateRowToDto(
  row: ActionStateDbRow
): UserJobActionStateDto {
  return {
    jobId: row.job_id,
    savedAt: toIsoOrNull(row.saved_at),
    applyClickedAt: toIsoOrNull(row.apply_clicked_at),
    status: row.application_status,
    statusUpdatedAt:
      toIsoOrNull(row.status_updated_at) ?? new Date(0).toISOString(),
    archivedAt: toIsoOrNull(row.archived_at),
  };
}

export function mapJobRowToSummaryDto(
  row: JobCatalogDbRow,
  referenceNow: Date
): { summary: JobSummaryDto; validatedExternalUrl: string | null } {
  const sourceLabel = formatJobSourceLabel(row.source_key);
  const validatedLink = buildValidatedExternalLink({
    applicationUrl: row.listing_application_url,
    canonicalUrl: row.listing_canonical_url ?? row.job_canonical_url,
    attributionText: row.listing_attribution_text,
    attributionUrl: row.listing_attribution_url,
    linkRelPolicy: row.listing_link_rel_policy,
  });

  let externalHost: string | null = null;
  if (validatedLink) {
    try {
      externalHost = new URL(validatedLink.url).hostname;
    } catch {
      externalHost = null;
    }
  }

  const publishedAt = toIsoOrNull(row.published_at);
  const expiresAt = toIsoOrNull(row.expires_at);
  const isActive = computeEffectiveIsActive(
    Boolean(row.is_active),
    expiresAt,
    referenceNow
  );

  const summary: JobSummaryDto = {
    id: row.id,
    title: row.title,
    company: row.company,
    descriptionText: row.description_text ?? "",
    stackTags: normalizeHistoricalStackTags(row.stack_tags),
    contractType: row.contract_type,
    workMode: row.work_mode,
    seniority: row.seniority,
    location: row.location,
    country: row.country,
    eligibleCountries: Array.isArray(row.eligible_countries)
      ? row.eligible_countries
      : [],
    salary: mapSalaryDto(row),
    publishedAt,
    expiresAt,
    isActive,
    source: {
      id: row.source_id,
      key: row.source_key,
      label: sourceLabel,
    },
    externalHost,
    externalUrl: isActive ? (validatedLink?.url ?? null) : null,
    attribution: validatedLink
      ? [
          {
            label: validatedLink.attributionText ?? sourceLabel,
            url: validatedLink.attributionUrl,
            rel: validatedLink.rel,
          },
        ]
      : [],
    myAction: mapMyActionDto(row),
  };

  return {
    summary,
    validatedExternalUrl: validatedLink?.url ?? null,
  };
}

export function mapJobRowToDetailDto(
  row: JobCatalogDbRow,
  referenceNow: Date
): JobDetailDto {
  const { summary, validatedExternalUrl } = mapJobRowToSummaryDto(
    row,
    referenceNow
  );

  return {
    ...summary,
    descriptionText: row.description_text ?? "",
    externalUrl: summary.isActive ? validatedExternalUrl : null,
  };
}

export function buildPrimaryListingLateralJoin(): SQL {
  return sql`
    LEFT JOIN LATERAL (
      SELECT
        l.canonical_url,
        l.application_url,
        l.attribution_text,
        l.attribution_url,
        l.link_rel_policy
      FROM app.job_source_listings l
      WHERE l.job_id = j.id
      ORDER BY
        l.active DESC,
        (l.source_id = j.primary_source_id) DESC,
        l.last_seen_at DESC,
        l.id ASC
      LIMIT 1
    ) pl ON true
  `;
}

/** Selects a listing that is active and belongs to a currently eligible source. */
export function buildEligibleListingLateralJoin(sourceIds?: readonly string[]): SQL {
  const sourceCondition = sourceIds
    ? sql`AND l.source_id = ANY(${sql`ARRAY[${sql.join(sourceIds.map((id) => sql`${id}::uuid`), sql`, `)}]::uuid[]`})`
    : sql`AND s.enabled = true
      AND (s.last_success_at IS NULL OR s.last_success_at >= now() - interval '7 days')`;

  return sql`
    LEFT JOIN LATERAL (
      SELECT
        l.source_id,
        s.key AS source_key,
        l.canonical_url,
        l.application_url,
        l.attribution_text,
        l.attribution_url,
        l.link_rel_policy
      FROM app.job_source_listings l
      INNER JOIN app.job_sources s ON s.id = l.source_id
      WHERE l.job_id = j.id
        AND l.active = true
        ${sourceCondition}
      ORDER BY
        (l.source_id = j.primary_source_id) DESC,
        l.last_seen_at DESC,
        l.id ASC
      LIMIT 1
    ) pl ON true
  `;
}

export function buildTextArraySql(values: readonly string[]): SQL {
  return sql`ARRAY[${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `
  )}]::text[]`;
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
