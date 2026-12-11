/**
 * Turns what a speech recogniser heard into text that belongs in a quote.
 *
 * Recognisers mostly return words without punctuation, and a quotation needs
 * its punctuation, so it can be spoken: "comma", "period", "open quote".
 */

const MARKS: Array<[RegExp, string]> = [
  [/\bquestion mark\b/gi, "?"],
  [/\bexclamation (?:point|mark)\b/gi, "!"],
  [/\bsemi-?\s?colon\b/gi, ";"],
  [/\bcolon\b/gi, ":"],
  [/\bcomma\b/gi, ","],
  [/\bfull stop\b/gi, "."],
  [/\b(?:ellipsis|dot dot dot)\b/gi, "\u2026"],
  [/\b(?:em|long) dash\b/gi, "\u2014"],
  [/\bopen quotes?\b/gi, "\u201c"],
  [/\b(?:close|end) quotes?\b|\bunquote\b/gi, "\u201d"],
  [/\bopen paren(?:thesis|theses)?\b/gi, "("],
  [/\bclose paren(?:thesis|theses)?\b/gi, ")"],
  [/\bnew paragraph\b/gi, "\n\n"],
  [/\bnew line\b/gi, "\n"],
];

/** Words that make a following "period" a stretch of time, not a full stop. */
const TIME = new Set(
  "a an the this that each every same any another long short brief whole entire time early late middle later earlier".split(" ")
);

export function punctuate(spoken: string): string {
  let s = spoken.replace(/(\S+)?(\s*)\bperiod\b(?!\s+of\b)/gi, (all, before: string | undefined) =>
    before && TIME.has(before.toLowerCase()) ? all : `${before ?? ""}.`
  );
  for (const [word, mark] of MARKS) s = s.replace(word, mark);
  return s
    .replace(/[ \t]+([,.;:?!\u2026\u201d)])/g, "$1")
    .replace(/([\u201c(])[ \t]+/g, "$1")
    .replace(/[ \t]*\u2014[ \t]*/g, "\u2014")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/([.?!]\u201d?\s+\u201c?|\n\u201c?)([a-z])/g, (_, gap: string, ch: string) => gap + ch.toUpperCase());
}

/**
 * The phrases heard so far, as one string. Chrome on Android reports each
 * phrase again with the next words on the end, instead of only the new words,
 * so a phrase that begins with the one before it replaces it.
 */
export function joinPhrases(phrases: string[]): string {
  const out: string[] = [];
  for (const raw of phrases) {
    const p = raw.trim();
    if (!p) continue;
    const last = out[out.length - 1];
    if (last && p.toLowerCase().startsWith(last.toLowerCase())) out[out.length - 1] = p;
    else out.push(p);
  }
  return out.join(" ");
}

/** Adds speech to the end of what is already written. */
export function appendSpoken(written: string, spoken: string): string {
  const s = punctuate(spoken).replace(/^[ \t]+|[ \t]+$/g, "");
  if (!s) return written;
  const startsSentence = !written.trim() || /[.?!]\u201d?\s*$/.test(written);
  const text = startsSentence ? s.replace(/^(\u201c?)([a-z])/, (_, q: string, ch: string) => q + ch.toUpperCase()) : s;
  const joined = !written || /[\s\u201c(\u2014]$/.test(written) || /^[,.;:?!\u2026\u201d)\u2014\n]/.test(text);
  return written + (joined ? "" : " ") + text;
}
