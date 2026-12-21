"use client";

import { useEffect, useState, type FormEvent } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import { useT } from "@/i18n/client";
import { aiApiClient } from "@/lib/client/ai-api";
import {
  AI_CREDENTIAL_LIMITS,
  type AiCredentialStatusDto,
  type AiProvider,
} from "@/services/ai/schemas";

export function AiCredentialsSection({
  onUnauthorized,
}: {
  onUnauthorized: () => void;
}) {
  const t = useT();
  const [loading, setLoading] = useState(true);
  const [credentials, setCredentials] = useState<AiCredentialStatusDto[]>([]);
  const [provider, setProvider] = useState<AiProvider>("openai");
  const [apiKey, setApiKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [status, setStatus] = useState<{
    kind: "success" | "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void aiApiClient.getCredentials().then((res) => {
      if (!active) return;
      setLoading(false);
      if (!res.ok) {
        if (res.status === 401) {
          onUnauthorized();
        }
        return;
      }
      setCredentials(res.data.credentials);
      if (res.data.provider) {
        setProvider(res.data.provider);
      }
    });
    return () => {
      active = false;
    };
  }, [onUnauthorized]);

  const activeCred =
    credentials.find((c) => c.provider === provider) ?? credentials[0] ?? null;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (saving || !apiKey.trim()) return;
    setSaving(true);
    setStatus(null);

    const res = await aiApiClient.saveCredential({
      provider,
      apiKey: apiKey.trim(),
    });
    setSaving(false);

    if (!res.ok) {
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      setStatus({ kind: "error", message: res.message });
      return;
    }

    setApiKey("");
    setCredentials((prev) => {
      const filtered = prev.filter((c) => c.provider !== res.data.provider);
      return [res.data, ...filtered];
    });
    setStatus({
      kind: "success",
      message: t("ai.saveKeySuccess", { last4: res.data.keyLast4 }),
    });
  }

  async function handleRemove() {
    if (removing || !activeCred) return;
    setRemoving(true);
    setStatus(null);

    const res = await aiApiClient.deleteCredential(activeCred.provider);
    setRemoving(false);

    if (!res.ok) {
      if (res.status === 401) {
        onUnauthorized();
        return;
      }
      setStatus({ kind: "error", message: res.message });
      return;
    }

    setCredentials((prev) =>
      prev.filter((c) => c.provider !== activeCred.provider)
    );
    setStatus({ kind: "success", message: t("ai.removeKeySuccess") });
  }

  function providerLabel(p: AiProvider): string {
    return p === "openai" ? t("ai.providerOpenai") : t("ai.providerAnthropic");
  }

  return (
    <section
      className="profile-card"
      aria-labelledby="profile-ai-title"
      data-testid="profile-ai-section"
    >
      <div className="profile-card-header">
        <h2 id="profile-ai-title" className="profile-card-title">
          {t("ai.sectionTitle")}
        </h2>
        <p className="profile-card-desc">{t("ai.sectionDescription")}</p>
        <p className="profile-card-desc" data-testid="profile-ai-privacy-notice">
          {t("ai.privacyNotice")}
        </p>
      </div>

      {!loading && (
        <p className="profile-card-desc" data-testid="profile-ai-status-text">
          {activeCred
            ? t("ai.configuredStatus", {
                provider: providerLabel(activeCred.provider),
                last4: activeCred.keyLast4,
              })
            : t("ai.notConfiguredStatus")}
        </p>
      )}

      <form onSubmit={(e) => void handleSave(e)} className="profile-grid">
        <div className="profile-field">
          <label htmlFor="profile-ai-provider" className="profile-label">
            {t("ai.providerLabel")}
          </label>
          <select
            id="profile-ai-provider"
            className="profile-input"
            value={provider}
            onChange={(e) => setProvider(e.target.value as AiProvider)}
            data-testid="profile-ai-provider-select"
          >
            <option value="openai">{t("ai.providerOpenai")}</option>
            <option value="anthropic">{t("ai.providerAnthropic")}</option>
          </select>
        </div>

        <div className="profile-field">
          <label htmlFor="profile-ai-key" className="profile-label">
            {t("ai.apiKeyLabel")}
          </label>
          <input
            id="profile-ai-key"
            type="password"
            className="profile-input"
            autoComplete="off"
            spellCheck={false}
            maxLength={AI_CREDENTIAL_LIMITS.apiKeyMax}
            placeholder={t("ai.apiKeyPlaceholder")}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            data-testid="profile-ai-key-input"
          />
        </div>

        <div className="profile-data-actions">
          <button
            type="submit"
            className="portal-btn portal-btn--primary"
            disabled={
              saving || apiKey.trim().length < AI_CREDENTIAL_LIMITS.apiKeyMin
            }
            data-testid="profile-ai-save-button"
          >
            <KeyRound size={16} aria-hidden="true" />
            <span>
              {saving ? t("ai.savingKeyButton") : t("ai.saveKeyButton")}
            </span>
          </button>

          {activeCred && (
            <button
              type="button"
              className="portal-btn portal-btn--danger-outline"
              disabled={removing}
              onClick={() => void handleRemove()}
              data-testid="profile-ai-remove-button"
            >
              <Trash2 size={16} aria-hidden="true" />
              <span>
                {removing
                  ? t("ai.removingKeyButton")
                  : t("ai.removeKeyButton")}
              </span>
            </button>
          )}
        </div>
      </form>

      {status && (
        <p
          className={
            status.kind === "error"
              ? "profile-feedback profile-feedback--error"
              : "profile-feedback profile-feedback--success"
          }
          role="status"
          data-testid="profile-ai-feedback"
        >
          {status.message}
        </p>
      )}
    </section>
  );
}
