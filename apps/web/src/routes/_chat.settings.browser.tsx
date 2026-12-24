import { createFileRoute } from "@tanstack/react-router";
import { BrowserSettingsPanel } from "../components/settings/projects/IntegrationsSettings";

export const Route = createFileRoute("/_chat/settings/browser")({
  component: BrowserSettingsPanel,
});
