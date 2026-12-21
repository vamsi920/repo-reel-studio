/**
 * Choice cards add their own "Something else" tile (with a text box) when the
 * question allows another answer. Agents often list one as well, which showed
 * the user two identical tiles, one of which took no text.
 */
const CATCH_ALL_LABEL =
  /^(?:something else|another option|other|other\s*\([^)]*\))\s*[.…:]*$/i;

export function withoutCatchAllOptions<T extends { label: string }>(
  options: T[],
  allowOther: boolean,
): T[] {
  if (!allowOther) return options;
  const kept = options.filter(
    (option) => !CATCH_ALL_LABEL.test(option.label.trim()),
  );
  // A question whose only option is the catch-all keeps it.
  return kept.length > 0 ? kept : options;
}
