import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { LoginForm } from "@/components/auth/login-form";
import { sanitizeNextPath } from "@/services/auth/next-path";
import { getServerOptionalSession } from "@/services/auth/server-session";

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
      subtitle="Acesse suas buscas e acompanhe suas candidaturas em um só lugar."
    >
      <LoginForm nextPath={safeNext} />
    </AuthShell>
  );
}
