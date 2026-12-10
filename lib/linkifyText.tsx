import { cn } from "@/lib/utils";

const URL_PATTERN = "(?:https?:\\/\\/|www\\.)\\S+";
const URL_REGEX = new RegExp(`(${URL_PATTERN})`, "g");
// Sentence punctuation right after a URL ("check this out: example.com.")
// reads as part of the sentence, not the link - stripped off the href/label
// and rendered back afterward as plain text instead.
const TRAILING_PUNCTUATION = /[.,!?;:)\]}'"]+$/;

// Street addresses (US-style): house number, 1-4 street-name words, then a
// street type, with an optional direction, unit, and "City, ST 12345" tail.
// Deliberately conservative - it has to stay quiet on ordinary chat like
// "2 hours drive", "7 on the way", or "3 days on the road":
// - full street-type words (Street, Way, Drive...) must be capitalized;
//   only the abbreviations (st, ave, rd...) are accepted in any case, since
//   that's how people actually type "123 main st" on a phone.
// - the city part is only taken when it ends in a 2-letter state and/or a
//   ZIP, so "123 Main St, then lunch" doesn't swallow "then lunch".
// [ \t] rather than \s throughout so a match never spans a line break.
const SP = "[ \\t]+";
const STREET_TYPE_FULL =
  "(?:Street|Avenue|Road|Boulevard|Drive|Lane|Way|Court|Place|Parkway|Highway|Circle|Terrace|Trail|Square|Loop|Plaza|Freeway|Expressway|Crossing|Pike|Row|Alley)";
const STREET_TYPE_ABBR =
  "(?:[Ss][Tt]|[Aa][Vv][Ee]|[Rr][Dd]|[Bb][Ll][Vv][Dd]|[Dd][Rr]|[Ll][Nn]|[Cc][Tt]|[Pp][Ll]|[Pp][Kk][Ww][Yy]|[Hh][Ww][Yy]|[Cc][Ii][Rr]|[Tt][Ee][Rr]|[Tt][Rr][Ll]|[Ss][Qq]|[Ff][Ww][Yy])";
const FILLER_WORDS =
  "(?:the|to|a|an|at|of|on|in|for|and|or|with|from|by|my|our|your|his|her|their|is|are|was|we|i|you|it|me|us|saw|see|go|went)";
const ADDRESS_PATTERN =
  `\\b\\d{1,6}[A-Za-z]?` + // house number (123, 123B)
  // Street-name words, excluding the little words that glue an ordinary
  // sentence together ("2 kids saw the Dr", "3 chairs to the Court") -
  // real street names essentially never contain them.
  `(?:${SP}(?!${FILLER_WORDS}\\b)[A-Za-z0-9][A-Za-z0-9.'-]*){1,4}?` +
  `${SP}(?:${STREET_TYPE_FULL}|${STREET_TYPE_ABBR})\\b\\.?` +
  `(?:${SP}(?:N|S|E|W|NE|NW|SE|SW)\\b\\.?)?` + // trailing direction
  `(?:,?${SP}(?:[Aa]pt|[Aa]partment|[Ss]uite|[Ss]te|[Uu]nit|#)\\.?[ \\t]*[A-Za-z0-9-]+)?` + // unit
  `(?:,?${SP}[A-Z][A-Za-z.'-]*(?:${SP}[A-Z][A-Za-z.'-]*){0,3},?${SP}[A-Z]{2}\\b(?:${SP}\\d{5}(?:-\\d{4})?)?` + // City, ST 12345
  `|,?${SP}\\d{5}(?:-\\d{4})?\\b)?`; // or just a ZIP
const ADDRESS_EXACT = new RegExp(`^${ADDRESS_PATTERN}$`);
// A sentence-ending period/comma after the address isn't part of it.
const ADDRESS_TRAILING = /[.,]+$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Splits message text on URLs (bare or http(s)-prefixed) and @mentions of
// known group members, rendering each specially and leaving everything else
// as plain text - chat messages are stored/displayed as plain strings, so
// this is done at render time rather than requiring senders to type markdown.
// Both patterns are matched in a single split rather than two passes, so a
// name that happens to overlap a URL-like string never gets double-wrapped.
//
// Addresses are only detected when onAddressTap is given (chat bubbles) -
// tapping one hands the address back so the caller can offer Maps/Copy.
export function linkifyText(
  text: string,
  linkClassName?: string,
  memberNames: string[] = [],
  onAddressTap?: (address: string) => void
): React.ReactNode[] {
  const mentionAlternation =
    memberNames.length > 0
      ? [...memberNames].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|")
      : null;
  // URLs first so an address-looking fragment inside a URL stays part of
  // the link. Only the outer group captures - split() returns every
  // capture group, so the inner patterns must stay non-capturing.
  const alternatives = [URL_PATTERN];
  if (onAddressTap) alternatives.push(ADDRESS_PATTERN);
  if (mentionAlternation) alternatives.push(`@(?:${mentionAlternation})\\b`);
  const pattern = alternatives.length === 1 ? URL_REGEX : new RegExp(`(${alternatives.join("|")})`, "g");
  const parts = text.split(pattern);

  return parts.map((part, i) => {
    if (/^(https?:\/\/|www\.)/i.test(part)) {
      const trailingMatch = part.match(TRAILING_PUNCTUATION);
      const trailing = trailingMatch ? trailingMatch[0] : "";
      const label = trailing ? part.slice(0, part.length - trailing.length) : part;
      const href = /^https?:\/\//i.test(label) ? label : `https://${label}`;

      return (
        <span key={i}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={cn("underline underline-offset-2 break-all", linkClassName)}
          >
            {label}
          </a>
          {trailing}
        </span>
      );
    }

    if (onAddressTap && ADDRESS_EXACT.test(part)) {
      const trailingMatch = part.match(ADDRESS_TRAILING);
      const trailing = trailingMatch ? trailingMatch[0] : "";
      const address = trailing ? part.slice(0, part.length - trailing.length) : part;
      // Stops pointer events too, not just click: the bubble's double-tap
      // (react) and long-press (actions) gestures listen on pointerdown/up,
      // so a tap here would otherwise also count toward those.
      const stop = (e: React.SyntheticEvent) => e.stopPropagation();
      return (
        <span key={i}>
          {/* A span acting as a button rather than a real <button>: iOS
              Safari lays buttons out as inline-block regardless of CSS, so
              a long address would jump to its own line as one unbreakable
              box instead of wrapping with the rest of the message. */}
          <span
            role="button"
            tabIndex={0}
            onPointerDown={stop}
            onPointerUp={stop}
            onClick={(e) => {
              e.stopPropagation();
              onAddressTap(address);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onAddressTap(address);
              }
            }}
            className={cn("cursor-pointer underline underline-offset-2", linkClassName)}
          >
            {address}
          </span>
          {trailing}
        </span>
      );
    }

    if (mentionAlternation && new RegExp(`^@(?:${mentionAlternation})$`).test(part)) {
      return (
        <span key={i} className="rounded bg-highlight/30 px-1 font-medium">
          {part}
        </span>
      );
    }

    return part;
  });
}
