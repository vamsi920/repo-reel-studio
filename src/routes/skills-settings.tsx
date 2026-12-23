import React from "react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { BrandButton } from "#/components/features/settings/brand-button";
import { ExtensionsNavigation } from "#/components/features/skills/extensions-navigation";
import { AddSkillModal } from "#/components/features/skills/add-skill-modal";
import { SkillCard } from "#/components/features/skills/skill-card";
import { SkillDetailModal } from "#/components/features/skills/skill-detail-modal";
import { SkillFacetRail } from "#/components/features/skills/skill-facet-rail";
import { SkillFiltersModal } from "#/components/features/skills/skill-filters-modal";
import {
  applySkillFilters,
  buildSkillFacetGroups,
  clearSkillFilterFacets,
  countActiveFilters,
  parseSkillFilterState,
  SKILL_FILTER_QUERY_PARAM,
  toggleSkillFilterValue,
  toSkillFilterSearchParams,
  type SkillFacetGroupId,
  type SkillFilterState,
} from "#/components/features/skills/skill-filter";
import { SkillsToolbar } from "#/components/features/skills/skills-toolbar";
import { useSaveSettings } from "#/hooks/mutation/use-save-settings";
import { SETTINGS_QUERY_KEYS } from "#/hooks/query/query-keys";
import { useAgentProfiles } from "#/hooks/query/use-agent-profiles";
import { useSettings } from "#/hooks/query/use-settings";
import { useSkills } from "#/hooks/query/use-skills";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { WELL_KNOWN_DEFAULT_AGENT_PROFILE_NAME } from "#/api/agent-profiles-service/agent-profiles-service.api";
import { I18nKey } from "#/i18n/declaration";
import type { SkillInfo } from "#/types/settings";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import {
  extensionModuleCardGridClassName,
  extensionModuleCardGridContainerClassName,
  extensionModuleEmptyStateClassName,
} from "#/utils/extension-module-card-classes";
import { retrieveAxiosErrorMessage } from "#/utils/retrieve-axios-error-message";
import {
  extensionsPageShellClassName,
  settingsLikeMainScrollClassName,
} from "#/utils/settings-like-page-layout-classes";
import { cn } from "#/utils/utils";

const SEARCH_URL_SYNC_DELAY_MS = 300;

