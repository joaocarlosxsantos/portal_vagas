import { describe, expect, it } from "vitest";
import {
  assertAllowedTarget,
  assertSafeMigrationTarget,
  assertSafeSeedTarget,
  assertSafeTestTarget,
  parseDatabaseIdentity,
} from "@/db/guard";
import { assertValidAuthenticatedContext } from "@/services/auth/session-context";
import { ConfigError, ValidationError } from "@/lib/errors";

const DEV_TARGETS = JSON.stringify([
  {
    host: "ep-dev-123-pooler.us-east-1.aws.neon.tech",
    port: 5432,
    database: "neondb",
    username: "radardev_dev_app",
  },
  {
    host: "ep-dev-123.us-east-1.aws.neon.tech",
    port: 5432,
    database: "neondb",
    username: "radardev_dev_migrator",
  },
]);

const TEST_TARGETS = JSON.stringify([
  {
    host: "ep-dev-123.us-east-1.aws.neon.tech",
    port: 5432,
    database: "radardev_test",
    username: "radardev_test_app",
  },
  {
    host: "ep-dev-123.us-east-1.aws.neon.tech",
    port: 5432,
    database: "radardev_test",
    username: "radardev_test_migrator",
  },
]);

const PROD_TARGETS = JSON.stringify([
  {
    host: "ep-prod-999.us-east-1.aws.neon.tech",
    port: 5432,
    database: "neondb",
    username: "neondb_owner",
  },
]);

