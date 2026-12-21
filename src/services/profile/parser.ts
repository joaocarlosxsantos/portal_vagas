import {
  EMPTY_PROFILE,
  MAX_PROFILE_PAYLOAD_BYTES,
  PROFILE_LIMITS,
  isStrictHttpsUrl,
  type ProfileCertification,
  type ProfileEducation,
  type ProfileExperience,
  type ProfileInput,
  type ProfileLanguage,
  type ProfileLinks,
  type ProfileProject,
  type ProfileSkill,
} from "./schemas.ts";

type SectionKey =
  | "header"
  | "summary"
  | "skills"
  | "languages"
  | "experiences"
  | "education"
  | "projects"
  | "certifications";

const SECTION_HEADINGS: Array<{ key: SectionKey; pattern: RegExp }> = [
  {
    key: "summary",
    pattern:
      /^(?:resumo|sobre(?:\s+mim)?|perfil|summary|about(?:\s+me)?|profile)$/i,
  },
  {
    key: "skills",
    pattern:
      /^(?:skills|habilidades|compet[eê]ncias|tecnologias|stack|tech\s+stack|conhecimentos)$/i,
  },
  {
    key: "languages",
    pattern: /^(?:idiomas|l[ií]nguas|languages)$/i,
  },
  {
    key: "experiences",
    pattern:
      /^(?:experi[eê]ncias?(?:\s+profissional|\s+profissionais)?|work\s+experience|experiences?)$/i,
  },
  {
    key: "education",
    pattern:
      /^(?:forma[cç][aã]o(?:\s+acad[eê]mica)?|educa[cç][aã]o|education|academic)$/i,
  },
  {
    key: "projects",
    pattern: /^(?:projetos|projects)$/i,
  },
  {
    key: "certifications",
    pattern: /^(?:certifica[cç][oõ]es|certificados|certifications?)$/i,
  },
];

function clip(value: string, maxLen: number): string {
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen).trim() : trimmed;
}

function stripBulletPrefix(line: string): string {
  return line.replace(/^\s*(?:[-*•+]|\d+[.)])\s+/, "").trim();
}

function isBulletLine(line: string): boolean {
  return /^\s*(?:[-*•+]|\d+[.)])\s+/.test(line);
}

