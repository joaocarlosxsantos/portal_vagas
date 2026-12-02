"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { authApiClient, type AuthApiResult } from "@/lib/client/auth-api";

interface LogoutButtonProps {
  className?: string;
  onLogout?: () => Promise<AuthApiResult<void>>;
}

function formatLogoutErrorMessage(rawMessage?: string): string {
  const base = rawMessage?.trim();
  if (!base) {
    return "Não foi possível encerrar a sessão agora. Tente novamente.";
  }
  return /tente novamente/i.test(base) ? base : `${base} Tente novamente.`;
}

export function LogoutButton({ className, onLogout }: LogoutButtonProps) {
  const router = useRouter();
  const errorId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleLogout() {
    if (submitting) {
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const result = await (onLogout ? onLogout() : authApiClient.logout());
      if (result.ok && result.status === 204) {
        router.push("/entrar");
        router.refresh();
        return;
      }

      const fallbackMessage = result.ok
        ? "Não foi possível confirmar o encerramento da sessão."
        : result.message;
      setErrorMessage(formatLogoutErrorMessage(fallbackMessage));
    } catch {
      setErrorMessage(
        "Não foi possível encerrar a sessão agora. Tente novamente."
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="logout-control">
      <button
        type="button"
        className={className ?? "nav-link nav-link--secondary"}
        onClick={handleLogout}
        disabled={submitting}
        aria-busy={submitting || undefined}
        aria-describedby={errorMessage ? errorId : undefined}
        data-testid="logout-button"
      >
        <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
        <span>{submitting ? "Saindo..." : "Sair"}</span>
      </button>

      {errorMessage ? (
        <p
          id={errorId}
          className="logout-error"
          role="alert"
          aria-live="polite"
          data-testid="logout-error"
        >
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
