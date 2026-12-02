import { ValidationError } from "@/lib/errors";
import type { LinkRelPolicy } from "@/db/contracts";

const MAX_EXTERNAL_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata",
  "metadata.google.internal",
  "instance-data",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
  ".arpa",
  ".home",
  ".corp",
  ".lan",
  ".intranet",
] as const;

const REL_POLICY_HEADER_VALUES: Record<LinkRelPolicy, string> = {
  noopener_noreferrer: "noopener noreferrer",
  noopener_noreferrer_nofollow: "noopener noreferrer nofollow",
};

export interface ValidatedExternalLink {
  url: string;
  rel: string;
  relPolicy: LinkRelPolicy;
  attributionText: string | null;
  attributionUrl: string | null;
}

function extractRawAuthority(rawUrl: string): string {
  const afterScheme = rawUrl.slice("https://".length);
  const slashIndex = afterScheme.search(/[/?#]/);
  return slashIndex === -1 ? afterScheme : afterScheme.slice(0, slashIndex);
}

function isIpv4OrNumericHost(hostname: string): boolean {
  // Standard dotted quad IPv4
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) {
    return true;
  }
  // Single integer, hex, or octal host forms (e.g., 2130706433, 0x7f000001, 0177.0.0.1)
  if (/^(?:0x[0-9a-f]+|0[0-7]*|\d+)(?:\.(?:0x[0-9a-f]+|0[0-7]*|\d+))*$/i.test(hostname)) {
    return true;
  }
  return false;
}

function isValidPublicDnsHostname(hostname: string): boolean {
  if (!hostname || hostname.length > 253 || hostname.endsWith(".")) {
    return false;
  }

  const lower = hostname.toLowerCase();

  if (BLOCKED_HOSTNAMES.has(lower)) {
    return false;
  }

  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      return false;
    }
  }

  // Reject IPv6 brackets or colons
  if (lower.startsWith("[") || lower.includes(":")) {
    return false;
  }

  if (isIpv4OrNumericHost(lower)) {
    return false;
  }

  // Reject punycode/IDN homoglyph labels
  const labels = lower.split(".");
  if (labels.length < 2) {
    return false;
  }

  for (const label of labels) {
    if (
      label.length === 0 ||
      label.length > 63 ||
      label.startsWith("xn--") ||
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
    ) {
      return false;
    }
  }

  const tld = labels[labels.length - 1];
  return /^[a-z]{2,63}$/.test(tld);
}

export function validateSafeExternalHttpsUrl(
  rawUrl: string | null | undefined
): string | null {
  if (typeof rawUrl !== "string") {
    return null;
  }

  const trimmed = rawUrl.trim();
  if (
    trimmed.length === 0 ||
    trimmed.length > MAX_EXTERNAL_URL_LENGTH ||
    !/^https:\/\//i.test(trimmed)
  ) {
    return null;
  }

  // Reject whitespace, control chars, or non-ASCII homoglyphs in raw input
  if (/[^\u0021-\u007e]|\\/.test(trimmed)) {
    return null;
  }

  const rawAuthority = extractRawAuthority(trimmed);
  if (!rawAuthority || rawAuthority.includes("@")) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") {
    return null;
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return null;
  }

  if (parsed.port !== "" && parsed.port !== "443") {
    return null;
  }

  if (!isValidPublicDnsHostname(parsed.hostname)) {
    return null;
  }

  return parsed.toString();
}

export function assertSafeExternalHttpsUrl(
  rawUrl: string | null | undefined,
  fieldName = "url"
): string {
  const validated = validateSafeExternalHttpsUrl(rawUrl);
  if (!validated) {
    throw new ValidationError(
      `Invalid or unsafe external URL for ${fieldName}.`,
      undefined,
      { [fieldName]: "URL must be a valid public HTTPS link." }
    );
  }
  return validated;
}

export function mapLinkRelPolicyToHtmlRel(policy: LinkRelPolicy): string {
  return REL_POLICY_HEADER_VALUES[policy] ?? "noopener noreferrer";
}

export function normalizeLinkRelPolicy(
  raw: string | null | undefined
): LinkRelPolicy {
  if (raw === "noopener_noreferrer_nofollow") {
    return "noopener_noreferrer_nofollow";
  }
  return "noopener_noreferrer";
}

export function buildValidatedExternalLink(input: {
  applicationUrl: string | null | undefined;
  canonicalUrl: string | null | undefined;
  attributionText: string | null | undefined;
  attributionUrl: string | null | undefined;
  linkRelPolicy: string | null | undefined;
}): ValidatedExternalLink | null {
  const targetUrl = input.applicationUrl === null ? null :
    validateSafeExternalHttpsUrl(input.applicationUrl) ??
    validateSafeExternalHttpsUrl(input.canonicalUrl);

  if (!targetUrl) {
    return null;
  }

  const relPolicy = normalizeLinkRelPolicy(input.linkRelPolicy);
  const attributionText =
    typeof input.attributionText === "string" &&
    input.attributionText.trim().length > 0
      ? input.attributionText.trim().slice(0, 120)
      : null;

  return {
    url: targetUrl,
    rel: mapLinkRelPolicyToHtmlRel(relPolicy),
    relPolicy,
    attributionText,
    attributionUrl: validateSafeExternalHttpsUrl(input.attributionUrl),
  };
}
