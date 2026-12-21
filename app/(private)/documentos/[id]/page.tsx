import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { DocumentEditorClient } from "@/components/documents/document-editor-client";
import { getLocale } from "@/i18n/server";
import { getT } from "@/i18n/translator";
import { isAiFeaturesEnabled } from "@/services/ai/config";
import { getServerOptionalSession } from "@/services/auth/server-session";
import "../../../auth.css";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  const t = getT(locale);
  return {
    title: t("metadata.documentDetailTitle"),
    description: t("metadata.documentDetailDescription"),
  };
}

export default async function DocumentoDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getServerOptionalSession();
  if (!session) {
    redirect("/entrar?next=/documentos");
  }

  const { id } = await params;
  return (
    <DocumentEditorClient
      documentId={id}
      aiFeaturesEnabled={isAiFeaturesEnabled()}
    />
  );
}
