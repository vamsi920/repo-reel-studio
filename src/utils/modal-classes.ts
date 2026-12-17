import { cn } from "#/utils/utils";

/**
 * Layer of every dialog that blocks the page. It sits above the onboarding
 * launcher (z-40, or z-[65] while a credential is requested): a launcher above
 * the backdrop stays bright and clickable beside the dialog.
 */
export const modalLayerClassName = "z-[66]";

/** Primary modal heading on dark overlay surfaces. */
export const modalTitleClassName = cn(
  "text-xl leading-6 -tracking-[0.01em] font-medium text-[var(--oh-modal-title-foreground)]",
);

/** Compact modal header bar title (folder browser, manage workspaces). */
export const modalTitleSmClassName = cn(
  "text-sm font-medium text-[var(--oh-modal-title-foreground)]",
);

/** Large modal title used by form-style dialogs. */
export const modalTitleLgClassName = cn(
  "text-lg font-medium text-[var(--oh-modal-title-foreground)]",
);

/** Alias of {@link modalTitleLgClassName} for historical call sites. */
export const modalTitleLgMediumClassName = modalTitleLgClassName;
