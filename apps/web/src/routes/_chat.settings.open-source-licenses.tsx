import { createFileRoute } from "@tanstack/react-router";

import { OpenSourceLicensesPanel } from "../components/settings/diagnostics/OpenSourceLicenses";

export const Route = createFileRoute("/_chat/settings/open-source-licenses")({
  component: OpenSourceLicensesPanel,
});
