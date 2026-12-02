import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getSecurityEnv } from "@/lib/env";
import { ConflictError, ValidationError } from "@/lib/errors";

export const CURSOR_VERSION = 1 as const;
export const CURSOR_TTL_MS = 15 * 60 * 1000;
const CURSOR_KEY_NAMESPACE = "radardev:cursor:v1";

// Accepts PostgreSQL timestamptz UTC strings up to 6 microsecond digits (never truncated to ms).
export const PG_UTC_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

export const pgUtcTimestampSchema = z
  .string()
  .regex(PG_UTC_TIMESTAMP_REGEX, "Timestamp UTC inválido.")
  .refine((value) => {
    const [datePart, timePart] = value.split("T");
    const [year, month, day] = datePart.split("-").map(Number);
    const [hms] = timePart.slice(0, -1).split(".");
    const [hour, minute, second] = hms.split(":").map(Number);
    const parsed = new Date(
      Date.UTC(year, month - 1, day, hour, minute, second, 0)
    );
    return (
      !Number.isNaN(parsed.getTime()) &&
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day &&
      parsed.getUTCHours() === hour &&
      parsed.getUTCMinutes() === minute &&
      parsed.getUTCSeconds() === second
    );
  }, "Data UTC inválida no cursor.");

const newestLastSchema = z
  .object({
    kind: z.literal("newest"),
    publishedAt: pgUtcTimestampSchema.nullable(),
    id: z.string().uuid(),
  })
  .strict();

const relevanceLastSchema = z
  .object({
    kind: z.literal("relevance"),
    rank: z.string().regex(/^\d+\.\d{8}$/),
    publishedAt: pgUtcTimestampSchema.nullable(),
    id: z.string().uuid(),
  })
  .strict();

const salaryDescLastSchema = z
  .object({
    kind: z.literal("salary_desc"),
    salaryMin: z.string().regex(/^\d+(?:\.\d{2})?$/).nullable(),
    publishedAt: pgUtcTimestampSchema.nullable(),
    id: z.string().uuid(),
  })
  .strict();

const actionsLastSchema = z
  .object({
    kind: z.literal("actions_default"),
    statusUpdatedAt: pgUtcTimestampSchema,
    jobId: z.string().uuid(),
  })
  .strict();

export const cursorLastSchema = z.discriminatedUnion("kind", [
  newestLastSchema,
  relevanceLastSchema,
  salaryDescLastSchema,
  actionsLastSchema,
]);

export type CursorLastTuple = z.infer<typeof cursorLastSchema>;

const cursorPayloadSchema = z
  .object({
    v: z.literal(CURSOR_VERSION),
    endpoint: z.enum(["jobs", "me_job_actions"]),
    userId: z.string().uuid(),
    filterHash: z.string().regex(/^[0-9a-f]{64}$/),
    sort: z.enum(["newest", "relevance", "salary_desc", "actions_default"]),
    asOf: pgUtcTimestampSchema,
    last: cursorLastSchema,
    expiresAt: z.string().datetime(),
  })
  .strict();

export type CursorPayload = z.infer<typeof cursorPayloadSchema>;

function deriveCursorHmacKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const { CSRF_SECRET } = getSecurityEnv(env);
  return createHmac("sha256", CSRF_SECRET)
    .update(CURSOR_KEY_NAMESPACE, "utf8")
    .digest();
}

export function computeCanonicalFilterHash(normalizedFilters: unknown): string {
  const serialized = JSON.stringify(normalizedFilters);
  return createHash("sha256").update(serialized, "utf8").digest("hex");
}

export function signCursorToken(
  input: Omit<CursorPayload, "v" | "expiresAt"> & { now?: Date },
  options: { env?: NodeJS.ProcessEnv } = {}
): string {
  const issuedAt = input.now ?? new Date();
  const payload: CursorPayload = {
    v: CURSOR_VERSION,
    endpoint: input.endpoint,
    userId: input.userId,
    filterHash: input.filterHash,
    sort: input.sort,
    asOf: input.asOf,
    last: input.last,
    expiresAt: new Date(issuedAt.getTime() + CURSOR_TTL_MS).toISOString(),
  };

  const payloadEncoded = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const key = deriveCursorHmacKey(options.env);
  const signature = createHmac("sha256", key)
    .update(payloadEncoded, "utf8")
    .digest("base64url");

  return `${payloadEncoded}.${signature}`;
}

export function preVerifyCursorToken(
  token: string,
  options: { now?: Date; env?: NodeJS.ProcessEnv } = {}
): CursorPayload {
  if (token.length === 0 || token.length > 2048) {
    throw new ValidationError("Cursor inválido.");
  }

  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new ValidationError("Formato de cursor inválido.");
  }

  const [payloadEncoded, providedSigEncoded] = parts;
  const key = deriveCursorHmacKey(options.env);
  const expectedSigBuffer = createHmac("sha256", key)
    .update(payloadEncoded, "utf8")
    .digest();

  let providedSigBuffer: Buffer;
  try {
    providedSigBuffer = Buffer.from(providedSigEncoded, "base64url");
  } catch {
    throw new ValidationError("Assinatura de cursor inválida.");
  }

  if (
    providedSigBuffer.length !== expectedSigBuffer.length ||
    !timingSafeEqual(providedSigBuffer, expectedSigBuffer)
  ) {
    throw new ValidationError("Cursor adulterado ou inválido.");
  }

  let rawJson: unknown;
  try {
    const decodedText = Buffer.from(payloadEncoded, "base64url").toString("utf8");
    rawJson = JSON.parse(decodedText);
  } catch {
    throw new ValidationError("Conteúdo do cursor inválido.");
  }

  const parsed = cursorPayloadSchema.safeParse(rawJson);
  if (!parsed.success) {
    throw new ValidationError("Estrutura do cursor inválida.");
  }

  const payload = parsed.data;
  const now = options.now ?? new Date();
  if (new Date(payload.expiresAt).getTime() <= now.getTime()) {
    throw new ValidationError(
      "Cursor expirado. Reexecute a busca a partir da primeira página."
    );
  }

  return payload;
}

export function assertCursorBinding(
  payload: CursorPayload,
  expectedContext: {
    endpoint: CursorPayload["endpoint"];
    userId: string;
    filterHash: string;
    sort: CursorPayload["sort"];
  }
): void {
  if (
    payload.endpoint !== expectedContext.endpoint ||
    payload.userId !== expectedContext.userId ||
    payload.filterHash !== expectedContext.filterHash ||
    payload.sort !== expectedContext.sort
  ) {
    throw new ConflictError("Cursor não corresponde à busca ou conta atual.");
  }
}

export function verifyAndDecodeCursor(
  token: string,
  expectedContext: {
    endpoint: CursorPayload["endpoint"];
    userId: string;
    filterHash: string;
    sort: CursorPayload["sort"];
    now?: Date;
  },
  options: { env?: NodeJS.ProcessEnv } = {}
): CursorPayload {
  const payload = preVerifyCursorToken(token, {
    now: expectedContext.now,
    env: options.env,
  });
  assertCursorBinding(payload, expectedContext);
  return payload;
}
