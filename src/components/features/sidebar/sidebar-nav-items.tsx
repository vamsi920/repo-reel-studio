import React from "react";
import { useTranslation } from "react-i18next";
import {
  Activity,
  BookOpen,
  Bot,
  Boxes,
  Dices,
  FlaskConical,
  Gauge,
  Library,
  PlugZap,
  Replace,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";
import AutomationsIcon from "#/icons/automations.svg?react";
import {
  automationListPath,
  getInterfaceCopy,
} from "#/manifests/automation-interface";
import { interfaceText } from "#/manifests/automation-interface-copy";
import {
  hiddenSections,
  orderedSections,
  useSidebarLayoutStore,
  type SidebarSection,
} from "#/stores/sidebar-layout-store";
import { SidebarBots } from "./sidebar-bots";
import { SidebarNavLink } from "./sidebar-nav-link";
import { sidebarNavRowClassName } from "./sidebar-layout";

const SidebarCustomizer = React.lazy(() =>
  import("./sidebar-customizer").then((m) => ({
    default: m.SidebarCustomizer,
  })),
);

const ICON_SIZE = 18;
const icon = (Icon: React.ElementType) => (
  <Icon width={ICON_SIZE} height={ICON_SIZE} />
);

export interface SidebarSectionSpec {
  path: string;
  label: string;
  testId: string;
  icon: React.ReactElement;
}

/** Name, icon and destination of every section the user can arrange. */
export function useSidebarSections(): Record<
  SidebarSection,
  SidebarSectionSpec
> {
  const { t } = useTranslation("openhands");
  return {
    bots: {
      path: "/bots",
      label: t(I18nKey.SIDEBAR$BOTS),
      testId: "sidebar-bots-link",
      icon: icon(Bot),
    },
    customize: {
      path: "/customize",
      label: t(I18nKey.NAV$CUSTOMIZE),
      testId: "sidebar-skills-link",
      icon: icon(Boxes),
    },
    automations: {
      path: automationListPath(),
      label: interfaceText(
        t,
        getInterfaceCopy().sidebarLabel,
        I18nKey.SIDEBAR$AUTOMATIONS,
      ),
      testId: "sidebar-automations-link",
      icon: icon(AutomationsIcon),
    },
    security: {
      path: "/security",
      label: t(I18nKey.SIDEBAR$SECURITY),
      testId: "sidebar-security-link",
      icon: icon(ShieldCheck),
    },
    environment: {
      path: "/environment",
      label: t(I18nKey.SIDEBAR$ENVIRONMENT),
      testId: "sidebar-environment-link",
      icon: icon(PlugZap),
    },
    modernize: {
      path: "/modernize",
      label: t(I18nKey.SIDEBAR$NEOME),
      testId: "sidebar-neome-link",
      icon: icon(Replace),
    },
    synth: {
      path: "/synth",
      label: t(I18nKey.SIDEBAR$SYNTH),
      testId: "sidebar-synth-link",
      icon: icon(Dices),
    },
    testing: {
      path: "/testing",
      label: t(I18nKey.SIDEBAR$TESTING),
      testId: "sidebar-testing-link",
      icon: icon(FlaskConical),
    },
    agentops: {
      path: "/agentops",
      label: t(I18nKey.SIDEBAR$AGENTOPS),
      testId: "sidebar-agentops-link",
      icon: icon(Activity),
    },
    knowledge: {
      path: "/kt",
      label: t(I18nKey.SIDEBAR$KNOWLEDGE),
      testId: "sidebar-kt-link",
      icon: icon(BookOpen),
    },
    rag: {
      path: "/rag",
      label: t(I18nKey.SIDEBAR$RAG),
      testId: "sidebar-rag-link",
      icon: icon(Library),
    },
    usage: {
      path: "/usage",
      label: t(I18nKey.SIDEBAR$USAGE),
      testId: "sidebar-usage-link",
      icon: icon(Gauge),
    },
  };
}

/** The arrangeable part of the sidebar, in the user's order. */
export function SidebarNavItems({
  collapsed,
  currentPath,
  isExtensionsActive,
}: {
  collapsed: boolean;
  currentPath: string;
  isExtensionsActive: boolean;
}) {
  const { t } = useTranslation("openhands");
  const sections = useSidebarSections();
  const order = useSidebarLayoutStore((s) => s.order);
  const hidden = hiddenSections(useSidebarLayoutStore((s) => s.hidden));
  const [customizing, setCustomizing] = React.useState(false);
  const visible = orderedSections(order).filter((id) => !hidden.has(id));

  return (
    <>
      {visible.map((id) => {
        const section = sections[id];
        if (id === "bots") {
          return (
            <SidebarBots
              key={id}
              section={section}
              collapsed={collapsed}
              currentPath={currentPath}
            />
          );
        }
        return (
          <SidebarNavLink
            key={id}
            to={section.path}
            label={section.label}
            testId={section.testId}
            collapsed={collapsed}
            forceActive={
              (id === "customize" && isExtensionsActive) ||
              currentPath.startsWith(section.path)
            }
            icon={section.icon}
          />
        );
      })}
      {!collapsed ? (
        <button
          type="button"
          data-testid="sidebar-customize-open"
          onClick={() => setCustomizing(true)}
          className={cn(
            sidebarNavRowClassName({ collapsed: false }),
            "text-xs text-[var(--oh-muted)] opacity-70 hover:opacity-100",
          )}
        >
          <span className="inline-flex size-[18px] shrink-0 items-center justify-center">
            <SlidersHorizontal size={14} aria-hidden />
          </span>
          {t(I18nKey.SIDEBAR$ARRANGE)}
        </button>
      ) : null}
      {customizing ? (
        <React.Suspense fallback={null}>
          <SidebarCustomizer onClose={() => setCustomizing(false)} />
        </React.Suspense>
      ) : null}
    </>
  );
}
