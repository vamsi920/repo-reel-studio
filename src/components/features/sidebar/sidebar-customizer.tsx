import React from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import { ModalBackdrop } from "#/components/shared/modals/modal-backdrop";
import {
  hiddenSections,
  orderedSections,
  useSidebarLayoutStore,
  type SidebarSection,
} from "#/stores/sidebar-layout-store";
import { useSidebarSections } from "./sidebar-nav-items";

/** Choose what the sidebar shows and in which order. Saved as you go. */
export function SidebarCustomizer({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("openhands");
  const sections = useSidebarSections();
  const { order, hidden, move, setVisible, resetLayout } =
    useSidebarLayoutStore();
  const ids = orderedSections(order);
  const off = hiddenSections(hidden);
  const [dragging, setDragging] = React.useState<SidebarSection | null>(null);

  return (
    <ModalBackdrop onClose={onClose} aria-label={t(I18nKey.SIDEBAR$ARRANGE)}>
      <div
        data-testid="sidebar-customizer"
        className="flex max-h-[86vh] w-[min(440px,92vw)] flex-col gap-4 rounded-2xl border border-[var(--border-color)] bg-base-secondary p-5 text-[var(--text-primary)] shadow-2xl"
      >
        <div>
          <h2 className="text-lg font-semibold">
            {t(I18nKey.SIDEBAR$ARRANGE)}
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            {t(I18nKey.SIDEBAR$ARRANGE_HINT)}
          </p>
        </div>
        <ul className="flex min-h-0 flex-col gap-1 overflow-y-auto">
          {ids.map((id, index) => {
            const shown = !off.has(id);
            const { label } = sections[id];
            return (
              <li
                key={id}
                data-testid={`sidebar-customizer-${id}`}
                draggable
                onDragStart={() => setDragging(id)}
                onDragEnd={() => setDragging(null)}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (dragging && dragging !== id) move(dragging, index);
                }}
                className={cn(
                  "flex items-center gap-3 rounded-lg border border-[var(--border-color)] px-2 py-1.5 text-sm",
                  dragging === id && "border-[var(--primary-500)]",
                )}
              >
                <GripVertical
                  size={14}
                  aria-hidden
                  className="shrink-0 cursor-grab text-[var(--text-tertiary)]"
                />
                <span className={cn("shrink-0", !shown && "opacity-40")}>
                  {sections[id].icon}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    !shown && "text-[var(--text-tertiary)]",
                  )}
                >
                  {label}
                </span>
                <button
                  type="button"
                  disabled={index === 0}
                  aria-label={t(I18nKey.SIDEBAR$MOVE_UP, { name: label })}
                  data-testid={`sidebar-customizer-up-${id}`}
                  onClick={() => move(id, index - 1)}
                  className="ame-btn-icon ame-btn-icon-sm disabled:opacity-30"
                >
                  <ArrowUp size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={index === ids.length - 1}
                  aria-label={t(I18nKey.SIDEBAR$MOVE_DOWN, { name: label })}
                  data-testid={`sidebar-customizer-down-${id}`}
                  onClick={() => move(id, index + 1)}
                  className="ame-btn-icon ame-btn-icon-sm disabled:opacity-30"
                >
                  <ArrowDown size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={shown}
                  aria-label={t(I18nKey.SIDEBAR$SHOW_SECTION, { name: label })}
                  data-testid={`sidebar-customizer-show-${id}`}
                  onClick={() => setVisible(id, !shown)}
                  className={cn(
                    "flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors",
                    shown
                      ? "justify-end bg-[var(--primary-500)]"
                      : "justify-start bg-[var(--border-color)]",
                  )}
                >
                  <span className="h-3 w-3 rounded-full bg-white" />
                </button>
              </li>
            );
          })}
        </ul>
        <div className="flex justify-between gap-2">
          <button
            type="button"
            data-testid="sidebar-customizer-reset"
            onClick={resetLayout}
            className="ame-btn-ghost ame-btn-sm"
          >
            {t(I18nKey.SIDEBAR$ARRANGE_RESET)}
          </button>
          <button
            type="button"
            data-testid="sidebar-customizer-done"
            onClick={onClose}
            className="ame-btn-primary ame-btn-sm"
          >
            {t(I18nKey.SIDEBAR$ARRANGE_DONE)}
          </button>
        </div>
      </div>
    </ModalBackdrop>
  );
}
