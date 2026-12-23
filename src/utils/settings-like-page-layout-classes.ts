/**
 * Shared layout tokens for /settings/* and extensions pages (/skills, /mcp,
 * /plugins). From `lg` the section navigation is a column beside the page. On
 * a tablet the main sidebar (300px) and that column (260px) left about 150px
 * for the page, so there the navigation is a wrapped row above it. On phones
 * the navigation is its own hub page.
 *
 * `scrollbar-gutter: stable` keeps the gutter reserved when the page stops
 * overflowing. Without it, filtering a list short enough to fit drops the
 * scrollbar and the centered content jumps sideways into the freed space.
 */
export const settingsLikeMainScrollClassName =
  "flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] custom-scrollbar-always px-4 pt-8 pb-16 md:px-0 md:pr-[14px]";

/** Same scroll shell as {@link settingsLikeMainScrollClassName} but desktop top padding comes from the outer `md:pt-8` wrapper ({@link SettingsLayout}). */
export const settingsLayoutMainScrollClassName =
  "flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] custom-scrollbar-always px-4 pt-8 pb-16 md:pt-0 md:pl-8 md:pr-[14px] lg:pl-0";

/** Outer shell of an extensions page: navigation above the page, or beside it from `lg`. */
export const extensionsPageShellClassName =
  "flex h-full flex-col md:pl-8 lg:flex-row lg:gap-10 lg:pl-10";

/** The section navigation itself: hidden on phones, a row on tablets, a column from `lg`. */
export const sectionNavClassName =
  "hidden md:flex md:shrink-0 md:flex-col md:gap-2 lg:sticky lg:top-8 lg:w-[260px] lg:self-start";

/** The links in {@link sectionNavClassName}. Rows are full width in the column only. */
export const sectionNavListClassName =
  "flex flex-wrap gap-1 pt-0.5 [&>a]:w-auto lg:flex-col lg:flex-nowrap lg:gap-0.5 lg:[&>a]:w-full";
