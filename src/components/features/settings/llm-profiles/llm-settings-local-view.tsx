import React, {
  useState,
  useCallback,
  useMemo,
  useEffect,
  useRef,
} from "react";
import { useTranslation } from "react-i18next";
import { LlmProfilesManager } from "./llm-profiles-manager";
import { ProfileNameInput } from "./profile-name-input";
import { BrandButton } from "#/components/features/settings/brand-button";
import { LlmSettingsScreen } from "#/routes/llm-settings";
import { useSaveLlmProfile } from "#/hooks/mutation/use-save-llm-profile";
import { useActivateLlmProfile } from "#/hooks/mutation/use-activate-llm-profile";
import { useRenameLlmProfile } from "#/hooks/mutation/use-rename-llm-profile";
import { useLlmProfiles } from "#/hooks/query/use-llm-profiles";
import { useSettings } from "#/hooks/query/use-settings";
import { useAgentSettingsSchema } from "#/hooks/query/use-agent-settings-schema";
import { DEFAULT_SETTINGS } from "#/services/settings";
import ProfilesService, {
  ProfileInfo,
  type SaveProfileRequest,
} from "#/api/profiles-service/profiles-service.api";
import {
  displayErrorToast,
  displaySuccessToast,
  displayWarningToast,
} from "#/utils/custom-toast-handlers";
import { I18nKey } from "#/i18n/declaration";
import {
  deriveProfileNameFromModel,
  isProfileNameValid,
  uniqueProfileName,
} from "#/utils/derive-profile-name";
import { SdkSectionSaveControl } from "../sdk-settings/sdk-section-page";
import {
  LLM_AUTH_TYPE_API_KEY,
  LLM_AUTH_TYPE_KEY,
  LLM_AUTH_TYPE_SUBSCRIPTION,
  LLM_SUBSCRIPTION_VENDOR_KEY,
  OPENAI_SUBSCRIPTION_VENDOR,
  resolveLlmAuthType,
} from "#/constants/llm-subscription";
import {
  normalizeFieldValue,
  SettingsFormValues,
} from "#/utils/sdk-settings-schema";
import { BackNavButton } from "#/components/shared/buttons/back-nav-button";
import { Typography } from "#/ui/typography";
import { useSettingsSectionHeader } from "#/contexts/settings-section-header-context";

type ViewMode = "list" | "create" | "edit";

/** A new profile starts from the schema defaults, not the active profile. */
const NEW_PROFILE_CONFIG: Record<string, unknown> = {};

interface EditingProfile {
  profile: ProfileInfo;
  initialValues: SettingsFormValues;
  /**
   * The profile's full LLM config (flat keys; `api_key` is the encrypted
   * token). Used as the merge base on save so fields the user did not touch —
   * including ones hidden in the current tab or absent from the schema — are
   * preserved instead of being reset to LLM defaults by the full-replace save.
   */
  baseConfig: Record<string, unknown>;
}

export function shouldReapplyProfileAfterSave({
  activeProfileName,
  originalName,
  savedName,
}: {
  activeProfileName: string | null | undefined;
  originalName: string | null | undefined;
  savedName: string;
}): boolean {
  if (!activeProfileName) return false;
  if (originalName) return activeProfileName === originalName;
  return activeProfileName === savedName;
}

/**
 * Some agent-server builds have been observed replacing the entire profile
 * store instead of upserting just the named profile on save (see
 * .neo-cloud/incidents.md INC-10) — a brand-new profile is created but every
 * other previously-known profile silently vanishes from the server. This
 * compares the profile names known before a save against the names actually
 * present afterward so that server-side data loss surfaces as a visible
 * warning instead of a plain "success" toast. `renamedFrom` excludes the
 * profile's own pre-rename name, which is expected to disappear.
 */
export function detectProfilesLostAfterSave({
  previousNames,
  currentNames,
  renamedFrom,
}: {
  previousNames: string[];
  currentNames: string[];
  renamedFrom?: string | null;
}): string[] {
  const currentNameSet = new Set(currentNames);
  return previousNames.filter(
    (name) => name !== renamedFrom && !currentNameSet.has(name),
  );
}

/**
 * LlmSettingsLocalView provides an integrated view for managing LLM profiles
 * in local agent-server mode. It supports listing, creating, and editing profiles.
 *
 * Note: This component manages multiple responsibilities (view state, validation,
 * form coordination, save logic). A future refactoring could extract these into
 * separate hooks (e.g., useProfileForm, useProfileSave) for better testability.
 * See PR review feedback for details.
 */

