import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAutomationSubPageNav } from "#/components/features/automations/dashboard/use-automation-sub-page-nav";
import { RecommendedAutomationsLauncher } from "#/components/features/automations/recommended-automations-launcher";
import { BugFixerConnectors } from "#/components/features/automations/bug-fixer-connectors";
import { SearchInput } from "#/components/features/automations/search-input";
import { ManifestSubpageLayout } from "#/components/features/manifest/manifest-subpage-layout";
import { getTemplatesPageSpec } from "#/manifests/automation-interface";
import { translateManifestCopy } from "#/manifests/automation-interface-copy";

/**
 * The templates sub-page. It exists only while the admitted interface
 * manifest declares it — like a setup route for an id no entry claims, an
 * undeclared page is a 404 rendered by the layout's error boundary.
 */
export const clientLoader = () => {
  if (!getTemplatesPageSpec()) {
    throw new Response(null, { status: 404, statusText: "Not Found" });
  }
  return null;
};

export default function AutomationTemplates() {
  const { t } = useTranslation("openhands");
  const [searchQuery, setSearchQuery] = useState("");
  const spec = getTemplatesPageSpec();
  const nav = useAutomationSubPageNav();

  if (!spec || !nav) return null;

  return (
    <ManifestSubpageLayout
      heading={nav.heading}
      navTestIdBase="automations-navbar"
      items={nav.items}
    >
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-content">
          {translateManifestCopy(t, spec.title)}
        </h1>
        <p className="mt-1 text-sm text-muted">
          {translateManifestCopy(t, spec.description)}
        </p>
      </div>
      <div className="flex max-w-xl items-stretch">
        <SearchInput value={searchQuery} onChange={setSearchQuery} />
      </div>
      {!searchQuery && <BugFixerConnectors />}
      <RecommendedAutomationsLauncher query={searchQuery} />
    </ManifestSubpageLayout>
  );
}
