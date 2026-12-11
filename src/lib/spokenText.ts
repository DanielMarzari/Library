/**
 * Turns what a speech recogniser heard into text that belongs in a quote.
 *
 * Recognisers mostly return words without punctuation, and a quotation needs
 * its punctuation, so it can be spoken: "comma", "period", "open quote".
 */

// Includes what recognisers tend to mishear: "M dash", "closed quote".
const CLOSE = "(?:close|closed|closing|clothes|end)";
const PAREN = "paren(?:t?[ -]?thes[ie]s)?";
const QUOTE = "quot(?:es?|ation(?: marks?)?)";

const MARKS: Array<[RegExp, string]> = [
  [/\bquestion[ -]mark\b/gi, "?"],
  [/\bexclamation[ -](?:point|mark)\b/gi, "!"],
  [/\bsemi[ -]?colon\b/gi, ";"],
  [/\bcolon\b/gi, ":"],
  [/\bcomma\b/gi, ","],
  [/\bfull stop\b/gi, "."],
  [/\b(?:ellipsis|dot dot dot)\b/gi, "\u2026"],
  [/\b(?:e?m|long)[ .-]{0,2}dash\b/gi, "\u2014"],
  // Some write the dash themselves and leave the M behind.
  [/\bM ?[-\u2013\u2014](?=\s|$)/g, "\u2014"],
  [new RegExp(`\\b(?:open|opening|start|begin) ${QUOTE}\\b`, "gi"), "\u201c"],
  [new RegExp(`\\b${CLOSE} ${QUOTE}\\b|\\bunquote\\b`, "gi"), "\u201d"],
  [new RegExp(`\\b(?:open|opening) ${PAREN}\\b`, "gi"), "("],
  [new RegExp(`\\b${CLOSE} ${PAREN}\\b`, "gi"), ")"],
  [/\bnew paragraph\b/gi, "\n\n"],
  [/\bnew line\b/gi, "\n"],
];

/** Before "period", these make it a stretch of time: "the period", "a long period". Nothing that could end a sentence. */
const STRETCH_OF_TIME = /\b(?:a|an|the|every|(?:a|an|the|this|that|each|every)\s+(?:long|short|brief|entire|early|late|middle|later|earlier|time))\s+$/i;

/** Stands in front of a mark that was said, to tell it from one the recogniser added on its own. */
const SAID = "\ue000";

export function punctuate(spoken: string): string {
  let s = spoken.replace(/\bperiod\b(?!\s+of\b)/gi, (word, at: number) =>
    STRETCH_OF_TIME.test(spoken.slice(0, at)) ? word : `${SAID}.`
  );
  for (const [word, mark] of MARKS) s = s.replace(word, SAID + mark);
  return s
    // "Hello, comma" and "comma, hello" are one comma. What was said wins over what was added.
    .replace(/(^|[^\ue000])[,.;:?!]\s*(?=\ue000[,.;:?!\u2026\u2014])/g, "$1")
    .replace(/(\ue000[,.;:?!\u2026\u2014\u201c(\n])[,.]+/g, "$1")
    .replace(/(\ue000[,.;:?!]\s*\ue000[\u201d)])[,.]+/g, "$1")
    .replace(/\ue000/g, "")
    .replace(/[ \t]+([,.;:?!\u2026\u201d)])/g, "$1")
    .replace(/([\u201c(])[ \t]+/g, "$1")
    .replace(/[ \t]*\u2014[ \t]*/g, "\u2014")
    .replace(/[ \t]*\n[ \t]*/g, "\n")
    .replace(/([.?!][\u201d)]*\s+[\u201c(]*|\n[\u201c(]*)([a-z])/g, (_, gap: string, ch: string) => gap + ch.toUpperCase());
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
  const startsSentence = !written.trim() || /[.?!][\u201d)]*\s*$/.test(written);
  const text = startsSentence ? s.replace(/^([\u201c(]*)([a-z])/, (_, q: string, ch: string) => q + ch.toUpperCase()) : s;
  const joined = !written || /[\s\u201c(\u2014]$/.test(written) || /^[,.;:?!\u2026\u201d)\u2014\n]/.test(text);
  return written + (joined ? "" : " ") + text;
}
