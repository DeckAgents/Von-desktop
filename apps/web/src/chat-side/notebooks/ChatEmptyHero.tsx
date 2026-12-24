import { workspaceAreaProps } from "../../lib/workspaceFocus";
import { T, useGT } from "gt-react";

import { isElectron } from "../../env";
import { Button } from "../../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../components/ui/empty";
import { SidebarInset } from "../../components/ui/sidebar";
import { WorkspacePageHeader } from "../../components/layout/WorkspacePageHeader";

export interface ChatEmptyHeroProps {
  readonly onStartChat?: (() => void) | undefined;
  readonly starting?: boolean | undefined;
}

export function ChatEmptyHero({ onStartChat, starting = false }: ChatEmptyHeroProps) {
  const gt = useGT();
  const contentArea = workspaceAreaProps("home", 1, gt("Home"));
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        {isElectron ? <WorkspacePageHeader electron /> : null}
        <Empty size="hero" className="flex-1">
          <div className="w-full max-w-lg px-8 py-12">
            <EmptyHeader className="max-w-none">
              <EmptyTitle>
                <T>Ready when you are.</T>
              </EmptyTitle>
              <EmptyDescription>
                <T>Ask a question, think something through, or ask for a document.</T>
              </EmptyDescription>
              {onStartChat ? (
                <div className="mt-5 flex justify-center">
                  <Button size="sm" disabled={starting} onClick={onStartChat}>
                    {starting ? <T>Opening chat...</T> : <T>Start chatting</T>}
                  </Button>
                </div>
              ) : null}
            </EmptyHeader>
          </div>
        </Empty>
      </div>
    </SidebarInset>
  );
}
