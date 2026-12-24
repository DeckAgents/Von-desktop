import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@deckcode/contracts";
import { Atom } from "effect/reactivity";
import { T, useGT } from "gt-react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { useAccessEnvironment } from "../settings/environments/useAccessEnvironment";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";

const requestAtom = Atom.make<{ readonly environmentId: EnvironmentId | null } | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mcp:use-in-another-app"),
);

/** Opens the dialog for `environmentId`, or for the primary environment when null. */
export function openUseInAnotherApp(environmentId: EnvironmentId | null): void {
  appAtomRegistry.set(requestAtom, { environmentId });
}

const close = () => appAtomRegistry.set(requestAtom, null);

/** Hosted once at the root, so Cmd-K can open it from anywhere. */
export function UseInAnotherAppDialogHost() {
  const request = useAtomValue(requestAtom);
  return request === null ? null : <UseInAnotherAppDialog requested={request.environmentId} />;
}

function UseInAnotherAppDialog({ requested }: { readonly requested: EnvironmentId | null }) {
  const { environment, label } = useAccessEnvironment(requested);
  const gt = useGT();
  const title = `${gt("Use Von in another app (MCP)")} · ${label ?? "Von"}`;
  const message =
    environment === null
      ? gt("Connect to an environment first.")
      : gt("External MCP app connections are not available in local-only mode.");

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : close())}>
      <WizardPopup>
        <WizardHeader title={title} />
        <WizardPanel>
          <section className="space-y-3">
            <h3 className="text-base font-medium">{message}</h3>
          </section>
        </WizardPanel>
        <WizardFooter>
          <Button onClick={close}>
            <T>Done</T>
          </Button>
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
