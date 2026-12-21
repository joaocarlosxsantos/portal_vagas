import { ValidationError } from "@/lib/errors";
import { extractTechnologyTags, technologyTagLabel } from "@/services/jobs/stack-tags";
import { normalizeMatchTerm } from "@/services/match/engine";
import type { ProfileInput } from "@/services/profile/schemas";

export interface DraftJobReference {
  title: string;
  company?: string | null;
}

export interface DraftFactValidationResult {
  valid: boolean;
  unverifiedSkills: string[];
  unverifiedCompanies: string[];
  unverifiedRoles: string[];
}

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeFactText(value: string): string {
  return stripAccents(value)
    .replace(/[*_`~]/g, " ")
    .replace(/[.,;:!?()[\]{}]/g, " ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function isProfileEmpty(profile: ProfileInput): boolean {
  const hasText =
    profile.headline.trim().length > 0 ||
    profile.summary.trim().length > 0 ||
    profile.location.trim().length > 0;
  const hasLinks = Boolean(
    profile.links?.linkedin || profile.links?.github || profile.links?.website
  );
  const hasLists =
    profile.skills.length > 0 ||
    profile.languages.length > 0 ||
    profile.experiences.length > 0 ||
    profile.education.length > 0 ||
    profile.projects.length > 0 ||
    profile.certifications.length > 0;

  return !hasText && !hasLinks && !hasLists;
}

function extractAllowedSkillKeys(profile: ProfileInput): Set<string> {
  const keys = new Set<string>();

  for (const skill of profile.skills) {
    const key = normalizeMatchTerm(skill.name);
    if (key) {
      keys.add(key);
    }
  }

  const profileBody = [
    profile.summary,
    ...profile.experiences.map(
      (exp) => `${exp.role} ${exp.description} ${exp.bullets.join(" ")}`
    ),
    ...profile.projects.map(
      (proj) => `${proj.name} ${proj.description} ${proj.highlights.join(" ")}`
    ),
  ]
    .filter(Boolean)
    .join("\n");

  const extracted = extractTechnologyTags([], profile.headline, profileBody);
  for (const tag of extracted) {
    const key = normalizeMatchTerm(tag);
    if (key) {
      keys.add(key);
    }
  }

  return keys;
}

function matchesAnyNormalizedFact(
  candidate: string,
  allowedList: readonly string[]
): boolean {
  const candNorm = normalizeFactText(candidate);
  if (candNorm.length < 2) {
    return true;
  }

  for (const allowed of allowedList) {
    const allowedNorm = normalizeFactText(allowed);
    if (allowedNorm.length < 2) continue;
    if (candNorm === allowedNorm) return true;
    if (
      candNorm.length >= 3 &&
      allowedNorm.length >= 3 &&
      (allowedNorm.includes(candNorm) || candNorm.includes(allowedNorm))
    ) {
      return true;
    }
  }

  return false;
}

function collectMatches(text: string, regex: RegExp): string[] {
  const results: string[] = [];
  const flags = regex.flags.includes("g") ? regex.flags : `${regex.flags}g`;
  const globalRegex = new RegExp(regex.source, flags);
  let match: RegExpExecArray | null;
  while ((match = globalRegex.exec(text)) !== null) {
    const captured = match[1]?.replace(/[*_`]/g, "").trim();
    if (captured && captured.length >= 2) {
      results.push(captured);
    }
  }
  return results;
}

/**
 * Validates deterministically that a draft only claims skills, companies,
 * and roles present in the user's profile (or target job company/title in
 * non-past-experience references).
 */
