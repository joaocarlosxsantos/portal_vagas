import { z } from "zod";
import type { DatabaseTargetIdentity } from "./contracts.ts";
import { ConfigError, ValidationError } from "../lib/errors.ts";

export interface DatabaseTargetEntry extends DatabaseTargetIdentity {
  endpointId?: string;
}

export type DatabaseTargetKind = "dev" | "test" | "preview";

const targetEntrySchema = z.object({
  host: z
    .string()
    .min(1)
    .transform((value) => normalizeHost(value)),
  port: z.number().int().min(1).max(65535),
  database: z.string().min(1),
  username: z.string().min(1),
  endpointId: z.string().min(1).optional(),
});

const targetListSchema = z.array(targetEntrySchema).min(1);

function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, "");
}

function extractNeonEndpointId(host: string): string | null {
  const match = /^(ep-[a-z0-9-]+?)(?:-pooler)?\.[a-z0-9.-]+\.neon\.tech$/i.exec(
    normalizeHost(host)
  );
  return match ? match[1].toLowerCase() : null;
}

export function isPooledHost(host: string): boolean {
  return /-pooler\./i.test(normalizeHost(host));
}

export function parseDatabaseIdentity(
  connectionString: string,
  envVarName = "DATABASE_URL"
): DatabaseTargetIdentity {
  const trimmed = connectionString.trim();
  if (!trimmed) {
    throw new ConfigError(
      [envVarName],
      `Variável de conexão ${envVarName} está vazia.`
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ValidationError(
      `Formato de URL inválido em ${envVarName} (valor omitido por segurança).`
    );
  }

  if (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:") {
    throw new ValidationError(
      `Esquema inválido em ${envVarName}: esperado postgres:// ou postgresql://.`
    );
  }

  const host = normalizeHost(parsed.hostname);
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  const username = decodeURIComponent(parsed.username);
  const port = parsed.port ? Number.parseInt(parsed.port, 10) : 5432;

  if (!host || !database || !username || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ValidationError(
      `Identidade incompleta em ${envVarName}: host, porta, banco e usuário são obrigatórios.`
    );
  }

  return { host, port, database, username };
}

export function parseTargetAllowlist(
  rawJson: string | undefined,
  envVarName: string
): DatabaseTargetEntry[] {
  if (!rawJson || rawJson.trim().length === 0) {
    throw new ConfigError(
      [envVarName],
      `Allowlist obrigatória ${envVarName} não configurada.`
    );
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    throw new ConfigError(
      [envVarName],
      `Allowlist ${envVarName} contém JSON inválido.`
    );
  }

  const result = targetListSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new ConfigError(
      [envVarName],
      `Allowlist ${envVarName} deve ser um array JSON não vazio de alvos válidos.`
    );
  }

  return result.data;
}

function identitiesEqual(
  a: DatabaseTargetIdentity,
  b: DatabaseTargetIdentity
): boolean {
  return (
    normalizeHost(a.host) === normalizeHost(b.host) &&
    a.port === b.port &&
    a.database === b.database &&
    a.username === b.username
  );
}

function matchesProductionTarget(
  candidate: DatabaseTargetIdentity,
  productionTargets: readonly DatabaseTargetEntry[]
): boolean {
  const candidateHost = normalizeHost(candidate.host);
  const candidateEndpoint = extractNeonEndpointId(candidateHost);

  return productionTargets.some((prod) => {
    const prodHost = normalizeHost(prod.host);
    if (prodHost === candidateHost && prod.database === candidate.database) {
      return true;
    }

    const prodEndpoint = prod.endpointId?.toLowerCase() ?? extractNeonEndpointId(prodHost);
    if (
      prodEndpoint &&
      candidateEndpoint &&
      prodEndpoint === candidateEndpoint &&
      prod.database === candidate.database
    ) {
      return true;
    }

    return identitiesEqual(candidate, prod);
  });
}

function isProductionRuntimeEnv(source: NodeJS.ProcessEnv): boolean {
  return (
    source.APP_ENV === "production" ||
    source.VERCEL_ENV === "production" ||
    source.DB_MIGRATION_TARGET === "production"
  );
}

export function assertAllowedTarget(
  connectionString: string,
  options: {
    envVarName: string;
    allowlistVarName: string;
    source?: NodeJS.ProcessEnv;
    requireDirect?: boolean;
  }
): DatabaseTargetIdentity {
  const source = options.source ?? process.env;
  const identity = parseDatabaseIdentity(connectionString, options.envVarName);

  if (options.requireDirect && isPooledHost(identity.host)) {
    throw new ValidationError(
      `Operação em ${options.envVarName} exige conexão direta (endpoint pooler recusado).`
    );
  }

  const productionTargets = parseTargetAllowlist(
    source.DB_PRODUCTION_TARGETS,
    "DB_PRODUCTION_TARGETS"
  );
  if (matchesProductionTarget(identity, productionTargets)) {
    throw new ValidationError(
      `Destino ${options.envVarName} recusado: corresponde a um alvo de produção protegido.`
    );
  }

  const allowedTargets = parseTargetAllowlist(
    source[options.allowlistVarName],
    options.allowlistVarName
  );
  const allowed = allowedTargets.some((entry) => identitiesEqual(identity, entry));
  if (!allowed) {
    throw new ValidationError(
      `Destino ${options.envVarName} não está autorizado em ${options.allowlistVarName}.`
    );
  }

  return identity;
}

