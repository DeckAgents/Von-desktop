import { createFileRoute } from "@tanstack/react-router";

import { KeybindingsSettingsPanel } from "../components/settings/shortcuts/KeybindingsSettings";

export const Route = createFileRoute("/_chat/settings/keybindings")({
  component: KeybindingsSettingsPanel,
});
