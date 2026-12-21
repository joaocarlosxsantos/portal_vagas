import "server-only";

import { eq } from "drizzle-orm";
import { profiles } from "@/db/schema";
import type { UserTransactionDb } from "@/db/with-user-transaction";
import {
  EMPTY_PROFILE,
  type ProfileDto,
  type ProfileInput,
} from "@/services/profile/schemas";

function mapRowToDto(row: typeof profiles.$inferSelect): ProfileDto {
  return {
    headline: row.headline,
    summary: row.summary,
    location: row.location,
    links: row.links ?? {},
    skills: row.skills ?? [],
    languages: row.languages ?? [],
    experiences: row.experiences ?? [],
    education: row.education ?? [],
    projects: row.projects ?? [],
    certifications: row.certifications ?? [],
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getProfileByUserId(
  tx: UserTransactionDb,
  userId: string
): Promise<ProfileDto> {
  const rows = await tx
    .select()
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .limit(1);

  const row = rows[0];
  if (!row) {
    return {
      ...EMPTY_PROFILE,
      updatedAt: null,
    };
  }

  return mapRowToDto(row);
}

export async function upsertProfile(
  tx: UserTransactionDb,
  userId: string,
  input: ProfileInput
): Promise<ProfileDto> {
  const rows = await tx
    .insert(profiles)
    .values({
      userId,
      headline: input.headline,
      summary: input.summary,
      location: input.location,
      links: input.links,
      skills: input.skills,
      languages: input.languages,
      experiences: input.experiences,
      education: input.education,
      projects: input.projects,
      certifications: input.certifications,
    })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: {
        headline: input.headline,
        summary: input.summary,
        location: input.location,
        links: input.links,
        skills: input.skills,
        languages: input.languages,
        experiences: input.experiences,
        education: input.education,
        projects: input.projects,
        certifications: input.certifications,
      },
    })
    .returning();

  const row = rows[0];
  if (!row) {
    throw new Error("Falha ao persistir perfil.");
  }

  return mapRowToDto(row);
}
