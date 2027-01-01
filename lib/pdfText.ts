/**
 * Makes text safe for the PDF's built-in fonts.
 *
 * Times and Helvetica only cover the Windows-1252 characters. Anything else is
 * not refused, it is silently turned into a different character: "₹12 LPA" came
 * out as "¹12 LPA" and "≥ 90%" as "e90%", on a resume an employer reads. So each
 * such character is replaced by plain text that means the same.
 */

const REPLACE: Record<string, string> = {
  "₹": "INR ",
  "→": "->", "⇒": "=>", "➔": "->", "➜": "->", "←": "<-", "↔": "<->",
  "↑": "up ", "↓": "down ",
  "≥": ">=", "≤": "<=", "≠": "!=", "≈": "~", "∼": "~", "−": "-", "∞": "infinity",
  "‐": "-", "‑": "-", "‒": "-", "―": "—",
  "●": "•", "◦": "•", "▪": "•", "■": "•", "‣": "•", "▸": "•", "►": "•", "➤": "•", "∙": "•",
  "✓": "", "✔": "", "✅": "", "★": "", "☆": "",
  "Ł": "L", "ł": "l", "Đ": "D", "đ": "d", "ı": "i",
};

/** The characters Windows-1252 has outside Latin-1. */
const CP1252_EXTRA = new Set("€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ");

const supported = (ch: string) => {
  const code = ch.codePointAt(0)!;
  return ch === "\n" || (code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff) || CP1252_EXTRA.has(ch);
};

export function pdfSafe(text: string): string {
  let out = "";
  for (const ch of text.normalize("NFC")) {
    if (ch in REPLACE) {
      out += REPLACE[ch];
    } else if (supported(ch)) {
      out += ch;
    } else if (/\s/u.test(ch)) {
      out += " "; // no-break, thin and other typographic spaces
    } else {
      const base = ch.normalize("NFD").replace(/\p{M}/gu, "");
      if (base && Array.from(base).every(supported)) out += base;
      // A letter that cannot be drawn leaves a visible gap to notice; an emoji
      // or an invisible joiner is simply dropped.
      else if (/\p{L}/u.test(ch)) out += "?";
    }
  }
  return out.replace(/INR {2,}/g, "INR ");
}

/** Markdown the AI sometimes adds, which a PDF would print literally. */
export function stripMarkdown(line: string): string {
  return line
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/(^|\s)__(.+?)__(?=\s|$|[.,;:])/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1");
}
