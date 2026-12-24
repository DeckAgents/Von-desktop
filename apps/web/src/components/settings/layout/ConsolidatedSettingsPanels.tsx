import type { EnvironmentId, ProviderInstanceId } from "@deckcode/contracts";

import { MemorySettingsPanel } from "../../../chat-side/memory-ui/MemorySettingsPanel";
import { AppearanceSettingsPanel } from "../appearance/AppearanceSettingsPanel";
import { ArchivedThreadsPanel } from "../projects/ArchivedThreadsPanel";
import { KeybindingsSettingsPanel } from "../shortcuts/KeybindingsSettings";
import { ProjectsSettings } from "../projects/ProjectsSettings";
import { ProviderSettingsPanel } from "../providers/ProviderSettingsPanel";
import { SupabaseAccountPanel } from "../security/SupabaseAccountPanel";
import { SettingsPageContainer } from "./settingsLayout";
import {
  AboutSettingsPanel,
  ChatSettingsPanel,
  GeneralSettingsPanel,
  MaintenanceSettingsPanel,
  ThreadsSettingsPanel,
} from "./SettingsPanels";
import { useSettingsScope } from "./SettingsScopeContext";
import { SourceControlSettingsPanel } from "../projects/SourceControlSettings";
import { VoiceSettingsPanel } from "../voice/VoiceSettingsPanel";

export function ConsolidatedGeneralSettingsPanel() {
  return (
    <SettingsPageContainer>
      <SupabaseAccountPanel />
      <GeneralSettingsPanel />
      <KeybindingsSettingsPanel />
    </SettingsPageContainer>
  );
}

export function ConsolidatedAppearanceSettingsPanel() {
  return (
    <SettingsPageContainer>
      <AppearanceSettingsPanel />
    </SettingsPageContainer>
  );
}

export function ConsolidatedChatSettingsPanel() {
  return (
    <SettingsPageContainer>
      <ChatSettingsPanel />
      <MemorySettingsPanel />
      <VoiceSettingsPanel />
    </SettingsPageContainer>
  );
}

export function ConsolidatedProvidersSettingsPanel(
  target: {
    readonly environmentId?: EnvironmentId;
    readonly instanceId?: ProviderInstanceId;
  } = {},
) {
  const { environment, scope } = useSettingsScope();
  const resolvedEnvironmentId = target.environmentId ?? environment?.environmentId;
  return (
    <SettingsPageContainer className="@container/providers gap-8">
      <ProviderSettingsPanel
        {...(resolvedEnvironmentId ? { environmentId: resolvedEnvironmentId } : {})}
        {...(target.instanceId ? { instanceId: target.instanceId } : {})}
        {...(environment
          ? {
              projectIds:
                scope.kind === "project" || scope.kind === "checkout"
                  ? scope.members
                      .filter((member) => member.environmentId === environment.environmentId)
                      .map((member) => member.id)
                  : [],
              scoped: true,
            }
          : {})}
      />
      <ThreadsSettingsPanel />
    </SettingsPageContainer>
  );
}

export function ConsolidatedProjectsSettingsPanel() {
  return (
    <SettingsPageContainer>
      <ProjectsSettings />
      <SourceControlSettingsPanel />
    </SettingsPageContainer>
  );
}

export function ConsolidatedSystemSettingsPanel() {
  return (
    <SettingsPageContainer>
      <MaintenanceSettingsPanel />
      <ArchivedThreadsPanel />
      <AboutSettingsPanel />
    </SettingsPageContainer>
  );
}
