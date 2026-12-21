"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import Link from "next/link";
import { Check, Copy, EyeOff, KeyRound, ShieldAlert, Trash2 } from "lucide-react";
import { useLocale, useT } from "@/i18n/client";
import {
  authApiClient,
  type CreateApiTokenSuccessDto,
} from "@/lib/client/auth-api";
import { formatFullDateTimePtBr } from "@/lib/client/jobs-format";

export const TOKEN_EXPIRATION_OPTIONS = [30, 90, 180, 365] as const;
export type TokenExpirationDays = (typeof TOKEN_EXPIRATION_OPTIONS)[number];
export const DEFAULT_TOKEN_EXPIRATION_DAYS: TokenExpirationDays = 90;

export function buildMcpServerUrl(origin: string): string {
  const trimmed = origin.trim().replace(/\/+$/, "");
  return trimmed ? `${trimmed}/api/mcp` : "/api/mcp";
}

export function buildMcpConfigJson(mcpUrl: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        radardev: {
          transport: "streamable-http",
          url: mcpUrl,
          headers: {
            Authorization: "Bearer ${RADARDEV_BOT_TOKEN}",
          },
        },
      },
    },
    null,
    2
  );
}

interface CopyButtonProps {
  value: string;
  ariaLabel: string;
  copyLabel: string;
  copiedText: string;
  copyFailedText: string;
  testId?: string;
}

function CopyButton({
  value,
  ariaLabel,
  copyLabel,
  copiedText,
  copyFailedText,
  testId,
}: CopyButtonProps) {
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    if (!value) {
      return;
    }

    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }

    try {
      await navigator.clipboard.writeText(value);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }

    timerRef.current = setTimeout(() => {
      setStatus("idle");
    }, 2000);
  }

  return (
    <span className="integration-copy-wrap">
      <button
        type="button"
        className="portal-btn portal-btn--secondary integration-copy-btn"
        aria-label={ariaLabel}
        data-testid={testId}
        data-copied={status === "copied" ? "true" : undefined}
        data-failed={status === "failed" ? "true" : undefined}
        onClick={() => void handleCopy()}
      >
        {status === "copied" ? (
          <Check size={15} strokeWidth={2} aria-hidden="true" />
        ) : (
          <Copy size={15} strokeWidth={2} aria-hidden="true" />
        )}
        <span>{copyLabel}</span>
      </button>
      <span
        className="integration-copy-status"
        role="status"
        data-visible={status !== "idle" ? "true" : "false"}
      >
        {status === "copied"
          ? copiedText
          : status === "failed"
            ? copyFailedText
            : ""}
      </span>
    </span>
  );
}

function subscribeOrigin() {
  return () => {};
}

function getClientOriginSnapshot() {
  return typeof window !== "undefined" ? window.location.origin : "";
}

interface BotIntegrationClientProps {
  userName: string;
  userEmail: string;
  fallbackOrigin: string;
}

