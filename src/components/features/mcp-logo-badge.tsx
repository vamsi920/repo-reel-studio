import type { ComponentType, ReactNode, SVGProps } from "react";
import { Bot } from "lucide-react";
import type { IntegrationCatalogEntry } from "@openhands/extensions/integrations";
import SlackIcon from "#/icons/slack.svg?react";
import { cn } from "#/utils/utils";

type McpLogoEntry = Pick<
  IntegrationCatalogEntry,
  "id" | "name" | "iconBg" | "iconColor" | "logoUrl"
>;

export type { McpLogoEntry };

interface McpLogoBadgeProps {
  entry?: McpLogoEntry | null;
  size?: "xs" | "sm" | "md";
  className?: string;
  fallback?: ReactNode;
  testId?: string;
}

const sizeClassNames = {
  xs: "h-4 w-4 rounded [&>svg]:h-2.5 [&>svg]:w-2.5",
  sm: "h-5 w-5 rounded-md [&>svg]:h-3 [&>svg]:w-3",
  md: "h-10 w-10 rounded-lg [&>svg]:h-5 [&>svg]:w-5",
};

// Catalog entries whose remote logoUrl is unreliable (e.g. Slack's was removed
// from cdn.simpleicons.org and now 404s) render a bundled mark instead, keyed
// by IntegrationCatalogEntry.id.
const LOCAL_LOGO_ICONS: Record<
  string,
  ComponentType<SVGProps<SVGSVGElement>>
> = {
  slack: SlackIcon,
};

// White marks and the white fallback icon need a dark tile in both themes: a
// `var(--oh-*)` tile turns near-white in the light theme and hides them.
const DARK_TILE_COLOR = "#383F50";
const DARK_INK_COLOR = "#0B0E14";

/** Catalog colours written as `var(--oh-*)` assume a dark theme. */
function isThemeColor(color: string | undefined): boolean {
  return color === undefined || color.startsWith("var(");
}

function getTileColors(entry: McpLogoEntry | null | undefined) {
  const hasOwnInk = Boolean(entry?.iconColor);
  return {
    backgroundColor:
      !hasOwnInk && isThemeColor(entry?.iconBg)
        ? DARK_TILE_COLOR
        : entry?.iconBg,
    color:
      hasOwnInk && isThemeColor(entry?.iconColor)
        ? DARK_INK_COLOR
        : (entry?.iconColor ?? "#FFFFFF"),
  };
}

export function McpLogoBadge({
  entry,
  size = "md",
  className,
  fallback,
  testId,
}: McpLogoBadgeProps) {
  const LocalLogoIcon = entry ? LOCAL_LOGO_ICONS[entry.id] : undefined;
  return (
    <span
      aria-hidden="true"
      title={entry?.name}
      data-testid={testId}
      className={cn(
        "inline-flex shrink-0 items-center justify-center overflow-hidden",
        "border border-white/10 shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]",
        sizeClassNames[size],
        className,
      )}
      style={getTileColors(entry)}
    >
      {LocalLogoIcon ? (
        <LocalLogoIcon />
      ) : entry?.logoUrl ? (
        <img
          src={entry.logoUrl}
          alt={`${entry.name} logo`}
          className="h-full w-full object-contain p-[22%]"
          onError={(e) => {
            const image = e.currentTarget;
            image.style.display = "none";
          }}
        />
      ) : (
        (fallback ?? <Bot className="h-5 w-5" strokeWidth={2.25} />)
      )}
    </span>
  );
}
