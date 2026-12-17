import { useTranslation } from "react-i18next";
import { GraduationCap } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { useSidebarMobileNav } from "#/components/features/sidebar/sidebar-mobile-nav-context";
import { StyledTooltip } from "#/components/shared/buttons/styled-tooltip";
import { useSidebarStore } from "#/stores/sidebar-store";
import { useNavigation } from "#/context/navigation-context";
import { isConversationPagePath } from "#/utils/mobile-section-nav";
import { cn } from "#/utils/utils";

/** `data-testid` of the launcher button, so other modules can find and focus it without a prop-drilled ref. */
export const TUTORIAL_LAUNCHER_TEST_ID = "tutorial-launcher";

/**
 * Button that (re)starts the guided tutorial for returning users. On a phone
 * it is an icon in the empty right end of the 48px mobile top bar, clear of
 * page titles. A chat has its own header there (title and panel toggle), so
 * on phones the launcher is left out of chats. On desktop it is a small tab,
 * vertically centered and attached to the sidebar's right edge (60px
 * collapsed, 300px expanded; see sidebar.tsx) rather than the screen edge,
 * where it covered a nav item's icon and swallowed its clicks. It is 20px
 * wide there because pages start their content 24px from that edge; a wider
 * tab covered the first letters of their headings. It hides
 * itself while the mobile nav drawer is open so it doesn't peek out from
 * behind it.
 */
export function TutorialLauncher({
  onStart,
  inert = false,
}: {
  onStart: () => void;
  /** While the tour runs the launcher is shown (the last step points at it) but not clickable. */
  inert?: boolean;
}) {
  const { t } = useTranslation("openhands");
  const { isOpen: isMobileNavOpen } = useSidebarMobileNav();
  const sidebarCollapsed = useSidebarStore((state) => state.collapsed);
  const { currentPath } = useNavigation();
  const label = t(I18nKey.TUTORIAL$START);

  if (isMobileNavOpen) return null;

  return (
    <StyledTooltip content={label} placement="right">
      <button
        type="button"
        data-testid={TUTORIAL_LAUNCHER_TEST_ID}
        onClick={onStart}
        aria-label={label}
        disabled={inert}
        tabIndex={inert ? -1 : undefined}
        className={cn(
          "fixed right-2.5 top-2.5 z-[45] rounded-md p-1.5 text-[var(--oh-muted)] hover:text-white focus-visible:text-white",
          "md:right-auto md:top-1/2 md:-translate-y-1/2 md:rounded-l-none md:rounded-r-lg md:border md:border-l-0 md:border-[var(--oh-border)] md:bg-base-secondary md:w-5 md:px-0 md:py-2 md:shadow-md md:transition-[left] md:duration-200",
          sidebarCollapsed ? "md:left-[60px]" : "md:left-[300px]",
          isConversationPagePath(currentPath) && "max-md:hidden",
        )}
      >
        <GraduationCap
          className="mx-auto size-4 md:size-3.5"
          aria-hidden="true"
        />
      </button>
    </StyledTooltip>
  );
}
