import { createFileRoute } from "@tanstack/react-router";
import { SafetySettingsPanel } from "../components/settings/security/SafetySettingsPanel";

export const Route = createFileRoute("/_chat/settings/safety")({
  component: SafetySettingsPanel,
});
