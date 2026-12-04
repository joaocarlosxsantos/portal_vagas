import { adapterError } from "./safe-http";

export const MAX_DESCRIPTION_CHARS = 100_000;

const BLOCK_TAGS = new Set([
  "p", "div", "br", "li", "ul", "ol", "section", "article", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "td", "th", "blockquote", "pre",
]);
const OMIT_CONTENT_TAGS = new Set(["script", "style", "template", "iframe", "object", "svg", "form"]);
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "\u00a9", reg: "\u00ae",
  mdash: "\u2014", ndash: "\u2013", hellip: "\u2026", rsquo: "\u2019", lsquo: "\u2018", rdquo: "\u201d", ldquo: "\u201c",
};

function decodeText(text: string): string {
  return text.replace(/&(#(?:x[\da-f]+|\d+)|[a-z][a-z\d]+);/gi, (entity, name: string) => {
    if (name[0] === "#") {
      const hex = name[1]?.toLowerCase() === "x";
      const value = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return Number.isInteger(value) && value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff)
        ? String.fromCodePoint(value)
        : "\ufffd";
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
  });
}

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) signal.throwIfAborted();
}

/** Linear scanner; avoids building a potentially deep or quadratic HTML tree. */
export function htmlToText(html: string, signal?: AbortSignal): string {
  if (html.length > MAX_DESCRIPTION_CHARS) throw adapterError("oversize", "description_oversize");
  checkAbort(signal);

  const lowered = html.toLowerCase();
  const chunks: string[] = [];
  let cursor = 0;
  let scanned = 0;
  while (cursor < html.length) {
    if ((scanned & 1023) === 0) checkAbort(signal);
    const open = html.indexOf("<", cursor);
    const textEnd = open < 0 ? html.length : open;
    if (textEnd > cursor) { chunks.push(decodeText(html.slice(cursor, textEnd))); scanned += textEnd - cursor; }
    if (open < 0) break;

    if (html.startsWith("<!--", open)) {
      const commentEnd = html.indexOf("-->", open + 4);
      cursor = commentEnd < 0 ? html.length : commentEnd + 3;
      scanned += cursor - open;
      continue;
    }

    let end = open + 1;
    let quote = "";
    for (; end < html.length; end++) {
      const char = html[end]!;
      if (quote) { if (char === quote) quote = ""; }
      else if (char === "\"" || char === "'") quote = char;
      else if (char === ">") break;
    }
    if (end === html.length) {
      chunks.push(html.slice(open));
      break;
    }

    const token = html.slice(open + 1, end);
    const match = /^\s*\/?\s*([a-z][a-z\d:-]*)/i.exec(token);
    if (!match) chunks.push(html.slice(open, end + 1));
    else {
      const name = match[1]!.toLowerCase();
      const closing = /^\s*\//.test(token);
      if (!closing && OMIT_CONTENT_TAGS.has(name) && name !== "embed") {
        const closeStart = lowered.indexOf(`</${name}`, end + 1);
        if (closeStart < 0) { cursor = html.length; scanned += cursor - open; continue; }
        const closeEnd = html.indexOf(">", closeStart + name.length + 2);
        cursor = closeEnd < 0 ? html.length : closeEnd + 1;
        scanned += cursor - open;
        continue;
      }
      if (BLOCK_TAGS.has(name)) chunks.push("\n");
    }
    cursor = end + 1;
    scanned += cursor - open;
  }

  const text = chunks.join("").replace(/[ \t\r\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > MAX_DESCRIPTION_CHARS) throw adapterError("oversize", "description_oversize");
  return text;
}
