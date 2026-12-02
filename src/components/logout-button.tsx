"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { authApiClient } from "@/lib/client/auth-api";

interface LogoutButtonProps {
  className?: string;
}

export function LogoutButton({ className }: LogoutButtonProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);

  async function handleLogout() {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    try {
      await authApiClient.logout();
      router.push("/entrar");
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <button
      type="button"
      className={className ?? "nav-link nav-link--secondary"}
      onClick={handleLogout}
      disabled={submitting}
      aria-busy={submitting || undefined}
      data-testid="logout-button"
    >
      <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
      <span>{submitting ? "Saindo..." : "Sair"}</span>
    </button>
  );
}
