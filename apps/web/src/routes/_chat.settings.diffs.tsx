import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/settings/diffs")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/chat", hash: "diffs", replace: true });
  },
});
