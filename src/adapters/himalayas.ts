import { z } from "zod";
import type { JobSourceAdapter } from "./contracts";
import { fetchSourceJson, adapterError } from "./safe-http";
import { batchLimit, himalayasEnvelope, himalayasRecord, parseEnvelope } from "./schemas";
import { htmlToText } from "./html-to-text";
import { normalizeJob, normalizeRecords } from "./normalization";
import { extractTechnologyTags } from "@/services/jobs/stack-tags";

const NON_SOFTWARE_ENGINEER_PREFIX =
  "(?:civil|mechanical|electrical|chemical|structural|industrial|manufacturing|aerospace|biomedical|environmental|geotechnical|mining|petroleum|marine|nuclear|acoustic|audio|sound|broadcast|recording|maintenance|facilities|hvac|sales|field\\s+service|clinical|process|quality\\s+control)";

const TECH_ROLE_PATTERN = new RegExp(
  [
    "\\b(?:software|developer|programmer|coder|webmaster)\\b",
    "\\b(?:desenvolvedor(?:a)?|desarrollador(?:a)?|programador(?:a)?)\\b",
    "\\b(?:devops|devsecops|sre|site\\s+reliability)\\b",
    "\\b(?:back[\\s-]?end|front[\\s-]?end|full[\\s-]?stack)\\b",
    "\\b(?:mobile|web|ui|ux|game|blockchain)\\s+(?:developer|engineer|desenvolvedor(?:a)?|desarrollador(?:a)?)\\b",
    "\\b(?:ios|android|flutter|react\\s+native)\\b",
    "\\b(?:qa\\s+(?:engineer|analyst|lead|tester|automation|analista|engenheiro|ingeniero)|sdet|test\\s+engineer|automation\\s+engineer)\\b",
    "\\b(?:analista|engenheiro|engenheira|ingeniero|ingeniera)\\s+de\\s+(?:qa|testes)\\b",
    "\\b(?:data|analytics|ml|ai|machine\\s+learning|cloud|platform|infrastructure|infra|security|cybersecurity|systems?|network|embedded|firmware|robotics)\\s+(?:engineer|scientist|analyst|architect|developer|administrator|lead|manager)\\b",
    "\\b(?:mlops|data\\s+science|machine\\s+learning|deep\\s+learning|computer\\s+vision|business\\s+intelligence|bi\\s+analyst|bi\\s+engineer)\\b",
    "\\b(?:engenheiro|engenheira|ingeniero|ingeniera|cientista|cientifico|analista|arquiteto|arquiteta|arquitecto|arquitecta)\\s+(?:de\\s+)?(?:software|dados|datos|sistemas|cloud|plataforma|seguranca|seguridad|redes|infraestrutura|infraestructura|bi)\\b",
    "\\b(?:ciberseguranca|ciberseguridad|seguranca\\s+da\\s+informacao|seguridad\\s+informatica)\\b",
    "\\b(?:cybersecurity|cyber\\s+security|appsec|infosec|penetration\\s+tester|pentester|soc\\s+analyst)\\b",
    "\\b(?:sysadmin|systems?\\s+administrator|network\\s+administrator|administrador\\s+de\\s+(?:sistemas|redes|banco\\s+de\\s+dados)|dba|database\\s+administrator)\\b",
    "\\b(?:solutions|enterprise|software|systems|cloud)\\s+architect\\b",
    "\\b(?:tech\\s+lead|technical\\s+lead|lider\\s+tecnico|engineering\\s+manager|vp\\s+of\\s+engineering|head\\s+of\\s+engineering)\\b",
    "\\b(?:it\\s+support|help\\s?desk|technical\\s+support|suporte\\s+tecnico|suporte\\s+de\\s+ti|soporte\\s+tecnico)\\b",
  ].join("|"),
  "i"
);

const GENERIC_ENGINEER_PATTERN = /\bengineer\b/i;
const NON_SOFTWARE_ENGINEER_PATTERN = new RegExp(`\\b${NON_SOFTWARE_ENGINEER_PREFIX}\\s+engineer\\b`, "i");

