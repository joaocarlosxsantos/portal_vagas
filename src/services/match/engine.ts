import {
  SENIORITY_LEVELS,
  type SeniorityLevel,
  type WorkMode,
} from "@/db/contracts";
import {
  resolveJobLanguage,
  type DetectedJobLanguage,
} from "@/lib/job-language";
import { STACK_ALIAS_MAP } from "@/services/jobs/schemas";
import {
  canonicalizeTechnologyTag,
  extractTechnologyTags,
  technologyTagLabel,
} from "@/services/jobs/stack-tags";
import type { ProfileInput } from "@/services/profile/schemas";

export interface MatchJobInput {
  id?: string;
  title: string;
  descriptionText?: string | null;
  stackTags?: readonly string[] | null;
  seniority?: SeniorityLevel | string | null;
  workMode?: WorkMode | string | null;
  location?: string | null;
  country?: string | null;
  source?: { key?: string | null } | null;
}

export type MatchFactorStatus = "match" | "partial" | "mismatch" | "unknown";

export interface MatchFactor {
  key: "skills" | "seniority" | "language";
  score: number;
  maxScore: number;
  status: MatchFactorStatus;
  explanation: string;
}

export interface MatchGap {
  type: "skill" | "seniority" | "language";
  label: string;
}

export interface JobProfileMatchResult {
  score: number | null;
  isProfileEmpty: boolean;
  emptyProfileHint: string | null;
  matchedSkills: string[];
  missingSkills: string[];
  gaps: MatchGap[];
  seniority: {
    job: SeniorityLevel;
    profile: SeniorityLevel | null;
    compatible: boolean | null;
  };
  language: {
    job: DetectedJobLanguage;
    compatible: boolean | null;
  };
  factors: MatchFactor[];
}

const EXTRA_SYNONYMS: Readonly<Record<string, string>> = {
  ...STACK_ALIAS_MAP,
  py: "python",
  "vue.js": "vue",
  vuejs: "vue",
  "c++": "cpp",
  tailwindcss: "tailwind",
  "tailwind css": "tailwind",
  "ruby on rails": "rails",
  ror: "rails",
  "rest api": "rest",
  restful: "rest",
};

const SENIORITY_RANK: Readonly<Record<Exclude<SeniorityLevel, "unknown">, number>> = {
  intern: 0,
  trainee: 0,
  junior: 1,
  mid: 2,
  senior: 3,
  lead: 4,
};

const SENIORITY_PATTERNS: ReadonlyArray<[Exclude<SeniorityLevel, "unknown">, RegExp]> = [
  ["lead", /\b(lead|staff|principal|architect|arquiteto|head|tech lead)\b/i],
  ["senior", /\b(senior|sr|sênior)\b/i],
  ["mid", /\b(mid|mid-level|pleno|pl)\b/i],
  ["junior", /\b(junior|jr|júnior)\b/i],
  ["trainee", /\b(trainee)\b/i],
  ["intern", /\b(intern|internship|estagiario|estagiaria|estagio)\b/i],
];

const LANGUAGE_ALIASES: Readonly<Record<string, "pt" | "en" | "es">> = {
  pt: "pt",
  "pt-br": "pt",
  "pt_br": "pt",
  portugues: "pt",
  portuguese: "pt",
  en: "en",
  "en-us": "en",
  "en_us": "en",
  "en-gb": "en",
  ingles: "en",
  english: "en",
  es: "es",
  espanhol: "es",
  spanish: "es",
};

const EMPTY_PROFILE_HINT =
  "Preencha seu perfil profissional (skills, experiências e idiomas) para calcular a compatibilidade com esta vaga.";

function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

/**
 * Normalizes a skill, language, or term by trimming, removing accents,
 * lowercasing, and resolving common technical aliases.
 */
export function normalizeMatchTerm(raw: string): string {
  const cleaned = stripAccents(raw.trim()).toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) {
    return "";
  }
  const directAlias = EXTRA_SYNONYMS[cleaned];
  if (directAlias) {
    return directAlias;
  }
  const canonical = canonicalizeTechnologyTag(cleaned);
  if (canonical) {
    return canonical;
  }
  return cleaned;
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

function formatSkillDisplay(raw: string, normalizedKey: string): string {
  const canonical = canonicalizeTechnologyTag(normalizedKey);
  if (canonical) {
    return technologyTagLabel(canonical);
  }
  return raw.trim();
}