function detectHeading(line: string): SectionKey | null {
  const trimmed = line.trim();
  if (!trimmed) {
    return null;
  }

  const mdHeading = trimmed.match(/^#{1,3}\s+(.+?)\s*#*$/);
  const boldHeading = trimmed.match(/^\*\*(.+?)\*\*:?$/);
  const colonHeading = trimmed.match(/^([A-Za-zÀ-ÿ\s]{2,40}):$/);

  const candidate = (
    mdHeading?.[1] ??
    boldHeading?.[1] ??
    colonHeading?.[1] ??
    ""
  )
    .replace(/:$/, "")
    .trim();

  if (!candidate) {
    return null;
  }

  for (const entry of SECTION_HEADINGS) {
    if (entry.pattern.test(candidate)) {
      return entry.key;
    }
  }
  return null;
}

function assignLinkFromLine(line: string, links: ProfileLinks): boolean {
  const match = line.match(/https?:\/\/[^\s)>\]"']+/i);
  if (!match) {
    return false;
  }
  const url = match[0];
  if (!isStrictHttpsUrl(url)) {
    return true; // Recognize as URL line and discard insecure URL
  }
  const lower = url.toLowerCase();
  if (lower.includes("linkedin.com")) {
    if (!links.linkedin) {
      links.linkedin = clip(url, PROFILE_LIMITS.urlMax);
    }
  } else if (lower.includes("github.com")) {
    if (!links.github) {
      links.github = clip(url, PROFILE_LIMITS.urlMax);
    }
  } else if (!links.website) {
    links.website = clip(url, PROFILE_LIMITS.urlMax);
  }
  return true;
}

function parseHeaderLines(lines: string[]): {
  headline: string;
  location: string;
  links: ProfileLinks;
} {
  let headline = "";
  let location = "";
  const links: ProfileLinks = {};

  for (const raw of lines) {
    const cleaned = raw.replace(/^#{1,3}\s+/, "").trim();
    if (!cleaned) {
      continue;
    }
    if (assignLinkFromLine(cleaned, links)) {
      continue;
    }
    if (/^(?:javascript|data|vbscript):/i.test(cleaned)) {
      continue;
    }
    if (!headline) {
      headline = clip(cleaned, PROFILE_LIMITS.headlineMax);
      continue;
    }
    if (!location && cleaned.length <= PROFILE_LIMITS.locationMax) {
      location = clip(cleaned, PROFILE_LIMITS.locationMax);
    }
  }

  return { headline, location, links };
}

function parseSkillsLines(lines: string[]): ProfileSkill[] {
  const skills: ProfileSkill[] = [];
  const seen = new Set<string>();

  for (const raw of lines) {
    const cleaned = stripBulletPrefix(raw);
    if (!cleaned) {
      continue;
    }
    // If line has multiple comma/semicolon/pipe-separated items without year annotations per item
    const parts = cleaned.split(/[,;|]/).map((p) => p.trim()).filter(Boolean);
    for (const part of parts) {
      if (skills.length >= PROFILE_LIMITS.skillsMaxItems) {
        return skills;
      }
      const yearsMatch = part.match(
        /^(.+?)\s*(?:\((\d{1,2})\s*(?:anos?|years?|yrs?)\)|[-–:]\s*(\d{1,2})\s*(?:anos?|years?|yrs?))$/i
      );
      const rawName = yearsMatch ? yearsMatch[1] ?? "" : part;
      const rawYears = yearsMatch ? yearsMatch[2] ?? yearsMatch[3] : undefined;
      const name = clip(rawName, PROFILE_LIMITS.skillNameMax);
      if (!name) {
        continue;
      }
      const key = name.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);

      let years: number | null = null;
      if (rawYears !== undefined) {
        const parsed = Number.parseInt(rawYears, 10);
        if (
          Number.isFinite(parsed) &&
          parsed >= 0 &&
          parsed <= PROFILE_LIMITS.skillYearsMax
        ) {
          years = parsed;
        }
      }
      skills.push({ name, years });
    }
  }

  return skills;
}

function parseLanguagesLines(lines: string[]): ProfileLanguage[] {
  const languages: ProfileLanguage[] = [];
  for (const raw of lines) {
    if (languages.length >= PROFILE_LIMITS.languagesMaxItems) {
      break;
    }
    const cleaned = stripBulletPrefix(raw);
    if (!cleaned) {
      continue;
    }
    const match = cleaned.match(/^(.+?)\s*(?:[-–:]\s*(.+)|\(([^)]+)\))$/);
    const name = clip(
      match ? match[1] ?? cleaned : cleaned,
      PROFILE_LIMITS.languageNameMax
    );
    const level = clip(
      match ? match[2] ?? match[3] ?? "" : "",
      PROFILE_LIMITS.languageLevelMax
    );
    if (name) {
      languages.push({ name, level });
    }
  }
  return languages;
}

function parseDateRangeSuffix(text: string): {
  titlePart: string;
  startDate: string;
  endDate: string | null;
  current: boolean;
} {
  const match = text.match(
    /^(.+?)\s*\(([^()]+?)\s*[-–]\s*([^()]+?)\)\s*$/
  );
  if (!match) {
    return {
      titlePart: text.trim(),
      startDate: "Atual",
      endDate: null,
      current: false,
    };
  }
  const startDate = clip(match[2] ?? "Atual", PROFILE_LIMITS.dateLabelMax);
  const rawEnd = (match[3] ?? "").trim();
  const isCurrent = /^(?:atual|presente|present|current|now|hoje)$/i.test(
    rawEnd
  );
  return {
    titlePart: (match[1] ?? "").trim(),
    startDate: startDate || "Atual",
    endDate: isCurrent ? null : clip(rawEnd, PROFILE_LIMITS.dateLabelMax) || null,
    current: isCurrent,
  };
}

