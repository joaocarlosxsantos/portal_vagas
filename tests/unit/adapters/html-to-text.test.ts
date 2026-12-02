import { describe, it, expect } from "vitest";
import { htmlToText, MAX_DESCRIPTION_CHARS } from "@/adapters/html-to-text";

describe("inert bounded HTML to text", () => {
  it("removes active containers and ignores event attributes and URLs", () => {
    const text = htmlToText(`<div onclick="fetch('secret')">Hello</div><p>World &amp; team &#169;</p><ul><li>One</li><li>Two</li></ul><script>scriptBAD</script><style>styleBAD</style><template>templateBAD</template><iframe>iframeBAD</iframe><object>objectBAD</object><embed src="bad"><svg><text>svgBAD</text></svg><form>formBAD</form>`);
    expect(text).toContain("Hello\n"); expect(text).toContain("World & team ©");
    expect(text).toMatch(/One\n+Two/); expect(text).not.toMatch(/BAD|secret|onclick|fetch/);
  });
  it("decodes entity text without interpreting it as a fresh HTML tree", () => {
    expect(htmlToText("&lt;script&gt;alert(1)&lt;/script&gt;")).toBe("<script>alert(1)</script>");
  });
  it("rejects oversize input instead of truncating", () => {
    expect(() => htmlToText("x".repeat(MAX_DESCRIPTION_CHARS + 1))).toThrow(/description_oversize/);
  });
});