export function BotIntegrationClient({
  userName,
  userEmail,
  fallbackOrigin,
}: BotIntegrationClientProps) {
  const t = useT();
  const locale = useLocale();
  const [expiresInDays, setExpiresInDays] = useState<TokenExpirationDays>(
    DEFAULT_TOKEN_EXPIRATION_DAYS
  );
  const [submitting, setSubmitting] = useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [revokedAt, setRevokedAt] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<{
    status: number;
    message: string;
  } | null>(null);
  const [generatedToken, setGeneratedToken] =
    useState<CreateApiTokenSuccessDto | null>(null);
  const origin = useSyncExternalStore(
    subscribeOrigin,
    getClientOriginSnapshot,
    () => fallbackOrigin
  );

  useEffect(() => {
    return () => {
      // Nunca manter token em memória após sair da página.
      setGeneratedToken(null);
    };
  }, []);

  const mcpUrl = buildMcpServerUrl(origin);
  const mcpConfigJson = buildMcpConfigJson(mcpUrl);

  async function handleGenerateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }

    setSubmitting(true);
    setErrorState(null);
    setGeneratedToken(null);
    setRevokedAt(null);
    setConfirmingRevoke(false);

    const result = await authApiClient.createApiToken({ expiresInDays });
    setSubmitting(false);

    if (!result.ok) {
      setErrorState({
        status: result.status,
        message: result.message,
      });
      return;
    }

    setGeneratedToken(result.data);
  }

  async function handleConfirmRevoke() {
    if (revoking || submitting) {
      return;
    }

    setRevoking(true);
    setErrorState(null);
    setRevokedAt(null);

    const result = await authApiClient.revokeApiTokens();
    setRevoking(false);

    if (!result.ok) {
      setErrorState({
        status: result.status,
        message: result.message,
      });
      return;
    }

    setGeneratedToken(null);
    setConfirmingRevoke(false);
    setRevokedAt(result.data.revokedAt);
  }

  return (
    <main id="conteudo-principal" className="portal-page-main">
      <div className="container">
        <header className="portal-page-header">
          <div>
            <h1 className="portal-page-title">{t("integration.title")}</h1>
            <p className="portal-page-subtitle">
              {t("integration.subtitle", { userName, userEmail })}
            </p>
          </div>
        </header>

        <div className="integration-grid">
          <section
            className="integration-card"
            aria-labelledby="integration-token-heading"
          >
            <div className="integration-card-header">
              <KeyRound size={20} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <h2
                  id="integration-token-heading"
                  className="integration-card-title"
                >
                  {t("integration.tokenCardTitle")}
                </h2>
                <p className="integration-card-desc">
                  {t("integration.tokenCardDescription")}
                </p>
              </div>
            </div>

            <form
              className="integration-form"
              onSubmit={(event) => void handleGenerateSubmit(event)}
            >
              <div className="integration-field">
                <label
                  htmlFor="token-expiration-select"
                  className="integration-label"
                >
                  {t("integration.expirationLabel")}
                </label>
                <div className="integration-form-row">
                  <select
                    id="token-expiration-select"
                    name="expiresInDays"
                    className="integration-select"
                    value={expiresInDays}
                    disabled={submitting}
                    onChange={(event) =>
                      setExpiresInDays(
                        Number(event.target.value) as TokenExpirationDays
                      )
                    }
                  >
                    {TOKEN_EXPIRATION_OPTIONS.map((days) => (
                      <option key={days} value={days}>
                        {t("integration.daysOption", { days })}
                      </option>
                    ))}
                  </select>

                  <button
                    type="submit"
                    className="portal-btn portal-btn--primary"
                    disabled={submitting}
                    data-testid="generate-token-btn"
                  >
                    {submitting
                      ? t("integration.generatingButton")
                      : t("integration.generateButton")}
                  </button>
                </div>
              </div>
            </form>

            <div className="integration-notice" role="note">
              <ShieldAlert size={18} strokeWidth={1.8} aria-hidden="true" />
              <div>
                <p className="integration-notice-title">
                  {t("integration.onceWarningTitle")}
                </p>
                <p className="integration-notice-body">
                  {t("integration.onceWarningBody")}
                </p>
              </div>
            </div>

            <div className="integration-revoke-section">
              {!confirmingRevoke ? (
                <button
                  type="button"
                  className="portal-btn portal-btn--danger-outline"
                  disabled={submitting || revoking}
                  aria-expanded="false"
                  aria-controls="revoke-tokens-confirm"
                  data-testid="revoke-tokens-btn"
                  onClick={() => {
                    setErrorState(null);
                    setRevokedAt(null);
                    setConfirmingRevoke(true);
                  }}
                >
                  <Trash2 size={15} strokeWidth={1.8} aria-hidden="true" />
                  <span>{t("integration.revokeButton")}</span>
                </button>
              ) : (
                <div
                  id="revoke-tokens-confirm"
                  className="integration-revoke-confirm"
                  role="region"
                  aria-label={t("integration.revokeButton")}
                  data-testid="revoke-tokens-confirm"
                >
                  <p className="integration-notice-body">
                    {t("integration.revokeConfirmPrompt")}
                  </p>
                  <div className="integration-result-actions">
                    <button
                      type="button"
                      className="portal-btn portal-btn--danger-outline"
                      disabled={revoking || submitting}
                      aria-busy={revoking}
                      data-testid="confirm-revoke-tokens-btn"
                      onClick={() => void handleConfirmRevoke()}
                    >
                      {revoking
                        ? t("integration.revokingButton")
                        : t("integration.revokeConfirmButton")}
                    </button>
                    <button
                      type="button"
                      className="portal-btn portal-btn--secondary"
                      disabled={revoking}
                      data-testid="cancel-revoke-tokens-btn"
                      onClick={() => setConfirmingRevoke(false)}
                    >
                      {t("integration.revokeCancelButton")}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {revokedAt ? (
              <div
                className="integration-token-result"
                role="status"
                data-testid="revoke-tokens-success"
              >
                <span>
                  {t("integration.revokeSuccess", {
                    date: formatFullDateTimePtBr(revokedAt, locale),
                  })}
                </span>
              </div>
            ) : null}

            {errorState ? (
              <div className="portal-alert" role="alert">
                <span>{errorState.message}</span>
                {errorState.status === 401 ? (
                  <Link
                    href="/entrar?next=/integracao"
                    className="portal-btn portal-btn--primary"
                  >
                    {t("integration.loginAgain")}
                  </Link>
                ) : null}
              </div>
            ) : null}

            {generatedToken ? (
              <div
                className="integration-token-result"
                data-testid="generated-token-panel"
              >
                <div className="integration-result-top">
                  <span className="integration-label">
                    {t("integration.generatedLabel")}
                  </span>
                  <span className="integration-expiry">
                    {t("integration.expiresAtLabel", {
                      date: formatFullDateTimePtBr(
                        generatedToken.expiresAt,
                        locale
                      ),
                    })}
                  </span>
                </div>

                <div className="integration-code-row">
                  <code
                    className="integration-code-inline"
                    data-testid="generated-token-value"
                  >
                    {generatedToken.token}
                  </code>
                  <CopyButton
                    value={generatedToken.token}
                    ariaLabel={t("integration.copyTokenAria")}
                    copyLabel={t("integration.copyButton")}
                    copiedText={t("integration.copiedStatus")}
                    copyFailedText={t("integration.copyFailedStatus")}
                    testId="copy-token-btn"
                  />
                </div>

                <div className="integration-result-actions">
                  <button
                    type="button"
                    className="portal-btn portal-btn--secondary"
                    onClick={() => setGeneratedToken(null)}
                  >
                    <EyeOff size={15} strokeWidth={1.8} aria-hidden="true" />
                    <span>{t("integration.clearTokenButton")}</span>
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <section
            className="integration-card"
            aria-labelledby="integration-mcp-heading"
          >
            <div className="integration-card-header">
              <div>
                <h2
                  id="integration-mcp-heading"
                  className="integration-card-title"
                >
                  {t("integration.mcpCardTitle")}
                </h2>
                <p className="integration-card-desc">
                  {t("integration.mcpCardDescription")}
                </p>
              </div>
            </div>

            <div className="integration-field">
              <span className="integration-label">
                {t("integration.mcpUrlLabel")}
              </span>
              <div className="integration-code-row">
                <code
                  className="integration-code-inline"
                  data-testid="mcp-url-value"
                >
                  {mcpUrl}
                </code>
                <CopyButton
                  value={mcpUrl}
                  ariaLabel={t("integration.copyMcpUrlAria")}
                  copyLabel={t("integration.copyButton")}
                  copiedText={t("integration.copiedStatus")}
                  copyFailedText={t("integration.copyFailedStatus")}
                  testId="copy-mcp-url-btn"
                />
              </div>
            </div>

            <div className="integration-field">
              <div className="integration-code-header">
                <span className="integration-label">
                  {t("integration.configExampleLabel")}
                </span>
                <CopyButton
                  value={mcpConfigJson}
                  ariaLabel={t("integration.copyConfigAria")}
                  copyLabel={t("integration.copyButton")}
                  copiedText={t("integration.copiedStatus")}
                  copyFailedText={t("integration.copyFailedStatus")}
                  testId="copy-mcp-config-btn"
                />
              </div>
              <pre className="integration-code-block" tabIndex={0}>
                <code>{mcpConfigJson}</code>
              </pre>
            </div>

            <div className="integration-field">
              <span className="integration-label">
                {t("integration.toolsListLabel")}
              </span>
              <ul
                className="integration-tools-list"
                data-testid="mcp-tools-list"
              >
                <li>
                  <code>search_jobs</code> — {t("integration.toolSearchJobs")}
                </li>
                <li>
                  <code>get_job</code> — {t("integration.toolGetJob")}
                </li>
                <li>
                  <code>mark_applied</code> — {t("integration.toolMarkApplied")}
                </li>
                <li>
                  <code>list_my_applications</code> —{" "}
                  {t("integration.toolListMyApplications")}
                </li>
                <li>
                  <code>get_profile</code> — {t("integration.toolGetProfile")}
                </li>
                <li>
                  <code>score_job</code> — {t("integration.toolScoreJob")}
                </li>
                <li>
                  <code>save_draft</code> — {t("integration.toolSaveDraft")}
                </li>
              </ul>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
