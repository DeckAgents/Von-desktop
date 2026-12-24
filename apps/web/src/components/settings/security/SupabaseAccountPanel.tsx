import type { EnvironmentId } from "@deckcode/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import { LogOutIcon } from "lucide-react";
import { useState } from "react";

import { useEnvironmentQuery } from "../../../state/query";
import { primaryServerConfigAtom } from "../../../state/server";
import { supabaseAuthAtoms } from "../../../state/supabaseAuth";
import { useAtomCommand } from "../../../state/use-atom-command";
import { Button } from "../../ui/button";
import { SettingsRow, SettingsSection } from "../layout/settingsLayout";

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

  const user = sessionQuery.data?.user;
  if (!sessionQuery.data?.authenticated || !user) {
    return null;
  }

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
      <SettingsRow
        title={user.displayName ?? user.email ?? gt("Signed-in user")}
        description={user.displayName && user.email ? user.email : user.id}
        control={
          <Button
            size="sm"
            variant="outline"
            disabled={signingOut}
            onClick={() => void handleSignOut()}
          >
            <LogOutIcon className="size-3.5" />
            <T>Sign out</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}
