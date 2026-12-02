import { describe, expect, it } from "vitest";
import { getAppEnv, getDatabaseEnv, getSecurityEnv } from "@/lib/env";
import { ConfigError } from "@/lib/errors";

describe("env contracts", () => {
  it("aplica defaults seguros para app env sem exigir banco ou segredos", () => {
    const config = getAppEnv({} as NodeJS.ProcessEnv);

    expect(config).toEqual({
      APP_ENV: "local",
      APP_ORIGIN: "http://localhost:3000",
      SIGNUP_MODE: "open",
      SYNC_ENABLED: false,
      DB_DRIVER: "postgres",
    });
  });

  it("rejeita APP_ENV ou APP_ORIGIN inválido sem expor valor bruto no erro", () => {
    const secretOrigin = "not-a-valid-origin-secret-token";
    let caught: unknown;

    try {
      getAppEnv({
        APP_ENV: "staging",
        APP_ORIGIN: secretOrigin,
      } as unknown as NodeJS.ProcessEnv);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    const err = caught as ConfigError;
    expect(err.keys).toEqual(["APP_ENV", "APP_ORIGIN"]);
    expect(err.message).not.toContain(secretOrigin);
    expect(err.message).not.toContain("staging");
  });

  it("rejeita DATABASE_URL ausente ou com esquema inválido sem vazar credenciais", () => {
    const fakeCred = "mysql://admin:super_secret_pw@db.example.invalid:3306/app";
    let caught: unknown;

    try {
      getDatabaseEnv({
        DATABASE_URL: fakeCred,
      } as unknown as NodeJS.ProcessEnv);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    const err = caught as ConfigError;
    expect(err.keys).toEqual(["DATABASE_URL"]);
    expect(err.message).not.toContain("super_secret_pw");
    expect(err.message).not.toContain("db.example.invalid");
  });

  it("rejeita segredo curto sem vazar o conteúdo do segredo", () => {
    const weakSecret = "segredo-curto-nao-deve-vazar";
    let caught: unknown;

    try {
      getSecurityEnv({
        CRON_SECRET: weakSecret,
        CSRF_SECRET: "a".repeat(32),
        RATE_LIMIT_HMAC_SECRET: "b".repeat(32),
        INGEST_HMAC_SECRET: "c".repeat(32),
      } as unknown as NodeJS.ProcessEnv);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ConfigError);
    const err = caught as ConfigError;
    expect(err.keys).toEqual(["CRON_SECRET"]);
    expect(err.message).not.toContain(weakSecret);
  });

  it("aceita segredos e URLs Postgres válidos", () => {
    const db = getDatabaseEnv({
      DATABASE_URL: "postgres://app:pass@127.0.0.1:5432/radardev",
    } as unknown as NodeJS.ProcessEnv);
    const sec = getSecurityEnv({
      CRON_SECRET: "a".repeat(32),
      CSRF_SECRET: "b".repeat(32),
      RATE_LIMIT_HMAC_SECRET: "c".repeat(32),
      INGEST_HMAC_SECRET: "d".repeat(32),
    } as unknown as NodeJS.ProcessEnv);

    expect(db.DATABASE_URL).toContain("127.0.0.1:5432");
    expect(sec.CRON_SECRET).toHaveLength(32);
  });
});
