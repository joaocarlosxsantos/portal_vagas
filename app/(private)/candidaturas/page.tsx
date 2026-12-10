import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MyApplicationsClient } from "@/components/applications/my-applications-client";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  return {
    title: t("metadata.applicationsTitle"),
    description: t("metadata.applicationsDescription"),
  };
}

export default async function CandidaturasPage() {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/candidaturas");
  }

  return (
    <MyApplicationsClient
      userName={session.user.name}
      userEmail={session.user.email}
    />
  );
}
