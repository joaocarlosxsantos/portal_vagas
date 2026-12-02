import type {
  ApplicationStatus,
  ContractType,
  SalaryPeriod,
  SeniorityLevel,
  Tier1JobSourceKey,
  WorkMode,
} from "./contracts.ts";
import type { AdapterType } from "../adapters/contracts.ts";

export interface FixtureUser {
  readonly id: string;
  readonly name: string;
  readonly emailNormalized: string;
  readonly passwordHash: string;
}

export interface FixtureJobSource {
  readonly id: string;
  readonly key: Tier1JobSourceKey;
  readonly tenant: string;
  readonly scopeKey: string;
  readonly adapterType: AdapterType;
  readonly trustedHosts: readonly string[];
  readonly enabled: boolean;
  readonly ttlSeconds: number;
  readonly permissionStatus: "owner_approved";
  readonly budget: Record<string, unknown>;
}

export interface FixtureJob {
  readonly id: string;
  readonly primarySourceId: string;
  readonly externalId: string;
  readonly canonicalUrl: string;
  readonly title: string;
  readonly company: string | null;
  readonly descriptionText: string;
  readonly stackTags: readonly string[];
  readonly contractType: ContractType;
  readonly workMode: WorkMode;
  readonly seniority: SeniorityLevel;
  readonly country: string | null;
  readonly location: string | null;
  readonly eligibleCountries: readonly string[];
  readonly salaryMin: string | null;
  readonly salaryMax: string | null;
  readonly currency: string | null;
  readonly salaryPeriod: SalaryPeriod;
  readonly publishedAt: Date | null;
  readonly expiresAt: Date | null;
  readonly isActive: boolean;
  readonly contentHash: string;
}

export interface FixtureUserJobAction {
  readonly userId: string;
  readonly jobId: string;
  readonly savedAt: Date | null;
  readonly applyClickedAt: Date | null;
  readonly applicationStatus: ApplicationStatus;
  readonly notes: string | null;
}

export const FIXTURE_USERS: readonly [FixtureUser, FixtureUser] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    name: "Alice Dev Fixture",
    emailNormalized: "alice.dev@example.invalid",
    passwordHash: "scrypt$fixture$v1$0000000000000000$00000000000000000000000000000000",
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    name: "Bruno Dev Fixture",
    emailNormalized: "bruno.dev@example.invalid",
    passwordHash: "scrypt$fixture$v1$1111111111111111$11111111111111111111111111111111",
  },
];

const SOURCE_IDS: Record<Tier1JobSourceKey, string> = {
  gupy: "22222222-2222-4222-8222-222222222201",
  jobgether: "22222222-2222-4222-8222-222222222202",
  freehire: "22222222-2222-4222-8222-222222222203",
  "github-issues-br": "22222222-2222-4222-8222-222222222204",
  inhire: "22222222-2222-4222-8222-222222222205",
  remoteok: "22222222-2222-4222-8222-222222222206",
  himalayas: "22222222-2222-4222-8222-222222222207",
  jobicy: "22222222-2222-4222-8222-222222222208",
  greenhouse: "22222222-2222-4222-8222-222222222209",
  lever: "22222222-2222-4222-8222-222222222210",
  ashby: "22222222-2222-4222-8222-222222222211",
  geekhunter: "22222222-2222-4222-8222-222222222212",
  programathor: "22222222-2222-4222-8222-222222222213",
};

