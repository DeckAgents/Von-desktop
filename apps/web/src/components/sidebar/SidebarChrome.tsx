import type { EnvironmentId } from "@von/contracts";
import { nativeLanguageName, SYSTEM_LANGUAGE } from "@von/client-runtime/locales";
import { useAtomValue } from "@effect/atom-react";
import {
  ArrowLeftIcon,
  CircleHelpIcon,
  GlobeIcon,
  KeyboardIcon,
  LogOutIcon,
  MonitorIcon,
  MoonIcon,
  RefreshCwIcon,
  SettingsIcon,
  SunIcon,
} from "lucide-react";
import { T, useGT, useMessages } from "gt-react";
import { memo, useEffect, useId, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";

import { ChatSideModeSwitch } from "../../chat-side/mode/ChatSideModeSwitch";
import { memorySuggestions } from "../../chat-side/memory-ui/memoryState";
import { useClientSettings, useEnvironmentIdentificationMode } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { SUPPORTED_LOCALES } from "../../i18n/locales";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironment } from "../../state/environments";
import { usePrimaryManagedPolicy } from "../../state/managedPolicy";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerConfigAtom } from "../../state/server";
import { supabaseAuthAtoms } from "../../state/supabaseAuth";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  resolveEnvironmentIdentificationPillLabel,
  resolveSidebarStageBackdropVariant,
  SidebarStageBackdrop,
  useEnvironmentStageLabel,
} from "./SidebarStageBackdrop";
import { UserAvatar } from "../common/UserAvatar";
import { readOnboardingSurveyProfile } from "../onboarding/OnboardingSurvey";
import { Badge } from "../ui/badge";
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
    avatarUrl: string | null;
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
        avatarUrl: user?.avatarUrl ?? null,
      })}
    </>
  );
}

