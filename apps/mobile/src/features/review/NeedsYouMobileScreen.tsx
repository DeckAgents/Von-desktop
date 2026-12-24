import { type EnvironmentId, type ReviewInboxItem, WS_METHODS } from "@von/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@von/client-runtime/state/runtime";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { T, useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";

export const mobileReviewInboxList = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "mobile:review-inbox:list",
  tag: WS_METHODS.reviewInboxList,
  staleTimeMs: 2_000,
  idleTtlMs: 60_000,
});

const mobileReviewApprove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:review-inbox:approve",
  tag: WS_METHODS.reviewInboxApprove,
});

const mobileReviewRequestFix = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:review-inbox:request-fix",
  tag: WS_METHODS.reviewInboxRequestFix,
});

export function NeedsYouMobileScreen({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const listQuery = useEnvironmentQuery(mobileReviewInboxList({ environmentId, input: {} }));
  const approveCmd = useAtomCommand(mobileReviewApprove, "Approve review");
  const requestFixCmd = useAtomCommand(mobileReviewRequestFix, "Ask for a fix");

  const [selected, setSelected] = useState<ReviewInboxItem | null>(null);
  const [fixComment, setFixComment] = useState("");
  const [busy, setBusy] = useState(false);

  const waitingItems = (listQuery.data?.items ?? []).filter((item) => item.status === "waiting");

  const handleApprove = async (item: ReviewInboxItem) => {
    setBusy(true);
    try {
      await approveCmd({ environmentId, input: { reviewId: item.reviewId } });
      setSelected(null);
      listQuery.refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleRequestFix = async (item: ReviewInboxItem) => {
    if (fixComment.trim().length === 0) return;
    setBusy(true);
    try {
      await requestFixCmd({
        environmentId,
        input: { reviewId: item.reviewId, comment: fixComment.trim() },
      });
      setFixComment("");
      setSelected(null);
      listQuery.refresh();
    } finally {
      setBusy(false);
    }
  };

  if (selected) {
    return (
      <ScrollView className="flex-1" contentContainerClassName="gap-4 px-5 py-4">
        <Pressable onPress={() => setSelected(null)}>
          <Text className="text-sm font-medium text-primary">
            <T>Back to Needs you</T>
          </Text>
        </Pressable>
        <Text className="text-base font-semibold text-foreground">{selected.title}</Text>
        <Text className="text-xs text-muted-foreground">
          {selected.projectTitle} · {selected.filesChanged} {gt("files")} (+{selected.additions}/-
          {selected.deletions})
        </Text>
        {selected.summary ? (
          <Text className="text-sm text-foreground">{selected.summary}</Text>
        ) : null}

        <View className="gap-2 rounded-lg border border-border p-3">
          <TextInput
            value={fixComment}
            onChangeText={setFixComment}
            placeholder={gt("Describe what needs to be fixed…")}
            className="min-h-16 text-sm text-foreground"
            multiline
          />
          <View className="flex-row gap-3">
            <Pressable
              disabled={busy}
              onPress={() => void handleApprove(selected)}
              className="rounded-md bg-primary px-3 py-2"
            >
              <Text className="text-xs font-medium text-primary-foreground">
                <T>Approve</T>
              </Text>
            </Pressable>
            <Pressable
              disabled={busy || fixComment.trim().length === 0}
              onPress={() => void handleRequestFix(selected)}
              className="rounded-md border border-border px-3 py-2"
            >
              <Text className="text-xs font-medium text-foreground">
                <T>Ask for a fix</T>
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView className="flex-1" contentContainerClassName="gap-3 px-5 py-4">
      <Text className="text-base font-semibold text-foreground">
        {gt("Needs you ({count})", { count: waitingItems.length })}
      </Text>
      {waitingItems.length === 0 ? (
        <Text className="py-8 text-center text-sm text-muted-foreground">
          <T>Nothing is waiting on you.</T>
        </Text>
      ) : (
        waitingItems.map((item) => (
          <Pressable
            key={item.reviewId}
            onPress={() => setSelected(item)}
            className="gap-1 rounded-lg border border-border p-3"
          >
            <Text className="text-sm font-medium text-foreground">{item.title}</Text>
            <Text className="text-xs text-muted-foreground">
              {item.projectTitle} · +{item.additions}/-{item.deletions}
            </Text>
          </Pressable>
        ))
      )}
    </ScrollView>
  );
}