export function validateDraftFacts(
  profile: ProfileInput,
  content: string,
  job?: DraftJobReference | null
): DraftFactValidationResult {
  const allowedSkills = extractAllowedSkillKeys(profile);
  const mentionedTags = extractTechnologyTags([], "", content);
  const unverifiedSkills: string[] = [];

  for (const tag of mentionedTags) {
    const key = normalizeMatchTerm(tag);
    if (key && !allowedSkills.has(key)) {
      unverifiedSkills.push(technologyTagLabel(tag));
    }
  }

  const profileCompanies = [
    ...profile.experiences.map((e) => e.company),
    ...profile.education.map((e) => e.institution),
    ...profile.certifications.map((c) => c.issuer).filter(Boolean),
  ];
  const locationParts = profile.location
    ? [profile.location, ...profile.location.split(/[,/-]/).map((s) => s.trim())]
    : [];
  const profileCompaniesAndLocations = [...profileCompanies, ...locationParts];
  const targetCompanyAllowed = job?.company
    ? [...profileCompaniesAndLocations, job.company]
    : profileCompaniesAndLocations;

  const pastCompanyClaims = [
    ...collectMatches(
      content,
      /\b(?:[Tt]rabalhei|[Aa]tuei|[Pp]assei|[Ee]stagiei|[Cc]olaborei)\s+(?:na|no|em|pela|pelo)\s+(?:empresa\s+)?([A-ZÀ-Ú][A-Za-zÀ-ú0-9.&-]*(?:\s+[A-ZÀ-Ú][A-Za-zÀ-ú0-9.&-]*){0,3})/g
    ),
    ...collectMatches(
      content,
      /\b(?:[Ww]orked|[Ww]orking|[Ee]mployed|[Ii]nterned)\s+(?:at|for)\s+([A-Z][A-Za-z0-9.&-]*(?:\s+[A-Z][A-Za-z0-9.&-]*){0,3})/g
    ),
    ...collectMatches(
      content,
      /\b(?:[Tt]rabalhei|[Aa]tuei|[Pp]assei|[Ee]stagiei|[Cc]olaborei)\s+(?:na|no|em|pela|pelo)\s+[^.\n]+?\s+(?:e|and)\s+(?:na|no|em|pela|pelo|at|for)\s+([A-ZÀ-Ú][A-Za-zÀ-ú0-9.&-]*(?:\s+[A-ZÀ-Ú][A-Za-zÀ-ú0-9.&-]*){0,3})/g
    ),
  ];

  const structuredCompanyClaims = [
    ...collectMatches(
      content,
      /(?:^|\n)\s*(?:[-*#]+\s*)?(?:Empresa|Company|Organiza[çc][ãa]o|Organization)\s*:\s*([^\n,|;]+)/i
    ),
    ...collectMatches(
      content,
      /(?:^|\n)\s*(?:#{1,4}\s+|[-*]\s+)(?:\*\*)?[^|\n—–@]{2,80}?(?:\*\*)?\s+(?:—|–|@|\bat\b|\bna\b|\bno\b)\s+(?:\*\*)?([A-ZÀ-Ú][A-Za-zÀ-ú0-9.&-]*(?:\s+[A-ZÀ-Ú][A-Za-zÀ-ú0-9.&-]*){0,3})(?:\*\*)?(?:\s*(?:\(|$|\n|,|\|))/
    ),
  ];

  const unverifiedCompaniesSet = new Set<string>();
  for (const company of pastCompanyClaims) {
    if (!matchesAnyNormalizedFact(company, profileCompaniesAndLocations)) {
      unverifiedCompaniesSet.add(company);
    }
  }
  for (const company of structuredCompanyClaims) {
    if (!matchesAnyNormalizedFact(company, targetCompanyAllowed)) {
      unverifiedCompaniesSet.add(company);
    }
  }

  const profileRoles = [
    profile.headline,
    ...profile.experiences.map((e) => e.role),
    ...profile.education.map((e) => e.degree),
  ].filter((v) => v.trim().length > 0);
  const targetRoleAllowed = job?.title
    ? [...profileRoles, job.title]
    : profileRoles;

  const pastRoleClaims = [
    ...collectMatches(
      content,
      /\b(?:[Tt]rabalhei|[Aa]tuei|[Ee]stagiei)\s+como\s+([A-ZÀ-Úa-zà-ú][A-Za-zÀ-ú0-9/+.-]*(?:\s+[A-ZÀ-Úa-zà-ú][A-Za-zÀ-ú0-9/+.-]*){0,4})(?=\s*(?:na|no|em|com|por|durante|,|\.|\n|$))/g
    ),
    ...collectMatches(
      content,
      /\b(?:[Ww]orked|[Ss]erved|[Aa]cted)\s+as\s+(?:an?\s+)?([A-Z][A-Za-z0-9/+.-]*(?:\s+[A-Z][A-Za-z0-9/+.-]*){0,4})(?=\s*(?:at|for|in|with|,|\.|\n|$))/g
    ),
  ];

  const structuredRoleClaims = [
    ...collectMatches(
      content,
      /(?:^|\n)\s*(?:[-*#]+\s*)?(?:Cargo|Role|Posi[çc][ãa]o|Position)\s*:\s*([^\n,|;]+)/i
    ),
  ];

  const unverifiedRolesSet = new Set<string>();
  for (const role of pastRoleClaims) {
    if (!matchesAnyNormalizedFact(role, profileRoles)) {
      unverifiedRolesSet.add(role);
    }
  }
  for (const role of structuredRoleClaims) {
    if (!matchesAnyNormalizedFact(role, targetRoleAllowed)) {
      unverifiedRolesSet.add(role);
    }
  }

  const unverifiedCompanies = [...unverifiedCompaniesSet];
  const unverifiedRoles = [...unverifiedRolesSet];

  return {
    valid:
      unverifiedSkills.length === 0 &&
      unverifiedCompanies.length === 0 &&
      unverifiedRoles.length === 0,
    unverifiedSkills,
    unverifiedCompanies,
    unverifiedRoles,
  };
}

/**
 * Throws a clear ValidationError if the user's profile is empty or if the
 * draft cites skills, companies, or roles not backed by the profile.
 */
export function assertDraftMatchesProfileFacts(
  profile: ProfileInput,
  content: string,
  job?: DraftJobReference | null
): void {
  if (isProfileEmpty(profile)) {
    throw new ValidationError(
      "Perfil vazio: preencha seu perfil profissional (skills, experiências ou resumo) antes de salvar um rascunho."
    );
  }

  const check = validateDraftFacts(profile, content, job);
  if (check.valid) {
    return;
  }

  const parts: string[] = [];
  if (check.unverifiedSkills.length > 0) {
    parts.push(`skills não presentes no perfil: ${check.unverifiedSkills.join(", ")}`);
  }
  if (check.unverifiedCompanies.length > 0) {
    parts.push(
      `empresas não presentes no perfil: ${check.unverifiedCompanies.join(", ")}`
    );
  }
  if (check.unverifiedRoles.length > 0) {
    parts.push(`cargos não presentes no perfil: ${check.unverifiedRoles.join(", ")}`);
  }

  throw new ValidationError(
    `Rascunho rejeitado: cita fatos não comprovados no perfil (${parts.join("; ")}).`
  );
}
