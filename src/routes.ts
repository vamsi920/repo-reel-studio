import {
  type RouteConfig,
  layout,
  index,
  route,
} from "@react-router/dev/routes";

export default [
  index("routes/welcome.tsx"),
  route("meet-bots", "routes/meet-bots.tsx"),
  route("login", "routes/login.tsx"),
  route("logout", "routes/logout.tsx"),
  route("reset-password", "routes/reset-password.tsx"),
  layout("routes/root-layout.tsx", [
    // Every page sits inside the module boundary so a crash or 404 in one
    // module renders inside the shell instead of taking the shell down.
    layout("routes/module-boundary.tsx", [
      route("conversations", "routes/home.tsx"),
      route(
        "conversations/:conversationId/panel",
        "routes/conversation-panel.tsx",
      ),
      route(
        "conversations/archived/:conversationId",
        "routes/archived-conversation.tsx",
      ),
      route("conversations/:conversationId", "routes/conversation.tsx"),
      route("launch", "routes/launch.tsx"),
      route("customize", "routes/extensions-hub.tsx"),
      route("skills", "routes/skills-settings.tsx"),
      route("plugins", "routes/skills-plugins.tsx"),
      route("mcp", "routes/mcp.tsx"),
      route("settings", "routes/settings.tsx", [
        index("routes/settings-index.tsx"),
        route("llm", "routes/llm-settings.tsx"),
        route("agent", "routes/agent-settings.tsx"),
        route("agents", "routes/agent-profiles-settings.tsx"),
        route("condenser", "routes/condenser-settings.tsx"),
        route("agent-context", "routes/agent-context-settings.tsx"),
        route("verification", "routes/verification-settings.tsx"),
        route("app", "routes/app-settings.tsx"),
        route("connections", "routes/connections-settings.tsx"),
        route("secrets", "routes/secrets-settings.tsx"),
      ]),
      route("oauth/device/verify", "routes/device-verify.tsx"),
      route("automations", "routes/automations-list.tsx"),
      route("automations/templates", "routes/automation-templates.tsx"),
      // Must stay ahead of the `:automationId` catch-all below, or a literal
      // "pull-requests" segment would be swallowed as an automation id instead.
      route("automations/pull-requests", "routes/automation-pull-requests.tsx"),
      route(
        "automations/new/:automationId",
        "routes/automation-setup-route.tsx",
      ),
      route("automations/:automationId", "routes/automation-detail.tsx"),
      route("security", "routes/security.tsx"),
      // Must stay ahead of the `environment` layout below: the setup studio is a
      // full-bleed two-pane surface, not another tab, and must not inherit the
      // layout's tab strip or scroll container. Being a sibling also guarantees
      // it is never mounted at the same time as `conversations/:conversationId`
      // -- two live conversation sockets would fight over the global event store.
      route("environment/setup", "routes/environment-setup.tsx"),
      route("modernize", "routes/modernize.tsx"),
      route("modernize/:projectId", "routes/modernize-project.tsx"),
      route("bots", "routes/bots.tsx"),
      route("bots/:botId", "routes/bots-bot.tsx"),
      route("synth", "routes/synth.tsx"),
      route("synth/:projectId", "routes/synth-project.tsx"),
      route("testing", "routes/testing.tsx"),
      route("testing/:projectId", "routes/testing-project.tsx"),
      route("rag", "routes/rag.tsx"),
      route("rag/:collectionId", "routes/rag-collection.tsx"),
      route("environment", "routes/environment.tsx", [
        index("routes/environment-overview.tsx"),
        route("connections", "routes/environment-connections.tsx"),
        route("network", "routes/environment-network.tsx"),
        route("requirements", "routes/environment-requirements.tsx"),
        route("runbook", "routes/environment-runbook.tsx"),
      ]),
      route("usage", "routes/usage.tsx"),
      route("team", "routes/team.tsx", [
        index("routes/team-members.tsx"),
        route("invitations", "routes/team-invitations.tsx"),
        route("workspaces", "routes/team-workspaces.tsx"),
        route("activity", "routes/team-activity.tsx"),
        route("settings", "routes/team-settings.tsx"),
      ]),
      // An invitation link. Inside the signed-in shell: an invitation belongs
      // to an email address, so there is nothing to show a visitor with no
      // account (the sign-in gate remembers the link and returns to it).
      route("invite/:token", "routes/invite.tsx"),
      route("agentops", "routes/agentops.tsx", [
        index("routes/agentops-overview.tsx"),
        route("live", "routes/agentops-live-runs.tsx"),
        route("approvals", "routes/agentops-approvals.tsx"),
        route("history", "routes/agentops-history.tsx"),
        route("budgets", "routes/agentops-budgets.tsx"),
        route("runs/:runId", "routes/agentops-run.tsx"),
      ]),
      route("kt", "routes/kt-list.tsx"),
      route("kt/:repositoryId", "routes/kt-repository.tsx"),
      // The two static Knowledge tabs must be declared before the `:pageId`
      // wildcard, or "graph"/"video" would be matched as page ids.
      route("kt/:repositoryId/graph", "routes/kt-graph.tsx"),
      route("kt/:repositoryId/video", "routes/kt-video-list.tsx"),
      route("kt/:repositoryId/:pageId", "routes/kt-page.tsx"),
      route("*", "routes/not-found.tsx"),
    ]),
  ]),
  route(
    "shared/conversations/:conversationId",
    "routes/shared-conversation.tsx",
  ),
] satisfies RouteConfig;
