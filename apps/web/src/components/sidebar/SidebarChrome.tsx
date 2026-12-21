import type { EnvironmentId } from "@deckcode/contracts";
import { useAtomValue } from "@effect/atom-react";
import { ArrowLeftIcon, LogOutIcon, RefreshCwIcon, SettingsIcon } from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { memo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";

import { ChatSideModeSwitch } from "../../chat-side/mode/ChatSideModeSwitch";
import { memorySuggestions } from "../../chat-side/memory-ui/memoryState";
import { useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerConfigAtom } from "../../state/server";
import { supabaseAuthAtoms } from "../../state/supabaseAuth";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "../SidebarStageBackdrop";
import { readOnboardingSurveyProfile } from "../onboarding/OnboardingSurvey";
import { Badge } from "../ui/badge";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "../ui/sidebar";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { isSidebarUtilityPage, useNavigateToMainApp } from "./mainAppLocation";
import { SidebarThreadUndoNotice } from "./SidebarThreadUndoNotice";
import { SidebarProviderUpdatePill } from "./SidebarProviderUpdatePill";
import {
  SidebarUpdateArchitectureWarning,
  SidebarUpdatePill,
  useSidebarUpdateMenuAction,
} from "./SidebarUpdatePill";
import { observeResize } from "~/lib/observeResize";

export const SidebarChromeHeader = memo(function SidebarChromeHeader({
  isElectron,
}: {
  isElectron: boolean;
}) {
  const stageLabel = useEnvironmentStageLabel();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const gt = useGT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const backdropVariant = resolveSidebarStageBackdropVariant(
    stageLabel,
    environmentIdentificationMode,
  );
  const pillLabel =
    environmentIdentificationMode === "pill"
      ? resolveEnvironmentIdentificationPillLabel(stageLabel)
      : null;

  const handleModeChange = () => {
    if (pathname !== "/customize" && pathname !== "/schedules" && pathname !== "/artifacts") {
      void navigate({ to: "/" });
    }
  };

  return (
    <div
      className={cn(
        "relative flex h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 pr-3",
        isElectron && "drag-region",
      )}
    >
      {backdropVariant ? <SidebarStageBackdrop variant={backdropVariant} /> : null}
      <div className="relative top-[calc(var(--workspace-controls-top)-env(safe-area-inset-top))] z-10 ml-[calc(var(--workspace-controls-left)+1px-env(safe-area-inset-left))] flex shrink-0 items-center md:hidden">
        <SidebarTrigger
          variant={backdropVariant ? "media-navigation" : "ghost"}
          className="relative top-auto translate-y-0"
          aria-label={gt("Toggle main sidebar")}
        />
      </div>
      <div className="relative z-10 flex h-10 min-w-0 flex-1 items-center gap-2 overflow-hidden py-0.5">
        <div className="flex shrink-0 items-center gap-1">
          <SidebarBrand onBackdrop={backdropVariant !== null} />
        </div>
        {pillLabel ? (
          <div className="ml-1 flex h-7 items-center">
            <Badge data-environment-identification="pill" size="sm" variant="secondary">
              {pillLabel}
            </Badge>
          </div>
        ) : null}
        <ChatSideModeSwitch
          onBackdrop={backdropVariant !== null}
          onModeChange={handleModeChange}
          className="ml-auto"
        />
      </div>
    </div>
  );
});

export function SidebarBrandWidthProbe({
  onWidthChange,
}: {
  onWidthChange: (width: number) => void;
}) {
  const observeWidth = (probe: HTMLDivElement) => {
    return observeResize(probe, ([entry]) => {
      if (entry) onWidthChange(entry.borderBoxSize[0]?.inlineSize ?? probe.offsetWidth);
    });
  };

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none invisible fixed top-0 left-0 flex w-max border-r border-transparent pr-3"
      ref={observeWidth}
    >
      <div className="ml-[var(--workspace-titlebar-content-left)] flex items-center gap-5">
        <SidebarBrandMark />
        <ChatSideModeSwitch />
      </div>
    </div>
  );
}

