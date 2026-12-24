import { createFileRoute } from "@tanstack/react-router";
import { SearchProviderSettings } from "../components/settings/projects/SearchProviderSettings";

export const Route = createFileRoute("/_chat/settings/tools")({
  component: SearchProviderSettings,
});
