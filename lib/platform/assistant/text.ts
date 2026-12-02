/**
 * Cuts a string to a character budget and marks the cut, so a reader (human or
 * model) can tell the difference between "the log ends here" and "we stopped
 * reading". String length is counted in code points, not UTF-16 units, so an
 * emoji or an Indonesian combining character cannot push the result over budget.
 */
export function truncate(text: string, maxChars: number, marker = "…"): string {
  if (text.length <= maxChars) return text;

  const characters = Array.from(text);
  if (characters.length <= maxChars) return text;

  return `${characters.slice(0, Math.max(maxChars - marker.length, 0)).join("")}${marker}`;
}