function extractJobSkills(
  job: MatchJobInput
): Array<{ key: string; label: string }> {
  const seen = new Set<string>();
  const skills: Array<{ key: string; label: string }> = [];

  const addSkill = (raw: string) => {
    const key = normalizeMatchTerm(raw);
    if (!key || seen.has(key)) {
      return;
    }
    seen.add(key);
    skills.push({ key, label: formatSkillDisplay(raw, key) });
  };

  for (const tag of job.stackTags ?? []) {
    if (typeof tag === "string" && tag.trim().length > 0) {
      addSkill(tag);
    }
  }

  const extracted = extractTechnologyTags(
    job.stackTags ?? [],
    job.title,
    job.descriptionText ?? ""
  );
  for (const tag of extracted) {
    addSkill(tag);
  }

  return skills;
}

function extractProfileSkillKeys(profile: ProfileInput): Set<string> {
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

  const extractedFromText = extractTechnologyTags(
    [],
    profile.headline,
    profileBody
  );
  for (const tag of extractedFromText) {
    const key = normalizeMatchTerm(tag);
    if (key) {
      keys.add(key);
    }
  }

  return keys;
}

function normalizeJobSeniority(
  raw: SeniorityLevel | string | null | undefined
): SeniorityLevel {
  if (raw && (SENIORITY_LEVELS as readonly string[]).includes(raw)) {
    return raw as SeniorityLevel;
  }
  return "unknown";
}

function inferSeniorityFromText(text: string): SeniorityLevel | null {
  const normalized = stripAccents(text);
  for (const [level, pattern] of SENIORITY_PATTERNS) {
    if (pattern.test(normalized)) {
      return level;
    }
  }
  return null;
}

function inferProfileSeniority(profile: ProfileInput): SeniorityLevel | null {
  const fromHeadline = inferSeniorityFromText(profile.headline);
  if (fromHeadline) {
    return fromHeadline;
  }

  for (const exp of profile.experiences) {
    const fromRole = inferSeniorityFromText(exp.role);
    if (fromRole) {
      return fromRole;
    }
  }

  const maxYears = profile.skills.reduce<number>(
    (max, skill) =>
      typeof skill.years === "number" && skill.years > max ? skill.years : max,
    0
  );
  if (maxYears >= 5) return "senior";
  if (maxYears >= 2) return "mid";
  if (maxYears > 0) return "junior";

  return null;
}

function normalizeProfileLanguages(profile: ProfileInput): Set<string> {
  const langs = new Set<string>();
  for (const item of profile.languages) {
    const key = stripAccents(item.name.trim()).toLowerCase();
    const mapped = LANGUAGE_ALIASES[key];
    if (mapped) {
      langs.add(mapped);
    } else if (key) {
      langs.add(key);
    }
  }
  return langs;
}

/**
 * Deterministically computes compatibility between a candidate profile and a job.
 */
