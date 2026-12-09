import { describe, expect, it } from "vitest";
import { ValidationError } from "@/lib/errors";
import {
  assertSafeExternalHttpsUrl,
  buildValidatedExternalLink,
  mapLinkRelPolicyToHtmlRel,
  validateSafeExternalHttpsUrl,
} from "@/services/jobs/external-links";

describe("jobs external link validation and rel policy", () => {
  it("aceita URLs HTTPS públicas válidas incluindo porta 443 implícita e domínios de fixture", () => {
    expect(
      validateSafeExternalHttpsUrl("https://boards.greenhouse.io/company/jobs/123?utm=radardev")
    ).toBe("https://boards.greenhouse.io/company/jobs/123?utm=radardev");

    expect(
      validateSafeExternalHttpsUrl("https://empresa.gupy.io:443/jobs/456")
    ).toBe("https://empresa.gupy.io/jobs/456");

    expect(validateSafeExternalHttpsUrl("https://example.invalid/jobs/1")).toBe(
      "https://example.invalid/jobs/1"
    );
  });

  it("bloqueia http, javascript, data, userinfo, portas customizadas, localhost, IPs e homóglifos não-ASCII", () => {
    const unsafeUrls = [
      "",
      "   ",
      null,
      undefined,
      "http://boards.greenhouse.io/job/1",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "https://user:pass@boards.greenhouse.io/job/1",
      "https://boards.greenhouse.io:8443/job/1",
      "https://localhost/jobs/1",
      "https://sub.localhost/jobs/1",
      "https://api.internal/jobs/1",
      "https://service.local/jobs/1",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://127.0.0.1/jobs/1",
      "https://169.254.169.254/latest/meta-data/",
      "https://2130706433/jobs/1",
      "https://0x7f000001/jobs/1",
      "https://[::1]/jobs/1",
      "https://еxample.com/jobs/1", // Cyrillic 'е' homoglyph
      "https://xn--xample-e1a.com/jobs/1",
      "https://intranet/jobs/1",
    ];

    for (const candidate of unsafeUrls) {
      expect(validateSafeExternalHttpsUrl(candidate)).toBeNull();
    }

    expect(() =>
      assertSafeExternalHttpsUrl("http://insecure.example.com/job", "applicationUrl")
    ).toThrow(ValidationError);
  });

  it("prioriza applicationUrl validada sobre canonicalUrl e mapeia link_rel_policy", () => {
    expect(mapLinkRelPolicyToHtmlRel("noopener_noreferrer")).toBe(
      "noopener noreferrer"
    );
    expect(mapLinkRelPolicyToHtmlRel("noopener_noreferrer_nofollow")).toBe(
      "noopener noreferrer nofollow"
    );

    const link = buildValidatedExternalLink({
      applicationUrl: "https://apply.company.com/roles/42",
      canonicalUrl: "https://aggregator.com/roles/42",
      attributionText: "Via Greenhouse",
      attributionUrl: "https://boards.greenhouse.io/company",
      linkRelPolicy: "noopener_noreferrer_nofollow",
    });

    expect(link).toEqual({
      url: "https://apply.company.com/roles/42",
      rel: "noopener noreferrer nofollow",
      relPolicy: "noopener_noreferrer_nofollow",
      attributionText: "Via Greenhouse",
      attributionUrl: "https://boards.greenhouse.io/company",
    });

    // Application URL maliciosa não cai em erro silencioso se canonical também for insegura
    expect(
      buildValidatedExternalLink({
        applicationUrl: "javascript:alert(1)",
        canonicalUrl: "http://evil.local/job",
        attributionText: "Via Evil",
        attributionUrl: null,
        linkRelPolicy: "noopener_noreferrer",
      })
    ).toBeNull();
  });
});

describe("buildValidatedExternalLink: null vs undefined", () => {
  const canonicalUrl = "https://boards.greenhouse.io/company/jobs/999";
  const base = {
    canonicalUrl,
    attributionText: null,
    attributionUrl: null,
    linkRelPolicy: null,
  };

  it("applicationUrl null não usa o canonicalUrl e retorna null", () => {
    expect(buildValidatedExternalLink({ ...base, applicationUrl: null })).toBeNull();
  });

  it("applicationUrl undefined cai no fallback para canonicalUrl", () => {
    expect(buildValidatedExternalLink({ ...base, applicationUrl: undefined })?.url).toBe(
      canonicalUrl
    );
  });
});
