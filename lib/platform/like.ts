/**
 * Escapes `%`, `_`, and `\` so a search term matches literally under
 * `ILIKE ... ESCAPE '\'`. Without this, a search for "a_b" also matches "axb"
 * and a bare `%` matches the whole table.
 */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}
