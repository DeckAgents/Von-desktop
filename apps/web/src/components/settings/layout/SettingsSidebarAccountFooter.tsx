import type { EnvironmentId } from "@von/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { LogOutIcon, UserIcon } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { cn } from "../../../lib/utils";
import { usePrimaryEnvironment } from "../../../state/environments";
import { useEnvironmentQuery } from "../../../state/query";
import { primaryServerConfigAtom } from "../../../state/server";
import { supabaseAuthAtoms } from "../../../state/supabaseAuth";
import { useAtomCommand } from "../../../state/use-atom-command";
import { UserAvatar } from "../../common/UserAvatar";
import { readOnboardingSurveyProfile } from "../../onboarding/OnboardingSurvey";
import { SidebarMenu, SidebarMenuItem } from "../../ui/sidebar";

function AccountFooterInner({ environmentId }: { readonly environmentId: EnvironmentId | null }) {
  const navigate = useNavigate();
  const gt = useGT();
  const primaryEnvironment = usePrimaryEnvironment();
  const connectedEnvId =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;
  const sessionQuery = useEnvironmentQuery(
    environmentId ? supabaseAuthAtoms.session({ environmentId, input: {} }) : null,
  );
  const signOut = useAtomCommand(supabaseAuthAtoms.signOut, {
    label: "supabase sign out",
  });
  const [signingOut, setSigningOut] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const footerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- syncs document pointerdown and Escape listeners while the settings account menu is open
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && !footerRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setMenuOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const user = sessionQuery.data?.authenticated ? sessionQuery.data.user : null;
  if (!user) return null;

  const surveyProfile = readOnboardingSurveyProfile(user.id) ?? readOnboardingSurveyProfile(null);
  const displayName =
    surveyProfile?.username.trim() ||
    user.displayName?.trim() ||
    user.email?.split("@")[0] ||
    gt("User");

  const menuItemClassName =
    "flex h-9 w-full select-none items-center gap-2.5 rounded-lg px-2 text-left text-sm text-sidebar-foreground/88 outline-none transition-[background-color,color,transform] duration-150 ease-(--ease-drawer) hover:bg-sidebar-foreground/7 hover:text-sidebar-foreground focus-visible:bg-sidebar-foreground/7 focus-visible:text-sidebar-foreground active:scale-98 disabled:pointer-events-none disabled:opacity-45 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-sidebar-muted-foreground hover:[&>svg]:text-sidebar-foreground";

  const handleOpenAccount = () => {
    setMenuOpen(false);
    void navigate({ to: "/settings/account", hash: "", replace: true });
  };

  const handleLogOut = async () => {
    if (!connectedEnvId || signingOut) return;
    setSigningOut(true);
    setMenuOpen(false);
    try {
      await signOut({ environmentId: connectedEnvId, input: {} });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div
      ref={footerRef}
      data-account-menu-open={menuOpen ? "true" : undefined}
      className={cn(
        "relative z-30 -mx-(--sidebar-content-inset) -mb-(--sidebar-content-inset) px-(--sidebar-content-inset) pt-2 pb-(--sidebar-content-inset) transition-[background-color] duration-200 ease-(--ease-drawer) before:pointer-events-none before:absolute before:inset-x-(--sidebar-content-inset) before:top-0 before:h-px before:bg-sidebar-border/70 before:transition-opacity before:duration-200",
        menuOpen ? "account-sheet-surface before:opacity-0" : "before:opacity-100",
      )}
    >
      <div
        id={menuId}
        aria-hidden={!menuOpen}
        data-open={menuOpen ? "true" : "false"}
        inert={!menuOpen}
        className="account-sheet-drawer account-sheet-surface absolute inset-x-0 bottom-full"
      >
        <div className="min-h-0 overflow-hidden">
          <div role="menu" className="account-sheet-content flex flex-col gap-0.5 px-2 pt-2.5">
            <button
              type="button"
              role="menuitem"
              onClick={handleOpenAccount}
              className={menuItemClassName}
            >
              <UserIcon />
              <span className="min-w-0 flex-1 truncate">{gt("Account")}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={signingOut || !connectedEnvId}
              onClick={() => void handleLogOut()}
              className={menuItemClassName}
            >
              <LogOutIcon />
              <span className="min-w-0 truncate">{gt("Log out")}</span>
            </button>
            <div role="separator" className="mx-1 mt-1.5 h-px bg-sidebar-border/60" />
          </div>
        </div>
      </div>
      <SidebarMenu className="relative z-10 flex-row items-center">
        <SidebarMenuItem className="min-w-0 flex-1">
          <button
            ref={triggerRef}
            type="button"
            aria-label={gt("Account menu")}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-controls={menuId}
            onClick={() => setMenuOpen((prev) => !prev)}
            className={cn(
              "flex h-10 w-full items-center gap-2.5 rounded-lg px-1.5 text-left transition-[background-color,transform] duration-150 ease-(--ease-drawer) focus:outline-none active:scale-98",
              menuOpen
                ? "text-sidebar-foreground hover:bg-sidebar-foreground/7 focus-visible:bg-sidebar-foreground/7"
                : "hover:bg-sidebar-row-hover focus-visible:bg-sidebar-row-hover",
            )}
          >
            <UserAvatar
              userId={user.id}
              avatarUrl={user.avatarUrl}
              alt={displayName}
              className="size-7"
            />
            <span className="truncate text-sm font-medium text-sidebar-foreground">
              {displayName}
            </span>
          </button>
        </SidebarMenuItem>
      </SidebarMenu>
    </div>
  );
}

export function SettingsSidebarAccountFooter() {
  const serverConfig = useAtomValue(primaryServerConfigAtom);
  const environmentId = serverConfig?.environment.environmentId ?? null;
  return <AccountFooterInner environmentId={environmentId} />;
}
