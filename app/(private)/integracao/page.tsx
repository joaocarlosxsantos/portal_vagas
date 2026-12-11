import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BotIntegrationClient } from "@/components/integration/bot-integration-client";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { getAppEnv } from "@/lib/env";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  return {
    title: t("metadata.integrationTitle"),
    description: t("metadata.integrationDescription"),
  };
}

export default async function IntegracaoPage() {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/integracao");
  }

  return (
    <BotIntegrationClient
      userName={session.user.name}
      userEmail={session.user.email}
      fallbackOrigin={getAppEnv().APP_ORIGIN}
    />
  );
}
