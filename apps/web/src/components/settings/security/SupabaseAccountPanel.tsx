import type { EnvironmentId } from "@von/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { CameraIcon, LogOutIcon, ShuffleIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useEnvironmentQuery } from "../../../state/query";
import { primaryServerConfigAtom } from "../../../state/server";
import { supabaseAuthAtoms } from "../../../state/supabaseAuth";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  processAvatarImageFile,
  randomizeUserAvatar,
  saveUserAvatar,
  UserAvatar,
} from "../../common/UserAvatar";
import { readOnboardingSurveyProfile } from "../../onboarding/OnboardingSurvey";
import { Button } from "../../ui/button";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "../layout/settingsLayout";
import { AccountUsageSection } from "./AccountUsageSection";

export function AccountSettingsPanel() {
  return (
    <SettingsPageContainer>
      <SupabaseAccountPanel />
      <AccountUsageSection />
    </SettingsPageContainer>
  );
}

export function SupabaseAccountPanel() {
  const serverConfig = useAtomValue(primaryServerConfigAtom);
  const environmentId = serverConfig?.environment.environmentId ?? null;
  if (!environmentId) {
    return null;
  }
  return <SupabaseAccountPanelInner environmentId={environmentId} />;
}

function SupabaseAccountPanelInner({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const sessionQuery = useEnvironmentQuery(supabaseAuthAtoms.session({ environmentId, input: {} }));
  const signOut = useAtomCommand(supabaseAuthAtoms.signOut, {
    label: "supabase sign out",
  });
  const [signingOut, setSigningOut] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const user = sessionQuery.data?.user;
  if (!sessionQuery.data?.authenticated || !user) {
    return (
      <SettingsSection title={gt("Account")}>
        <SettingsRow
          title={gt("Not signed in")}
          description={gt("Sign in to manage your account.")}
        />
      </SettingsSection>
    );
  }

  const surveyProfile = readOnboardingSurveyProfile(user.id) ?? readOnboardingSurveyProfile(null);
  const displayName =
    surveyProfile?.username.trim() ||
    user.displayName?.trim() ||
    user.email?.split("@")[0] ||
    gt("Signed-in user");

  const handleAvatarFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setAvatarError(null);
    try {
      const dataUrl = await processAvatarImageFile(file);
      saveUserAvatar(user.id, { kind: "image", dataUrl });
    } catch (error) {
      setAvatarError(
        error instanceof Error ? error.message : gt("Could not update profile picture."),
      );
    }
  };

  const handleRandomizeAvatar = () => {
    setAvatarError(null);
    randomizeUserAvatar(user.id);
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut({ environmentId, input: {} });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <SettingsSection title={gt("Account")}>
      <div className="flex flex-col gap-4 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="sr-only"
            aria-label={gt("Upload profile picture")}
            onChange={(event) => void handleAvatarFileChange(event)}
          />
          <SharedTooltipTrigger
            label={gt("Change profile picture")}
            render={
              <button
                type="button"
                aria-label={gt("Change profile picture")}
                onClick={() => fileInputRef.current?.click()}
                className="group relative size-11 shrink-0 cursor-pointer overflow-hidden rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <UserAvatar
                  userId={user.id}
                  avatarUrl={user.avatarUrl}
                  alt={displayName}
                  className="size-full"
                />
                <span
                  aria-hidden="true"
                  className="absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                >
                  <CameraIcon className="size-4" />
                </span>
              </button>
            }
          />
          <div className="min-w-0 space-y-0.5">
            <h3 className="truncate text-base font-semibold leading-tight tracking-tight text-foreground">
              {displayName}
            </h3>
            <p className="truncate text-xs text-muted-foreground">{user.email ?? user.id}</p>
            {avatarError ? (
              <p className="text-xs text-destructive" role="alert">
                {avatarError}
              </p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 self-start sm:self-center">
          <SharedTooltipTrigger
            label={gt("New random avatar")}
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt("New random avatar")}
                onClick={handleRandomizeAvatar}
              >
                <ShuffleIcon className="size-3.5" />
              </Button>
            }
          />
          <Button
            size="sm"
            variant="outline"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
          >
            <LogOutIcon className="size-3.5" />
            <T>Sign out</T>
          </Button>
        </div>
      </div>
    </SettingsSection>
  );
}
