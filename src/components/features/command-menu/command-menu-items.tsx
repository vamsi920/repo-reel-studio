import React from "react";
import {
  Activity,
  BookOpen,
  Bot,
  Dices,
  FlaskConical,
  Gauge,
  GraduationCap,
  Home,
  Keyboard,
  KeyRound,
  Library,
  ListTodo,
  PanelsTopLeft,
  PlugZap,
  Replace,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Wrench,
  Zap,
} from "lucide-react";
import { I18nKey } from "#/i18n/declaration";
import {
  automationListPath,
  getInterfaceCopy,
} from "#/manifests/automation-interface";
import { unlistedManifestCopy } from "#/manifests/automation-interface-copy";

const ICON_SIZE = 18;

export const COMMAND_MENU_ROUTE = {
  conversations: "/conversations",
  customize: "/customize",
  automations: automationListPath(),
  mcp: "/mcp",
  settings: "/settings",
  agentSettings: "/settings/agents",
  llmSettings: "/settings/llm",
  condenserSettings: "/settings/condenser",
  verificationSettings: "/settings/verification",
  appSettings: "/settings/app",
  secretsSettings: "/settings/secrets",
  environment: "/environment",
  bots: "/bots",
  security: "/security",
  modernize: "/modernize",
  synth: "/synth",
  testing: "/testing",
  agentops: "/agentops",
  knowledge: "/kt",
  rag: "/rag",
  usage: "/usage",
} as const;

export type CommandMenuGroupId =
  | "navigation"
  | "settings"
  | "actions"
  | "chats";
export type CommandMenuItemId =
  | "new-chat"
  | "customize"
  | "automations"
  | "bots"
  | "mcp"
  | "settings"
  | "agent-settings"
  | "llm-settings"
  | "condenser-settings"
  | "verification-settings"
  | "app-settings"
  | "secrets-settings"
  | "environment"
  | "security"
  | "modernize"
  | "synth"
  | "testing"
  | "agentops"
  | "knowledge"
  | "rag"
  | "usage"
  | "onboarding-agent"
  | "start-tutorial"
  | "ai-guide"
  | "toggle-sidebar"
  | `chat-${string}`;

export interface CommandMenuItemDefinition {
  id: CommandMenuItemId;
  group: CommandMenuGroupId;
  titleKey: I18nKey;
  descriptionKey: I18nKey;
  keywordsKey: I18nKey;
  /** Literal copy overriding the i18n key, when a manifest owns it. */
  title?: string;
  description?: string;
  keywords?: string;
  icon: React.ReactElement;
  to?: string;
  perform?: () => void;
}

export const COMMAND_MENU_GROUP_LABELS: Record<CommandMenuGroupId, I18nKey> = {
  navigation: I18nKey.COMMAND_MENU$GROUP_NAVIGATION,
  settings: I18nKey.COMMAND_MENU$GROUP_SETTINGS,
  actions: I18nKey.COMMAND_MENU$GROUP_ACTIONS,
  chats: I18nKey.COMMAND_MENU$GROUP_CHATS,
};

export const COMMAND_MENU_GROUP_ORDER: CommandMenuGroupId[] = [
  "navigation",
  "settings",
  "actions",
  "chats",
];

/**
 * The sidebar's other sections. They must stay reachable here, because the
 * user can hide any of them from the sidebar.
 */
const SECTIONS: Array<
  [
    id: CommandMenuItemId & keyof typeof COMMAND_MENU_ROUTE,
    icon: React.ReactElement,
    title: I18nKey,
    description: I18nKey,
  ]
> = [
  [
    "security",
    <ShieldCheck key="security" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$SECURITY,
    I18nKey.SIDEBAR$SECURITY,
  ],
  [
    "modernize",
    <Replace key="modernize" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$NEOME,
    I18nKey.BOTS$MODULE_MODERNIZE,
  ],
  [
    "synth",
    <Dices key="synth" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$SYNTH,
    I18nKey.BOTS$MODULE_SYNTH_DESC,
  ],
  [
    "testing",
    <FlaskConical key="testing" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$TESTING,
    I18nKey.BOTS$MODULE_TESTING_DESC,
  ],
  [
    "agentops",
    <Activity key="agentops" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$AGENTOPS,
    I18nKey.BOTS$MODULE_AGENTOPS_DESC,
  ],
  [
    "knowledge",
    <BookOpen key="knowledge" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$KNOWLEDGE,
    I18nKey.BOTS$MODULE_KNOWLEDGE_DESC,
  ],
  [
    "rag",
    <Library key="rag" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$RAG,
    I18nKey.BOTS$MODULE_RAG_DESC,
  ],
  [
    "usage",
    <Gauge key="usage" size={ICON_SIZE} />,
    I18nKey.SIDEBAR$USAGE,
    I18nKey.BOTS$MODULE_USAGE_DESC,
  ],
];

