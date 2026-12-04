import { validateSafeExternalHttpsUrl } from "@/services/jobs/external-links";

export interface LinkHosts {
  readonly exact: readonly string[];
  readonly subdomains?: readonly string[];
}

/** Exact DNS labels only: a suffix never authorizes evilgupy.io. */
export function approvedUrl(raw: unknown, hosts: LinkHosts): string | null {
  if (typeof raw !== "string" || raw !== raw.trim() || /[\\\u0000-\u0020\u007f]/.test(raw)) return null;
  if (raw.match(/^https:\/\/([^/?#]*)/i)?.[1].includes("%")) return null;
  const safe = validateSafeExternalHttpsUrl(raw);
  if (!safe) return null;
  const host = new URL(safe).hostname;
  return hosts.exact.some((h) => host === h) ||
    (hosts.subdomains ?? []).some((h) => host.endsWith(`.${h}`)) ? safe : null;
}

/** Preserve functional IDs; only known tracking keys are discarded. */
export function canonicalizeUrl(raw: string): string {
  const url = new URL(raw);
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (/^utm_/i.test(key) || ["fbclid", "gclid", "ref", "ref_src"].includes(key.toLowerCase())) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.toString();
}
