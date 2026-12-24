import { type EnvironmentId, type MemoryFactId, WS_METHODS } from "@von/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";
import { Pressable, View } from "react-native";
import { T, useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const mobileMemoryFacts = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:memory:facts",
  tag: WS_METHODS.memoryListFacts,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

const mobileMemoryProfile = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:memory:profile",
  tag: WS_METHODS.memoryGetProfile,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
});

const mobileMemoryDeleteFact = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:memory:delete-fact",
  tag: WS_METHODS.memoryDeleteFact,
});

export function SettingsMemoryRouteScreen({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const factsQuery = useEnvironmentQuery(mobileMemoryFacts({ environmentId, input: {} }));
  const profileQuery = useEnvironmentQuery(mobileMemoryProfile({ environmentId, input: {} }));
  const deleteCmd = useAtomCommand(mobileMemoryDeleteFact, "Forget memory");

  const facts = factsQuery.data?.facts ?? [];
  const profile = profileQuery.data;

  const handleForget = async (factId: MemoryFactId) => {
    await deleteCmd({ environmentId, input: { factId } });
    factsQuery.refresh();
  };

  return (
    <SettingsScreen title={gt("Memory")}>
      <ScrollView className="flex-1" contentContainerClassName="gap-5 px-5 py-4">
        {profile ? (
          <SettingsSection title={gt("Profile")}>
            <View className="gap-1 p-3">
              <Text className="text-sm text-foreground">
                {profile.name || gt("No name set")}
                {profile.role ? ` · ${profile.role}` : ""}
              </Text>
              {profile.designTaste ? (
                <Text className="text-xs text-muted-foreground">{profile.designTaste}</Text>
              ) : null}
            </View>
          </SettingsSection>
        ) : null}

        <SettingsSection title={gt("Saved memories")}>
          {facts.length === 0 ? (
            <Text className="p-3 text-sm text-muted-foreground">
              <T>No saved memories yet.</T>
            </Text>
          ) : (
            facts.map((fact) => (
              <View
                key={fact.factId}
                className="flex-row items-center justify-between gap-3 border-b border-border/50 p-3"
              >
                <View className="flex-1 gap-0.5">
                  <Text className="text-sm text-foreground">{fact.text}</Text>
                  <Text className="text-xs text-muted-foreground">
                    {fact.category} · {fact.source}
                  </Text>
                </View>
                <Pressable onPress={() => void handleForget(fact.factId)}>
                  <Text className="text-xs font-medium text-destructive">
                    <T>Forget</T>
                  </Text>
                </Pressable>
              </View>
            ))
          )}
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}
