/**
 * Removes the characters that force the direction of the text after them
 * (embeddings, overrides, isolates). One in a name reversed the rest of the
 * sentence it was shown in. Direction marks (U+200E/U+200F), which
 * right-to-left text needs, and the joiner inside emoji are kept.
 */
export function stripBidiOverrides(value: string): string {
  return value.replace(/[‪-‮⁦-⁩]/g, "");
}
