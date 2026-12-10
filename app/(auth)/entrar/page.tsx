import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { sanitizeNextPath } from "@/services/auth/next-path";
import { getServerOptionalSession } from "@/services/auth/server-session";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);

  return {
    title: t("metadata.loginTitle"),
    description: t("metadata.loginDescription"),
  };
}

interface EntrarPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function EntrarPage({ searchParams }: EntrarPageProps) {
  const params = await searchParams;
  const rawNext = params.next;
  const safeNext = sanitizeNextPath(Array.isArray(rawNext) ? null : rawNext);

  const session = await getServerOptionalSession();
  if (session) {
    redirect(safeNext);
  }

  const locale = await getLocale();
  const t = getT(locale);

  return (
    <AuthShell
      activeTab="entrar"
      nextPath={safeNext}
      title={t("auth.login.title")}
      subtitle={t("auth.login.subtitle")}
    >
      <LoginForm nextPath={safeNext} />
    </AuthShell>
  );
}
