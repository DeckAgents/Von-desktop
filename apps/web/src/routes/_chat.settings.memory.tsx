import { createFileRoute } from "@tanstack/react-router";

import { SettingsPageContainer } from "../components/settings/layout/settingsLayout";
import { MemorySettingsPanel } from "../components/settings/memory/MemorySettingsPanel";

function MemorySettingsRoute() {
  return (
    <SettingsPageContainer>
      <MemorySettingsPanel />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/memory")({
  component: MemorySettingsRoute,
});
