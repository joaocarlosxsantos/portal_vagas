export type DetectedJobLanguage = "pt" | "en" | "unknown";

export const SOURCE_DEFAULT_LANGUAGE: Record<string, "pt" | "en"> = {
  remoteok: "en",
  jobicy: "en",
  himalayas: "en",
  jobgether: "en",
  freehire: "en",
  gupy: "pt",
  programathor: "pt",
  "github-issues-br": "pt",
};

const PT_STOPWORDS = new Set([
  "de",
  "para",
  "com",
  "voce",
  "voces",
  "vaga",
  "vagas",
  "experiencia",
  "conhecimento",
  "conhecimentos",
  "nao",
  "sao",
  "em",
  "na",
  "no",
  "nas",
  "nos",
  "da",
  "do",
  "das",
  "dos",
  "uma",
  "um",
  "que",
  "por",
  "como",
  "mais",
  "seus",
  "suas",
  "nosso",
  "nossa",
  "empresa",
  "trabalho",
  "desenvolvedor",
  "desenvolvedora",
  "engenheiro",
  "engenheira",
  "pleno",
  "estagio",
  "remoto",
  "hibrido",
  "presencial",
  "candidatura",
  "requisitos",
  "beneficios",
  "sobre",
  "atuar",
  "equipe",
]);

const EN_STOPWORDS = new Set([
  "the",
  "and",
  "with",
  "you",
  "your",
  "experience",
  "our",
  "will",
  "for",
  "are",
  "this",
  "that",
  "from",
  "have",
  "has",
  "who",
  "about",
  "work",
  "working",
  "team",
  "company",
  "role",
  "position",
  "job",
  "engineer",
  "developer",
  "software",
  "looking",
  "skills",
  "requirements",
  "benefits",
  "remote",
  "hybrid",
  "onsite",
  "join",
  "build",
  "must",
  "should",
]);

function normalizeTokens(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
  return normalized.match(/[a-z]+/g) ?? [];
}

/**
 * Detects whether a job title/snippet is predominantly Portuguese ("pt"),
 * English ("en"), or indeterminate ("unknown") using stopword frequency.
 */
export function detectJobLanguage(text: string): DetectedJobLanguage {
  const trimmed = text.trim();
  if (!trimmed) {
    return "unknown";
  }

  const tokens = normalizeTokens(trimmed);
  if (tokens.length < 2) {
    return "unknown";
  }

  let ptScore = 0;
  let enScore = 0;

  for (const token of tokens) {
    if (PT_STOPWORDS.has(token)) {
      ptScore += 1;
    }
    if (EN_STOPWORDS.has(token)) {
      enScore += 1;
    }
  }

  const maxScore = Math.max(ptScore, enScore);
  if (maxScore < 2) {
    return "unknown";
  }

  if (ptScore > 0 && enScore > 0) {
    const minScore = Math.min(ptScore, enScore);
    if (maxScore - minScore <= 1 || maxScore / minScore < 1.5) {
      return "unknown";
    }
  }

  return ptScore > enScore ? "pt" : "en";
}

export function resolveJobLanguage(params: {
  title: string;
  descriptionText?: string | null;
  sourceKey?: string | null;
}): DetectedJobLanguage {
  const combined = [params.title, params.descriptionText?.slice(0, 400)]
    .filter(Boolean)
    .join(" ");
  const detected = detectJobLanguage(combined);
  if (detected !== "unknown") {
    return detected;
  }
  if (params.sourceKey && params.sourceKey in SOURCE_DEFAULT_LANGUAGE) {
    return SOURCE_DEFAULT_LANGUAGE[params.sourceKey];
  }
  return "unknown";
}
