import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { sanitizeNextPath } from "@/services/auth/next-path";
import { getServerOptionalSession } from "@/services/auth/server-session";

export const metadata: Metadata = {
  title: "Entrar — RadarDev",
  description:
    "Entre na sua conta do RadarDev para acessar vagas salvas e acompanhar suas candidaturas.",
};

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

  return (
    <AuthShell
      activeTab="entrar"
      nextPath={safeNext}
      title="Entrar no RadarDev"
      subtitle="Entre para ver suas vagas salvas e acompanhar o histórico."
    >
      <LoginForm nextPath={safeNext} />
    </AuthShell>
  );
}