function parseExperiencesLines(lines: string[]): ProfileExperience[] {
  const experiences: ProfileExperience[] = [];
  let currentExp: ProfileExperience | null = null;

  const flush = () => {
    if (
      currentExp &&
      experiences.length < PROFILE_LIMITS.experiencesMaxItems
    ) {
      currentExp.description = clip(
        currentExp.description,
        PROFILE_LIMITS.experienceDescriptionMax
      );
      experiences.push(currentExp);
    }
    currentExp = null;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }

    const subheadingMatch = trimmed.match(/^###+\s+(.+)$/);
    if (subheadingMatch) {
      flush();
      const { titlePart, startDate, endDate, current } = parseDateRangeSuffix(
        subheadingMatch[1] ?? ""
      );
      const splitMatch = titlePart.match(/^(.+?)\s*(?:@|\||[-–])\s*(.+)$/);
      const role = clip(
        splitMatch ? splitMatch[1] ?? titlePart : titlePart,
        PROFILE_LIMITS.roleMax
      );
      const company = clip(
        splitMatch ? splitMatch[2] ?? "Empresa" : "Empresa",
        PROFILE_LIMITS.companyMax
      );
      if (role) {
        currentExp = {
          company: company || "Empresa",
          role,
          startDate,
          endDate,
          current,
          description: "",
          bullets: [],
        };
      }
      continue;
    }

    if (currentExp) {
      if (isBulletLine(trimmed)) {
        if (
          currentExp.bullets.length < PROFILE_LIMITS.experienceBulletsMaxItems
        ) {
          const bullet = clip(
            stripBulletPrefix(trimmed),
            PROFILE_LIMITS.experienceBulletMax
          );
          if (bullet) {
            currentExp.bullets.push(bullet);
          }
        }
      } else {
        currentExp.description = currentExp.description
          ? `${currentExp.description}\n${trimmed}`
          : trimmed;
      }
    } else if (isBulletLine(trimmed)) {
      const cleaned = stripBulletPrefix(trimmed);
      const { titlePart, startDate, endDate, current } =
        parseDateRangeSuffix(cleaned);
      const splitMatch = titlePart.match(/^(.+?)\s*(?:@|\||[-–])\s*(.+)$/);
      const role = clip(
        splitMatch ? splitMatch[1] ?? titlePart : titlePart,
        PROFILE_LIMITS.roleMax
      );
      const company = clip(
        splitMatch ? splitMatch[2] ?? "Empresa" : "Empresa",
        PROFILE_LIMITS.companyMax
      );
      if (role && experiences.length < PROFILE_LIMITS.experiencesMaxItems) {
        experiences.push({
          company: company || "Empresa",
          role,
          startDate,
          endDate,
          current,
          description: "",
          bullets: [],
        });
      }
    }
  }

  flush();
  return experiences;
}