function SkillsSettingsScreen() {
  const { t } = useTranslation("openhands");

  const queryClient = useQueryClient();
  const { mutateAsync: saveSettings } = useSaveSettings();
  const { data: settings, isLoading: settingsLoading } = useSettings();
  const {
    data: skills,
    isLoading: skillsLoading,
    isError: skillsFailed,
    refetch: refetchSkills,
  } = useSkills();
  const { backend } = useActiveBackend();
  const { data: agentProfiles } = useAgentProfiles();

  // A new conversation launched from a named (non-`default`) agent profile,
  // or any ACP profile, resolves its skill list from that profile
  // server-side and never sends the personal `agent_settings`/`agent_context`
  // payload these toggles write to (see `useCreateConversation`'s
  // `effectiveAgentProfileId` gate) -- so the page's own promise that
  // "disabled skills will not be loaded into agent context" silently doesn't
  // hold while such a profile is active. Cloud never falls back to
  // `agent_settings` at all (it always launches from the resolved profile),
  // so the toggles are bypassed there regardless of profile name. Surface
  // that instead of letting the user believe a toggle took effect when it
  // didn't.
  const activeAgentProfile = agentProfiles?.profiles?.find(
    (profile) => profile.id === agentProfiles.active_agent_profile_id,
  );
  const skillTogglesBypassedByActiveProfile =
    !!activeAgentProfile &&
    (backend.kind === "cloud" ||
      activeAgentProfile.name !== WELL_KNOWN_DEFAULT_AGENT_PROFILE_NAME ||
      activeAgentProfile.agent_kind !== "openhands");

  const [searchParams, setSearchParams] = useSearchParams();
  const [queryInput, setQueryInput] = React.useState(
    () => searchParams.get(SKILL_FILTER_QUERY_PARAM) ?? "",
  );
  // The last `q` this component put in the URL, which is what lets the sync effect below tell a history navigation apart from the lagging echo of its own debounced write.
  const lastWrittenQuery = React.useRef(queryInput);

  const [disabledSet, setDisabledSet] = React.useState<Set<string>>(new Set());
  // Mirrors `disabledSet` synchronously (React state updates -- including the
  // functional-updater form -- are not applied until the next render, so a
  // second toggle dispatched before that render lands would otherwise still
  // read a stale set here).
  const disabledSetRef = React.useRef(disabledSet);
  // Counts this page's own in-flight `saveSettings` calls. `useSettings`'s
  // query key is shared by every settings page (LLM, git, general, telemetry
  // consent, ...), so ANY of them succeeding invalidates and refetches it --
  // including while a toggle issued here is still pending. That refetch's
  // `disabled_skills` predates our own not-yet-landed change, so the sync
  // effect below must not apply it until our own saves have all settled.
  const pendingSaveCountRef = React.useRef(0);
  const [selectedSkillName, setSelectedSkillName] = React.useState<
    string | null
  >(null);
  const [showAddSkillModal, setShowAddSkillModal] = React.useState(false);
  const [isFiltersModalOpen, setIsFiltersModalOpen] = React.useState(false);

  const isLoading = settingsLoading || skillsLoading || !settings;
  const allSkills = skills ?? [];

  const filter = React.useMemo<SkillFilterState>(
    () => ({ ...parseSkillFilterState(searchParams), query: queryInput }),
    [searchParams, queryInput],
  );

  const groups = React.useMemo(
    () => buildSkillFacetGroups(allSkills, disabledSet, filter),
    [allSkills, disabledSet, filter],
  );

  const visibleSkills = React.useMemo(
    () => applySkillFilters(allSkills, disabledSet, filter),
    [allSkills, disabledSet, filter],
  );

  const activeFilterCount = countActiveFilters(filter);

  // Derived rather than a stored snapshot: a skill-list refetch (settings
  // save, or the active backend switching to one with a different catalog)
  // must not leave the modal showing another backend's stale skill, or let a
  // toggle write a disabled-skills entry for a name that no longer exists.
  const selectedSkill: SkillInfo | null = selectedSkillName
    ? (allSkills.find((skill) => skill.name === selectedSkillName) ?? null)
    : null;

  // Sync local state with server settings when data first arrives
  React.useEffect(() => {
    if (settingsLoading || !settings) return;
    // While one of THIS page's own saves is still in flight, an unrelated
    // settings save elsewhere (e.g. LLM/git settings, telemetry consent)
    // completing and invalidating the shared query would otherwise refetch
    // here and snap the just-toggled card back, since that refetch's
    // `disabled_skills` doesn't yet include our own pending change. The
    // save's own `saveSettings(...).catch` already keeps `disabledSet`
    // correct in the meantime, so skip resyncing until it settles.
    if (pendingSaveCountRef.current > 0) return;
    const next = new Set(settings.disabled_skills ?? []);
    disabledSetRef.current = next;
    setDisabledSet(next);
  }, [settingsLoading, settings, settings?.disabled_skills]);

  // Back and forward move `q` under a route that stays mounted, so the input has to take the URL's value back or it would keep showing — and debounce back — a query the user has already navigated away from.
  React.useEffect(() => {
    const current = searchParams.get(SKILL_FILTER_QUERY_PARAM) ?? "";
    if (current === lastWrittenQuery.current) return;
    lastWrittenQuery.current = current;
    setQueryInput(current);
  }, [searchParams]);

  // The search input owns its value and the URL only mirrors it, debounced: writing on every keystroke would push a history entry per character, and reading `q` back out mid-typing would bounce a stale value into the input.
  React.useEffect(() => {
    const current = searchParams.get(SKILL_FILTER_QUERY_PARAM) ?? "";
    if (current === queryInput) return undefined;

    const timeout = setTimeout(() => {
      lastWrittenQuery.current = queryInput;
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          if (queryInput) {
            next.set(SKILL_FILTER_QUERY_PARAM, queryInput);
          } else {
            next.delete(SKILL_FILTER_QUERY_PARAM);
          }
          return next;
        },
        { replace: true },
      );
    }, SEARCH_URL_SYNC_DELAY_MS);

    return () => clearTimeout(timeout);
  }, [queryInput, searchParams, setSearchParams]);

  const handleFilterChange = (next: SkillFilterState) => {
    if (next.query !== filter.query) setQueryInput(next.query);

    // Compare facets only, so a pure query change does not bypass the debounce.
    const facetsChanged =
      toSkillFilterSearchParams({ ...next, query: "" }).toString() !==
      toSkillFilterSearchParams({ ...filter, query: "" }).toString();
    if (facetsChanged) setSearchParams(toSkillFilterSearchParams(next));
  };

  const handleToggleFacet = (groupId: SkillFacetGroupId, value: string) =>
    handleFilterChange(toggleSkillFilterValue(filter, groupId, value));

  const handleClearFacets = () =>
    handleFilterChange(clearSkillFilterFacets(filter));

  const handleToggle = (skillName: string, enabled: boolean) => {
    // Derive `next` from the ref (always current) rather than the render
    // closure's `disabledSet` or a functional state updater (which is not
    // invoked until the next render) -- so two toggles dispatched before a
    // re-render lands (e.g. two fast clicks on different skill cards) both
    // apply, instead of the second silently clobbering the first with a
    // stale snapshot.
    const next = new Set(disabledSetRef.current);
    if (enabled) {
      next.delete(skillName);
    } else {
      next.add(skillName);
    }
    disabledSetRef.current = next;
    setDisabledSet(next);
    // `mutateAsync` (rather than `mutate` with a per-call `onError`) so this
    // failure handler is tied to this specific save's own promise -- per-call
    // options passed to `mutate()` live on the shared mutation observer, and
    // a second toggle's `mutate()` call (issued before this one settles)
    // would overwrite them, running the WRONG toggle's error handler (with
    // the wrong `skillName` closure) or none at all.
    pendingSaveCountRef.current += 1;
    saveSettings({ disabled_skills: Array.from(next) })
      .catch((error) => {
        const errorMessage = retrieveAxiosErrorMessage(error);
        displayErrorToast(errorMessage || t(I18nKey.ERROR$GENERIC));
        // The toggle flipped optimistically; the server never took the
        // change, so undo just THIS skill's change, applied on top of the
        // CURRENT live set (disabledSetRef.current) rather than a snapshot
        // of `settings` from before any toggle landed. A snapshot revert
        // would clobber an unrelated skill's still-in-flight (or already
        // succeeded) toggle with pre-toggle server state, since neither
        // save had landed server-side when this one was issued. The sync
        // effect above only re-runs when the query data changes, which a
        // failed save does not do, so revert here and refetch in case
        // another save landed in the meantime.
        const reverted = new Set(disabledSetRef.current);
        if (enabled) {
          reverted.add(skillName);
        } else {
          reverted.delete(skillName);
        }
        disabledSetRef.current = reverted;
        setDisabledSet(reverted);
        queryClient.invalidateQueries({
          queryKey: SETTINGS_QUERY_KEYS.byScope("personal"),
        });
      })
      .finally(() => {
        pendingSaveCountRef.current -= 1;
      });
  };

  return (
    <div
      data-testid="skills-settings-screen"
      className={extensionsPageShellClassName}
    >
      <ExtensionsNavigation />
      <main className={cn(settingsLikeMainScrollClassName, "h-full")}>
        <div
          data-testid="skills-page"
          className="mx-auto flex w-full min-w-0 max-w-[1100px] flex-col gap-6"
        >
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              <h2 className="text-xl font-semibold leading-6 text-foreground">
                {t(I18nKey.SETTINGS$SKILLS_TITLE)}
              </h2>
              <div
                data-testid="skills-settings-description"
                className="max-w-2xl text-sm text-tertiary-light"
              >
                {t(I18nKey.SETTINGS$SKILLS_PAGE_DESCRIPTION)}
              </div>
            </div>
            <BrandButton
              type="button"
              variant="secondary"
              testId="skills-add-skill-button"
              className="flex-shrink-0 whitespace-nowrap"
              onClick={() => setShowAddSkillModal(true)}
            >
              {t(I18nKey.SETTINGS$SKILLS_ADD_BUTTON)}
            </BrandButton>
          </div>

          {skillTogglesBypassedByActiveProfile ? (
            <div
              role="status"
              data-testid="skills-active-profile-notice"
              className="rounded-lg border border-tertiary bg-tertiary/40 px-4 py-3 text-sm text-tertiary-light"
            >
              {t(I18nKey.SETTINGS$SKILLS_ACTIVE_PROFILE_NOTICE, {
                profileName: activeAgentProfile?.name,
              })}
            </div>
          ) : null}

          {isLoading ? (
            <div
              data-testid="skills-loading"
              role="status"
              aria-live="polite"
              className="flex flex-col gap-4"
            >
              <span className="sr-only">{t(I18nKey.HOME$LOADING)}</span>
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  aria-hidden="true"
                  className="h-24 rounded-2xl bg-tertiary animate-pulse"
                />
              ))}
            </div>
          ) : null}

          {!isLoading && skillsFailed ? (
            <div
              role="alert"
              data-testid="skills-error"
              className={extensionModuleEmptyStateClassName}
            >
              <p className="text-sm text-tertiary-light">
                {t(I18nKey.SETTINGS$SKILLS_LOAD_ERROR)}
              </p>
              <button
                type="button"
                data-testid="skills-error-retry"
                onClick={() => void refetchSkills()}
                className="mt-3 cursor-pointer text-sm text-tertiary-alt underline hover:text-white"
              >
                {t(I18nKey.FILES$RETRY)}
              </button>
            </div>
          ) : null}

          {!isLoading && !skillsFailed && allSkills.length === 0 ? (
            <div
              data-testid="skills-empty"
              className={extensionModuleEmptyStateClassName}
            >
              <p className="text-sm text-tertiary-light">
                {t(I18nKey.SETTINGS$SKILLS_NO_SKILLS)}
              </p>
            </div>
          ) : null}

          {!isLoading && !skillsFailed && allSkills.length > 0 ? (
            <>
              <SkillsToolbar
                search={filter.query}
                onSearchChange={(query) =>
                  handleFilterChange({ ...filter, query })
                }
                activeFilterCount={activeFilterCount}
                onOpenFilters={() => setIsFiltersModalOpen(true)}
              />

              <div className="flex min-w-0 gap-6">
                <SkillFacetRail
                  groups={groups}
                  onToggle={handleToggleFacet}
                  // Only from xl: at md/lg the main sidebar + ExtensionsNavigation
                  // + this rail leave the results column ~100px wide, so those
                  // widths use the toolbar's Filters button + modal instead.
                  className="hidden w-[240px] shrink-0 self-start xl:flex"
                />

                <section className="flex min-w-0 flex-1 flex-col gap-3">
                  <div className="flex items-center justify-between gap-3 text-xs text-tertiary-light">
                    <span data-testid="skills-result-summary">
                      {t(I18nKey.SETTINGS$SKILLS_RESULT_COUNT, {
                        count: visibleSkills.length,
                      })}
                    </span>
                    {activeFilterCount > 0 ? (
                      <button
                        type="button"
                        data-testid="skills-clear-filters"
                        onClick={handleClearFacets}
                        className="cursor-pointer underline hover:text-white"
                      >
                        {t(I18nKey.SETTINGS$SKILLS_CLEAR_FILTERS)}
                      </button>
                    ) : null}
                  </div>

                  {visibleSkills.length === 0 ? (
                    <div
                      data-testid="skills-no-match"
                      className={extensionModuleEmptyStateClassName}
                    >
                      <p className="text-sm text-tertiary-light">
                        {t(I18nKey.SETTINGS$SKILLS_NO_MATCH)}
                      </p>
                    </div>
                  ) : (
                    <div
                      className={cn(extensionModuleCardGridContainerClassName)}
                    >
                      <div className={extensionModuleCardGridClassName}>
                        {visibleSkills.map((skill) => (
                          <SkillCard
                            key={skill.name}
                            skill={skill}
                            enabled={!disabledSet.has(skill.name)}
                            onOpen={() => setSelectedSkillName(skill.name)}
                            onToggle={(enabled) =>
                              handleToggle(skill.name, enabled)
                            }
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </section>
              </div>

              {isFiltersModalOpen ? (
                <SkillFiltersModal
                  groups={groups}
                  activeCount={activeFilterCount}
                  onToggle={handleToggleFacet}
                  onClearAll={handleClearFacets}
                  onClose={() => setIsFiltersModalOpen(false)}
                />
              ) : null}
            </>
          ) : null}
        </div>

        {selectedSkill && (
          <SkillDetailModal
            skill={selectedSkill}
            enabled={!disabledSet.has(selectedSkill.name)}
            onToggle={(enabled) => handleToggle(selectedSkill.name, enabled)}
            onClose={() => setSelectedSkillName(null)}
          />
        )}

        {showAddSkillModal && (
          <AddSkillModal onClose={() => setShowAddSkillModal(false)} />
        )}
      </main>
    </div>
  );
}

export default SkillsSettingsScreen;
