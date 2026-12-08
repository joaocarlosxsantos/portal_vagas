import { normalizeStackTag } from "@/services/jobs/schemas";

export const TECHNOLOGY_TAG_VALUES = `angular ansible apache apachekafka aspnet aspnetcore aws azure bash c csharp css cypress dart datadog db2 deno django dotnet dynamodb elasticsearch elixir erlang express fastapi flask flutter gcp git github gitlab go golang grafana graphql groovy grpc hadoop haskell html java javascript jenkins jest kafka kotlin kubernetes laravel linux lua mongodb mysql nestjs nextjs nginx nodejs nuget objectivec ocaml oracle pandas php playwright postgresql powershell prisma python pytorch rabbitmq rails react redis ruby rust scala scikit-learn spring sqlite sql sqlserver swift terraform typescript vue`.split(" ");

const TECHNOLOGY_TAGS = new Set(
  TECHNOLOGY_TAG_VALUES
);

const DISPLAY_LABELS: Record<string, string> = {
  aspnet: "ASP.NET",
  aspnetcore: "ASP.NET Core",
  aws: "AWS",
  azure: "Azure",
  c: "C",
  csharp: "C#",
  css: "CSS",
  db2: "DB2",
  dotnet: ".NET",
  gcp: "GCP",
  git: "Git",
  grpc: "gRPC",
  html: "HTML",
  java: "Java",
  javascript: "JavaScript",
  kubernetes: "Kubernetes",
  mysql: "MySQL",
  nextjs: "Next.js",
  nodejs: "Node.js",
  objectivec: "Objective-C",
  php: "PHP",
  postgresql: "PostgreSQL",
  powershell: "PowerShell",
  python: "Python",
  react: "React",
  redis: "Redis",
  ruby: "Ruby",
  rust: "Rust",
  sql: "SQL",
  sqlserver: "SQL Server",
  swift: "Swift",
  typescript: "TypeScript",
  vue: "Vue",
};

export const TECHNOLOGY_ALIASES: Readonly<Record<string, string>> = {
  "asp.net": "aspnet",
  "asp.net core": "aspnetcore",
  "aspnet core": "aspnetcore",
  "c-sharp": "csharp",
  "go lang": "go",
  "node.js": "nodejs",
  "next.js": "nextjs",
  "objective-c": "objectivec",
  "postgres": "postgresql",
  "react.js": "react",
  "reactjs": "react",
  "spring boot": "spring",
  "sql server": "sqlserver",
};

const STACK_MENTION_PATTERNS: ReadonlyArray<[string, RegExp]> = [
  ["csharp", /(?:^|[^a-z0-9])c\s*#(?:$|[^a-z0-9])/i],
  ["dotnet", /(?:^|[^a-z0-9])\.\s*net(?:$|[^a-z0-9])/i],
  ["c", /(?:^|[^a-z0-9])c(?!\s*(?:#|\+\+))(?:$|[^a-z0-9])/i],
  ["react", /(?:^|[^a-z0-9])react(?:\.js|js)?(?:$|[^a-z0-9])/i],
  ["nodejs", /(?:^|[^a-z0-9])node(?:\.js|js)?(?:$|[^a-z0-9])/i],
  ["nextjs", /(?:^|[^a-z0-9])next(?:\.js|js)?(?:$|[^a-z0-9])/i],
  ["postgresql", /(?:^|[^a-z0-9])postgres(?:ql)?(?:$|[^a-z0-9])/i],
  ["golang", /(?:^|[^a-z0-9])golang(?:$|[^a-z0-9])/i],
  ["go", /(?:^|[^a-z0-9])Go(?!\s+to\b)(?:$|[^a-z0-9])/],
];

export interface StackFacet {
  value: string;
  label: string;
  count: number;
}

export function buildStackFacetsFromCounts(
  rows: readonly { value: string; count: string | number }[],
  limit = 200
): StackFacet[] {
  return rows
    .map(({ value, count }) => ({
      value,
      label: technologyTagLabel(value),
      count: typeof count === "number" ? count : Number(count),
    }))
    .filter((facet) => Number.isSafeInteger(facet.count) && facet.count > 0)
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "pt-BR"))
    .slice(0, limit);
}

export function canonicalizeTechnologyTag(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 64 || /[\u0000-\u001f]/.test(value)) return null;

  let canonical: string;
  try {
    canonical = TECHNOLOGY_ALIASES[value.toLowerCase()] ?? normalizeStackTag(value);
  } catch {
    return null;
  }
  return TECHNOLOGY_TAGS.has(canonical) ? canonical : null;
}

/**
 * Canonicaliza tags históricas de stack preservando tags desconhecidas ou não tecnológicas
 * e deduplicando colisões após canonicalização, sem apagar informação.
 */
export function normalizeHistoricalStackTags(
  tags: readonly string[] | null | undefined
): string[] {
  if (!Array.isArray(tags) || tags.length === 0) {
    return [];
  }

  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    const resolved = canonicalizeTechnologyTag(trimmed) ?? trimmed;
    if (!seen.has(resolved)) {
      seen.add(resolved);
      result.push(resolved);
    }
  }
  return result;
}

export function technologyTagLabel(value: string): string {
  return DISPLAY_LABELS[value] ?? value.replace(/(^|[-_.])([a-z0-9])/g, (_m, sep: string, ch: string) =>
    `${sep ? (sep === "-" ? "-" : sep === "_" ? "_" : ".") : ""}${ch.toUpperCase()}`
  );
}

export function extractTechnologyTags(
  explicitTags: readonly string[] | null | undefined,
  title: string,
  description: string
): string[] {
  const text = `${title}\n${description.slice(0, 30000)}`;
  const tags = new Set<string>();
  for (const raw of explicitTags ?? []) {
    const value = canonicalizeTechnologyTag(raw);
    if (value) tags.add(value);
  }

  for (const tag of TECHNOLOGY_TAGS) {
    const pattern = STACK_MENTION_PATTERNS.find(([value]) => value === tag)?.[1]
      ?? new RegExp(`(?:^|[^a-z0-9])${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`, "i");
    if (pattern.test(text)) {
      const canonical = canonicalizeTechnologyTag(tag);
      if (canonical) tags.add(canonical);
    }
  }
  return [...tags].sort();
}

export function buildStackFacets(
  rows: readonly { job_id: string; tag: string }[],
  limit = 200
): StackFacet[] {
  const jobsByTag = new Map<string, Set<string>>();
  for (const row of rows) {
    const value = canonicalizeTechnologyTag(row.tag);
    if (!value) continue;
    const jobs = jobsByTag.get(value) ?? new Set<string>();
    jobs.add(row.job_id);
    jobsByTag.set(value, jobs);
  }

  return buildStackFacetsFromCounts(Array.from(jobsByTag, ([value, jobs]) => ({
    value,
    count: jobs.size,
  })), limit);
}
