import { createFileRoute } from "@tanstack/react-router";
import { ThreadsSettingsPanel } from "../components/settings/layout/SettingsPanels";

export const Route = createFileRoute("/_chat/settings/threads")({
  component: ThreadsSettingsPanel,
});