export function LlmSettingsLocalView() {
  const { t } = useTranslation("openhands");
  const { setHideSectionHeader } = useSettingsSectionHeader();
  const saveProfile = useSaveLlmProfile();
  const activateProfile = useActivateLlmProfile();
  const renameProfile = useRenameLlmProfile();
  const { data: profilesData } = useLlmProfiles();
  const { data: settings } = useSettings();
  const { data: agentSchema } = useAgentSettingsSchema(
    settings?.agent_settings_schema,
  );

  // Always hold the freshest schema. `handleEditProfile` awaits a network
  // round-trip before seeding the form, so reading the schema from a ref
  // (rather than the value captured in the callback's closure) picks up a
  // schema that finished loading during that await. This closes the brief
  // first-load window where the schema is still pending when Edit is clicked
  // and would otherwise seed only the three hard-coded keys.
  const agentSchemaRef = useRef(agentSchema);
  agentSchemaRef.current = agentSchema;

  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [profileName, setProfileName] = useState("");
  const [editingProfile, setEditingProfile] = useState<EditingProfile | null>(
    null,
  );
  const [saveControl, setSaveControl] = useState<SdkSectionSaveControl | null>(
    null,
  );
  const [isSaving, setIsSaving] = useState(false);
  // `isSaving` only disables the button on the next render; clicks landing in
  // the same tick all still see it false, and each one saved.
  const saveInFlightRef = useRef(false);

  // `handleEditProfile` awaits a network round-trip before seeding the form.
  // If a second Edit click fires before the first request resolves, whichever
  // response lands last would otherwise win regardless of click order. Track
  // the most recently requested profile so a stale response is dropped.
  const editRequestRef = useRef<string | null>(null);

  // The embedded form's `key` (below) identifies which profile is being
  // edited so it remounts with fresh `initialValues` when the user opens a
  // *different* profile. It must stay fixed for the lifetime of a single
  // edit session even though `editingProfile.profile.name` itself is updated
  // mid-`handleSave` to track a successful rename (see the comment there) —
  // otherwise that update remounts the form with its stale, pre-edit initial
  // values while `saveProfile.mutateAsync` is still in flight, silently
  // discarding any other field the user had just edited if that save then
  // fails and they retry.
  const editFormKeyRef = useRef<string | null>(null);

  useEffect(() => {
    setHideSectionHeader(viewMode !== "list");
    return () => setHideSectionHeader(false);
  }, [viewMode, setHideSectionHeader]);

  // Get existing profile names for validation
  const existingNames = useMemo(
    () => new Set(profilesData?.profiles.map((p) => p.name) ?? []),
    [profilesData],
  );

  // Validate profile name. The shared validator rejects any whitespace, so
  // duplicate checks below compare the raw value directly.
  const isNameValid = useMemo(() => {
    if (!isProfileNameValid(profileName, { isRequired: true })) return false;
    // In create mode, check for duplicates
    if (viewMode === "create" && existingNames.has(profileName)) return false;
    // In edit mode, name can match current profile name
    if (
      viewMode === "edit" &&
      profileName !== editingProfile?.profile.name &&
      existingNames.has(profileName)
    ) {
      return false;
    }
    return true;
  }, [profileName, viewMode, existingNames, editingProfile?.profile.name]);

  // Well-formed but already used by another profile: Save is disabled, so
  // say why next to the field.
  const isNameTaken =
    profileName.length > 0 &&
    existingNames.has(profileName) &&
    !(viewMode === "edit" && profileName === editingProfile?.profile.name);

  const handleAddProfile = useCallback(() => {
    setProfileName("");
    setEditingProfile(null);
    setViewMode("create");
  }, []);

  const handleEditProfile = useCallback(
    async (profile: ProfileInfo) => {
      editRequestRef.current = profile.name;
      try {
        // Fetch profile details with encrypted secrets to preserve API key
        const detail = await ProfilesService.getProfile(
          profile.name,
          "encrypted",
        );

        // A newer Edit click superseded this request while it was in flight;
        // drop this response instead of clobbering the newer one's state.
        if (editRequestRef.current !== profile.name) return;

        // Profile config contains llm settings directly at the top level
        // The structure is: { model, api_key, base_url, ... }
        // (NOT nested under a "llm" key)
        const config = (detail.config ?? {}) as Record<string, unknown>;

        // Seed every llm.* form field from the profile config so all tabs —
        // including "All" — reflect the profile's real values rather than the
        // active settings. Fields absent from the schema are still preserved
        // on save via `baseConfig`. Read the schema from the ref so a schema
        // that loaded during the `getProfile` await above is used.
        const schema = agentSchemaRef.current;
        const llmFields =
          schema?.sections.find((section) => section.key === "llm")?.fields ??
          [];
        const initialValues: SettingsFormValues = {};
        for (const field of llmFields) {
          const flatKey = field.key.startsWith("llm.")
            ? field.key.slice("llm.".length)
            : field.key;
          initialValues[field.key] = normalizeFieldValue(
            field,
            config[flatKey],
          );
        }

        // Safety net for the specially-rendered keys when the schema is
        // unavailable, so editing still works without it.
        if (llmFields.length === 0) {
          initialValues["llm.model"] = (config.model as string) ?? "";
          initialValues["llm.api_key"] = (config.api_key as string) ?? "";
          initialValues["llm.base_url"] = (config.base_url as string) ?? "";
          initialValues[LLM_AUTH_TYPE_KEY] = resolveLlmAuthType(
            config.auth_type,
          );
          initialValues[LLM_SUBSCRIPTION_VENDOR_KEY] =
            (config.subscription_vendor as string) ??
            OPENAI_SUBSCRIPTION_VENDOR;
        }

        editFormKeyRef.current = profile.name;
        setEditingProfile({ profile, initialValues, baseConfig: config });
        setProfileName(profile.name);
        setViewMode("edit");
      } catch (error) {
        if (editRequestRef.current !== profile.name) return;
        console.error("Failed to fetch profile details:", error);
        displayErrorToast(t(I18nKey.ERROR$GENERIC));
      }
    },
    [t],
  );

  const handleBackToList = useCallback(() => {
    setViewMode("list");
    setEditingProfile(null);
    setProfileName("");
    setSaveControl(null);
  }, []);

  const handleSaveControlChange = useCallback(
    (control: SdkSectionSaveControl) => {
      setSaveControl(control);

      // Auto-derive profile name from model in create mode.
      // Note: The uniqueness check uses existingNames from state, which is derived
      // from profilesData at component render time. If another client creates a
      // profile with the same derived name while this form is open, the client-side
      // check would pass but the server save would fail with a conflict error.
      // This is acceptable for the current use case; the server error is handled
      // gracefully in handleSave.
      if (viewMode === "create" && !profileName) {
        const modelValue = control.values["llm.model"];
        if (typeof modelValue === "string" && modelValue) {
          setProfileName(
            uniqueProfileName(
              deriveProfileNameFromModel(modelValue),
              existingNames,
            ),
          );
        }
      }
    },
    [viewMode, profileName, existingNames],
  );

  const handleSave = useCallback(async () => {
    if (!saveControl || !isNameValid || saveInFlightRef.current) return;

    // Coerced, dirty-only changes from the embedded form. Merging these over
    // the profile's existing full config preserves fields the user did not
    // touch (incl. ones hidden in the current tab or absent from the schema);
    // the backend replaces the whole LLM object, so a partial payload would
    // otherwise reset everything else to defaults.
    let dirtyLlm: Record<string, unknown>;
    try {
      dirtyLlm = (saveControl.getDirtyPayload().llm ?? {}) as Record<
        string,
        unknown
      >;
    } catch (error) {
      displayErrorToast(
        error instanceof Error ? error.message : t(I18nKey.ERROR$GENERIC),
      );
      return;
    }

    const baseConfig =
      viewMode === "edit" && editingProfile?.baseConfig
        ? { ...editingProfile.baseConfig }
        : {};
    const didChangeModelInBasic =
      saveControl.view === "basic" &&
      Object.prototype.hasOwnProperty.call(dirtyLlm, "model") &&
      dirtyLlm.model !== baseConfig.model;
    const llmConfig: Record<string, unknown> = { ...baseConfig, ...dirtyLlm };
    const authType = resolveLlmAuthType(llmConfig.auth_type);

    if (authType === LLM_AUTH_TYPE_SUBSCRIPTION) {
      llmConfig.auth_type = LLM_AUTH_TYPE_SUBSCRIPTION;
      llmConfig.subscription_vendor = OPENAI_SUBSCRIPTION_VENDOR;
      delete llmConfig.api_key;
      delete llmConfig.base_url;
    } else {
      llmConfig.auth_type = LLM_AUTH_TYPE_API_KEY;
      llmConfig.subscription_vendor = null;

      // The Basic tab has no base_url field. Preserve an existing hidden value
      // when the model did not actually change; if the user chooses a new model,
      // drop the old base URL so provider defaults can apply to that model.
      if (didChangeModelInBasic) {
        delete llmConfig.base_url;
      }

      // API key handling: an empty value means "no change" (the UX doesn't
      // support clearing a key). In edit mode preserve the existing encrypted
      // key from the profile; in create mode omit api_key entirely. A newly
      // typed key arrives in `dirtyLlm` and wins.
      if (
        typeof llmConfig.api_key !== "string" ||
        llmConfig.api_key.trim() === ""
      ) {
        const existingKey =
          typeof baseConfig.api_key === "string" ? baseConfig.api_key : "";
        if (existingKey) {
          llmConfig.api_key = existingKey;
        } else {
          delete llmConfig.api_key;
        }
      }
    }

    const model = typeof llmConfig.model === "string" ? llmConfig.model : "";
    if (!model) {
      displayErrorToast(t(I18nKey.SETTINGS$MODEL_REQUIRED));
      return;
    }

    const trimmedName = profileName.trim();
    const originalName = editingProfile?.profile.name;
    const isRename =
      viewMode === "edit" && originalName && originalName !== trimmedName;
    const shouldReapplyActiveProfile = shouldReapplyProfileAfterSave({
      activeProfileName: profilesData?.active_profile,
      originalName,
      savedName: trimmedName,
    });
    // Snapshot the names known before this save so a post-save re-fetch can
    // detect whether the server unexpectedly dropped any of them.
    const previousProfileNames =
      profilesData?.profiles.map((p) => p.name) ?? [];

    saveInFlightRef.current = true;
    setIsSaving(true);
    try {
      // If editing and name changed, rename the profile first. Goes through
      // the mutation hook (not the raw service) so its onSuccess can
      // re-point settings.title_llm_profile at the new name when it was
      // pointing at the profile being renamed.
      if (isRename) {
        await renameProfile.mutateAsync({
          name: originalName,
          newName: trimmedName,
        });
        // Reflect the rename locally right away. If the save below fails and
        // the user retries, `originalName` must be the already-renamed name —
        // otherwise the retry re-sends this same rename against a name that
        // no longer exists server-side and the profile can never be saved.
        setEditingProfile((prev) =>
          prev
            ? { ...prev, profile: { ...prev.profile, name: trimmedName } }
            : prev,
        );
      }

      await saveProfile.mutateAsync({
        name: trimmedName,
        request: {
          llm: llmConfig as SaveProfileRequest["llm"],
          include_secrets: true,
        },
      });

      // Conversation start uses agent_settings.llm, not the profile row
      // directly. Re-applying an active profile keeps those settings in sync
      // after editing or recreating a profile with the active profile name.
      if (shouldReapplyActiveProfile) {
        await activateProfile.mutateAsync(trimmedName);
      }

      // Best-effort verification only: some agent-server builds have replaced
      // the entire profile store instead of upserting just this one (see
      // .neo-cloud/incidents.md INC-10). A failure here must not block or
      // undo the save the user already completed successfully.
      let lostProfileNames: string[] = [];
      try {
        const freshProfiles = await ProfilesService.listProfiles();
        if (!freshProfiles || !Array.isArray(freshProfiles.profiles)) {
          throw new Error("Unexpected profile list response shape");
        }
        lostProfileNames = detectProfilesLostAfterSave({
          previousNames: previousProfileNames,
          currentNames: freshProfiles.profiles.map((p) => p.name),
          renamedFrom: isRename ? originalName : null,
        });
      } catch (verifyError) {
        console.error("Failed to verify profile list after save:", verifyError);
      }

      if (lostProfileNames.length > 0) {
        console.error(
          "Saving profile unexpectedly removed other profile(s) from the server:",
          lostProfileNames,
        );
        displayWarningToast(
          t(I18nKey.SETTINGS$PROFILE_SAVE_DATA_LOSS_WARNING, {
            name: trimmedName,
            names: lostProfileNames.join(", "),
          }),
        );
      } else {
        displaySuccessToast(
          viewMode === "create"
            ? t(I18nKey.SETTINGS$PROFILE_CREATED, { name: trimmedName })
            : t(I18nKey.SETTINGS$PROFILE_UPDATED, { name: trimmedName }),
        );
      }
      handleBackToList();
    } catch (error) {
      console.error("Failed to save profile:", error);
      displayErrorToast(t(I18nKey.ERROR$GENERIC));
    } finally {
      saveInFlightRef.current = false;
      setIsSaving(false);
    }
  }, [
    saveControl,
    isNameValid,
    profileName,
    viewMode,
    editingProfile,
    profilesData?.active_profile,
    saveProfile,
    activateProfile,
    renameProfile,
    t,
    handleBackToList,
  ]);

  // List view: show profiles manager
  if (viewMode === "list") {
    return (
      <LlmProfilesManager
        onAddProfile={handleAddProfile}
        onEditProfile={handleEditProfile}
      />
    );
  }

  const profileEditorTitle =
    viewMode === "edit"
      ? t(I18nKey.SETTINGS$EDIT_LLM_PROFILE)
      : t(I18nKey.SETTINGS$ADD_LLM_PROFILE);
  const profileEditorDescription =
    viewMode === "edit" && editingProfile
      ? t(I18nKey.SETTINGS$PROFILE_LOADED, {
          name: editingProfile.profile.name,
        })
      : t(I18nKey.SETTINGS$PROFILE_SAVE_HINT);

  // Create/Edit view: show form with profile name input
  return (
    <div className="flex flex-col gap-6">
      {/* Header with back button */}
      <div className="flex flex-col gap-2">
        <BackNavButton testId="back-to-profiles" onClick={handleBackToList}>
          {t(I18nKey.BUTTON$BACK)}
        </BackNavButton>
        <Typography.H2 testId="profile-editor-title">
          {profileEditorTitle}
        </Typography.H2>
        <p
          data-testid="profile-editor-description"
          className="text-sm leading-5 text-tertiary-light"
        >
          {profileEditorDescription}
        </p>
      </div>

      {/* Profile name input */}
      <ProfileNameInput
        testId="profile-name-input"
        value={profileName}
        onChange={setProfileName}
        isRequired
        errorMessage={
          isNameTaken
            ? t(I18nKey.SETTINGS$PROFILE_NAME_TAKEN, { name: profileName })
            : null
        }
      />

      {/* Profile form - key ensures form remounts when switching profiles */}
      <LlmSettingsScreen
        key={
          viewMode === "edit" ? `edit-${editFormKeyRef.current}` : "new-profile"
        }
        embedded
        hideSaveButton
        initialValueOverrides={
          viewMode === "edit" && editingProfile?.initialValues
            ? // Edit mode: use the existing profile values
              editingProfile.initialValues
            : // Create mode: prefill the model with the app default,
              // while keeping secret/base URL fields blank for a fresh profile.
              {
                "llm.model": DEFAULT_SETTINGS.llm_model,
                "llm.api_key": "",
                "llm.base_url": "",
                [LLM_AUTH_TYPE_KEY]: LLM_AUTH_TYPE_API_KEY,
                [LLM_SUBSCRIPTION_VENDOR_KEY]: OPENAI_SUBSCRIPTION_VENDOR,
              }
        }
        profileConfig={
          viewMode === "edit" && editingProfile
            ? editingProfile.baseConfig
            : NEW_PROFILE_CONFIG
        }
        onSaveControlChange={handleSaveControlChange}
      />

      {/* Action buttons */}
      <div className="flex justify-start gap-3 pt-4">
        <BrandButton
          testId="cancel-profile-btn"
          type="button"
          variant="secondary"
          onClick={handleBackToList}
        >
          {t(I18nKey.BUTTON$CANCEL)}
        </BrandButton>
        <BrandButton
          testId="save-profile-btn"
          type="button"
          variant="primary"
          onClick={handleSave}
          isDisabled={!isNameValid || isSaving || !saveControl}
          aria-busy={isSaving}
        >
          {isSaving ? t(I18nKey.STATUS$SAVING) : t(I18nKey.BUTTON$SAVE)}
        </BrandButton>
      </div>
    </div>
  );
}
