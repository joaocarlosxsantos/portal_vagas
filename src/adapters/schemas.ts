import { z } from "zod";
import { adapterError } from "./safe-http";

const id = z.union([z.string().trim().min(1).max(512), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)]).transform(String);
const text = z.string().trim().min(1).max(300);
const description = z.string().max(100_000).nullish();
const link = z.string().max(2048);
const date = z.string().max(64).nullish();
const company = z.union([text, z.object({ name: text })]).nullish();
export const gupyRecord = z.object({
  id, name: text, companyId: id.nullish(), careerPageName: text.nullish(),
  description, publishedDate: date, applicationDeadline: date,
  workplaceType: text.nullish(), jobUrl: link,
});
export const jobgetherRecord = z.object({
  id, title: text, company, location: text.nullish(), postedAt: date, url: link,
  description, workMode: text.nullish(), countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(100).nullish(),
});
export const freehireRecord = z.object({
  public_slug: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/), external_id: id.nullish(),
  title: text, company, url: link.nullish(), apply_url: link.nullish(),
  skills: z.array(z.string().trim().min(1).max(64)).max(50).nullish(),
  work_mode: text.nullish(), countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(100).nullish(),
  posted_at: date, description,
  // No enrichment field has a confirmed salary/period contract in this batch.
});
export const gupyEnvelope = z.object({ data: z.array(z.unknown()).max(100), pagination: z.object({ total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }) });
export const jobgetherEnvelope = z.object({ jobs: z.array(z.unknown()).max(25), pagination: z.object({ hasMore: z.boolean() }) });
export const freehireEnvelope = z.object({ data: z.array(z.unknown()).max(100), meta: z.object({ total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }) });
const githubLabel = z.union([z.string().trim().min(1).max(64), z.object({ name: z.string().trim().min(1).max(64) })]);
export const githubIssueRecord = z.object({
  number: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  title: text,
  body_text: z.string().max(100_000).nullish(),
  labels: z.array(githubLabel).max(100).nullish(),
  created_at: z.iso.datetime({ offset: true }).max(64),
  updated_at: z.iso.datetime({ offset: true }).max(64),
  html_url: link,
  pull_request: z.unknown().optional(),
});
export const githubIssuesEnvelope = z.array(z.unknown()).max(30);

export const remoteOkEnvelope = z.array(z.unknown()).max(5000);

const MAX_UNIX_SECONDS = 253_402_300_799; // 9999-12-31T23:59:59Z
const himalayasDate = z.union([
  z.string().max(64),
  z.number().finite().min(0).max(MAX_UNIX_SECONDS).transform((seconds) => new Date(seconds * 1000).toISOString()),
]).nullish();
const himalayasTimezoneRestriction = z.union([
  z.string().trim().min(1).max(80),
  z.number().finite().min(-24).max(24).transform(String),
]);
const himalayasCategoryList = z.array(z.string().trim().min(1).max(120)).max(100).nullish();

const salaryAmount = z.union([z.number().finite(), z.string().regex(/^\d{1,12}(?:\.\d{1,4})?$/)]).transform(String).nullish();
export const himalayasRecord = z.object({
  guid: link, title: text, companyName: text.nullish(), description: description,
  pubDate: himalayasDate, expiryDate: himalayasDate, applicationLink: link,
  categories: himalayasCategoryList, parentCategories: himalayasCategoryList,
  locationRestrictions: z.array(z.string().trim().min(1).max(80)).max(100).nullish(),
  timezoneRestrictions: z.array(himalayasTimezoneRestriction).max(100).nullish(),
  minSalary: salaryAmount, maxSalary: salaryAmount, currency: z.string().trim().max(20).nullish(),
  salaryPeriod: z.string().trim().max(20).nullish(),
});
export const himalayasEnvelope = z.object({ jobs: z.array(z.unknown()).max(20), nextCursor: z.string().max(2048).nullish() });

export const jobicyRecord = z.object({
  id, jobTitle: text, companyName: text.nullish(), jobDescription: description,
  pubDate: date, expiryDate: date, jobGeo: text.nullish(), jobLevel: text.nullish(),
  salaryMin: salaryAmount, salaryMax: salaryAmount, salaryCurrency: z.string().regex(/^[A-Z]{3}$/).nullish(),
  salaryPeriod: z.string().trim().max(20).nullish(), url: link,
});
export const jobicyEnvelope = z.object({ jobs: z.array(z.unknown()).max(100), nextCursor: z.string().max(2048).nullish(), hasMore: z.boolean().optional() });

export function parseEnvelope<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw adapterError("malformed", "malformed_contract");
  return parsed.data;
}

export function parseCursor(cursor: Record<string, unknown> | null, kind: "page" | "offset"): number {
  if (cursor === null) return kind === "page" ? 1 : 0;
  const schema = z.object({ [kind]: z.number().int().min(kind === "page" ? 1 : 0).max(kind === "page" ? 10 : 1_000_000) }).strict();
  const parsed = schema.safeParse(cursor);
  if (!parsed.success) throw adapterError("client_config", "invalid_cursor");
  return parsed.data[kind];
}

export function batchLimit(limit: number, max: number): number {
  if (!Number.isSafeInteger(limit) || limit < 1) throw adapterError("client_config", "invalid_limit");
  return Math.min(limit, max);
}
