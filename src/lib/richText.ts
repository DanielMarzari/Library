import { italicParts } from "@/lib/quotes";

/**
 * Between how text is kept (plain, with *italics* marked by asterisks) and how
 * it looks in a box being written in (real italics).
 */

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Kept text, as something to put in a writing box. */
export function toHtml(text: string): string {
  const html = italicParts(text)
    .map(p => (p.italic ? `<i>${escapeHtml(p.text)}</i>` : escapeHtml(p.text)))
    .join("")
    .replace(/\n/g, "<br>");
  // A break at the very end shows no new line unless something follows it.
  return text.endsWith("\n") ? `${html}<br>` : html;
}

const SKIP = new Set(["STYLE", "SCRIPT", "HEAD", "TITLE", "META", "LINK", "TEMPLATE"]);
const BLOCK = new Set(["ADDRESS", "ARTICLE", "ASIDE", "BLOCKQUOTE", "DD", "DIV", "DL", "DT", "FIGURE", "FOOTER", "H1", "H2", "H3", "H4", "H5", "H6", "HEADER", "HR", "LI", "MAIN", "OL", "P", "PRE", "SECTION", "TABLE", "TR", "UL"]);
const PARAGRAPH = new Set(["BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6", "P", "PRE"]);

/**
 * What's in a writing box, as kept text. With `pasted`, `root` is a piece of
 * some other page, where line breaks in the source mean nothing and paragraphs
 * have space between them.
 */
export function fromDom(root: Node, pasted = false): string {
  const runs: Array<{ text: string; italic: boolean }> = [];
  let owed = 0; // line breaks due before the next thing
  let brLast = false;

  const payBreaks = () => {
    if (owed && !(pasted && runs.length === 0)) runs.push({ text: "\n".repeat(owed), italic: false });
    owed = 0;
  };
  const endLine = (breaks: number) => {
    // A <br> at the end of a block only ends its line, which the block does anyway.
    if (brLast) { runs.pop(); brLast = false; }
    else if (runs.length === 0 && !owed) return;
    owed = Math.max(owed, breaks);
  };
  const walk = (node: Node, italic: boolean, asIs: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      let t = (node.nodeValue ?? "").replace(/[​﻿]/g, "").replace(/ /g, " ");
      if (!asIs) {
        t = t.replace(/\s+/g, " ");
        if (runs.length === 0 || owed || brLast) t = t.trimStart();
      }
      if (!t) return;
      payBreaks();
      runs.push({ text: t, italic });
      brLast = false;
    } else if (node instanceof HTMLElement || node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName ?? "";
      if (SKIP.has(tag)) return;
      if (tag === "BR") {
        payBreaks();
        runs.push({ text: "\n", italic: false });
        brLast = true;
        return;
      }
      const style = el.style;
      if (tag === "I" || tag === "EM" || tag === "CITE") italic = true;
      if (style?.fontStyle) italic = /italic|oblique/.test(style.fontStyle);
      if (tag === "PRE" || /pre|break-spaces/.test(style?.whiteSpace ?? "")) asIs = true;
      const block = node !== root && BLOCK.has(tag);
      const breaks = pasted && PARAGRAPH.has(tag) ? 2 : 1;
      if (block) endLine(breaks);
      node.childNodes.forEach(child => walk(child, italic, asIs));
      if (block) endLine(breaks);
    }
  };
  walk(root, false, !pasted);
  if (brLast) runs.pop();
  // Browsers that break lines with newlines need a spare one to show an empty last line.
  else if (!pasted && runs.length) runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\n$/, "");

  // Side by side runs of italics are one, and a pair of asterisks hugs its
  // words and stays on one line.
  let out = "", slanted = "";
  const flush = () => {
    out += slanted
      .split("\n")
      .map(line => line.replace(/\*/g, "").replace(/\S(?:.*\S)?/, words => `*${words}*`))
      .join("\n");
    slanted = "";
  };
  for (const r of runs) {
    if (r.italic) { slanted += r.text; continue; }
    flush();
    out += r.text;
  }
  flush();
  return out;
}

/** Something from the clipboard, as HTML holding nothing but text, italics and line breaks. */
export function pastedHtml(data: DataTransfer): string {
  const html = data.getData("text/html");
  const text = html
    ? fromDom(new DOMParser().parseFromString(html, "text/html").body, true).replace(/\n{3,}/g, "\n\n")
    : data.getData("text/plain").replace(/\r\n?/g, "\n");
  return toHtml(text.replace(/^\n+|\s*\n\s*$/g, ""));
}