const NON_TECH_BLOCKER_PATTERN = new RegExp(
  [
    "\\b(?:account\\s+manager|account\\s+executive|business\\s+development|sales|customer\\s+success|recruiter|talent\\s+acquisition|human\\s+resources|hr\\s+manager)\\b",
    "\\b(?:teacher|professor|docente|instructor|tutor)\\b",
    "\\b(?:managed\\s+care|nurse|nursing|physician|doctor|medical|clinical|pharmacist|therapist)\\b",
    "\\b(?:military|defense|surveillance|intelligence)\\b",
    "\\b(?:lawyer|counsel|attorney|paralegal|legal)\\b",
    "\\b(?:marketing|brand\\s+manager|social\\s+media|copywriter|content\\s+writer|seo\\s+specialist)\\b",
    "\\b(?:logistics|logistica|supply\\s+chain|warehouse|procurement|buyer)\\b",
    "\\b(?:finance|accountant|accounting|auditor|bookkeeper|payroll)\\b",
    `\\b${NON_SOFTWARE_ENGINEER_PREFIX}\\s+engineer\\b`,
  ].join("|"),
  "i"
);

function normalizeForMatch(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

function matchesTechRole(normalizedText: string): boolean {
  if (!normalizedText) return false;
  if (TECH_ROLE_PATTERN.test(normalizedText)) return true;
  return GENERIC_ENGINEER_PATTERN.test(normalizedText) && !NON_SOFTWARE_ENGINEER_PATTERN.test(normalizedText);
}

/**
 * Deterministic adapter-side eligibility check so non-tech listings are excluded
 * before normalizeRecords without inflating rejectedCount.
 * parentCategories alone never approves a listing.
 */
export function isHimalayasTechEligible(input: {
  title: string;
  descriptionText: string;
  categories?: readonly string[] | null;
  parentCategories?: readonly string[] | null;
}): boolean {
  void input.parentCategories;
  const normalizedTitle = normalizeForMatch(input.title);
  const normalizedCategories = normalizeForMatch((input.categories ?? []).join(" "));
  const roleContext = `${normalizedTitle} ${normalizedCategories}`.trim();

  const hasTechRoleInTitle = matchesTechRole(normalizedTitle);
  if (NON_TECH_BLOCKER_PATTERN.test(roleContext) && !hasTechRoleInTitle) {
    return false;
  }

  if (hasTechRoleInTitle || matchesTechRole(normalizedCategories)) {
    return true;
  }

  return extractTechnologyTags(undefined, input.title, input.descriptionText).length > 0;
}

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
    const limit = batchLimit(input.limit, 20);
    const query: Record<string, string | number> = { limit };
    if (cursor) query.cursor = cursor;
    const envelope = parseEnvelope(himalayasEnvelope, await fetchSourceJson("himalayas", query, input.signal));
    if (envelope.jobs.length > limit) throw adapterError("oversize", "page_oversize");
    const nextCursor = envelope.nextCursor ?? null;
    if (nextCursor && envelope.jobs.length === 0) throw adapterError("malformed", "pagination_stalled");
    const usable: unknown[] = [];
    const descriptionByGuid = new Map<string, string>();
    for (const raw of envelope.jobs) {
      input.signal?.throwIfAborted();
      const parsed = himalayasRecord.safeParse(raw);
      if (!parsed.success) {
        usable.push(raw);
        continue;
      }
      let descriptionText: string;
      try {
        descriptionText = htmlToText(parsed.data.description ?? "", input.signal);
      } catch (error) {
        if (error instanceof Error && "category" in error && (error.category === "malformed" || error.category === "oversize")) {
          usable.push(raw);
          continue;
        }
        throw error;
      }
      if (isHimalayasTechEligible({
        title: parsed.data.title,
        descriptionText,
        categories: parsed.data.categories,
        parentCategories: parsed.data.parentCategories,
      })) {
        descriptionByGuid.set(parsed.data.guid, descriptionText);
        usable.push(raw);
      }
    }
    const normalized = await normalizeRecords(himalayasRecord, usable, (job) => {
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
        descriptionText: descriptionByGuid.get(job.guid) ?? htmlToText(job.description ?? "", input.signal),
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
