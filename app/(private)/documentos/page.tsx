import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DocumentsListClient } from "@/components/documents/documents-list-client";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../auth.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  return {
    title: t("metadata.documentsTitle"),
    description: t("metadata.documentsDescription"),
  };
}

export default async function DocumentosPage() {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/documentos");
  }

  return <DocumentsListClient />;
}
