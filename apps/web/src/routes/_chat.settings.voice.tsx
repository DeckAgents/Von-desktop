import { createFileRoute } from "@tanstack/react-router";

import { VoiceSettingsPanel } from "../components/settings/voice/VoiceSettingsPanel";

export const Route = createFileRoute("/_chat/settings/voice")({
  component: VoiceSettingsPanel,
});
