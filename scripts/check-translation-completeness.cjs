#!/usr/bin/env node

/**
 * Pre-commit hook script to check for translation completeness
 * This script ensures that all translation keys have entries for all supported languages
 * and that values are actually translated rather than English copied to every language.
 */

const fs = require("fs");
const path = require("path");

// Keys whose value is intentionally identical in every language (brand names,
// protocol/technical terms, placeholder-only format strings). Add a key here
// only when the English value is genuinely correct for all languages.
const IDENTICAL_VALUE_ALLOWLIST = new Set([
  // Example email addresses, the same in every language.
  "TEAM$INVITE_EMAILS_PLACEHOLDER",
  // Neo ME: the product name, a brand-name format string, and prompts that
  // are sent to the model rather than shown to people.
  // Neo Bots: the product name and module names that are brand names.
  "BOTS$PAGE_TITLE",
  "BOTS$MODULE_SYNTH",
  "BOTS$MODULE_RAG",
  "BOTS$MODULE_AGENTOPS",
  // Neo Brain: the product name.
  "NEO_BRAIN$TITLE",
  "SIDEBAR$RAG",
  "RAG$TITLE",
  "RAG$URL_FIELD",
  "RAG$KT_PLACEHOLDER",
  "RAG$METRIC_MRR",
  "SIDEBAR$NEOME",
  "NEOME$TITLE",
  "NEOME$STUDIO_CONVERSATION_TITLE",
  "NEOME$START_PROMPT",
  "NEOME$RESUME_PROMPT",
  "NEOME$RESTART_PROMPT",
  "NEOME$START_MIGRATION_MESSAGE",
  // Neo Synth: the product name, a brand-name format string, and prompts
  // sent to the model rather than shown to people.
  "SYNTH$TITLE",
  "SYNTH$WORKBENCH_TITLE",
  "SIDEBAR$SYNTH",
  "SYNTH$STUDIO_CONVERSATION_TITLE",
  "SYNTH$START_PROMPT",
  "SYNTH$RESTART_PROMPT",
  "TESTING$TITLE",
  "TESTING$WORKBENCH_TITLE",
  "SIDEBAR$TESTING",
  "TESTING$START_PROMPT",
  "TESTING$RESTART_PROMPT",
  "TESTING$EXPORT_JSON",
  // "Ask Neo" is the feature's product name, kept in English like "Neo".
  "COMMAND_MENU$AI_GUIDE_TITLE",
  "COMMAND_MENU$ENVIRONMENT_TITLE",
  "COMMAND_MENU$ENVIRONMENT_DESCRIPTION",
  "COMMAND_MENU$ENVIRONMENT_KEYWORDS",
  "COMMAND_MENU$ONBOARDING_AGENT_TITLE",
  "COMMAND_MENU$ONBOARDING_AGENT_DESCRIPTION",
  "COMMAND_MENU$ONBOARDING_AGENT_KEYWORDS",
  // Environment Onboarding module: provider and API names, and example hosts.
  "CONNECTOR$GITHUB_NAME",
  "CONNECTOR$GHES_NAME",
  "CONNECTOR$GITLAB_NAME",
  "CONNECTOR$BITBUCKET_NAME",
  "CONNECTOR$BITBUCKET_DC_NAME",
  "CONNECTOR$JIRA_NAME",
  "CONNECTOR$JIRA_DC_NAME",
  "CONNECTOR$LINEAR_NAME",
  "CONNECTOR$GEMINI_NAME",
  "CONNECTOR$OPENAI_NAME",
  "CONNECTOR$ANTHROPIC_NAME",
  "CONNECTOR$AZURE_OPENAI_NAME",
  "CONNECTOR$BEDROCK_NAME",
  "CONNECTOR$OLLAMA_NAME",
  "CONNECTOR$PGVECTOR_NAME",
  "CONNECTOR$PINECONE_NAME",
  "CONNECTOR$QDRANT_NAME",
  "CONNECTOR$WEAVIATE_NAME",
  "CONNECTOR$ELASTICSEARCH_NAME",
  "CONNECTOR$TIGERGRAPH_NAME",
  "CONNECTOR$SUPABASE_STORAGE_NAME",
  "CONNECTOR$S3_NAME",
  "CONNECTOR$AZURE_BLOB_NAME",
  "CONNECTOR$SUPABASE_PG_NAME",
  "CONNECTOR$POSTGRES_NAME",
  "CONNECTOR$VAULT_NAME",
  "CONNECTOR$AWS_SECRETS_NAME",
  "CONNECTOR$POSTHOG_NAME",
  "CONNECTOR$DATADOG_NAME",
  "CONNECTOR$DATADOG_SITE_US",
  "CONNECTOR$DATADOG_SITE_EU",
  "CONNECTOR$DATADOG_SITE_AP",
  "CONNECTOR$SLACK_NAME",
  "CONNECTOR$TEAMS_NAME",
  "CONNECTOR$GH_ACTIONS_NAME",
  "CONNECTOR$JENKINS_NAME",
  "CONNECTOR$OKTA_NAME",
  "CONNECTOR$ENTRA_NAME",
  "CONNECTOR$FIELD_ENTERPRISE_HOST_PLACEHOLDER",
  "CONNECTOR$FIELD_AZURE_RESOURCE_HOST_PLACEHOLDER",
  "CONNECTOR$FIELD_AZURE_ACCOUNT_HOST_PLACEHOLDER",
  "CONNECTOR$FIELD_PINECONE_INDEX_HOST_PLACEHOLDER",
  "CONNECTOR$FIELD_OKTA_ORG_HOST_PLACEHOLDER",
  "PROBE$EGRESS_GITHUB_API",
  "PROBE$EGRESS_BITBUCKET_API",
  "PROBE$EGRESS_BITBUCKET_WEB",
  "PROBE$EGRESS_ATLASSIAN_API",
  "PROBE$EGRESS_LINEAR",
  "PROBE$EGRESS_GEMINI",
  "PROBE$EGRESS_OPENAI",
  "PROBE$EGRESS_ANTHROPIC",
  "PROBE$EGRESS_S3",
  "PROBE$EGRESS_AWS_SECRETS",
  "PROBE$EGRESS_AZURE_BLOB",
  "PROBE$EGRESS_SLACK",
  "PROBE$EGRESS_GRAPH",

  "CONNECTIONS$GITHUB_LABEL",
  "CONNECTIONS$JIRA_LABEL",
  "CONNECTIONS$ENTERPRISE_HOST_PLACEHOLDER",
  "CONNECTIONS$ENTERPRISE_SERVER_TOGGLE",
  "COMMON$KT_VIDEO",
  "AUTOMATIONS$BUG_FIXER_TITLE",
  "AUTOMATIONS$BUG_FIXER_DESC",
  "AUTOMATIONS$BUG_FIXER_GITHUB_TITLE",
  "AUTOMATIONS$BUG_FIXER_GITHUB_DESC",
  "AUTOMATIONS$BUG_FIXER_JIRA_TITLE",
  "AUTOMATIONS$BUG_FIXER_JIRA_DESC",
  "AUTOMATIONS$BUG_FIXER_REPO_PROMPT",
  "AUTOMATIONS$BUG_FIXER_CREATE_BUTTON",
  "AUTOMATIONS$BUG_FIXER_CREATED_TOAST",
  "AUTOMATIONS$DETAIL$RATE_LIMIT_FAILED",
  "AUTOMATIONS$DETAIL$DEBUG_LAUNCH_ERROR",
  "SIDEBAR$AGENTOPS",
  "KT$STATUS",
  "KT$TAB_CODEGRAPH",
  "KT$PROVISIONING_PAGE_COUNT",
  "CODEGRAPH$TITLE",
  "SECURITY$TITLE",
  "SECURITY$BETA",
  "SECURITY$SUBTITLE",
  "SECURITY$NO_WORKSPACE",
  "SECURITY$NOT_CONFIGURED",
  "SECURITY$NOT_CONFIGURED_DETAIL",
  "SECURITY$FIX_WITH_AGENT",
  "SECURITY$FIX_WITH_AGENT_DISABLED",
  "SECURITY$FUTURE_AREAS",
  "SECURITY$AREA_REPOSITORY",
  "SECURITY$AREA_REPOSITORY_DETAIL",
  "SECURITY$AREA_DEPENDENCIES",
  "SECURITY$AREA_DEPENDENCIES_DETAIL",
  "SECURITY$AREA_SECRETS",
  "SECURITY$AREA_SECRETS_DETAIL",
  "SECURITY$AREA_MISCONFIGURATION",
  "SECURITY$AREA_MISCONFIGURATION_DETAIL",
  "SECURITY$AREA_RISK",
  "SECURITY$AREA_RISK_DETAIL",
  "SECURITY$AREA_REMEDIATION",
  "SECURITY$AREA_REMEDIATION_DETAIL",
  "SECURITY$SEVERITY_CRITICAL",
  "SECURITY$SEVERITY_HIGH",
  "SECURITY$SEVERITY_MEDIUM",
  "SECURITY$SEVERITY_LOW",
  "SECURITY$SEVERITY_INFO",
  "CODEGRAPH$VIEWS_LABEL",
  "CODEGRAPH$KNOWLEDGE",
  "AUTOMATIONS$PROACTIVATION_TITLE",
  "AUTOMATIONS$PROACTIVATION_DESCRIPTION",
  "AUTOMATIONS$PROACTIVATION_CATEGORIES",
  "AUTOMATIONS$PROACTIVATION_ENABLE",
  "AUTOMATIONS$PROACTIVATION_ACTIVE",
  "AUTOMATIONS$PROACTIVATION_PAUSED",
  "AUTOMATIONS$PROACTIVATION_REPOSITORIES_COUNT",
  "AUTOMATIONS$PROACTIVATION_MODE_LABEL",
  "AUTOMATIONS$PROACTIVATION_LAST_RUN",
  "AUTOMATIONS$PROACTIVATION_NEVER_RUN",
  "AUTOMATIONS$PROACTIVATION_VIEW_RUNS",
  "AUTOMATIONS$PROACTIVATION_SETTINGS",
  "AUTOMATIONS$PROACTIVATION_PAUSE",
  "AUTOMATIONS$PROACTIVATION_RESUME",
  "AUTOMATIONS$PROACTIVATION_WIZARD_TITLE",
  "AUTOMATIONS$PROACTIVATION_STEP_WORKSPACE",
  "AUTOMATIONS$PROACTIVATION_STEP_REPOSITORIES",
  "AUTOMATIONS$PROACTIVATION_STEP_WATCH",
  "AUTOMATIONS$PROACTIVATION_STEP_AUTONOMY",
  "AUTOMATIONS$PROACTIVATION_STEP_SCHEDULE",
  "AUTOMATIONS$PROACTIVATION_STEP_REVIEW",
  "AUTOMATIONS$PROACTIVATION_ADD_REPOSITORY",
  "AUTOMATIONS$PROACTIVATION_NO_REPOSITORIES",
  "AUTOMATIONS$PROACTIVATION_DEFAULT_BRANCH",
  "AUTOMATIONS$PROACTIVATION_AUTONOMY_RECOMMEND_LABEL",
  "AUTOMATIONS$PROACTIVATION_AUTONOMY_RECOMMEND_DESC",
  "AUTOMATIONS$PROACTIVATION_AUTONOMY_PREPARE_FIX_LABEL",
  "AUTOMATIONS$PROACTIVATION_AUTONOMY_PREPARE_FIX_DESC",
  "AUTOMATIONS$PROACTIVATION_AUTONOMY_CREATE_PR_LABEL",
  "AUTOMATIONS$PROACTIVATION_AUTONOMY_CREATE_PR_DESC",
  "AUTOMATIONS$PROACTIVATION_REVIEW_WORKSPACE",
  "AUTOMATIONS$PROACTIVATION_REVIEW_REPOSITORIES",
  "AUTOMATIONS$PROACTIVATION_REVIEW_WATCHING",
  "AUTOMATIONS$PROACTIVATION_REVIEW_MODE",
  "AUTOMATIONS$PROACTIVATION_REVIEW_SCHEDULE",
  "AUTOMATIONS$PROACTIVATION_NEXT",
  "AUTOMATIONS$PROACTIVATION_BACK",
  "AUTOMATIONS$PROACTIVATION_CANCEL",
  "AUTOMATIONS$PROACTIVATION_ENABLE_SUBMIT",
  "AUTOMATIONS$PROACTIVATION_ENABLING",
  "AUTOMATIONS$PROACTIVATION_ENABLE_SUCCESS",
  "AUTOMATIONS$PROACTIVATION_ENABLE_ERROR",
  "AUTOMATIONS$PROACTIVATION_WATCH_DEPENDENCY",
  "AUTOMATIONS$PROACTIVATION_WATCH_DEPENDENCY_DESC",
  "AUTOMATIONS$PROACTIVATION_WATCH_TEST",
  "AUTOMATIONS$PROACTIVATION_WATCH_TEST_DESC",
  "AUTOMATIONS$PROACTIVATION_WATCH_CI",
  "AUTOMATIONS$PROACTIVATION_WATCH_CI_DESC",
  "AUTOMATIONS$PROACTIVATION_WATCH_DOCUMENTATION",
  "AUTOMATIONS$PROACTIVATION_WATCH_DOCUMENTATION_DESC",
  "AUTOMATIONS$PROACTIVATION_WATCH_CODE_QUALITY",
  "AUTOMATIONS$PROACTIVATION_WATCH_CODE_QUALITY_DESC",
  "AUTOMATIONS$PROACTIVATION_WATCH_REPOSITORY_HEALTH",
  "AUTOMATIONS$PROACTIVATION_WATCH_REPOSITORY_HEALTH_DESC",
  "AUTOMATIONS$PROACTIVATION_SUMMARY_WATCHING",
  "AUTOMATIONS$PROACTIVATION_SUMMARY_MODE",
  "AUTOMATIONS$PROACTIVATION_VIEW_FULL_PROMPT",
  "AUTOMATIONS$PROACTIVATION_CREATE_PR",
  "AUTOMATIONS$PROACTIVATION_DISMISS",
  "AUTOMATIONS$PROACTIVATION_DISMISS_TITLE",
  "AUTOMATIONS$PROACTIVATION_DISMISS_REASON_LABEL",
  "AUTOMATIONS$PROACTIVATION_DISMISS_REASON_PLACEHOLDER",
  "AUTOMATIONS$PROACTIVATION_DISMISS_SUBMIT",
  "AUTOMATIONS$PROACTIVATION_DISMISSED",
  "AUTOMATIONS$PROACTIVATION_CREATE_PR_SENT",
  "AUTOMATIONS$PROACTIVATION_CREATE_PR_ERROR",
  "AUTOMATIONS$PROACTIVATION_REPO_REQUIRED",
  "AUTOMATIONS$PROACTIVATION_WATCH_REQUIRED",
  "AUTOMATIONS$PROACTIVATION_NO_WORKSPACE",
  "AGENTOPS$TITLE",
  "USAGE$UNPRICED_NOTE",
  "USAGE$THIS_MONTH_TITLE",
  "USAGE$TOKENS_USED_LABEL",
  "USAGE$TOKENS_AVOIDED_LABEL",
  "USAGE$ESTIMATED_COST_LABEL",
  "USAGE$ESTIMATED_COST_AVOIDED_LABEL",
  "USAGE$MEMORY_AT_A_GLANCE_TITLE",
  "USAGE$WORKSPACE_MEMORIES_LABEL",
  "USAGE$CONFLICTS_LABEL",
  "USAGE$CACHE_HIT_RATE_LABEL",
  "USAGE$RETRIEVALS_LABEL",
  "USAGE$CONTEXT_TOKENS_TITLE",
  "USAGE$SENT_THIS_MONTH_LABEL",
  "USAGE$SENT_ALL_TIME_LABEL",
  "USAGE$AVOIDED_ALL_TIME_LABEL",
  "USAGE$REUSED_FROM_CACHE_LABEL",
  "USAGE$PERIOD_COLUMN",
  "USAGE$WITH_OPTIMIZATION_COLUMN",
  "USAGE$WITHOUT_OPTIMIZATION_COLUMN",
  "USAGE$AVOIDED_COLUMN",
  "USAGE$SAVINGS_SOURCE_TITLE",
  "USAGE$AVERAGE_COMPRESSION_LABEL",
  "USAGE$COST_AVOIDED_LABEL",
  "USAGE$MEMORY_HEALTH_TITLE",
  "USAGE$VALIDATED_LABEL",
  "USAGE$STALE_REPOSITORY_MEMORIES_LABEL",
  "USAGE$DURABLE_COPY_TITLE",
  "USAGE$WAITING_TO_BE_WRITTEN_LABEL",
  "USAGE$LAST_WRITE_LABEL",
  "USAGE$BY_WORKSPACE_TITLE",
  "USAGE$WORKSPACE_COLUMN",
  "USAGE$MEMORIES_COLUMN",
  "USAGE$PENDING_WRITE_COLUMN",
  "USAGE$CONFLICTING_RECORDS_TITLE",
  "USAGE$VS_PREFIX",
  "USAGE$ALL_WORKSPACES_OPTION",
  "USAGE$PAGE_TITLE",
  "USAGE$PAGE_DESCRIPTION",
  "USAGE$RECENT_MEMORY_UPDATES_TITLE",
  "ACTION_MESSAGE$ACP_TOOL",
  "API$TAVILY_KEY_EXAMPLE",
  "API$TVLY_KEY_EXAMPLE",
  "AUTOMATIONS$DOWNLOAD_TARBALL",
  "BACKEND$CLOUD_TITLE",
  "BACKEND$VERSION_LABEL",
  "BRANDING$OPENHANDS",
  "ONBOARDING$PROJECT_TITLE",
  "ONBOARDING$PROJECT_SUBTITLE",
  "ONBOARDING$PROJECT_PLACEHOLDER",
  "ONBOARDING$PROJECT_START",
  "COMMAND_MENU$SHORTCUT",
  "CONVERSATION$ACP_AGENT_GENERIC",
  "CONVERSATION$BUDGET_USAGE_FORMAT",
  "CONVERSATION_PANEL$PREVIEW_GIT",
  "FILES$VSCODE",
  "GITHUB$AUTH_SCOPE",
  "LAUNCH$PLUGIN_PATH",
  "LAUNCH$PLUGIN_REF",
  "SCHEMA$LLM$SECTION_LABEL",
  "SCHEMA$LLM$TOP_K$LABEL",
  "SCHEMA$LLM$TOP_P$LABEL",
  "SCHEMA$SECURITY_ANALYZER$CHOICE$LLM",
  "SCHEMA$VERIFICATION$SECURITY_ANALYZER$CHOICE$LLM",
  "SETTINGS$AGENT_SERVER_URL_PLACEHOLDER",
  "SETTINGS$AGENT_TYPE_OPENHANDS",
  "SETTINGS$APP_UPDATE_CARD_TITLE",
  "SETTINGS$AZURE_DEVOPS",
  "SETTINGS$VERSION_DOCKER",
  "SETTINGS$VERSION_NPM_RECOMMENDED",
  "SETTINGS$VERSION_PRODUCT_NAME",
  "SETTINGS$GITHUB",
  "SETTINGS$GITLAB",
  "SETTINGS$MCP_AUTH_MODE_OAUTH",
  "SETTINGS$MCP_DEFAULT_CONFIG",
  "SETTINGS$MCP_HEADERS_PLACEHOLDER",
  "SETTINGS$MCP_OAUTH_CLIENT_ID_PLACEHOLDER",
  "SETTINGS$MCP_OAUTH_CLIENT_SECRET_PLACEHOLDER",
  "SETTINGS$MCP_OAUTH_SCOPES_PLACEHOLDER",
  "SETTINGS$MCP_SERVER_TYPE_SHTTP",
  "SETTINGS$MCP_SERVER_TYPE_SSE",
  "SETTINGS$MCP_SERVER_TYPE_STDIO",
  "SETTINGS$NAV_LLM",
  "SETTINGS$SKILLS_PILLS_MORE",
  "SETTINGS$SKILLS_VERSION",
  "SETTINGS$SLACK",
  "SETTINGS$TITLE_GENERATION_PROFILE_OPTION",
  "SETUP$REPOSITORY_PLACEHOLDER",
  "VSCODE$TITLE",
  "WORKSPACE$JUPYTER_TAB_LABEL",
  "NEODEVEX_AUTH$EMAIL_PLACEHOLDER",
  "NEODEVEX_AUTH$PASSWORD_PLACEHOLDER",
]);

