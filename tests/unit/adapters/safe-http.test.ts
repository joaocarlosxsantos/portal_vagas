import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchProgramathorHtml, fetchSourceJson, MAX_HTML_BYTES, MAX_JSON_BYTES } from "@/adapters/safe-http";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const signal = () => new AbortController().signal;
describe("fixed endpoint HTTP boundary", () => {
  it.each(["https://169.254.169.254/latest/meta-data", "https://portal.gupy.io/api/job-search/jobs", "https://evil.example/"])("blocks redirects to %s without second request", async (location) => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location } })); vi.stubGlobal("fetch", fetch);
    await expect(fetchSourceJson("gupy", {}, signal())).rejects.toMatchObject({ errorCode: "redirect_blocked" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1]).toMatchObject({ redirect: "manual", credentials: "omit", headers: { accept: "application/json" } });
  });
  it("URL-looking cursor/query values remain query data on the fixed path", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({})); vi.stubGlobal("fetch", fetch);
    await fetchSourceJson("gupy", { offset: "https://evil.example/path?next=1" }, signal());
    const url = fetch.mock.calls[0][0] as URL;
    expect(url.origin + url.pathname).toBe("https://portal.gupy.io/api/job-search/jobs");
    expect(url.searchParams.get("offset")).toBe("https://evil.example/path?next=1");
    await expect(fetchSourceJson("gupy", { next: "https://evil.example" }, signal())).rejects.toMatchObject({ errorCode: "untrusted_query" });
  });
  it.each([true, false])("rejects oversized decoded stream with content-length=%s", async (header) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x".repeat(MAX_JSON_BYTES + 1), { headers: { "content-type": "application/json", ...(header ? { "content-length": String(MAX_JSON_BYTES + 1) } : {}) } })));
    await expect(fetchSourceJson("gupy", {}, signal())).rejects.toMatchObject({ category: "oversize" });
  });
  it.each([true, false])("rejects ProgramaThor HTML above 4 MiB with content-length=%s", async (header) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x".repeat(MAX_HTML_BYTES + 1), {
      headers: { "content-type": "text/html", ...(header ? { "content-length": String(MAX_HTML_BYTES + 1) } : {}) },
    })));
    await expect(fetchProgramathorHtml({ kind: "listing", page: 1 }, signal())).rejects.toMatchObject({ category: "oversize", errorCode: "payload_oversize" });
  });
  it("honors abort even when fetch never settles", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise(() => {})));
    const controller = new AbortController(); const promise = fetchSourceJson("gupy", {}, controller.signal); controller.abort();
    await expect(promise).rejects.toMatchObject({ errorCode: "http_timeout_or_aborted" });
  });
  it.each([401, 403, 429, 500, 422])("classifies HTTP %i without logging body", async (status) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("private body", { status, headers: { "retry-after": "120" } })));
    await expect(fetchSourceJson("gupy", {}, signal())).rejects.toMatchObject({ category: status === 401 || status === 403 ? "auth_blocked" : status === 429 ? "rate_limit" : status === 500 ? "transient" : "client_config", retryAfterSeconds: 120 });
  });
  it("enforces the eight second timeout even if fetch ignores its signal", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockImplementation(() => new Promise(() => {})));
    const pending = expect(fetchSourceJson("gupy", {}, signal())).rejects.toMatchObject({ errorCode: "http_timeout_or_aborted" });
    await vi.advanceTimersByTimeAsync(8000); await pending;
  });
  it("interrupts a stalled payload stream on caller abort", async () => {
    const body = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode("{")); } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body, { headers: { "content-type": "application/json" } })));
    const controller = new AbortController();
    const pending = expect(fetchSourceJson("gupy", {}, controller.signal)).rejects.toMatchObject({ errorCode: "http_timeout_or_aborted" });
    await new Promise((resolve) => setTimeout(resolve, 5)); controller.abort(); await pending;
  });
  it("rejects malformed JSON and unexpected HTML without executing it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{", { headers: { "content-type": "application/json" } })));
    await expect(fetchSourceJson("gupy", {}, signal())).rejects.toMatchObject({ errorCode: "invalid_json" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("<script>bad</script>")));
    await expect(fetchSourceJson("gupy", {}, signal())).rejects.toMatchObject({ errorCode: "invalid_content_type" });
  });
});
