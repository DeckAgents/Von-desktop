import type { ResearchSource } from "@von/contracts";
import { Linking, Pressable, View } from "react-native";
import { T, useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";

export function ResearchSourcesMobileSheet({
  sources,
}: {
  readonly sources: ReadonlyArray<ResearchSource>;
}) {
  const gt = useGT();
  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-3 px-5 py-4">
      <Text className="text-base font-semibold text-foreground">
        {gt("Research sources ({count})", { count: sources.length })}
      </Text>
      {sources.map((source) => (
        <View key={source.index} className="gap-1 rounded-lg border border-border p-3">
          <Text className="text-sm font-medium text-foreground">
            [{source.index}] {source.title}
          </Text>
          <Text className="text-xs text-muted-foreground">{source.domain}</Text>
          <Text className="text-xs text-foreground">{source.snippet}</Text>
          <Pressable onPress={() => void Linking.openURL(source.url)}>
            <Text className="pt-1 text-xs font-medium text-primary">
              <T>Open source</T>
            </Text>
          </Pressable>
        </View>
      ))}
    </ScrollView>
  );
}
