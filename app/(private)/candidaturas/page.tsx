import { redirect } from "next/navigation";
import { MyApplicationsClient } from "@/components/applications/my-applications-client";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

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
