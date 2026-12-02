import { NextRequest, NextResponse } from "next/server";
import { buildCspHeader, generateCspNonce } from "./src/lib/security/csp.ts";

export function proxy(request: NextRequest): NextResponse {
  const nonce = generateCspNonce();
  const isDevelopment = process.env.NODE_ENV === "development";
  const appOrigin = process.env.APP_ORIGIN ?? "";
  const isHttps =
    request.nextUrl.protocol === "https:" || appOrigin.startsWith("https://");

  const cspValue = buildCspHeader({
    nonce,
    isDevelopment,
    upgradeInsecureRequests: isHttps && !isDevelopment,
  });

  // Sobrescreve qualquer header de nonce/CSP enviado pelo cliente.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete("x-nonce");
  requestHeaders.delete("content-security-policy");
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspValue);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set("Content-Security-Policy", cspValue);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );

  return response;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