export function assertSafeTestTarget(
  source: NodeJS.ProcessEnv = process.env,
  envVarName: "TEST_DATABASE_URL" | "TEST_SYNC_DATABASE_URL" | "TEST_DATABASE_MIGRATION_URL" = "TEST_DATABASE_URL"
): { url: string; identity: DatabaseTargetIdentity } {
  if (isProductionRuntimeEnv(source)) {
    throw new ValidationError(
      "Execução de teste recusada em ambiente de produção."
    );
  }

  const testUrl = source[envVarName];
  if (!testUrl || testUrl.trim().length === 0) {
    throw new ConfigError(
      [envVarName],
      `Variável obrigatória ${envVarName} ausente (fallback para DATABASE_URL é proibido).`
    );
  }

  const identity = assertAllowedTarget(testUrl, {
    envVarName,
    allowlistVarName: "DB_ALLOWED_TEST_TARGETS",
    source,
    requireDirect: envVarName === "TEST_DATABASE_MIGRATION_URL",
  });

  if (source.DATABASE_URL && source.DATABASE_URL.trim().length > 0) {
    const devIdentity = parseDatabaseIdentity(source.DATABASE_URL, "DATABASE_URL");
    const devEndpoint = extractNeonEndpointId(devIdentity.host);
    const testEndpoint = extractNeonEndpointId(identity.host);
    const sameServer =
      normalizeHost(devIdentity.host) === normalizeHost(identity.host) ||
      (devEndpoint !== null && devEndpoint === testEndpoint);

    if (sameServer && devIdentity.database === identity.database && devIdentity.port === identity.port) {
      throw new ValidationError(
        `${envVarName} deve apontar para banco exclusivo de teste, distinto de DATABASE_URL.`
      );
    }
  }

  return { url: testUrl, identity };
}

export function assertSafeMigrationTarget(
  source: NodeJS.ProcessEnv = process.env
): { target: DatabaseTargetKind; url: string; identity: DatabaseTargetIdentity } {
  if (isProductionRuntimeEnv(source)) {
    throw new ValidationError(
      "Comando de migração local/dev recusado em ambiente de produção."
    );
  }

  const rawTarget = source.DB_MIGRATION_TARGET;
  if (rawTarget !== "dev" && rawTarget !== "test" && rawTarget !== "preview") {
    throw new ConfigError(
      ["DB_MIGRATION_TARGET"],
      "DB_MIGRATION_TARGET deve ser explicitamente 'dev', 'test' ou 'preview'."
    );
  }

  const envVarName =
    rawTarget === "test" ? "TEST_DATABASE_MIGRATION_URL" : "DATABASE_MIGRATION_URL";
  const allowlistVarName =
    rawTarget === "test" ? "DB_ALLOWED_TEST_TARGETS" : "DB_ALLOWED_DEV_TARGETS";

  const url = source[envVarName];
  if (!url || url.trim().length === 0) {
    throw new ConfigError(
      [envVarName],
      `URL direta de migração ${envVarName} não configurada.`
    );
  }

  const identity = assertAllowedTarget(url, {
    envVarName,
    allowlistVarName,
    source,
    requireDirect: true,
  });

  return { target: rawTarget, url, identity };
}

export function assertSafeSeedTarget(
  source: NodeJS.ProcessEnv = process.env
): {
  target: "dev" | "test";
  url: string;
  appUrl: string;
  identity: DatabaseTargetIdentity;
} {
  if (isProductionRuntimeEnv(source)) {
    throw new ValidationError(
      "Seed sintético é estritamente proibido em produção."
    );
  }

  const rawTarget = source.DB_SEED_TARGET ?? (source.APP_ENV === "test" ? "test" : "dev");
  if (rawTarget !== "dev" && rawTarget !== "test") {
    throw new ConfigError(
      ["DB_SEED_TARGET"],
      "DB_SEED_TARGET deve ser 'dev' ou 'test'."
    );
  }

  const envVarName =
    rawTarget === "test" ? "TEST_DATABASE_MIGRATION_URL" : "DATABASE_MIGRATION_URL";
  const appEnvVarName = rawTarget === "test" ? "TEST_DATABASE_URL" : "DATABASE_URL";
  const allowlistVarName =
    rawTarget === "test" ? "DB_ALLOWED_TEST_TARGETS" : "DB_ALLOWED_DEV_TARGETS";

  const url = source[envVarName];
  if (!url || url.trim().length === 0) {
    throw new ConfigError(
      [envVarName],
      `Conexão ${envVarName} não configurada para seed.`
    );
  }

  const appUrl = source[appEnvVarName];
  if (!appUrl || appUrl.trim().length === 0) {
    throw new ConfigError(
      [appEnvVarName],
      `Conexão ${appEnvVarName} não configurada para seed de ações RLS.`
    );
  }

  const identity = assertAllowedTarget(url, {
    envVarName,
    allowlistVarName,
    source,
    requireDirect: true,
  });

  assertAllowedTarget(appUrl, {
    envVarName: appEnvVarName,
    allowlistVarName,
    source,
  });

  return { target: rawTarget, url, appUrl, identity };
}

export function assertSafeRuntimeTarget(
  connectionString: string,
  role: "app" | "sync",
  source: NodeJS.ProcessEnv = process.env
): DatabaseTargetIdentity {
  const envVarName = role === "sync" ? "SYNC_DATABASE_URL" : "DATABASE_URL";
  if (source.APP_ENV === "production" || source.VERCEL_ENV === "production") {
    return parseDatabaseIdentity(connectionString, envVarName);
  }

  const allowlistVarName =
    source.APP_ENV === "test" ? "DB_ALLOWED_TEST_TARGETS" : "DB_ALLOWED_DEV_TARGETS";

  return assertAllowedTarget(connectionString, {
    envVarName,
    allowlistVarName,
    source,
  });
}
