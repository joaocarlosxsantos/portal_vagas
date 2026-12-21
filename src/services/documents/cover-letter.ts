import type { ProfileInput } from "@/services/profile/schemas";
import {
  matchProfileSkillsToJob,
  truncateTitle,
  type DocumentJobContext,
} from "@/services/documents/matching";
import type {
  DocumentLocale,
  GeneratedDocumentOutput,
} from "@/services/documents/resume";

export interface GenerateCoverLetterInput {
  profile: ProfileInput;
  userName: string;
  job?: DocumentJobContext | null;
  locale?: DocumentLocale;
}

export function generateCoverLetterMarkdown({
  profile,
  userName,
  job,
  locale = "pt-BR",
}: GenerateCoverLetterInput): GeneratedDocumentOutput {
  const isEn = locale === "en";
  const displayName =
    userName.trim() || (isEn ? "Candidate" : "Candidato");

  const rawTitle = job
    ? isEn
      ? `Cover Letter — ${job.title}${job.company ? ` (${job.company})` : ""}`
      : `Carta de apresentação — ${job.title}${job.company ? ` (${job.company})` : ""}`
    : isEn
      ? `Cover Letter — ${displayName}`
      : `Carta de apresentação — ${displayName}`;
  const title = truncateTitle(rawTitle);

  const { matchedSkills } = matchProfileSkillsToJob(profile.skills, job);
  const lines: string[] = [`# ${title}`];

  const greeting = job?.company
    ? isEn
      ? `Dear ${job.company.trim()} team,`
      : `Olá, equipe da ${job.company.trim()},`
    : isEn
      ? "Dear Hiring Team,"
      : "Prezados,";
  lines.push("", greeting);

  if (job) {
    const roleIntro = isEn
      ? `I am writing to express my interest in the **${job.title}** position${job.company ? ` at **${job.company}**` : ""}${profile.headline.trim() ? ` as a ${profile.headline.trim()}` : ""}.`
      : `Escrevo para manifestar meu interesse na vaga de **${job.title}**${job.company ? ` na **${job.company}**` : ""}${profile.headline.trim() ? `, atuando como ${profile.headline.trim()}` : ""}.`;
    lines.push("", roleIntro);
  } else if (profile.headline.trim()) {
    lines.push(
      "",
      isEn
        ? `I am a ${profile.headline.trim()} seeking new engineering challenges.`
        : `Atuo como ${profile.headline.trim()} e busco novos desafios na área.`
    );
  }

  if (profile.summary.trim()) {
    lines.push("", profile.summary.trim());
  }

  if (matchedSkills.length > 0) {
    const skillList = matchedSkills.map((s) => `**${s.name}**`).join(", ");
    lines.push(
      "",
      isEn
        ? `From my profile, the following skills directly align with this role: ${skillList}.`
        : `No meu perfil, as seguintes competências se conectam diretamente com esta oportunidade: ${skillList}.`
    );
  } else if (profile.skills.length > 0) {
    const skillList = profile.skills
      .slice(0, 8)
      .map((s) => s.name)
      .join(", ");
    lines.push(
      "",
      isEn
        ? `My core technical skills include: ${skillList}.`
        : `Entre minhas principais competências técnicas estão: ${skillList}.`
    );
  }

  if (profile.experiences.length > 0) {
    const latest = profile.experiences[0];
    if (latest) {
      const endLabel = latest.current
        ? isEn
          ? "Present"
          : "o momento"
        : latest.endDate?.trim() || (isEn ? "Present" : "o momento");
      const expSentence = isEn
        ? `Most recently, I worked as **${latest.role.trim()}** at **${latest.company.trim()}** (${latest.startDate.trim()} – ${endLabel}).`
        : `Em minha experiência mais recente, atuei como **${latest.role.trim()}** na **${latest.company.trim()}** (${latest.startDate.trim()} – ${endLabel}).`;
      lines.push("", expSentence);

      if (latest.description.trim()) {
        lines.push("", latest.description.trim());
      } else if (latest.bullets.length > 0) {
        lines.push("");
        for (const bullet of latest.bullets.slice(0, 3)) {
          lines.push(`- ${bullet.trim()}`);
        }
      }
    }
  } else if (profile.projects.length > 0) {
    const topProject = profile.projects[0];
    if (topProject) {
      lines.push(
        "",
        isEn
          ? `Relevant project from my profile: **${topProject.name.trim()}**${topProject.description.trim() ? ` — ${topProject.description.trim()}` : ""}.`
          : `Projeto relevante do meu perfil: **${topProject.name.trim()}**${topProject.description.trim() ? ` — ${topProject.description.trim()}` : ""}.`
      );
    }
  }

  lines.push(
    "",
    isEn
      ? "Thank you for your time and consideration."
      : "Agradeço pela atenção e fico à disposição para conversar sobre como posso contribuir.",
    "",
    isEn ? "Sincerely," : "Atenciosamente,",
    `**${displayName}**`
  );

  const contactParts: string[] = [];
  if (profile.location.trim()) {
    contactParts.push(profile.location.trim());
  }
  if (profile.links.linkedin) {
    contactParts.push(profile.links.linkedin);
  }
  if (profile.links.github) {
    contactParts.push(profile.links.github);
  }
  if (profile.links.website) {
    contactParts.push(profile.links.website);
  }
  if (contactParts.length > 0) {
    lines.push(contactParts.join(" · "));
  }

  return {
    title,
    content: lines.join("\n"),
    matchedSkills: matchedSkills.map((s) => s.name),
  };
}
