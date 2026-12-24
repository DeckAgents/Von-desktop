import type { ReactNode } from "react";

import { SidebarInset } from "../ui/sidebar";
import { WorkspacePageHeader } from "../layout/WorkspacePageHeader";

/**
 * The Customize page frame: the workspace header, a scrolling body and the shared content
 * width. Every full page uses this so the header height and gutters cannot drift.
 */
export function PageShell({
  title,
  actions,
  children,
}: {
  readonly title: ReactNode;
  readonly actions?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <SidebarInset className="flex h-full min-h-0 flex-col overflow-hidden">
      <WorkspacePageHeader>
        <h1 className="font-semibold text-base tracking-tight">{title}</h1>
        {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
      </WorkspacePageHeader>

      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
          {children}
        </div>
      </div>
    </SidebarInset>
  );
}
