import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { RegisterForm } from "@/components/auth/register-form";
import { sanitizeNextPath } from "@/services/auth/next-path";
import { getServerOptionalSession } from "@/services/auth/server-session";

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

  return (
    <AuthShell
      activeTab="cadastro"
      nextPath={safeNext}
      title="Criar conta gratuita"
      subtitle="Cadastre-se para salvar vagas e registrar suas candidaturas."
    >
      <RegisterForm nextPath={safeNext} />
    </AuthShell>
  );
}
