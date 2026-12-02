import { redirect } from "next/navigation";
import { JobsExplorer } from "@/components/jobs/jobs-explorer";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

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
