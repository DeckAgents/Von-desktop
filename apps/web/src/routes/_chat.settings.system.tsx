import { createFileRoute } from "@tanstack/react-router";
import { ConsolidatedSystemSettingsPanel } from "../components/settings/layout/ConsolidatedSettingsPanels";

export const Route = createFileRoute("/_chat/settings/system")({
  component: ConsolidatedSystemSettingsPanel,
});
