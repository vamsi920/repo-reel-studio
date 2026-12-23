import { cn } from "#/utils/utils";

/**
 * Wrapper of a submenu that opens beside its menu entry. A phone has no room
 * beside the menu (the submenu was cut off by the screen edge), so there it
 * opens in place, below the entry, and only once it was tapped. The caller
 * adds the `group-hover/<name>:*` classes, which Tailwind must see literally.
 */
export function flyoutSubmenuClassName(isActive: boolean): string {
  return cn(
    "absolute left-full top-[-4px] z-60 opacity-0 invisible pointer-events-none transition-all duration-200 ml-[1px]",
    "hover:opacity-100 hover:visible hover:pointer-events-auto",
    "max-md:static max-md:ml-0 max-md:[&>ul]:static max-md:[&>ul]:mt-0.5 max-md:[&>ul]:max-h-[40vh] max-md:[&>ul]:max-w-[calc(100vw-4rem)] max-md:[&>ul]:overflow-y-auto",
    isActive ? "opacity-100 visible pointer-events-auto" : "max-md:hidden",
  );
}