export const createCommandMenuItems = ({
  toggleSidebar,
  openOnboardingAgent,
  startTutorial,
  openAiGuide,
}: {
  toggleSidebar: () => void;
  openOnboardingAgent: () => void;
  startTutorial: () => void;
  /** Opens the "What do you want to do today?" AI guide menu. */
  openAiGuide: () => void;
}): CommandMenuItemDefinition[] => [
  {
    id: "environment",
    group: "navigation",
    titleKey: I18nKey.COMMAND_MENU$ENVIRONMENT_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$ENVIRONMENT_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$ENVIRONMENT_KEYWORDS,
    icon: <PlugZap size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.environment,
  },
  {
    id: "onboarding-agent",
    group: "actions",
    titleKey: I18nKey.COMMAND_MENU$ONBOARDING_AGENT_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$ONBOARDING_AGENT_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$ONBOARDING_AGENT_KEYWORDS,
    icon: <Sparkles size={ICON_SIZE} />,
    perform: openOnboardingAgent,
  },
  {
    id: "new-chat",
    group: "navigation",
    titleKey: I18nKey.COMMAND_MENU$NEW_CHAT_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$NEW_CHAT_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$NEW_CHAT_KEYWORDS,
    icon: <Home size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.conversations,
  },
  {
    id: "customize",
    group: "navigation",
    titleKey: I18nKey.COMMAND_MENU$CUSTOMIZE_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$CUSTOMIZE_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$CUSTOMIZE_KEYWORDS,
    icon: <Sparkles size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.customize,
  },
  {
    id: "bots",
    group: "navigation",
    titleKey: I18nKey.COMMAND_MENU$BOTS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$BOTS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$BOTS_KEYWORDS,
    icon: <Bot size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.bots,
  },
  {
    id: "automations",
    group: "navigation",
    titleKey: I18nKey.COMMAND_MENU$AUTOMATIONS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$AUTOMATIONS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$AUTOMATIONS_KEYWORDS,
    title: unlistedManifestCopy(getInterfaceCopy().commandMenuTitle),
    description: unlistedManifestCopy(
      getInterfaceCopy().commandMenuDescription,
    ),
    keywords: unlistedManifestCopy(getInterfaceCopy().commandMenuKeywords),
    icon: <Zap size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.automations,
  },
  {
    id: "mcp",
    group: "navigation",
    titleKey: I18nKey.COMMAND_MENU$MCP_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$MCP_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$MCP_KEYWORDS,
    icon: <Wrench size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.mcp,
  },
  {
    id: "settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$SETTINGS_KEYWORDS,
    icon: <Settings size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.settings,
  },
  {
    id: "agent-settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$AGENT_SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$AGENT_SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$AGENT_SETTINGS_KEYWORDS,
    icon: <Bot size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.agentSettings,
  },
  {
    id: "llm-settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$LLM_SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$LLM_SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$LLM_SETTINGS_KEYWORDS,
    icon: <Search size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.llmSettings,
  },
  {
    id: "condenser-settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$CONDENSER_SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$CONDENSER_SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$CONDENSER_SETTINGS_KEYWORDS,
    icon: <ListTodo size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.condenserSettings,
  },
  {
    id: "verification-settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$VERIFICATION_SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$VERIFICATION_SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$VERIFICATION_SETTINGS_KEYWORDS,
    icon: <ShieldCheck size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.verificationSettings,
  },
  {
    id: "app-settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$APP_SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$APP_SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$APP_SETTINGS_KEYWORDS,
    icon: <PanelsTopLeft size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.appSettings,
  },
  {
    id: "secrets-settings",
    group: "settings",
    titleKey: I18nKey.COMMAND_MENU$SECRETS_SETTINGS_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$SECRETS_SETTINGS_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$SECRETS_SETTINGS_KEYWORDS,
    icon: <KeyRound size={ICON_SIZE} />,
    to: COMMAND_MENU_ROUTE.secretsSettings,
  },
  {
    id: "toggle-sidebar",
    group: "actions",
    titleKey: I18nKey.COMMAND_MENU$TOGGLE_SIDEBAR_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$TOGGLE_SIDEBAR_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$TOGGLE_SIDEBAR_KEYWORDS,
    icon: <Keyboard size={ICON_SIZE} />,
    perform: toggleSidebar,
  },
  {
    id: "start-tutorial",
    group: "actions",
    titleKey: I18nKey.COMMAND_MENU$START_TUTORIAL_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$START_TUTORIAL_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$START_TUTORIAL_KEYWORDS,
    icon: <GraduationCap size={ICON_SIZE} />,
    perform: startTutorial,
  },
  {
    id: "ai-guide",
    group: "actions",
    titleKey: I18nKey.COMMAND_MENU$AI_GUIDE_TITLE,
    descriptionKey: I18nKey.COMMAND_MENU$AI_GUIDE_DESCRIPTION,
    keywordsKey: I18nKey.COMMAND_MENU$AI_GUIDE_KEYWORDS,
    icon: <Sparkles size={ICON_SIZE} />,
    perform: openAiGuide,
  },
  ...SECTIONS.map(
    ([id, icon, titleKey, descriptionKey]): CommandMenuItemDefinition => ({
      id,
      group: "navigation",
      titleKey,
      descriptionKey,
      keywordsKey: titleKey,
      icon,
      to: COMMAND_MENU_ROUTE[id],
    }),
  ),
];
