import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { JobsExplorer } from "@/components/jobs/jobs-explorer";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  return {
    title: t("metadata.jobsTitle"),
    description: t("metadata.jobsDescription"),
  };
}

export default async function VagasPage() {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/vagas");
  }

  return (
    <JobsExplorer
      userName={session.user.name}
      userEmail={session.user.email}
    />
  );
}
