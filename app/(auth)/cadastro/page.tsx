import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { RegisterForm } from "@/components/auth/register-form";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { sanitizeNextPath } from "@/services/auth/next-path";
import { getServerOptionalSession } from "@/services/auth/server-session";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);

  return {
    title: t("metadata.registerTitle"),
    description: t("metadata.registerDescription"),
  };
}

interface CadastroPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function CadastroPage({
  searchParams,
}: CadastroPageProps) {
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
      activeTab="cadastro"
      nextPath={safeNext}
      title={t("auth.register.title")}
      subtitle={t("auth.register.subtitle")}
    >
      <RegisterForm nextPath={safeNext} />
    </AuthShell>
  );
}