describe("db guardrails", () => {
  it("aborta sem TEST_DATABASE_URL e nunca faz fallback para DATABASE_URL", () => {
    const secretDevUrl =
      "postgres://radardev_dev_app:secret_pw_123@ep-dev-123-pooler.us-east-1.aws.neon.tech:5432/neondb";

    let caught: unknown;
    try {
      assertSafeTestTarget({
        APP_ENV: "test",
        DATABASE_URL: secretDevUrl,
        DB_ALLOWED_TEST_TARGETS: TEST_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).not.toContain("secret_pw_123");
  });

  it("aborta quando allowlist está ausente ou vazia", () => {
    expect(() =>
      assertAllowedTarget(
        "postgres://radardev_test_app:pw@ep-dev-123.us-east-1.aws.neon.tech:5432/radardev_test",
        {
          envVarName: "TEST_DATABASE_URL",
          allowlistVarName: "DB_ALLOWED_TEST_TARGETS",
          source: {
            DB_PRODUCTION_TARGETS: PROD_TARGETS,
          } as unknown as NodeJS.ProcessEnv,
        }
      )
    ).toThrow(ConfigError);

    expect(() =>
      assertAllowedTarget(
        "postgres://radardev_test_app:pw@ep-dev-123.us-east-1.aws.neon.tech:5432/radardev_test",
        {
          envVarName: "TEST_DATABASE_URL",
          allowlistVarName: "DB_ALLOWED_TEST_TARGETS",
          source: {
            DB_ALLOWED_TEST_TARGETS: "[]",
            DB_PRODUCTION_TARGETS: PROD_TARGETS,
          } as unknown as NodeJS.ProcessEnv,
        }
      )
    ).toThrow(ConfigError);
  });

  it("rejeita host desconhecido mesmo em domínio .neon.tech sem vazar senha", () => {
    const rogueUrl =
      "postgres://radardev_test_app:rogue_secret_99@ep-rogue-xyz.us-east-1.aws.neon.tech:5432/radardev_test";

    let caught: unknown;
    try {
      assertSafeTestTarget({
        APP_ENV: "test",
        TEST_DATABASE_URL: rogueUrl,
        DB_ALLOWED_TEST_TARGETS: TEST_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ValidationError);
    expect((caught as Error).message).not.toContain("rogue_secret_99");
    expect((caught as Error).message).not.toContain("ep-rogue-xyz");
  });

  it("bloqueia colisão com produção incluindo variante pooler vs direta do mesmo endpoint", () => {
    const prodPoolerUrl =
      "postgres://radardev_test_app:prod_secret@ep-prod-999-pooler.us-east-1.aws.neon.tech:5432/neondb";

    const poisonedAllowlist = JSON.stringify([
      {
        host: "ep-prod-999-pooler.us-east-1.aws.neon.tech",
        port: 5432,
        database: "neondb",
        username: "radardev_test_app",
      },
    ]);

    let caught: unknown;
    try {
      assertSafeTestTarget({
        APP_ENV: "test",
        TEST_DATABASE_URL: prodPoolerUrl,
        DB_ALLOWED_TEST_TARGETS: poisonedAllowlist,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ValidationError);
    expect((caught as Error).message).toContain("produção");
    expect((caught as Error).message).not.toContain("prod_secret");
  });

  it("recusa TEST_DATABASE_URL que aponta para o mesmo banco de DATABASE_URL", () => {
    const sharedAllowlist = JSON.stringify([
      {
        host: "ep-dev-123.us-east-1.aws.neon.tech",
        port: 5432,
        database: "neondb",
        username: "radardev_test_app",
      },
    ]);

    expect(() =>
      assertSafeTestTarget({
        APP_ENV: "test",
        DATABASE_URL:
          "postgres://radardev_dev_app:pw@ep-dev-123-pooler.us-east-1.aws.neon.tech:5432/neondb",
        TEST_DATABASE_URL:
          "postgres://radardev_test_app:pw@ep-dev-123.us-east-1.aws.neon.tech:5432/neondb",
        DB_ALLOWED_TEST_TARGETS: sharedAllowlist,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ValidationError);
  });

  it("rejeita execução de teste, migração e seed quando APP_ENV/VERCEL_ENV é production", () => {
    const validTestUrl =
      "postgres://radardev_test_app:pw@ep-dev-123.us-east-1.aws.neon.tech:5432/radardev_test";

    expect(() =>
      assertSafeTestTarget({
        APP_ENV: "production",
        TEST_DATABASE_URL: validTestUrl,
        DB_ALLOWED_TEST_TARGETS: TEST_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ValidationError);

    expect(() =>
      assertSafeTestTarget({
        VERCEL_ENV: "production",
        TEST_DATABASE_URL: validTestUrl,
        DB_ALLOWED_TEST_TARGETS: TEST_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ValidationError);

    expect(() =>
      assertSafeSeedTarget({
        APP_ENV: "production",
        DATABASE_MIGRATION_URL:
          "postgres://radardev_dev_migrator:pw@ep-dev-123.us-east-1.aws.neon.tech:5432/neondb",
        DB_ALLOWED_DEV_TARGETS: DEV_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ValidationError);
  });

  it("recusa URL pooled e DB_MIGRATION_TARGET=production em assertSafeMigrationTarget", () => {
    expect(() =>
      assertSafeMigrationTarget({
        DB_MIGRATION_TARGET: "production",
        DATABASE_MIGRATION_URL:
          "postgres://radardev_dev_migrator:pw@ep-dev-123.us-east-1.aws.neon.tech:5432/neondb",
        DB_ALLOWED_DEV_TARGETS: DEV_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ValidationError);

    expect(() =>
      assertSafeMigrationTarget({
        DB_MIGRATION_TARGET: "dev",
        DATABASE_MIGRATION_URL:
          "postgres://radardev_dev_app:pw@ep-dev-123-pooler.us-east-1.aws.neon.tech:5432/neondb",
        DB_ALLOWED_DEV_TARGETS: DEV_TARGETS,
        DB_PRODUCTION_TARGETS: PROD_TARGETS,
      } as unknown as NodeJS.ProcessEnv)
    ).toThrow(ValidationError);
  });

  it("aceita URL direta válida na allowlist e extrai identidade normalizada", () => {
    const res = assertSafeMigrationTarget({
      APP_ENV: "local",
      DB_MIGRATION_TARGET: "dev",
      DATABASE_MIGRATION_URL:
        "postgres://radardev_dev_migrator:pw@EP-DEV-123.us-east-1.aws.neon.tech:5432/neondb?sslmode=verify-full",
      DB_ALLOWED_DEV_TARGETS: DEV_TARGETS,
      DB_PRODUCTION_TARGETS: PROD_TARGETS,
    } as unknown as NodeJS.ProcessEnv);

    expect(res.identity).toEqual({
      host: "ep-dev-123.us-east-1.aws.neon.tech",
      port: 5432,
      database: "neondb",
      username: "radardev_dev_migrator",
    });

    expect(
      parseDatabaseIdentity(
        "postgresql://user:secret@127.0.0.1:5432/radardev_test"
      )
    ).toEqual({
      host: "127.0.0.1",
      port: 5432,
      database: "radardev_test",
      username: "user",
    });
  });

  it("valida contexto autenticado rejeitando UUID inválido ou sessão expirada", () => {
    expect(() =>
      assertValidAuthenticatedContext({
        userId: "not-a-uuid",
        sessionId: "11111111-1111-4111-8111-111111111111",
        expiresAt: new Date(Date.now() + 60_000),
      })
    ).toThrow(ValidationError);

    expect(() =>
      assertValidAuthenticatedContext({
        userId: "11111111-1111-4111-8111-111111111101",
        sessionId: "11111111-1111-4111-8111-111111111111",
        expiresAt: new Date(Date.now() - 1000),
      })
    ).toThrow(ValidationError);
  });
});
