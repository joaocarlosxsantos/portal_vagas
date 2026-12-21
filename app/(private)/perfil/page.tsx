import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfileClient } from "@/components/profile/profile-client";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { isAiFeaturesEnabled } from "@/services/ai/config";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  return {
    title: t("metadata.profileTitle"),
    description: t("metadata.profileDescription"),
  };
}

export default async function PerfilPage() {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/perfil");
  }

  return (
    <ProfileClient
      userName={session.user.name}
      userEmail={session.user.email}
      aiFeaturesEnabled={isAiFeaturesEnabled()}
    />
  );
}