function parseEducationLines(lines: string[]): ProfileEducation[] {
  const education: ProfileEducation[] = [];
  for (const raw of lines) {
    if (education.length >= PROFILE_LIMITS.educationMaxItems) {
      break;
    }
    const cleaned = stripBulletPrefix(raw.replace(/^###+\s+/, ""));
    if (!cleaned) {
      continue;
    }
    const { titlePart, startDate, endDate } = parseDateRangeSuffix(cleaned);
    const splitMatch = titlePart.match(/^(.+?)\s*(?:[-–|@])\s*(.+)$/);
    const degree = clip(
      splitMatch ? splitMatch[1] ?? titlePart : titlePart,
      PROFILE_LIMITS.degreeMax
    );
    const institution = clip(
      splitMatch ? splitMatch[2] ?? "Instituição" : "Instituição",
      PROFILE_LIMITS.institutionMax
    );
    if (degree) {
      education.push({
        institution: institution || "Instituição",
        degree,
        field: "",
        startDate: startDate === "Atual" ? "" : startDate,
        endDate,
      });
    }
  }
  return education;
}

function parseProjectsLines(lines: string[]): ProfileProject[] {
  const projects: ProfileProject[] = [];
  let currentProj: ProfileProject | null = null;

  const flush = () => {
    if (currentProj && projects.length < PROFILE_LIMITS.projectsMaxItems) {
      currentProj.description = clip(
        currentProj.description,
        PROFILE_LIMITS.projectDescriptionMax
      );
      projects.push(currentProj);
    }
    currentProj = null;
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const subheadingMatch = trimmed.match(/^###+\s+(.+)$/);
    if (subheadingMatch) {
      flush();
      const rawTitle = subheadingMatch[1] ?? "";
      const urlMatch = rawTitle.match(/\((https?:\/\/[^)\s]+)\)/i);
      const namePart = urlMatch
        ? rawTitle.replace(urlMatch[0], "").trim()
        : rawTitle.trim();
      const candidateUrl = urlMatch?.[1];
      const url =
        candidateUrl && isStrictHttpsUrl(candidateUrl)
          ? clip(candidateUrl, PROFILE_LIMITS.urlMax)
          : undefined;

      const name = clip(namePart, PROFILE_LIMITS.projectNameMax);
      if (name) {
        currentProj = {
          name,
          ...(url ? { url } : {}),
          description: "",
          highlights: [],
        };
      }
      continue;
    }

    if (currentProj) {
      if (isBulletLine(trimmed)) {
        if (
          (currentProj.highlights?.length ?? 0) <
          PROFILE_LIMITS.projectHighlightsMaxItems
        ) {
          const item = clip(
            stripBulletPrefix(trimmed),
            PROFILE_LIMITS.projectHighlightMax
          );
          if (item) {
            currentProj.highlights = [...(currentProj.highlights ?? []), item];
          }
        }
      } else {
        currentProj.description = currentProj.description
          ? `${currentProj.description}\n${trimmed}`
          : trimmed;
      }
    } else if (isBulletLine(trimmed)) {
      const cleaned = stripBulletPrefix(trimmed);
      const name = clip(cleaned, PROFILE_LIMITS.projectNameMax);
      if (name && projects.length < PROFILE_LIMITS.projectsMaxItems) {
        projects.push({
          name,
          description: "",
          highlights: [],
        });
      }
    }
  }

  flush();
  return projects;
}

function parseCertificationsLines(lines: string[]): ProfileCertification[] {
  const certs: ProfileCertification[] = [];
  for (const raw of lines) {
    if (certs.length >= PROFILE_LIMITS.certificationsMaxItems) {
      break;
    }
    const cleaned = stripBulletPrefix(raw.replace(/^###+\s+/, ""));
    if (!cleaned) {
      continue;
    }
    const yearMatch = cleaned.match(/^(.+?)\s*\((\d{4})\)\s*$/);
    const body = (yearMatch ? yearMatch[1] ?? "" : cleaned).trim();
    const year = clip(yearMatch?.[2] ?? "", PROFILE_LIMITS.certificationYearMax);
    const splitMatch = body.match(/^(.+?)\s*[-–|]\s*(.+)$/);
    const name = clip(
      splitMatch ? splitMatch[1] ?? body : body,
      PROFILE_LIMITS.certificationNameMax
    );
    const issuer = clip(
      splitMatch ? splitMatch[2] ?? "" : "",
      PROFILE_LIMITS.certificationIssuerMax
    );
    if (name) {
      certs.push({ name, issuer, year });
    }
  }
  return certs;
}

export function parseProfileText(rawText: string): ProfileInput {
  if (!rawText || rawText.trim().length === 0) {
    return { ...EMPTY_PROFILE };
  }

  const boundedText = rawText.slice(0, MAX_PROFILE_PAYLOAD_BYTES);
  const lines = boundedText.split(/\r?\n/);

  const buckets: Record<SectionKey, string[]> = {
    header: [],
    summary: [],
    skills: [],
    languages: [],
    experiences: [],
    education: [],
    projects: [],
    certifications: [],
  };

  let activeSection: SectionKey = "header";
  for (const line of lines) {
    const detected = detectHeading(line);
    if (detected) {
      activeSection = detected;
      continue;
    }
    buckets[activeSection].push(line);
  }

  const header = parseHeaderLines(buckets.header);

  return {
    headline: header.headline,
    location: header.location,
    links: header.links,
    summary: clip(
      buckets.summary.join("\n").replace(/\n{3,}/g, "\n\n"),
      PROFILE_LIMITS.summaryMax
    ),
    skills: parseSkillsLines(buckets.skills),
    languages: parseLanguagesLines(buckets.languages),
    experiences: parseExperiencesLines(buckets.experiences),
    education: parseEducationLines(buckets.education),
    projects: parseProjectsLines(buckets.projects),
    certifications: parseCertificationsLines(buckets.certifications),
  };
}
