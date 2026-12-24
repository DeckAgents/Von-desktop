import { T } from "gt-react";

import { APP_DISPLAY_NAME } from "~/theme/branding";
import { isElectron } from "../../env";
import { isLocalEnvironmentDisabled } from "../../utils/localEnvironment";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

/** Home screen shown when no local environment is connected yet. */
export function HostedEmptyState() {
  const localEnvironmentOff = isLocalEnvironmentDisabled();

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-foreground md:text-muted-foreground/60">
              {APP_DISPLAY_NAME}
            </span>
          </div>
        </WorkspacePageHeader>

        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>
              {localEnvironmentOff ? (
                <T>Local environment is disabled</T>
              ) : (
                <T>No local environment connected</T>
              )}
            </EmptyTitle>
            <EmptyDescription>
              {localEnvironmentOff ? (
                <T>
                  Von is running in local-only mode. Re-enable the local environment and reload to
                  continue.
                </T>
              ) : (
                <T>
                  Your agents run locally on this computer. Start the local server and reload to
                  continue.
                </T>
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button size="sm" onClick={() => window.location.reload()}>
              <T>Reload</T>
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    </SidebarInset>
  );
}
