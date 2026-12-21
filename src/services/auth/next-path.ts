export const ALLOWED_NEXT_PATHS = [
  "/vagas",
  "/candidaturas",
  "/integracao",
  "/perfil",
  "/documentos",
] as const;
export type AllowedNextPath = (typeof ALLOWED_NEXT_PATHS)[number];
export const DEFAULT_NEXT_PATH: AllowedNextPath = "/vagas";

const ALLOWED_SET = new Set<string>(ALLOWED_NEXT_PATHS);
const CONTROL_CHAR_REGEX = /[\u0000-\u001f\u007f]/;

export function parseStrictNextPath(raw: unknown): AllowedNextPath | null {
  if (typeof raw !== "string") {
    return null;
  }

  if (
    CONTROL_CHAR_REGEX.test(raw) ||
    raw.includes("%") ||
    raw.includes("\\") ||
    raw.includes("//") ||
    raw.includes("?") ||
    raw.includes("#")
  ) {
    return null;
  }

  if (ALLOWED_SET.has(raw)) {
    return raw as AllowedNextPath;
  }

  return null;
}

export function sanitizeNextPath(raw: unknown): AllowedNextPath {
  return parseStrictNextPath(raw) ?? DEFAULT_NEXT_PATH;
}

export function resolveNextPathFromQuery(rawQuery: string): AllowedNextPath {
  const query = rawQuery.startsWith("?") ? rawQuery.slice(1) : rawQuery;
  if (!query) {
    return DEFAULT_NEXT_PATH;
  }

  const matchedValues: string[] = [];
  for (const segment of query.split("&")) {
    if (!segment) {
      continue;
    }
    const eqIndex = segment.indexOf("=");
    const rawKey = eqIndex >= 0 ? segment.slice(0, eqIndex) : segment;
    let decodedKey: string;
    try {
      decodedKey = decodeURIComponent(rawKey);
    } catch {
      return DEFAULT_NEXT_PATH;
    }

    if (rawKey === "next" || decodedKey === "next") {
      const rawValue = eqIndex >= 0 ? segment.slice(eqIndex + 1) : "";
      matchedValues.push(rawValue);
    }
  }

  // Rejeita parâmetro duplicado voltando para o padrão seguro.
  if (matchedValues.length !== 1) {
    return DEFAULT_NEXT_PATH;
  }

  return sanitizeNextPath(matchedValues[0]);
}
