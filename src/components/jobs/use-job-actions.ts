"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import type { JobDetailDto, JobSummaryDto } from "@/services/jobs/dto";
import { jobsApiClient } from "@/lib/client/jobs-api";
import { sanitizeClientExternalHttpsUrl } from "@/lib/client/jobs-format";

interface UseJobActionsParams {
  setItems: Dispatch<SetStateAction<JobSummaryDto[]>>;
  setErrorState: Dispatch<
    SetStateAction<{ status: number; message: string } | null>
  >;
  showToast: (message: string) => void;
}

export function useJobActions({
  setItems,
  setErrorState,
  showToast,
}: UseJobActionsParams) {
  const [savingMap, setSavingMap] = useState<Record<string, boolean>>({});
  const [applyingMap, setApplyingMap] = useState<Record<string, boolean>>({});
  const [detailJobId, setDetailJobId] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailJob, setDetailJob] = useState<JobDetailDto | null>(null);

  function updateItemMyAction(
    jobId: string,
    action: {
      savedAt: string | null;
      applyClickedAt: string | null;
      status: NonNullable<JobSummaryDto["myAction"]>["status"];
      statusUpdatedAt: string;
      archivedAt: string | null;
    }
  ) {
    setItems((prev) =>
      prev.map((item) =>
        item.id === jobId ? { ...item, myAction: action } : item
      )
    );
    setDetailJob((prev) =>
      prev && prev.id === jobId ? { ...prev, myAction: action } : prev
    );
  }

  async function handleToggleSave(jobId: string, nextSaved: boolean) {
    if (savingMap[jobId]) return;
    setSavingMap((prev) => ({ ...prev, [jobId]: true }));

    const result = await jobsApiClient.setJobSaved(jobId, nextSaved);
    setSavingMap((prev) => ({ ...prev, [jobId]: false }));

    if (!result.ok) {
      if (result.status === 401) {
        setErrorState({ status: 401, message: result.message });
      }
      showToast(result.message);
      return;
    }

    updateItemMyAction(jobId, result.data.action);
    showToast(
      nextSaved ? "Vaga salva no seu perfil." : "Vaga removida das salvas."
    );
  }

  async function handleApplyClick(jobId: string) {
    if (applyingMap[jobId]) return;
    setApplyingMap((prev) => ({ ...prev, [jobId]: true }));

    try {
      const result = await jobsApiClient.recordApplyClick(jobId);

      if (!result.ok) {
        if (result.status === 401) {
          setErrorState({ status: 401, message: result.message });
        }
        showToast(result.message);
        return;
      }

      updateItemMyAction(jobId, result.data.action);

      const safeUrl = sanitizeClientExternalHttpsUrl(result.data.externalUrl);
      if (!safeUrl) {
        showToast("URL externa da vaga inválida ou bloqueada por segurança.");
        return;
      }

      showToast(
        "Link oficial aberto e registrado no seu histórico. Ao concluir, marque como candidatada."
      );
    } finally {
      setApplyingMap((prev) => ({ ...prev, [jobId]: false }));
    }
  }

  async function handleMarkApplied(jobId: string) {
    const result = await jobsApiClient.updateJobStatus(jobId, "applied");
    if (!result.ok) {
      showToast(result.message);
      return;
    }
    setItems((prev) => prev.filter((item) => item.id !== jobId));
    setDetailJob((prev) =>
      prev && prev.id === jobId
        ? {
            ...prev,
            myAction: {
              savedAt: result.data.action.savedAt,
              applyClickedAt: result.data.action.applyClickedAt,
              status: result.data.action.status,
              statusUpdatedAt: result.data.action.statusUpdatedAt,
              archivedAt: result.data.action.archivedAt,
            },
          }
        : prev
    );
    showToast("Status atualizado para Candidatada.");
  }

  async function handleOpenDetail(jobId: string) {
    setDetailJobId(jobId);
    setDetailJob(null);
    setDetailError(null);
    setDetailLoading(true);

    const result = await jobsApiClient.getJobDetail(jobId);
    setDetailLoading(false);
    if (!result.ok) {
      setDetailError(result.message);
      return;
    }
    setDetailJob(result.data.job);
  }

  function closeDetail() {
    setDetailJobId(null);
    setDetailJob(null);
    setDetailError(null);
  }

  return {
    savingMap,
    applyingMap,
    detailJobId,
    detailLoading,
    detailError,
    detailJob,
    handleToggleSave,
    handleApplyClick,
    handleMarkApplied,
    handleOpenDetail,
    closeDetail,
  };
}