export const FIXTURE_JOB_SOURCES: readonly FixtureJobSource[] = [
  {
    id: SOURCE_IDS.gupy,
    key: "gupy",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["portal.api.gupy.io"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.jobgether,
    key: "jobgether",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["api.jobgether.com"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.freehire,
    key: "freehire",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["api.freehire.com.br"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS["github-issues-br"],
    key: "github-issues-br",
    tenant: "",
    scopeKey: "default",
    adapterType: "github_issues",
    trustedHosts: ["api.github.com"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: true },
  },
  {
    id: SOURCE_IDS.inhire,
    key: "inhire",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["api.inhire.app"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.remoteok,
    key: "remoteok",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["remoteok.com"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: {
      userCooldownSeconds: 60,
      attributionRequired: true,
      attributionName: "RemoteOK",
    },
  },
  {
    id: SOURCE_IDS.himalayas,
    key: "himalayas",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["himalayas.app"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.jobicy,
    key: "jobicy",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["jobicy.com"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: {
      userCooldownSeconds: 60,
      attributionRequired: true,
      attributionName: "Jobicy",
    },
  },
  {
    id: SOURCE_IDS.greenhouse,
    key: "greenhouse",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["boards-api.greenhouse.io"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.lever,
    key: "lever",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["api.lever.co"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.ashby,
    key: "ashby",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_json",
    trustedHosts: ["api.ashbyhq.com"],
    enabled: false,
    ttlSeconds: 7200,
    permissionStatus: "owner_approved",
    budget: { userCooldownSeconds: 60, attributionRequired: false },
  },
  {
    id: SOURCE_IDS.geekhunter,
    key: "geekhunter",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_html",
    trustedHosts: ["www.geekhunter.com.br"],
    enabled: false,
    ttlSeconds: 86400,
    permissionStatus: "owner_approved",
    budget: {
      userCooldownSeconds: 60,
      slowIngestOnly: true,
      detailFetchOnClick: false,
    },
  },
  {
    id: SOURCE_IDS.programathor,
    key: "programathor",
    tenant: "",
    scopeKey: "default",
    adapterType: "http_html",
    trustedHosts: ["programathor.com.br"],
    enabled: false,
    ttlSeconds: 86400,
    permissionStatus: "owner_approved",
    budget: {
      userCooldownSeconds: 60,
      slowIngestOnly: true,
      detailFetchOnClick: false,
    },
  },
];

export const FIXTURE_JOBS: readonly FixtureJob[] = [
  {
    id: "33333333-3333-4333-8333-333333333301",
    primarySourceId: SOURCE_IDS.gupy,
    externalId: "gupy-dotnet-01",
    canonicalUrl: "https://example.invalid/jobs/dotnet-csharp-pleno",
    title: "Desenvolvedor Back-end C# / .NET Pleno",
    company: "Fintech Horizonte Ltda",
    descriptionText:
      "Atuação em microsserviços antifraude com C#, .NET 8, PostgreSQL, mensageria e observabilidade.",
    stackTags: ["C#", ".NET", "PostgreSQL", "Docker"],
    contractType: "clt",
    workMode: "remote",
    seniority: "mid",
    country: "BR",
    location: "Brasil (Remoto)",
    eligibleCountries: ["BR"],
    salaryMin: "9500.00",
    salaryMax: "12500.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-11-30T14:00:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "a".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333302",
    primarySourceId: SOURCE_IDS.remoteok,
    externalId: "remoteok-ts-02",
    canonicalUrl: "https://example.invalid/jobs/typescript-backend-usd",
    title: "Senior TypeScript Backend Engineer",
    company: "Northwind Cloud",
    descriptionText:
      "Distributed APIs in Node.js, TypeScript, PostgreSQL and Redis for LATAM engineers.",
    stackTags: ["TypeScript", "Node.js", "PostgreSQL", "AWS"],
    contractType: "unknown",
    workMode: "remote",
    seniority: "senior",
    country: null,
    location: "LATAM",
    eligibleCountries: ["BR", "AR", "CO"],
    salaryMin: "72000.00",
    salaryMax: "96000.00",
    currency: "USD",
    salaryPeriod: "year",
    publishedAt: new Date("2026-11-29T18:30:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "b".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333303",
    primarySourceId: SOURCE_IDS.freehire,
    externalId: "freehire-react-03",
    canonicalUrl: "https://example.invalid/jobs/fullstack-nextjs-pj",
    title: "Pessoa Desenvolvedora Fullstack Next.js (PJ)",
    company: "Estúdio Litoral",
    descriptionText:
      "Desenvolvimento de interfaces acessíveis em React, Next.js e Drizzle ORM.",
    stackTags: ["React", "Next.js", "TypeScript", "Drizzle"],
    contractType: "pj",
    workMode: "hybrid",
    seniority: "junior",
    country: "BR",
    location: "Belo Horizonte, MG",
    eligibleCountries: ["BR"],
    salaryMin: "5500.00",
    salaryMax: "7000.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-11-28T10:00:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "c".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333304",
    primarySourceId: SOURCE_IDS["github-issues-br"],
    externalId: "gh-issue-04",
    canonicalUrl: "https://example.invalid/jobs/estagio-java-spring",
    title: "Estágio em Desenvolvimento Back-end Java",
    company: "Cooperativa Dados BR",
    descriptionText:
      "Acompanhamento de APIs REST em Java, SQL e testes automatizados.",
    stackTags: ["Java", "SQL", "Git"],
    contractType: "other",
    workMode: "onsite",
    seniority: "intern",
    country: "BR",
    location: "São Paulo, SP",
    eligibleCountries: ["BR"],
    salaryMin: "2200.00",
    salaryMax: "2400.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: null,
    expiresAt: null,
    isActive: true,
    contentHash: "d".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333305",
    primarySourceId: SOURCE_IDS.jobicy,
    externalId: "jobicy-freela-05",
    canonicalUrl: "https://example.invalid/jobs/freelance-python-etl",
    title: "Freelance Python Data Pipeline Consultant",
    company: null,
    descriptionText:
      "Short-term contract building ETL jobs with Python and Postgres.",
    stackTags: ["Python", "PostgreSQL", "ETL"],
    contractType: "freelance",
    workMode: "remote",
    seniority: "unknown",
    country: null,
    location: "Global",
    eligibleCountries: [],
    salaryMin: "45.00",
    salaryMax: "65.00",
    currency: "USD",
    salaryPeriod: "hour",
    publishedAt: new Date("2026-11-27T08:15:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "e".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333306",
    primarySourceId: SOURCE_IDS.inhire,
    externalId: "inhire-go-06",
    canonicalUrl: "https://example.invalid/jobs/go-platform-lead",
    title: "Tech Lead Go / Kubernetes",
    company: "Infra Sul",
    descriptionText:
      "Liderança técnica de plataforma em Go, Kubernetes e Terraform.",
    stackTags: ["Go", "Kubernetes", "Docker"],
    contractType: "clt",
    workMode: "remote",
    seniority: "lead",
    country: "BR",
    location: "Brasil",
    eligibleCountries: ["BR"],
    salaryMin: null,
    salaryMax: null,
    currency: null,
    salaryPeriod: "unknown",
    publishedAt: new Date("2026-11-26T16:45:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "f".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333307",
    primarySourceId: SOURCE_IDS.jobgether,
    externalId: "jobgether-unknown-07",
    canonicalUrl: "https://example.invalid/jobs/node-api-unknown",
    title: "Desenvolvedor Node.js APIs",
    company: "Plataforma Central",
    descriptionText:
      "Manutenção de integrações REST e filas assíncronas em Node.js.",
    stackTags: ["Node.js", "REST", "PostgreSQL"],
    contractType: "unknown",
    workMode: "unknown",
    seniority: "unknown",
    country: null,
    location: null,
    eligibleCountries: [],
    salaryMin: null,
    salaryMax: null,
    currency: null,
    salaryPeriod: "unknown",
    publishedAt: null,
    expiresAt: null,
    isActive: true,
    contentHash: "0".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333308",
    primarySourceId: SOURCE_IDS.himalayas,
    externalId: "himalayas-trainee-08",
    canonicalUrl: "https://example.invalid/jobs/trainee-frontend-react",
    title: "Programa Trainee Engenharia Front-end",
    company: "Sistemas Serra",
    descriptionText:
      "Trilha de formação em HTML, CSS acessível, TypeScript e React.",
    stackTags: ["TypeScript", "React", "CSS"],
    contractType: "clt",
    workMode: "hybrid",
    seniority: "trainee",
    country: "BR",
    location: "Curitiba, PR",
    eligibleCountries: ["BR"],
    salaryMin: "3800.00",
    salaryMax: "4200.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-11-25T12:00:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "1".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333309",
    primarySourceId: SOURCE_IDS.greenhouse,
    externalId: "gh-ash-09",
    canonicalUrl: "https://example.invalid/jobs/dotnet-core-legacy-closed",
    title: "Engenheiro de Software .NET Core (Vaga Encerrada)",
    company: "Pagamentos Cerrado",
    descriptionText:
      "Vaga encerrada mantida no catálogo para preservar histórico de candidaturas.",
    stackTags: ["C#", ".NET", "SQL Server"],
    contractType: "clt",
    workMode: "remote",
    seniority: "mid",
    country: "BR",
    location: "Brasil",
    eligibleCountries: ["BR"],
    salaryMin: "11000.00",
    salaryMax: "13000.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-10-15T10:00:00.000Z"),
    expiresAt: new Date("2026-11-15T23:59:59.000Z"),
    isActive: false,
    contentHash: "2".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333310",
    primarySourceId: SOURCE_IDS.lever,
    externalId: "lever-sec-10",
    canonicalUrl: "https://example.invalid/jobs/appsec-engineer-remote",
    title: "Application Security Engineer",
    company: "Escudo Digital",
    descriptionText:
      "Revisão de autenticação, RLS em PostgreSQL e hardening de APIs.",
    stackTags: ["Security", "PostgreSQL", "Node.js"],
    contractType: "pj",
    workMode: "remote",
    seniority: "senior",
    country: "BR",
    location: "Remoto",
    eligibleCountries: ["BR", "US"],
    salaryMin: "16000.00",
    salaryMax: "20000.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-11-24T09:00:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "3".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333311",
    primarySourceId: SOURCE_IDS.ashby,
    externalId: "ashby-qa-11",
    canonicalUrl: "https://example.invalid/jobs/qa-automation-playwright",
    title: "QA Automation Engineer (Playwright + Vitest)",
    company: "Qualidade Contínua",
    descriptionText:
      "Automação de testes end-to-end com Playwright, Vitest e CI Linux.",
    stackTags: ["Playwright", "Vitest", "TypeScript"],
    contractType: "clt",
    workMode: "remote",
    seniority: "mid",
    country: "BR",
    location: "Brasil",
    eligibleCountries: ["BR"],
    salaryMin: "8500.00",
    salaryMax: "10500.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-11-23T15:20:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "4".repeat(64),
  },
  {
    id: "33333333-3333-4333-8333-333333333312",
    primarySourceId: SOURCE_IDS.programathor,
    externalId: "programathor-php-12",
    canonicalUrl: "https://example.invalid/jobs/dev-backend-junior-bh",
    title: "Desenvolvedor Back-end Júnior",
    company: "Comércio Minas",
    descriptionText:
      "Desenvolvimento de serviços web, bancos relacionais e filas.",
    stackTags: ["Docker", "PostgreSQL", "Linux"],
    contractType: "clt",
    workMode: "onsite",
    seniority: "junior",
    country: "BR",
    location: "Belo Horizonte, MG",
    eligibleCountries: ["BR"],
    salaryMin: "4000.00",
    salaryMax: "4800.00",
    currency: "BRL",
    salaryPeriod: "month",
    publishedAt: new Date("2026-11-22T11:10:00.000Z"),
    expiresAt: null,
    isActive: true,
    contentHash: "5".repeat(64),
  },
];

export const FIXTURE_USER_JOB_ACTIONS: readonly FixtureUserJobAction[] = [
  {
    userId: FIXTURE_USERS[0].id,
    jobId: FIXTURE_JOBS[0].id,
    savedAt: new Date("2026-12-01T10:00:00.000Z"),
    applyClickedAt: new Date("2026-12-01T10:05:00.000Z"),
    applicationStatus: "applied",
    notes: "Candidatura registrada para vaga .NET C#.",
  },
  {
    userId: FIXTURE_USERS[0].id,
    jobId: FIXTURE_JOBS[8].id, // Vaga encerrada referenciada por ação
    savedAt: new Date("2026-11-10T12:00:00.000Z"),
    applyClickedAt: null,
    applicationStatus: "archived",
    notes: "Vaga encerrada após triagem.",
  },
  {
    userId: FIXTURE_USERS[1].id,
    jobId: FIXTURE_JOBS[1].id,
    savedAt: new Date("2026-12-01T11:00:00.000Z"),
    applyClickedAt: new Date("2026-12-01T11:15:00.000Z"),
    applicationStatus: "interview",
    notes: "Entrevista técnica agendada.",
  },
];