// Extract the language codes from the AvailableLanguages array in the i18n index file
function getSupportedLanguageCodes() {
  const i18nIndexPath = path.join(__dirname, "../src/i18n/index.ts");
  const i18nIndexContent = fs.readFileSync(i18nIndexPath, "utf8");

  const languageCodesRegex = /\{ label: "[^"]+", value: "([^"]+)" \}/g;
  const supportedLanguageCodes = [];
  let match;

  while ((match = languageCodesRegex.exec(i18nIndexContent)) !== null) {
    supportedLanguageCodes.push(match[1]);
  }

  return supportedLanguageCodes;
}

// Check each translation key for missing languages, extra languages, and
// untranslated (English-copied) values
function checkTranslations(translationJson, supportedLanguageCodes) {
  const missingTranslations = {};
  const extraLanguages = {};
  const untranslatedKeys = {};

  const nonEnglishLanguageCodes = supportedLanguageCodes.filter(
    (langCode) => langCode !== "en",
  );

  Object.entries(translationJson).forEach(([key, translations]) => {
    // Get the languages available for this key
    const availableLanguages = Object.keys(translations);

    // Find missing languages for this key
    const missing = supportedLanguageCodes.filter(
      (langCode) => !availableLanguages.includes(langCode),
    );

    if (missing.length > 0) {
      missingTranslations[key] = missing;
    }

    // Find extra languages for this key
    const extra = availableLanguages.filter(
      (langCode) => !supportedLanguageCodes.includes(langCode),
    );

    if (extra.length > 0) {
      extraLanguages[key] = extra;
    }

    // Flag keys where every non-English value is the English value copied
    // verbatim — a strong signal the key was never translated. Keys whose value
    // is legitimately identical everywhere belong in IDENTICAL_VALUE_ALLOWLIST.
    if (
      !IDENTICAL_VALUE_ALLOWLIST.has(key) &&
      translations.en !== undefined &&
      nonEnglishLanguageCodes.every(
        (langCode) => translations[langCode] === translations.en,
      )
    ) {
      untranslatedKeys[key] = translations.en;
    }
  });

  return { missingTranslations, extraLanguages, untranslatedKeys };
}

module.exports = {
  IDENTICAL_VALUE_ALLOWLIST,
  getSupportedLanguageCodes,
  checkTranslations,
};

if (require.main === module) {
  // Load the translation file
  const translationJsonPath = path.join(
    __dirname,
    "../src/i18n/translation.json",
  );
  const translationJson = require(translationJsonPath);

  const { missingTranslations, extraLanguages, untranslatedKeys } =
    checkTranslations(translationJson, getSupportedLanguageCodes());

  const hasErrors =
    Object.keys(missingTranslations).length > 0 ||
    Object.keys(extraLanguages).length > 0 ||
    Object.keys(untranslatedKeys).length > 0;

  // Generate detailed error message if there are missing translations
  if (Object.keys(missingTranslations).length > 0) {
    console.error("\x1b[31m%s\x1b[0m", "ERROR: Missing translations detected");
    console.error(
      `Found ${Object.keys(missingTranslations).length} translation keys with missing languages:`,
    );

    Object.entries(missingTranslations).forEach(([key, langs]) => {
      console.error(
        `- Key "${key}" is missing translations for: ${langs.join(", ")}`,
      );
    });

    console.error("\nPlease add the missing translations before committing.");
  }

  // Generate detailed error message if there are extra languages
  if (Object.keys(extraLanguages).length > 0) {
    console.error("\x1b[31m%s\x1b[0m", "ERROR: Extra languages detected");
    console.error(
      `Found ${Object.keys(extraLanguages).length} translation keys with extra languages not in AvailableLanguages:`,
    );

    Object.entries(extraLanguages).forEach(([key, langs]) => {
      console.error(
        `- Key "${key}" has translations for unsupported languages: ${langs.join(", ")}`,
      );
    });

    console.error("\nPlease remove the extra languages before committing.");
  }

  // Generate detailed error message if there are untranslated keys
  if (Object.keys(untranslatedKeys).length > 0) {
    console.error("\x1b[31m%s\x1b[0m", "ERROR: Untranslated keys detected");
    console.error(
      `Found ${Object.keys(untranslatedKeys).length} translation keys where the English value is copied to every language:`,
    );

    Object.entries(untranslatedKeys).forEach(([key, value]) => {
      console.error(
        `- Key "${key}" has the same value ("${value}") for all languages`,
      );
    });

    console.error(
      "\nPlease translate the values before committing. If a value is intentionally identical in every language (brand name, technical term, format string), add the key to IDENTICAL_VALUE_ALLOWLIST in scripts/check-translation-completeness.cjs.",
    );
  }

  // Exit with error code if there are issues
  if (hasErrors) {
    process.exit(1);
  } else {
    console.log(
      "\x1b[32m%s\x1b[0m",
      "All translation keys have complete language coverage!",
    );
  }
}
