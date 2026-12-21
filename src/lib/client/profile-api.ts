import { authApiClient, type AuthApiResult } from "@/lib/client/auth-api";
import type { ProfileDto, ProfileInput } from "@/services/profile/schemas";

export interface ProfileResponseDto {
  profile: ProfileDto;
}

export function createProfileApiClient(client = authApiClient) {
  return {
    getProfile(): Promise<AuthApiResult<ProfileResponseDto>> {
      return client.getJson<ProfileResponseDto>("/api/v1/me/profile");
    },

    saveProfile(
      input: ProfileInput
    ): Promise<AuthApiResult<ProfileResponseDto>> {
      return client.mutateWithCsrf<ProfileResponseDto>(
        "PUT",
        "/api/v1/me/profile",
        input as unknown as Record<string, unknown>
      );
    },
  };
}

export const profileApiClient = createProfileApiClient();
