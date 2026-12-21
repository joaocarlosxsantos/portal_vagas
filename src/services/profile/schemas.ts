import { z } from "zod";

export const MAX_PROFILE_PAYLOAD_BYTES = 100 * 1024; // 100 KB

export const PROFILE_LIMITS = {
  headlineMax: 160,
  summaryMax: 4000,
  locationMax: 120,
  urlMax: 300,
  skillsMaxItems: 80,
  skillNameMax: 60,
  skillYearsMax: 60,
  languagesMaxItems: 20,
  languageNameMax: 60,
  languageLevelMax: 40,
  experiencesMaxItems: 30,
  companyMax: 120,
  roleMax: 120,
  dateLabelMax: 32,
  experienceDescriptionMax: 2500,
  experienceBulletsMaxItems: 15,
  experienceBulletMax: 400,
  educationMaxItems: 20,
  institutionMax: 140,
  degreeMax: 120,
  fieldMax: 120,
  projectsMaxItems: 25,
  projectNameMax: 120,
  projectDescriptionMax: 1500,
  projectHighlightsMaxItems: 10,
  projectHighlightMax: 300,
  certificationsMaxItems: 30,
  certificationNameMax: 140,
  certificationIssuerMax: 120,
  certificationYearMax: 16,
} as const;

export function isStrictHttpsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > PROFILE_LIMITS.urlMax) {
    return false;
  }
  if (/\s/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const httpsUrlSchema = z
  .string()
  .trim()
  .max(PROFILE_LIMITS.urlMax)
  .refine(isStrictHttpsUrl, {
    message: "URL deve usar protocolo https:// válido.",
  });

const optionalHttpsUrlSchema = z.preprocess(
  (value) => {
    if (value === null || value === undefined) {
      return undefined;
    }
    if (typeof value === "string" && value.trim() === "") {
      return undefined;
    }
    return value;
  },
  httpsUrlSchema.optional()
);

export const profileLinksSchema = z
  .object({
    linkedin: optionalHttpsUrlSchema,
    github: optionalHttpsUrlSchema,
    website: optionalHttpsUrlSchema,
  })
  .strict();

export const profileSkillSchema = z
  .object({
    name: z.string().trim().min(1).max(PROFILE_LIMITS.skillNameMax),
    years: z.preprocess(
      (value) => (value === "" || value === undefined ? null : value),
      z.number().finite().min(0).max(PROFILE_LIMITS.skillYearsMax).nullable()
    ),
  })
  .strict();

export const profileLanguageSchema = z
  .object({
    name: z.string().trim().min(1).max(PROFILE_LIMITS.languageNameMax),
    level: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.languageLevelMax)
      .optional()
      .default(""),
  })
  .strict();

export const profileExperienceSchema = z
  .object({
    company: z.string().trim().min(1).max(PROFILE_LIMITS.companyMax),
    role: z.string().trim().min(1).max(PROFILE_LIMITS.roleMax),
    startDate: z.string().trim().min(1).max(PROFILE_LIMITS.dateLabelMax),
    endDate: z.preprocess(
      (value) => {
        if (value === undefined || value === null) {
          return null;
        }
        if (typeof value === "string" && value.trim() === "") {
          return null;
        }
        return value;
      },
      z.string().trim().max(PROFILE_LIMITS.dateLabelMax).nullable()
    ),
    current: z.boolean().optional().default(false),
    description: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.experienceDescriptionMax)
      .optional()
      .default(""),
    bullets: z
      .array(z.string().trim().min(1).max(PROFILE_LIMITS.experienceBulletMax))
      .max(PROFILE_LIMITS.experienceBulletsMaxItems)
      .optional()
      .default([]),
  })
  .strict();

export const profileEducationSchema = z
  .object({
    institution: z.string().trim().min(1).max(PROFILE_LIMITS.institutionMax),
    degree: z.string().trim().min(1).max(PROFILE_LIMITS.degreeMax),
    field: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.fieldMax)
      .optional()
      .default(""),
    startDate: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.dateLabelMax)
      .optional()
      .default(""),
    endDate: z.preprocess(
      (value) => {
        if (value === undefined || value === null) {
          return null;
        }
        if (typeof value === "string" && value.trim() === "") {
          return null;
        }
        return value;
      },
      z.string().trim().max(PROFILE_LIMITS.dateLabelMax).nullable()
    ),
  })
  .strict();

export const profileProjectSchema = z
  .object({
    name: z.string().trim().min(1).max(PROFILE_LIMITS.projectNameMax),
    url: optionalHttpsUrlSchema,
    description: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.projectDescriptionMax)
      .optional()
      .default(""),
    highlights: z
      .array(z.string().trim().min(1).max(PROFILE_LIMITS.projectHighlightMax))
      .max(PROFILE_LIMITS.projectHighlightsMaxItems)
      .optional()
      .default([]),
  })
  .strict();

export const profileCertificationSchema = z
  .object({
    name: z.string().trim().min(1).max(PROFILE_LIMITS.certificationNameMax),
    issuer: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.certificationIssuerMax)
      .optional()
      .default(""),
    year: z
      .string()
      .trim()
      .max(PROFILE_LIMITS.certificationYearMax)
      .optional()
      .default(""),
  })
  .strict();

export const profileInputSchema = z
  .object({
    headline: z.string().trim().max(PROFILE_LIMITS.headlineMax).default(""),
    summary: z.string().trim().max(PROFILE_LIMITS.summaryMax).default(""),
    location: z.string().trim().max(PROFILE_LIMITS.locationMax).default(""),
    links: profileLinksSchema.default({}),
    skills: z
      .array(profileSkillSchema)
      .max(PROFILE_LIMITS.skillsMaxItems)
      .default([]),
    languages: z
      .array(profileLanguageSchema)
      .max(PROFILE_LIMITS.languagesMaxItems)
      .default([]),
    experiences: z
      .array(profileExperienceSchema)
      .max(PROFILE_LIMITS.experiencesMaxItems)
      .default([]),
    education: z
      .array(profileEducationSchema)
      .max(PROFILE_LIMITS.educationMaxItems)
      .default([]),
    projects: z
      .array(profileProjectSchema)
      .max(PROFILE_LIMITS.projectsMaxItems)
      .default([]),
    certifications: z
      .array(profileCertificationSchema)
      .max(PROFILE_LIMITS.certificationsMaxItems)
      .default([]),
  })
  .strict()
  .superRefine((val, ctx) => {
    const byteLength = new TextEncoder().encode(JSON.stringify(val)).byteLength;
    if (byteLength > MAX_PROFILE_PAYLOAD_BYTES) {
      ctx.addIssue({
        code: "custom",
        message: "O perfil excede o limite total de 100 KB.",
        path: [],
      });
    }
  });

export type ProfileLinks = z.infer<typeof profileLinksSchema>;
export type ProfileSkill = z.infer<typeof profileSkillSchema>;
export type ProfileLanguage = z.infer<typeof profileLanguageSchema>;
export type ProfileExperience = z.infer<typeof profileExperienceSchema>;
export type ProfileEducation = z.infer<typeof profileEducationSchema>;
export type ProfileProject = z.infer<typeof profileProjectSchema>;
export type ProfileCertification = z.infer<typeof profileCertificationSchema>;
export type ProfileInput = z.infer<typeof profileInputSchema>;

export interface ProfileDto extends ProfileInput {
  updatedAt: string | null;
}

export const EMPTY_PROFILE: ProfileInput = {
  headline: "",
  summary: "",
  location: "",
  links: {},
  skills: [],
  languages: [],
  experiences: [],
  education: [],
  projects: [],
  certifications: [],
};
