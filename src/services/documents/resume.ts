import type { ProfileInput, ProfileSkill } from "@/services/profile/schemas";
import {
  matchProfileSkillsToJob,
  truncateTitle,
  type DocumentJobContext,
} from "@/services/documents/matching";

export type DocumentLocale = "pt-BR" | "en";

export interface GenerateResumeInput {
  profile: ProfileInput;
  userName: string;
  job?: DocumentJobContext | null;
  locale?: DocumentLocale;
}

export interface GeneratedDocumentOutput {
  title: string;
  content: string;
  matchedSkills: string[];
}

function formatSkillItem(
  skill: ProfileSkill,
  locale: DocumentLocale,
  highlight: boolean
): string {
  const name = highlight ? `**${skill.name}**` : skill.name;
  if (skill.years !== null && skill.years !== undefined) {
    const unit =
      locale === "en"
        ? skill.years === 1
          ? "yr"
          : "yrs"
        : skill.years === 1
          ? "ano"
          : "anos";
    return `${name} (${skill.years} ${unit})`;
  }
  return name;
}

export function generateResumeMarkdown({
  profile,
  userName,
  job,
  locale = "pt-BR",
}: GenerateResumeInput): GeneratedDocumentOutput {
  const isEn = locale === "en";
  const displayName =
    userName.trim() || (isEn ? "Candidate" : "Candidato");

  const rawTitle = job
    ? isEn
      ? `Resume — ${job.title}${job.company ? ` (${job.company})` : ""}`
      : `Currículo — ${job.title}${job.company ? ` (${job.company})` : ""}`
    : isEn
      ? `Resume — ${displayName}`
      : `Currículo — ${displayName}`;
  const title = truncateTitle(rawTitle);

  const lines: string[] = [`# ${displayName}`];

  const metaParts: string[] = [];
  if (profile.headline.trim()) {
    metaParts.push(profile.headline.trim());
  }
  if (profile.location.trim()) {
    metaParts.push(profile.location.trim());
  }
  if (metaParts.length > 0) {
    lines.push("", metaParts.join(" · "));
  }

  const linkParts: string[] = [];
  if (profile.links.linkedin) {
    linkParts.push(`[LinkedIn](${profile.links.linkedin})`);
  }
  if (profile.links.github) {
    linkParts.push(`[GitHub](${profile.links.github})`);
  }
  if (profile.links.website) {
    linkParts.push(`[Website](${profile.links.website})`);
  }
  if (linkParts.length > 0) {
    lines.push("", linkParts.join(" · "));
  }

  if (job) {
    lines.push(
      "",
      isEn
        ? `> Target role: **${job.title}**${job.company ? ` at **${job.company}**` : ""}`
        : `> Vaga alvo: **${job.title}**${job.company ? ` em **${job.company}**` : ""}`
    );
  }

  if (profile.summary.trim()) {
    lines.push("", isEn ? "## Summary" : "## Resumo", "", profile.summary.trim());
  }

  const { matchedSkills, otherSkills } = matchProfileSkillsToJob(
    profile.skills,
    job
  );

  if (matchedSkills.length > 0) {
    lines.push(
      "",
      isEn ? "## Matching Skills for This Role" : "## Skills em destaque para a vaga",
      "",
      matchedSkills.map((s) => formatSkillItem(s, locale, true)).join(" · ")
    );
  }

  if (otherSkills.length > 0) {
    lines.push(
      "",
      matchedSkills.length > 0
        ? isEn
          ? "## Additional Skills"
          : "## Outras skills"
        : "## Skills",
      "",
      otherSkills.map((s) => formatSkillItem(s, locale, false)).join(" · ")
    );
  }

  if (profile.experiences.length > 0) {
    lines.push("", isEn ? "## Experience" : "## Experiência");
    for (const exp of profile.experiences) {
      const endLabel = exp.current
        ? isEn
          ? "Present"
          : "Atual"
        : exp.endDate?.trim() || (isEn ? "Present" : "Atual");
      lines.push(
        "",
        `### ${exp.role.trim()} — ${exp.company.trim()}`,
        `*${exp.startDate.trim()} – ${endLabel}*`
      );
      if (exp.description.trim()) {
        lines.push("", exp.description.trim());
      }
      if (exp.bullets.length > 0) {
        lines.push("");
        for (const bullet of exp.bullets) {
          lines.push(`- ${bullet.trim()}`);
        }
      }
    }
  }

  if (profile.projects.length > 0) {
    lines.push("", isEn ? "## Projects" : "## Projetos");
    for (const proj of profile.projects) {
      const heading = proj.url
        ? `### [${proj.name.trim()}](${proj.url})`
        : `### ${proj.name.trim()}`;
      lines.push("", heading);
      if (proj.description.trim()) {
        lines.push("", proj.description.trim());
      }
      if (proj.highlights.length > 0) {
        lines.push("");
        for (const h of proj.highlights) {
          lines.push(`- ${h.trim()}`);
        }
      }
    }
  }

  if (profile.education.length > 0) {
    lines.push("", isEn ? "## Education" : "## Formação");
    for (const edu of profile.education) {
      const fieldSuffix = edu.field.trim() ? ` (${edu.field.trim()})` : "";
      const period =
        edu.startDate.trim() || edu.endDate?.trim()
          ? ` — ${[edu.startDate.trim(), edu.endDate?.trim()].filter(Boolean).join(" – ")}`
          : "";
      lines.push(
        `- **${edu.degree.trim()}${fieldSuffix}** — ${edu.institution.trim()}${period}`
      );
    }
  }

  if (profile.certifications.length > 0) {
    lines.push("", isEn ? "## Certifications" : "## Certificações");
    for (const cert of profile.certifications) {
      const extras = [cert.issuer.trim(), cert.year.trim()]
        .filter(Boolean)
        .join(" · ");
      lines.push(
        extras
          ? `- **${cert.name.trim()}** (${extras})`
          : `- **${cert.name.trim()}**`
      );
    }
  }

  if (profile.languages.length > 0) {
    lines.push("", isEn ? "## Languages" : "## Idiomas");
    for (const lang of profile.languages) {
      lines.push(
        lang.level.trim()
          ? `- ${lang.name.trim()} — ${lang.level.trim()}`
          : `- ${lang.name.trim()}`
      );
    }
  }

  return {
    title,
    content: lines.join("\n"),
    matchedSkills: matchedSkills.map((s) => s.name),
  };
}