function SidebarBrand({ onBackdrop }: { onBackdrop: boolean }) {
  const gt = useGT();

  const brandLinkClassName = cn(
    "relative z-10 ml-1 flex h-9 w-fit min-w-0 shrink-0 items-center overflow-hidden rounded-md px-1.5 -mx-1.5 outline-hidden ring-ring transition-colors focus-visible:ring-2 focus-visible:ring-inset md:ml-[var(--workspace-titlebar-content-left)]",
    onBackdrop ? "text-white hover:bg-white/10" : "text-foreground hover:bg-sidebar-row-hover/60",
  );

  return (
    <Link aria-label={gt("Von home")} className={brandLinkClassName} to="/">
      <SidebarBrandMark />
    </Link>
  );
}

function SidebarBrandMark() {
  return (
    <span
      className="inline-flex min-w-0 items-baseline text-xl font-medium tracking-tight"
      style={{
        fontFamily:
          '"Source Serif 4 Variable", "Source Serif 4", "Inter Variable", "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
      }}
    >
      <span className="truncate [text-box:trim-both_cap_alphabetic] supports-[text-box:trim-both_cap_alphabetic]:py-1">
        {"Von"}
      </span>
    </span>
  );
}

function SidebarFooterSessionInfo({
  environmentId,
  children,
}: {
  environmentId: EnvironmentId;
  children: (user: {
    userId: string | null;
    email: string | null;
    displayName: string | null;
  }) => React.ReactNode;
}) {
  const sessionAtom = supabaseAuthAtoms.session({ environmentId, input: {} });
  const sessionQuery = useEnvironmentQuery(sessionAtom);
  const user = sessionQuery.data?.user ?? null;

  return (
    <>
      {children({
        userId: user?.id ?? null,
        email: user?.email ?? null,
        displayName: user?.displayName ?? null,
      })}
    </>
  );
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu({
  userId,
  email,
  fallbackDisplayName,
}: {
  userId: string | null;
  email: string | null;
  fallbackDisplayName: string | null;
}) {
  const navigate = useNavigate();
  const navigateToMainApp = useNavigateToMainApp();
  const gt = useGT();
  const messages = useMessages();
  const primaryEnvironment = usePrimaryEnvironment();
  const connectedEnvId =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;
  const suggestionsQuery = useEnvironmentQuery(
    connectedEnvId ? memorySuggestions({ environmentId: connectedEnvId, input: {} }) : null,
    messages,
  );
  const hasMemorySuggestions = (suggestionsQuery.data?.suggestions.length ?? 0) > 0;
  const { isMobile, setOpenMobile } = useSidebar();
  const isOnUtilityPage = useLocation({
    select: (location) => isSidebarUtilityPage(location.pathname),
  });
  const footerRowRef = useRef<HTMLDivElement>(null);
  const closeMobileSidebar = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };
  const updateAction = useSidebarUpdateMenuAction();
  const signOut = useAtomCommand(supabaseAuthAtoms.signOut, {
    label: "supabase sign out",
  });
  const [signingOut, setSigningOut] = useState(false);
  const handleSettingsClick = () => {
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };
  const handleLogOut = async () => {
    if (!connectedEnvId || signingOut) return;
    setSigningOut(true);
    closeMobileSidebar();
    try {
      await signOut({ environmentId: connectedEnvId, input: {} });
    } finally {
      setSigningOut(false);
    }
  };

  const handleBackClick = () => {
    closeMobileSidebar();
    void navigateToMainApp();
  };

  if (isOnUtilityPage) {
    return (
      <SidebarMenu className="flex-row items-center">
        <SidebarMenuItem className="min-w-0 flex-1">
          <SidebarMenuButton onClick={handleBackClick}>
            <ArrowLeftIcon />
            <span>
              <T>Back</T>
            </span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarThreadUndoNotice />
        <SidebarUpdatePill />
      </SidebarMenu>
    );
  }

  const surveyProfile = readOnboardingSurveyProfile(userId) ?? readOnboardingSurveyProfile(null);
  const displayName =
    surveyProfile?.username.trim() ||
    fallbackDisplayName?.trim() ||
    email?.split("@")[0] ||
    gt("User");
  const avatarInitial = (displayName[0] ?? "U").toUpperCase();

  return (
    <div ref={footerRowRef} className="border-t border-sidebar-border/70 pt-2">
      <SidebarMenu className="flex-row items-center">
        <SidebarMenuItem className="min-w-0 flex-1">
          <Menu>
            <MenuTrigger
              render={
                <button
                  type="button"
                  aria-label={gt("Account menu")}
                  className="flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-md px-1.5 text-left transition-colors hover:bg-sidebar-row-hover focus:outline-none focus-visible:bg-sidebar-row-hover"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      aria-hidden="true"
                      className="flex size-7 shrink-0 select-none items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
                    >
                      {avatarInitial}
                    </span>
                    <span className="truncate text-sm font-medium text-sidebar-foreground">
                      {displayName}
                    </span>
                  </div>
                  {hasMemorySuggestions ? (
                    <span
                      aria-label={gt("New memory suggestions")}
                      data-memory-suggestions-dot="true"
                      className="size-1.5 shrink-0 rounded-full bg-primary"
                    />
                  ) : null}
                </button>
              }
            />
            <MenuPopup
              align="center"
              anchor={footerRowRef}
              className="w-(--anchor-width)"
              side="top"
              sideOffset={8}
            >
              {email ? (
                <>
                  <div className="truncate px-2 py-1.5 text-xs text-muted-foreground">{email}</div>
                  <MenuSeparator />
                </>
              ) : null}
              <MenuItem
                disabled={updateAction.disabled}
                onClick={() => {
                  closeMobileSidebar();
                  updateAction.onSelect();
                }}
              >
                <RefreshCwIcon className={cn(updateAction.isChecking && "animate-spin")} />
                <MenuItemLabel>{updateAction.label}</MenuItemLabel>
              </MenuItem>
              <MenuItem onClick={handleSettingsClick}>
                <SettingsIcon />
                <MenuItemLabel>{gt("Settings")}</MenuItemLabel>
              </MenuItem>
              {connectedEnvId && userId ? (
                <>
                  <MenuSeparator />
                  <MenuItem disabled={signingOut} onClick={() => void handleLogOut()}>
                    <LogOutIcon />
                    <MenuItemLabel>{gt("Log out")}</MenuItemLabel>
                  </MenuItem>
                </>
              ) : null}
            </MenuPopup>
          </Menu>
        </SidebarMenuItem>
        <SidebarThreadUndoNotice />
        <SidebarMenuItem className="ml-auto shrink-0">
          <SharedTooltipTrigger
            label={gt("Settings")}
            side="top"
            render={
              <button
                type="button"
                aria-label={gt("Settings")}
                onClick={handleSettingsClick}
                className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-(--sidebar-icon-color) outline-hidden ring-ring transition-colors hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset"
              >
                <SettingsIcon className="size-4" />
              </button>
            }
          />
        </SidebarMenuItem>
      </SidebarMenu>
      {updateAction.confirmDialog}
    </div>
  );
});

export const SidebarChromeFooter = memo(function SidebarChromeFooter() {
  const serverConfig = useAtomValue(primaryServerConfigAtom);
  const environmentId = serverConfig?.environment.environmentId ?? null;

  return (
    <SidebarFooter>
      <SidebarProviderUpdatePill />
      <SidebarUpdateArchitectureWarning />
      {environmentId ? (
        <SidebarFooterSessionInfo environmentId={environmentId}>
          {({ userId, email, displayName }) => (
            <SidebarUtilityMenu userId={userId} email={email} fallbackDisplayName={displayName} />
          )}
        </SidebarFooterSessionInfo>
      ) : (
        <SidebarUtilityMenu userId={null} email={null} fallbackDisplayName={null} />
      )}
    </SidebarFooter>
  );
});
