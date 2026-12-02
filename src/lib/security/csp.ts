export interface BuildCspOptions {
  nonce: string;
  isDevelopment: boolean;
  upgradeInsecureRequests: boolean;
}

export function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64");
}

export function buildCspHeader(options: BuildCspOptions): string {
  const scriptSrc = options.isDevelopment
    ? `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic' 'unsafe-eval'`
    : `script-src 'self' 'nonce-${options.nonce}' 'strict-dynamic'`;

  const styleSrc = options.isDevelopment
    ? `style-src 'self' 'unsafe-inline'`
    : `style-src 'self' 'nonce-${options.nonce}'`;

  const directives = [
    "default-src 'self'",
    scriptSrc,
    styleSrc,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];

  if (options.upgradeInsecureRequests) {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}
