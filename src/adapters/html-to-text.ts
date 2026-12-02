import { parse, HTMLElement, TextNode } from "node-html-parser";
import { adapterError } from "./safe-http";

export const MAX_DESCRIPTION_CHARS = 100_000;

/** Parsing only; this tree is never inserted in a browser or exposed as HTML. */
export function htmlToText(html: string): string {
  if (html.length > MAX_DESCRIPTION_CHARS) throw adapterError("oversize", "description_oversize");
  const root = parse(html, { blockTextElements: { script: true, style: true } });
  root.querySelectorAll("script,style,template,iframe,object,embed,svg,form").forEach((node) => node.remove());
  const blocks = new Set(["P", "DIV", "BR", "LI", "UL", "OL", "SECTION", "ARTICLE", "H1", "H2", "H3", "H4", "H5", "H6", "TR", "TD", "TH", "BLOCKQUOTE", "PRE"]);
  function walk(node: HTMLElement | TextNode): string {
    if (node instanceof TextNode) return node.textContent;
    const content = node.childNodes.map((child) => child instanceof HTMLElement || child instanceof TextNode ? walk(child) : "").join("");
    return blocks.has(node.tagName) ? `\n${content}\n` : content;
  }
  const text = walk(root).replace(/[ \t\r\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (text.length > MAX_DESCRIPTION_CHARS) throw adapterError("oversize", "description_oversize");
  return text;
}
