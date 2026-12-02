import type { InferInsertModel, InferSelectModel } from "drizzle-orm";
import type {
  ingestReceipts,
  jobSourceListings,
  jobSources,
  jobs,
  rateLimitBuckets,
  sessions,
  syncRuns,
  userJobActions,
  users,
} from "./schema.ts";

export type UserRow = InferSelectModel<typeof users>;
export type NewUserRow = InferInsertModel<typeof users>;

export type SessionRow = InferSelectModel<typeof sessions>;
export type NewSessionRow = InferInsertModel<typeof sessions>;

export type JobSourceRow = InferSelectModel<typeof jobSources>;
export type NewJobSourceRow = InferInsertModel<typeof jobSources>;

export type JobRow = InferSelectModel<typeof jobs>;
export type NewJobRow = InferInsertModel<typeof jobs>;

export type JobSourceListingRow = InferSelectModel<typeof jobSourceListings>;
export type NewJobSourceListingRow = InferInsertModel<typeof jobSourceListings>;

export type SyncRunRow = InferSelectModel<typeof syncRuns>;
export type NewSyncRunRow = InferInsertModel<typeof syncRuns>;

export type UserJobActionRow = InferSelectModel<typeof userJobActions>;
export type NewUserJobActionRow = InferInsertModel<typeof userJobActions>;

export type RateLimitBucketRow = InferSelectModel<typeof rateLimitBuckets>;
export type NewRateLimitBucketRow = InferInsertModel<typeof rateLimitBuckets>;

export type IngestReceiptRow = InferSelectModel<typeof ingestReceipts>;
export type NewIngestReceiptRow = InferInsertModel<typeof ingestReceipts>;