export function matchJobToProfile(
  profile: ProfileInput,
  job: MatchJobInput
): JobProfileMatchResult {
  const jobSkills = extractJobSkills(job);
  const jobSeniority = normalizeJobSeniority(job.seniority);
  const jobLanguage = resolveJobLanguage({
    title: job.title,
    descriptionText: job.descriptionText,
    sourceKey: job.source?.key ?? null,
  });

  if (isProfileEmpty(profile)) {
    const missingSkills = jobSkills.map((s) => s.label);
    return {
      score: null,
      isProfileEmpty: true,
      emptyProfileHint: EMPTY_PROFILE_HINT,
      matchedSkills: [],
      missingSkills,
      gaps: missingSkills.map((label) => ({ type: "skill", label })),
      seniority: {
        job: jobSeniority,
        profile: null,
        compatible: null,
      },
      language: {
        job: jobLanguage,
        compatible: null,
      },
      factors: [],
    };
  }

  const profileSkills = extractProfileSkillKeys(profile);
  const matchedSkills: string[] = [];
  const missingSkills: string[] = [];

  for (const skill of jobSkills) {
    if (profileSkills.has(skill.key)) {
      matchedSkills.push(skill.label);
    } else {
      missingSkills.push(skill.label);
    }
  }

  const gaps: MatchGap[] = missingSkills.map((label) => ({
    type: "skill",
    label,
  }));

  // Factor 1: Skills (60 pts)
  let skillsScore = 0;
  let skillsStatus: MatchFactorStatus = "unknown";
  let skillsExplanation = "";

  if (jobSkills.length === 0) {
    skillsScore = 30;
    skillsStatus = "unknown";
    skillsExplanation =
      "A vaga não especificou tecnologias ou stack para comparação direta.";
  } else {
    const ratio = matchedSkills.length / jobSkills.length;
    skillsScore = Math.round(ratio * 60);
    if (matchedSkills.length === jobSkills.length) {
      skillsStatus = "match";
      skillsExplanation = `${matchedSkills.length} de ${jobSkills.length} skills da vaga encontradas no perfil.`;
    } else if (matchedSkills.length > 0) {
      skillsStatus = "partial";
      skillsExplanation = `${matchedSkills.length} de ${jobSkills.length} skills da vaga encontradas no perfil.`;
    } else {
      skillsStatus = "mismatch";
      skillsExplanation = `Nenhuma das ${jobSkills.length} skills da vaga foi encontrada no perfil.`;
    }
  }

  // Factor 2: Seniority (25 pts)
  const profileSeniority = inferProfileSeniority(profile);
  let seniorityCompatible: boolean | null = null;
  let seniorityScore = 15;
  let seniorityStatus: MatchFactorStatus = "unknown";
  let seniorityExplanation =
    "Senioridade não informada na vaga ou no perfil.";

  if (jobSeniority !== "unknown" && profileSeniority && profileSeniority !== "unknown") {
    const jobRank = SENIORITY_RANK[jobSeniority];
    const profileRank = SENIORITY_RANK[profileSeniority];
    const diff = profileRank - jobRank;

    if (diff >= 0) {
      seniorityCompatible = true;
      seniorityScore = diff >= 2 ? 20 : 25;
      seniorityStatus = "match";
      seniorityExplanation = `Senioridade compatível (perfil ${profileSeniority}, vaga ${jobSeniority}).`;
    } else if (diff === -1) {
      seniorityCompatible = false;
      seniorityScore = 12;
      seniorityStatus = "partial";
      seniorityExplanation = `Vaga pede senioridade ${jobSeniority} e seu perfil indica ${profileSeniority}.`;
      gaps.push({
        type: "seniority",
        label: `Senioridade: vaga ${jobSeniority} (perfil ${profileSeniority})`,
      });
    } else {
      seniorityCompatible = false;
      seniorityScore = 0;
      seniorityStatus = "mismatch";
      seniorityExplanation = `Vaga pede senioridade ${jobSeniority} e seu perfil indica ${profileSeniority}.`;
      gaps.push({
        type: "seniority",
        label: `Senioridade: vaga ${jobSeniority} (perfil ${profileSeniority})`,
      });
    }
  }

  // Factor 3: Language (15 pts)
  const profileLanguages = normalizeProfileLanguages(profile);
  let languageCompatible: boolean | null = null;
  let languageScore = 10;
  let languageStatus: MatchFactorStatus = "unknown";
  let languageExplanation = "Idioma da vaga não determinado automaticamente.";

  if (jobLanguage !== "unknown") {
    const jobLangLabel = jobLanguage === "pt" ? "Português" : "Inglês";
    if (profileLanguages.has(jobLanguage)) {
      languageCompatible = true;
      languageScore = 15;
      languageStatus = "match";
      languageExplanation = `Idioma da vaga (${jobLangLabel}) presente no perfil.`;
    } else if (profileLanguages.size === 0) {
      languageCompatible = false;
      languageScore = 0;
      languageStatus = "mismatch";
      languageExplanation = `Vaga em ${jobLangLabel}; adicione idiomas ao seu perfil.`;
      gaps.push({
        type: "language",
        label: `Idioma: ${jobLangLabel}`,
      });
    } else {
      languageCompatible = false;
      languageScore = 0;
      languageStatus = "mismatch";
      languageExplanation = `Vaga em ${jobLangLabel}, não listado nos idiomas do perfil.`;
      gaps.push({
        type: "language",
        label: `Idioma: ${jobLangLabel}`,
      });
    }
  }

  const totalScore = Math.max(
    0,
    Math.min(100, Math.round(skillsScore + seniorityScore + languageScore))
  );

  return {
    score: totalScore,
    isProfileEmpty: false,
    emptyProfileHint: null,
    matchedSkills,
    missingSkills,
    gaps,
    seniority: {
      job: jobSeniority,
      profile: profileSeniority,
      compatible: seniorityCompatible,
    },
    language: {
      job: jobLanguage,
      compatible: languageCompatible,
    },
    factors: [
      {
        key: "skills",
        score: skillsScore,
        maxScore: 60,
        status: skillsStatus,
        explanation: skillsExplanation,
      },
      {
        key: "seniority",
        score: seniorityScore,
        maxScore: 25,
        status: seniorityStatus,
        explanation: seniorityExplanation,
      },
      {
        key: "language",
        score: languageScore,
        maxScore: 15,
        status: languageStatus,
        explanation: languageExplanation,
      },
    ],
  };
}
