import "server-only";

const MAX_HIT_BODY_BYTES = 512;
const MAX_PATH_LENGTH = 256;
const INGEST_TIMEOUT_MS = 2000;

const STATIC_EXTENSION_REGEX =
  /\.(?:css|js|mjs|cjs|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|txt|xml|json|webmanifest|wasm|pdf)$/i;

function resolveSameOrigin(request: Request): string | null {
  const secFetchSite = request.headers
    .get("sec-fetch-site")
    ?.trim()
    .toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin") {
    return null;
  }

  const originHeader = request.headers.get("origin")?.trim();
  if (!originHeader || originHeader === "null") {
    return null;
  }

  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return null;
  }

  if (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") {
    return null;
  }

  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const hostHeader = request.headers.get("host")?.trim();
  let requestHost = forwardedHost || hostHeader;

  if (!requestHost) {
    try {
      requestHost = new URL(request.url).host;
    } catch {
      return null;
    }
  }

  if (!requestHost || parsedOrigin.host.toLowerCase() !== requestHost.toLowerCase()) {
    return null;
  }

  return parsedOrigin.origin;
}

async function readLimitedText(
  request: Request,
  maxBytes: number
): Promise<string | null> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      return null;
    }
    const declared = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(declared) || declared > maxBytes) {
      return null;
    }
  }

  if (!request.body) {
    return null;
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }

  if (totalBytes === 0) {
    return null;
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(combined);
  } catch {
    return null;
  }
}

export function normalizePulseHitPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") {
    return null;
  }

  const path = rawPath.trim();
  if (
    path.length < 1 ||
    path.length > MAX_PATH_LENGTH ||
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(path)
  ) {
    return null;
  }

  const pathnameOnly = path.split(/[?#]/, 1)[0] ?? path;
  if (pathnameOnly.includes("..")) {
    return null;
  }

  if (
    pathnameOnly === "/api" ||
    pathnameOnly.startsWith("/api/") ||
    pathnameOnly === "/_next" ||
    pathnameOnly.startsWith("/_next/")
  ) {
    return null;
  }

  if (STATIC_EXTENSION_REGEX.test(pathnameOnly)) {
    return null;
  }

  return path;
}

export interface HandlePulseHitOptions {
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
}

export async function forwardPulseHit(
  request: Request,
  options: HandlePulseHitOptions = {}
): Promise<void> {
  const env = options.env ?? process.env;
  const ingestUrl = env.PULSE_INGEST_URL?.trim() ?? "";
  const siteKey = env.PULSE_SITE_KEY?.trim() ?? "";

  if (!ingestUrl || !siteKey) {
    return;
  }

  const currentOrigin = resolveSameOrigin(request);
  if (!currentOrigin) {
    return;
  }

  const rawBody = await readLimitedText(request, MAX_HIT_BODY_BYTES);
  if (!rawBody) {
    return;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return;
  }

  const path = normalizePulseHitPath(
    (parsed as Record<string, unknown>).path
  );
  if (!path) {
    return;
  }

  const fetchImpl = options.fetchFn ?? fetch;
  try {
    await fetchImpl(ingestUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: currentOrigin,
      },
      body: JSON.stringify({ siteKey, path }),
      signal: AbortSignal.timeout(INGEST_TIMEOUT_MS),
    });
  } catch {
    // Silencia falhas de telemetria para nunca impactar a navegação
  }
}
