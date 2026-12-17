import { useState, useEffect, useLayoutEffect, useRef } from "react";
import ReactDOM from "react-dom";
import { useTranslation } from "react-i18next";
import KebabVerticalIcon from "#/icons/kebab-vertical.svg?react";
import { ContextMenuListItem } from "#/components/features/context-menu/context-menu-list-item";
import { I18nKey } from "#/i18n/declaration";
import { ContextMenu } from "#/ui/context-menu";
import { automationIconActionButtonClassName } from "./automation-action-button-classes";
import { KebabMenuItemContent } from "./kebab-menu-item-content";

export interface KebabMenuItem {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

/** Space between the button and its menu. */
const MENU_GAP_PX = 4;
/** The menu never comes closer than this to the edge of the window. */
const WINDOW_MARGIN_PX = 8;
/** Where the menu is rendered for the instant it takes to measure it. */
const UNMEASURED_STYLE: React.CSSProperties = {
  position: "fixed",
  top: 0,
  right: 0,
  visibility: "hidden",
};

/** Below the button; above it when only that side has room for the menu. */
function placeMenu(trigger: DOMRect, menu: DOMRect): React.CSSProperties {
  const below = trigger.bottom + MENU_GAP_PX;
  const above = trigger.top - MENU_GAP_PX - menu.height;
  const lowestTop = window.innerHeight - WINDOW_MARGIN_PX - menu.height;
  const top = below > lowestTop && above >= WINDOW_MARGIN_PX ? above : below;
  const right = window.innerWidth - trigger.right;
  const furthestRight = window.innerWidth - WINDOW_MARGIN_PX - menu.width;
  return {
    position: "fixed",
    zIndex: 9999,
    top: Math.max(WINDOW_MARGIN_PX, Math.min(top, lowestTop)),
    right: Math.max(WINDOW_MARGIN_PX, Math.min(right, furthestRight)),
    maxHeight: window.innerHeight - 2 * WINDOW_MARGIN_PX,
    overflowY: "auto",
  };
}

interface KebabMenuProps {
  items: KebabMenuItem[];
}

export function KebabMenu({ items }: KebabMenuProps) {
  const { t } = useTranslation("openhands");
  const [open, setOpen] = useState(false);
  const [portalStyle, setPortalStyle] = useState(UNMEASURED_STYLE);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return undefined;

    const updatePosition = () => {
      if (!triggerRef.current || !menuRef.current) return;
      setPortalStyle(
        placeMenu(
          triggerRef.current.getBoundingClientRect(),
          menuRef.current.getBoundingClientRect(),
        ),
      );
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;

    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  const menu = open ? (
    <ContextMenu theme="popover" className="min-w-[10rem]">
      {items.map((item) => (
        <li key={item.label}>
          <ContextMenuListItem
            onClick={(event) => {
              event.stopPropagation();
              item.onClick();
              setOpen(false);
            }}
            isDisabled={item.disabled}
            className="group"
          >
            <KebabMenuItemContent icon={item.icon} label={item.label} />
          </ContextMenuListItem>
        </li>
      ))}
    </ContextMenu>
  ) : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((current) => !current);
        }}
        className={automationIconActionButtonClassName}
        aria-label={t(I18nKey.AUTOMATIONS$ACTIONS_MENU)}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <KebabVerticalIcon className="size-4" />
      </button>

      {open && typeof document !== "undefined"
        ? ReactDOM.createPortal(
            // React bubbles portal events up the component tree, so a click on
            // the menu's padding or a disabled item reached the row/card and
            // opened the detail page.
            <div
              ref={menuRef}
              style={portalStyle}
              onClick={(e) => e.stopPropagation()}
            >
              {menu}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
