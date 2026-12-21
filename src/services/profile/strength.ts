import type { ProfileInput } from "./schemas.ts";

export type ProfileStrengthLevel = "empty" | "weak" | "fair" | "strong";

export interface ProfileStrengthResult {
  score: number;
  level: ProfileStrengthLevel;
  checks: {
    summary: boolean;
    skills: boolean;
    experience: boolean;
  };
}

export function computeProfileStrength(
  profile: Pick<ProfileInput, "summary" | "skills" | "experiences"> &
    Partial<ProfileInput>
): ProfileStrengthResult {
  const hasSummary = profile.summary.trim().length >= 10;
  const hasSkills = profile.skills.length >= 1;
  const hasExperience = profile.experiences.length >= 1;

  const score =
    (hasSummary ? 34 : 0) + (hasSkills ? 33 : 0) + (hasExperience ? 33 : 0);

  let level: ProfileStrengthLevel = "empty";
  if (score >= 100) {
    level = "strong";
  } else if (score >= 66) {
    level = "fair";
  } else if (score > 0) {
    level = "weak";
  }

  return {
    score,
    level,
    checks: {
      summary: hasSummary,
      skills: hasSkills,
      experience: hasExperience,
    },
  };
}
