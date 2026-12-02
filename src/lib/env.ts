import { z } from "zod";
import { ConfigError } from "./errors.ts";

const appOriginSchema = z
  .url()
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        (parsed.protocol === "http:" || parsed.protocol === "https:") &&
        parsed.origin === value &&
        parsed.username === "" &&
        parsed.password === ""
      );
    } catch {
      return false;
    }
  }, "APP_ORIGIN deve ser uma origem HTTP/HTTPS exata, sem path, query ou barra final");

const appEnvSchema = z.object({
  APP_ENV: z.enum(["local", "preview", "production", "test"]).default("local"),
  APP_ORIGIN: appOriginSchema.default("http://localhost:3000"),
  SIGNUP_MODE: z.literal("open").default("open"),
  SYNC_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  DB_DRIVER: z.literal("postgres").default("postgres"),
});

const postgresUrlSchema = z
  .url()
  .refine(
    (value) =>
      value.startsWith("postgres://") || value.startsWith("postgresql://"),
    "URL de banco deve usar esquema postgres:// ou postgresql://"
  );

const databaseEnvSchema = z.object({
  DATABASE_URL: postgresUrlSchema,
  DATABASE_MIGRATION_URL: postgresUrlSchema.optional(),
  DATABASE_URL_UNPOOLED: postgresUrlSchema.optional(),
  SYNC_DATABASE_URL: postgresUrlSchema.optional(),
  TEST_DATABASE_URL: postgresUrlSchema.optional(),
  TEST_SYNC_DATABASE_URL: postgresUrlSchema.optional(),
  TEST_DATABASE_MIGRATION_URL: postgresUrlSchema.optional(),
});

const secretStringSchema = z
  .string()
  .min(32, "segredo deve possuir ao menos 32 caracteres");

const securityEnvSchema = z.object({
  CRON_SECRET: secretStringSchema,
  CSRF_SECRET: secretStringSchema,
  RATE_LIMIT_HMAC_SECRET: secretStringSchema,
  INGEST_HMAC_SECRET: secretStringSchema,
});

export type AppEnvConfig = z.infer<typeof appEnvSchema>;
export type DatabaseEnvConfig = z.infer<typeof databaseEnvSchema>;
export type SecurityEnvConfig = z.infer<typeof securityEnvSchema>;

function parseSection<T extends z.ZodType>(
  schema: T,
  source: NodeJS.ProcessEnv,
  sectionName: string
): z.infer<T> {
  const result = schema.safeParse(source);
  if (result.success) {
    return result.data;
  }

  const invalidKeys = Array.from(
    new Set(
      result.error.issues
        .map((issue) => issue.path[0])
        .filter((key): key is string => typeof key === "string")
    )
  );

  const keyList = invalidKeys.length > 0 ? invalidKeys.join(", ") : "desconhecida";
  throw new ConfigError(
    invalidKeys,
    `Configuração inválida na seção ${sectionName} para as variáveis: ${keyList}.`
  );
}

export function getAppEnv(source: NodeJS.ProcessEnv = process.env): AppEnvConfig {
  return parseSection(appEnvSchema, source, "app");
}

export function getDatabaseEnv(
  source: NodeJS.ProcessEnv = process.env
): DatabaseEnvConfig {
  // Compatibilidade transitória caso algum ambiente ainda defina o nome legado
  const normalizedSource: NodeJS.ProcessEnv =
    source.TEST_DATABASE_MIGRATION_URL === undefined &&
    source.TEST_MIGRATION_DATABASE_URL !== undefined
      ? {
          ...source,
          TEST_DATABASE_MIGRATION_URL: source.TEST_MIGRATION_DATABASE_URL,
        }
      : source;

  return parseSection(databaseEnvSchema, normalizedSource, "database");
}

export function getSecurityEnv(
  source: NodeJS.ProcessEnv = process.env
): SecurityEnvConfig {
  return parseSection(securityEnvSchema, source, "security");
}
