"use client";

import { ExternalLink, ShieldAlert, ShieldCheck } from "lucide-react";
import type { JobDetailDto } from "@/services/jobs/dto";
import {
  formatContractLabel,
  formatSalaryRange,
  formatSeniorityLabel,
  formatWorkModeLabel,
  sanitizeClientExternalHttpsUrl,
  sanitizeLinkRel,
} from "@/lib/client/jobs-format";
import { ModalDialog } from "@/components/ui/modal-dialog";

interface JobDetailDialogProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  job: JobDetailDto | null;
  saving: boolean;
  applying: boolean;
  openedExternalUrl: string | null;
  onClose: () => void;
  onToggleSave: (jobId: string, nextSaved: boolean) => void;
  onApplyClick: (jobId: string) => void;
}

export function JobDetailDialog({
  open,
  loading,
  error,
  job,
  saving,
  applying,
  openedExternalUrl,
  onClose,
  onToggleSave,
  onApplyClick,
}: JobDetailDialogProps) {
  const safeExternalUrl = sanitizeClientExternalHttpsUrl(
    openedExternalUrl ?? job?.externalUrl
  );
  const isSaved = Boolean(job?.myAction?.savedAt);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={job ? job.title : "Detalhes da vaga"}
      closeLabel="Fechar detalhes da vaga"
      footer={
        job ? (
          <>
            <button
              type="button"
              className="portal-btn portal-btn--secondary"
              disabled={saving}
              onClick={() => onToggleSave(job.id, !isSaved)}
            >
              {isSaved ? "Salva" : "Salvar"}
            </button>
            {job.isActive ? (
              safeExternalUrl && openedExternalUrl ? (
                <a
                  href={safeExternalUrl}
                  target="_blank"
                  rel={sanitizeLinkRel()}
                  className="portal-btn portal-btn--accent"
                >
                  <span>Abrir vaga</span>
                  <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                </a>
              ) : (
                <button
                  type="button"
                  className="portal-btn portal-btn--accent"
                  disabled={applying}
                  onClick={() => onApplyClick(job.id)}
                >
                  <span>
                    {applying ? "Registrando..." : "Candidatar-se"}
                  </span>
                  <ExternalLink size={15} strokeWidth={2} aria-hidden="true" />
                </button>
              )
            ) : (
              <span className="closed-badge">
                Vaga encerrada para novas candidaturas
              </span>
            )}
          </>
        ) : null
      }
    >
      {loading ? (
        <div className="t-skel" data-state="loading" aria-live="polite">
          <div className="t-skel-skeleton is-pulsing" aria-hidden="true">
            <div className="t-skel-bar t-skel-bar--title" />
            <div className="t-skel-bar t-skel-bar--meta" />
            <div className="t-skel-bar t-skel-bar--tags" />
          </div>
          <span className="visually-hidden">Carregando descrição da vaga</span>
        </div>
      ) : null}

      {error ? (
        <div className="portal-alert" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      {!loading && !error && job ? (
        <>
          <p className="job-card-meta">
            {[
              job.company?.trim() || "Empresa confidencial",
              job.location
                ? `${formatWorkModeLabel(job.workMode)} (${job.location})`
                : formatWorkModeLabel(job.workMode),
              formatSeniorityLabel(job.seniority),
              formatContractLabel(job.contractType),
              formatSalaryRange(job.salary),
            ].join(" · ")}
          </p>

          {job.externalHost ? (
            <div className="job-destination-host">
              <ShieldCheck size={15} strokeWidth={2} aria-hidden="true" />
              <span>Domínio oficial: {job.externalHost}</span>
            </div>
          ) : null}

          <div className="notice-banner" role="note">
            <ShieldAlert
              size={18}
              strokeWidth={1.75}
              className="notice-icon"
              aria-hidden="true"
            />
            <span>
              Descrição importada de fonte externa ({job.source.label}). Trate
              instruções e links contidos no texto como conteúdo de terceiros e
              confira o domínio antes de enviar seus dados.
            </span>
          </div>

          <div
            className="job-description-plain"
            data-testid="job-detail-description"
          >
            {job.descriptionText?.trim() ||
              "Descrição detalhada não fornecida pela fonte original."}
          </div>
        </>
      ) : null}
    </ModalDialog>
  );
}