const SidebarUtilityMenu = memo(function SidebarUtilityMenu({
  userId,
  email,
  fallbackDisplayName,
  avatarUrl,
}: {
  userId: string | null;
  email: string | null;
  fallbackDisplayName: string | null;
  avatarUrl: string | null;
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
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const accountMenuId = useId();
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
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const primaryPolicy = usePrimaryManagedPolicy();
  const storedLanguage = useClientSettings((settings) => settings.language);
  const currentLanguage = SUPPORTED_LOCALES.includes(storedLanguage)
    ? storedLanguage
    : SYSTEM_LANGUAGE;
  const { appearanceMode } = useTheme();
  const closeAccountMenu = () => {
    setAccountMenuOpen(false);
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- syncs document pointerdown and Escape listeners while the account sheet is open
  useEffect(() => {
    if (!accountMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !footerRowRef.current?.contains(target)) {
        setAccountMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setAccountMenuOpen(false);
        accountTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountMenuOpen]);

  const handleMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const items = Array.from(
      accountMenuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === "Home") {
      items[0]?.focus();
    } else if (event.key === "End") {
      items[items.length - 1]?.focus();
    } else if (event.key === "ArrowDown") {
      items[(currentIndex + 1 + items.length) % items.length]?.focus();
    } else if (event.key === "ArrowUp") {
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    }
  };
  const handleSettingsClick = () => {
    closeAccountMenu();
    closeMobileSidebar();
    void navigate({ to: "/settings" });
  };
  const handleLanguageSettingsClick = () => {
    closeAccountMenu();
    closeMobileSidebar();
    void navigate({ to: "/settings/general" });
  };
  const handleThemeSettingsClick = () => {
    closeAccountMenu();
    closeMobileSidebar();
    void navigate({ to: "/settings/appearance" });
  };
  const handleShortcutsClick = () => {
    closeAccountMenu();
    closeMobileSidebar();
    void navigate({ to: "/settings/keybindings" });
  };
  const handleHelpClick = () => {
    closeAccountMenu();
    closeMobileSidebar();
    const url =
      primaryPolicy?.supportUrl ?? "https://github.com/ianimatethings12-stack/deck-code/issues/new";
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const handleLogOut = async () => {
    if (!connectedEnvId || signingOut) return;
    setSigningOut(true);
    closeAccountMenu();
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

  const accountMenuItemClassName =
    "group/item flex h-9 w-full cursor-pointer select-none items-center gap-2.5 rounded-lg px-2 text-left text-sm text-sidebar-foreground/88 outline-none transition-[background-color,color,transform] duration-150 ease-(--ease-drawer) hover:bg-sidebar-foreground/7 hover:text-sidebar-foreground focus-visible:bg-sidebar-foreground/7 focus-visible:text-sidebar-foreground active:scale-98 disabled:pointer-events-none disabled:opacity-45 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-muted-foreground [&>svg]:transition-[color,transform] [&>svg]:duration-150 hover:[&>svg]:text-sidebar-foreground focus-visible:[&>svg]:text-sidebar-foreground";
  const ActiveThemeIcon =
    appearanceMode === "dark" ? MoonIcon : appearanceMode === "light" ? SunIcon : MonitorIcon;
  const currentThemeLabel =
    appearanceMode === "dark"
      ? gt("Dark")
      : appearanceMode === "light"
        ? gt("Light")
        : gt("System");
  const currentLanguageLabel =
    currentLanguage === SYSTEM_LANGUAGE ? gt("System") : nativeLanguageName(currentLanguage);

  return (
    <div
      ref={footerRowRef}
      data-account-menu-open={accountMenuOpen ? "true" : undefined}
      className={cn(
        "relative z-30 -mx-(--sidebar-content-inset) -mb-(--sidebar-content-inset) px-(--sidebar-content-inset) pt-2 pb-(--sidebar-content-inset) transition-[background-color] duration-200 ease-(--ease-drawer) before:pointer-events-none before:absolute before:inset-x-(--sidebar-content-inset) before:top-0 before:h-px before:bg-sidebar-border/70 before:transition-opacity before:duration-200",
        accountMenuOpen ? "account-sheet-surface before:opacity-0" : "before:opacity-100",
      )}
    >
      <div
        id={accountMenuId}
        aria-hidden={!accountMenuOpen}
        data-open={accountMenuOpen ? "true" : "false"}
        inert={!accountMenuOpen}
        onKeyDown={handleMenuKeyDown}
        className="account-sheet-drawer account-sheet-surface absolute inset-x-0 bottom-full"
      >
        <div className="min-h-0 overflow-hidden">
          <div
            ref={accountMenuRef}
            role="menu"
            className="account-sheet-content flex flex-col gap-0.5 px-2 pt-2.5"
          >
            <button
              type="button"
              role="menuitem"
              onClick={handleSettingsClick}
              className={accountMenuItemClassName}
            >
              <SettingsIcon />
              <span className="min-w-0 flex-1 truncate">{gt("Settings")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={handleLanguageSettingsClick}
              className={accountMenuItemClassName}
            >
              <GlobeIcon />
              <span className="min-w-0 flex-1 truncate">{gt("Language")}</span>
              <span className="max-w-24 shrink-0 truncate text-xs text-sidebar-muted-foreground">
                {currentLanguageLabel}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={handleThemeSettingsClick}
              className={accountMenuItemClassName}
            >
              <ActiveThemeIcon />
              <span className="min-w-0 flex-1 truncate">{gt("Theme")}</span>
              <span className="shrink-0 text-xs text-sidebar-muted-foreground">
                {currentThemeLabel}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={handleShortcutsClick}
              className={accountMenuItemClassName}
            >
              <KeyboardIcon />
              <span className="min-w-0 truncate">{gt("Keyboard shortcuts")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={handleHelpClick}
              className={accountMenuItemClassName}
            >
              <CircleHelpIcon />
              <span className="min-w-0 truncate">{gt("Get help")}</span>
            </button>
            <div role="separator" className="mx-2 my-1 h-px bg-sidebar-border/60" />
            <button
              type="button"
              role="menuitem"
              disabled={updateAction.disabled}
              onClick={() => {
                closeAccountMenu();
                closeMobileSidebar();
                updateAction.onSelect();
              }}
              className={accountMenuItemClassName}
            >
              <RefreshCwIcon className={cn(updateAction.isChecking && "animate-spin")} />
              <span className="min-w-0 truncate">{updateAction.label}</span>
            </button>
            {connectedEnvId && userId ? (
              <button
                type="button"
                role="menuitem"
                disabled={signingOut}
                onClick={() => void handleLogOut()}
                className={accountMenuItemClassName}
              >
                <LogOutIcon />
                <span className="min-w-0 truncate">{gt("Log out")}</span>
              </button>
            ) : null}
            <div role="separator" className="mx-1 mt-1.5 h-px bg-sidebar-border/60" />
          </div>
        </div>
      </div>
      <SidebarMenu className="relative z-10 flex-row items-center">
        <SidebarMenuItem className="min-w-0 flex-1">
          <button
            ref={accountTriggerRef}
            type="button"
            aria-label={gt("Account menu")}
            aria-haspopup="menu"
            aria-expanded={accountMenuOpen}
            aria-controls={accountMenuId}
            onClick={() => {
              if (accountMenuOpen) {
                closeAccountMenu();
              } else {
                setAccountMenuOpen(true);
              }
            }}
            className={cn(
              "group/trigger flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-1.5 text-left transition-[background-color,transform] duration-150 ease-(--ease-drawer) focus:outline-none active:scale-98",
              accountMenuOpen
                ? "text-sidebar-foreground hover:bg-sidebar-foreground/7 focus-visible:bg-sidebar-foreground/7"
                : "hover:bg-sidebar-row-hover focus-visible:bg-sidebar-row-hover",
            )}
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <UserAvatar
                userId={userId}
                avatarUrl={avatarUrl}
                alt={displayName}
                className="size-7"
              />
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
                className={cn(
                  "group/gear inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-(--sidebar-icon-color) outline-hidden ring-ring transition-[background-color,color,transform] duration-150 ease-(--ease-drawer) hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset active:scale-95",
                  accountMenuOpen ? "hover:bg-sidebar-foreground/7" : "hover:bg-sidebar-row-hover",
                )}
              >
                <SettingsIcon className="size-4 transition-transform duration-200 ease-(--ease-drawer) group-hover/gear:rotate-45" />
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
          {({ userId, email, displayName, avatarUrl }) => (
            <SidebarUtilityMenu
              userId={userId}
              email={email}
              fallbackDisplayName={displayName}
              avatarUrl={avatarUrl}
            />
          )}
        </SidebarFooterSessionInfo>
      ) : (
        <SidebarUtilityMenu
          userId={null}
          email={null}
          fallbackDisplayName={null}
          avatarUrl={null}
        />
      )}
    </SidebarFooter>
  );
});
