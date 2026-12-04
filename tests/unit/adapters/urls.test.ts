import { describe, it, expect } from "vitest";
import { approvedUrl, canonicalizeUrl } from "@/adapters/urls";
import { buildValidatedExternalLink } from "@/services/jobs/external-links";

const hosts = { exact: ["portal.gupy.io"], subdomains: ["gupy.io"] };
describe("source links: HTTPS and exact host boundaries", () => {
  it.each([
    "http://portal.gupy.io/jobs/1", "javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd",
    "https://evilgupy.io/jobs/1", "https://gupy.io.evil.example/", "https://portal.gupy.io@evil.example/",
    "https://user:password@portal.gupy.io/", "https://portal.gupy.io:444/", "https://portal.gupy.io./",
    "https://portal.gupy.io\\@evil.example/", "https://portal.gupy.io\n/", " https://portal.gupy.io/",
    "https://127.0.0.1/", "https://2130706433/", "https://0x7f000001/", "https://0177.0.0.1/",
    "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://169.254.169.254/", "https://100.100.100.200/",
    "https://localhost/", "https://metadata.google.internal/", "https://a.local/", "https://a.internal/",
    "https://%70ortal.gupy.io/", "https://portal.gupу.io/", "https://portal.gupy.io%00.evil.example/",
  ])("rejects %s", (url) => {
    expect(approvedUrl(url, hosts)).toBeNull();
  });
  it("normalizes ASCII host/default port and preserves functional query IDs", () => {
    expect(approvedUrl("https://TENANT.gupy.io:443/jobs/1", hosts)).toBe("https://tenant.gupy.io/jobs/1");
    expect(canonicalizeUrl("https://tenant.gupy.io/jobs/1?utm_source=x&gh_jid=42#top")).toBe("https://tenant.gupy.io/jobs/1?gh_jid=42");
  });
  it("explicit quarantine never falls back to a different application destination", () => {
    expect(buildValidatedExternalLink({ applicationUrl: null, canonicalUrl: "https://freehire.me/jobs/fixture", attributionText: "Freehire", attributionUrl: "https://freehire.me/jobs/fixture", linkRelPolicy: "noopener_noreferrer" })).toBeNull();
  });
});
