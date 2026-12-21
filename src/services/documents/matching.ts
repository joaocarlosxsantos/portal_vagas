import type { ProfileSkill } from "@/services/profile/schemas";

export interface DocumentJobContext {
  id?: string;
  title: string;
  company?: string | null;
  descriptionText?: string;
  stackTags?: string[];
  workMode?: string;
  location?: string | null;
}

export interface MatchedSkillsResult {
  matchedSkills: ProfileSkill[];
  otherSkills: ProfileSkill[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsSkillToken(haystackLower: string, skillName: string): boolean {
  const needle = skillName.trim().toLowerCase();
  if (!needle) {
    return false;
  }
  // Use non-alphanumeric boundaries so tokens like C#, .NET, C++, Go match accurately.
  const pattern = new RegExp(
    `(?:^|[^a-z0-9])${escapeRegExp(needle)}(?:$|[^a-z0-9])`,
    "i"
  );
  return pattern.test(haystackLower);
}

export function matchProfileSkillsToJob(
  skills: readonly ProfileSkill[],
  job?: DocumentJobContext | null
): MatchedSkillsResult {
  if (!job || skills.length === 0) {
    return { matchedSkills: [], otherSkills: [...skills] };
  }

  const normalizedTags = new Set(
    (job.stackTags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean)
  );
  const jobText = `${job.title ?? ""}\n${job.descriptionText ?? ""}`.toLowerCase();

  const matchedSkills: ProfileSkill[] = [];
  const otherSkills: ProfileSkill[] = [];

  for (const skill of skills) {
    const normalizedName = skill.name.trim().toLowerCase();
    if (!normalizedName) {
      continue;
    }
    const inTags = normalizedTags.has(normalizedName);
    const inText = containsSkillToken(jobText, normalizedName);
    if (inTags || inText) {
      matchedSkills.push(skill);
    } else {
      otherSkills.push(skill);
    }
  }

  return { matchedSkills, otherSkills };
}

export function truncateTitle(raw: string, maxLen: number = 180): string {
  const trimmed = raw.trim();
  if (trimmed.length <= maxLen) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLen - 1).trimEnd()}…`;
}
