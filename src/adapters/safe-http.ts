import "server-only";
import { SOURCE_CATALOG, type ImplementedSourceKey } from "./catalog";
import { approvedUrl } from "./urls";
import { parseRetryAfterSeconds, SyncAdapterError } from "@/services/sync/retry";

export const MAX_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_HTML_BYTES = 4 * 1024 * 1024;

export function adapterError(category: "malformed" | "oversize" | "client_config", code: string): SyncAdapterError {
  return new SyncAdapterError({ category, errorCode: code, message: `Fonte rejeitada: ${code}.` });
}

function parseRateLimitResetSeconds(raw: string | null, nowMs = Date.now()): number | null {
  if (!raw || !/^\d{1,15}$/.test(raw)) return null;
  const epochSeconds = Number(raw);
  if (!Number.isSafeInteger(epochSeconds)) return null;
  return Math.min(86_400, Math.max(1, Math.ceil(epochSeconds - nowMs / 1000)));
}

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/** Stream decoded bytes with an explicit cap before JSON.parse or HTML parsing. */
async function readBounded(response: Response, maxBytes: number, signal: AbortSignal): Promise<string> {
  const length = response.headers.get("content-length");
  if (length && /^\d+$/.test(length) && Number(length) > maxBytes) {
    void response.body?.cancel().catch(() => undefined);
    throw adapterError("oversize", "payload_oversize");
  }
  if (!response.body) throw adapterError("malformed", "empty_body");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let result = "";
  try {
    while (true) {
      const { done, value } = await abortable(reader.read(), signal);
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw adapterError("oversize", "payload_oversize");
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** No target URL, custom headers, credentials or endpoint policy from the caller. */
export async function fetchSourceJson(
  key: ImplementedSourceKey | "remoteok" | "himalayas" | "jobicy",
  query: Readonly<Record<string, string | number>>,
  signal: AbortSignal,
  githubRepository?: { readonly owner: string; readonly repo: string }
): Promise<unknown> {
  if (!Object.hasOwn(SOURCE_CATALOG, key)) throw adapterError("client_config", "untrusted_endpoint");
  const policy = SOURCE_CATALOG[key];
  const endpoint = new URL(policy.endpoint);
  const url = new URL(endpoint);
  if (key === "github-issues-br") {
    const allowed = ["backend-br/vagas", "dotnetdevbr/vagas", "frontendbr/vagas"];
    const repository = githubRepository ? `${githubRepository.owner}/${githubRepository.repo}` : "";
    if (!allowed.includes(repository)) throw adapterError("client_config", "untrusted_endpoint");
    url.pathname = `${endpoint.pathname}/${repository.split("/").map(encodeURIComponent).join("/")}/issues`;
  } else if (githubRepository) {
    throw adapterError("client_config", "untrusted_endpoint");
  }
  for (const [name, value] of Object.entries(query)) {
    if (!policy.queryKeys.includes(name) || String(value).length > 2048) throw adapterError("client_config", "untrusted_query");
    url.searchParams.set(name, String(value));
  }
  const approvedPath = key === "github-issues-br" ? /^\/repos\/(backend-br|dotnetdevbr|frontendbr)\/vagas\/issues$/ : null;
  if (!approvedUrl(url.toString(), { exact: [endpoint.hostname] }) || (approvedPath ? !approvedPath.test(url.pathname) : url.pathname !== endpoint.pathname)) throw adapterError("client_config", "untrusted_endpoint");
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), 8000);
  const combined = AbortSignal.any([signal, timeoutController.signal]);
  let response: Response;
  try {
    combined.throwIfAborted();
    const headers: Record<string, string> = { accept: key === "github-issues-br" ? "application/vnd.github.text+json" : "application/json" };
    if (key === "github-issues-br") {
      headers["X-GitHub-Api-Version"] = "2026-03-10";
      headers["User-Agent"] = "RadarDev/1.0";
      const token = process.env.GITHUB_JOBS_TOKEN?.trim();
      if (token) headers.authorization = `Bearer ${token}`;
    }
    response = await abortable(fetch(url, {
      method: "GET", redirect: "manual", credentials: "omit", cache: "no-store",
      headers, signal: combined,
    }), combined);
    // Fixed source policies disallow redirects; no second request or sensitive headers.
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => undefined);
      throw adapterError("client_config", "redirect_blocked");
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      const isGithubRateLimit = key === "github-issues-br" && (
        response.status === 429 ||
        (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")
      );
      throw new SyncAdapterError({
        category: isGithubRateLimit ? "rate_limit" : response.status === 401 || response.status === 403 ? "auth_blocked" : response.status === 429 ? "rate_limit" : response.status >= 500 ? "transient" : "client_config",
        errorCode: isGithubRateLimit ? "github_rate_limit" : `http_${response.status}`, httpStatus: response.status,
        retryAfterSeconds: parseRetryAfterSeconds(response.headers.get("retry-after")) ?? (key === "github-issues-br" ? parseRateLimitResetSeconds(response.headers.get("x-ratelimit-reset")) : null) ?? undefined,
        message: "HTTP upstream recusado.",
      });
    }
    const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (type !== "application/json") {
      void response.body?.cancel().catch(() => undefined);
      throw adapterError("malformed", "invalid_content_type");
    }
    const text = await readBounded(response, MAX_JSON_BYTES, combined);
    try { return JSON.parse(text); } catch { throw adapterError("malformed", "invalid_json"); }
  } catch (error) {
    if (combined.aborted) throw new SyncAdapterError({ category: "transient", errorCode: "http_timeout_or_aborted", message: "Consulta interrompida.", cause: error });
    if (error instanceof TypeError && error.message.includes("encoded data")) throw adapterError("malformed", "invalid_encoding");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch only fixed public ProgramaThor listing/detail paths; never accepts a URL from data. */
export async function fetchProgramathorHtml(
  page: { readonly kind: "listing"; readonly page: number } | { readonly kind: "detail"; readonly id: string; readonly slug: string },
  signal: AbortSignal,
  timeoutMs = 8000,
): Promise<string> {
  const url = new URL("https://programathor.com.br/jobs-city/remoto");
  if (page.kind === "listing") {
    if (!Number.isInteger(page.page) || page.page < 1 || page.page > 100) throw adapterError("client_config", "invalid_cursor");
    if (page.page > 1) url.searchParams.set("page", String(page.page));
  } else {
    if (!/^\d{1,12}$/.test(page.id) || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(page.slug)) throw adapterError("client_config", "invalid_detail_path");
    url.pathname = `/jobs/${encodeURIComponent(page.id)}-${page.slug.split("-").map(encodeURIComponent).join("-")}`;
  }
  if (!approvedUrl(url.toString(), { exact: ["programathor.com.br"] }) ||
      (page.kind === "listing" ? url.pathname !== "/jobs-city/remoto" : !/^\/jobs\/\d{1,12}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(url.pathname))) {
    throw adapterError("client_config", "untrusted_endpoint");
  }
  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
  const combined = AbortSignal.any([signal, timeoutController.signal]);
  try {
    combined.throwIfAborted();
    const response = await abortable(fetch(url, {
      method: "GET", redirect: "manual", credentials: "omit", cache: "no-store",
      headers: { accept: "text/html" }, signal: combined,
    }), combined);
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => undefined);
      throw adapterError("client_config", "redirect_blocked");
    }
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      throw new SyncAdapterError({
        category: response.status === 401 || response.status === 403 ? "auth_blocked" : response.status >= 500 ? "transient" : "client_config",
        errorCode: `http_${response.status}`, httpStatus: response.status, message: "HTTP upstream recusado.",
      });
    }
    const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
    if (type !== "text/html") {
      void response.body?.cancel().catch(() => undefined);
      throw adapterError("malformed", "invalid_content_type");
    }
    return await readBounded(response, MAX_HTML_BYTES, combined);
  } catch (error) {
    if (combined.aborted) throw new SyncAdapterError({ category: "transient", errorCode: "http_timeout_or_aborted", message: "Consulta interrompida.", cause: error });
    if (error instanceof TypeError && error.message.includes("encoded data")) throw adapterError("malformed", "invalid_encoding");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
