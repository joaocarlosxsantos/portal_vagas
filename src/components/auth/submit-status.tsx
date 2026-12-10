"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/i18n/client";

export type SubmitButtonPhase = "idle" | "submitting" | "succeeded";

interface SubmitStatusProps {
  phase: SubmitButtonPhase;
  idleLabel: string;
  loadingLabel: string;
  extendedLabel: string;
  successLabel?: string;
}

const MATRIX_DOTS = Array.from({ length: 16 }, (_, idx) => ({
  idx,
  col: idx % 4,
}));

export function SubmitStatus({
  phase,
  idleLabel,
  loadingLabel,
  extendedLabel,
  successLabel,
}: SubmitStatusProps) {
  const t = useT();
  const resolvedSuccessLabel = successLabel ?? t("auth.fields.defaultSuccess");
  const [prevPhase, setPrevPhase] = useState<SubmitButtonPhase>(phase);
  const [extendedVisible, setExtendedVisible] = useState(false);
  const pathRef = useRef<SVGPathElement | null>(null);

  if (phase !== prevPhase) {
    setPrevPhase(phase);
    if (phase !== "submitting" && extendedVisible) {
      setExtendedVisible(false);
    }
  }

  useEffect(() => {
    if (phase !== "submitting") {
      return;
    }

    const timer = setTimeout(() => {
      setExtendedVisible(true);
    }, 1500);

    return () => clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (phase !== "succeeded") {
      return;
    }

    const path = pathRef.current;
    if (!path) {
      return;
    }

    try {
      const length = Math.ceil(path.getTotalLength()) + 1;
      path.style.strokeDasharray = String(length);
      path.style.strokeDashoffset = String(length);
      void path.getBoundingClientRect();
      path.style.strokeDashoffset = "";
    } catch {
      // Fallback para ambientes de teste sem geometria SVG completa
    }
  }, [phase]);

  const isBusy = phase === "submitting";
  const isSucceeded = phase === "succeeded";

  return (
    <>
      <button
        type="submit"
        className={`auth-submit-btn${isSucceeded ? " is-succeeded" : ""}`}
        disabled={isBusy || isSucceeded}
        aria-busy={isBusy || undefined}
      >
        {isBusy ? (
          <>
            <span className="t-matrix" data-variant="scan" aria-hidden="true">
              {MATRIX_DOTS.map((dot) => (
                <i key={dot.idx} data-col={dot.col} />
              ))}
            </span>
            <span className="t-shimmer" data-text={loadingLabel}>
              {loadingLabel}
            </span>
          </>
        ) : isSucceeded ? (
          <>
            <span className="t-success-check" data-state="in" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none">
                <path
                  ref={pathRef}
                  d="M5 12.5l4.5 4.5L19 7.5"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span>{resolvedSuccessLabel}</span>
          </>
        ) : (
          <span>{idleLabel}</span>
        )}
      </button>

      <div className="auth-extended-status" aria-live="polite">
        {isBusy && extendedVisible ? (
          <span
            className="t-shimmer t-shimmer--status"
            data-text={extendedLabel}
          >
            {extendedLabel}
          </span>
        ) : null}
      </div>
    </>
  );
}
