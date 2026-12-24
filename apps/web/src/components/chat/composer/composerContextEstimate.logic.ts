export type ContextUsageTone = "unknown" | "low" | "warning" | "high";

export interface ContextCategoryBreakdown {
  readonly id:
    | "conversation"
    | "attached_files"
    | "mentioned_files"
    | "project_summary"
    | "project_memory"
    | "tools";
  readonly tokens: number;
  readonly count?: number;
  readonly removable: boolean;
}

export interface ContextEstimate {
  readonly totalTokens: number;
  readonly maxTokens: number | null;
  readonly percent: number | null;
  readonly tone: ContextUsageTone;
  readonly estimated: boolean;
  readonly categories: ReadonlyArray<ContextCategoryBreakdown>;
}

export interface ContextEstimateInput {
  readonly reportedUsedTokens: number | null;
  readonly reportedMaxTokens: number | null;
  readonly promptChars: number;
  readonly messageCount: number;
  readonly attachedImageCount: number;
  readonly attachedFilesBytes: ReadonlyArray<number>;
  readonly mentionedCount: number;
  readonly hasProject: boolean;
  readonly memoryFactCount: number;
  readonly hasTools: boolean;
}

export function estimateTokensFromChars(chars: number): number {
  if (chars <= 0) return 0;
  return Math.ceil(chars / 4);
}

export function contextUsageTone(percent: number | null): ContextUsageTone {
  if (percent === null) return "unknown";
  if (percent >= 85) return "high";
  if (percent >= 60) return "warning";
  return "low";
}

export function computeContextEstimate(input: ContextEstimateInput): ContextEstimate {
  const draftPromptTokens = estimateTokensFromChars(input.promptChars);
  const baseConversationTokens =
    input.reportedUsedTokens !== null && input.reportedUsedTokens > 0
      ? input.reportedUsedTokens
      : input.messageCount * 180;
  const conversationTokens = baseConversationTokens + draftPromptTokens;

  const attachedFilesTokens =
    input.attachedImageCount * 1_000 +
    input.attachedFilesBytes.reduce(
      (sum, bytes) => sum + Math.min(25_000, Math.max(250, Math.ceil(bytes / 4))),
      0,
    );
  const attachedCount = input.attachedImageCount + input.attachedFilesBytes.length;

  const mentionedFilesTokens = input.mentionedCount * 450;
  const projectSummaryTokens = input.hasProject ? 400 : 0;
  const projectMemoryTokens = Math.min(600, Math.max(0, input.memoryFactCount) * 35);
  const toolsTokens = input.hasTools ? 1_200 : 0;

  const totalTokens =
    conversationTokens +
    attachedFilesTokens +
    mentionedFilesTokens +
    projectSummaryTokens +
    projectMemoryTokens +
    toolsTokens;

  const maxTokens =
    input.reportedMaxTokens !== null && input.reportedMaxTokens > 0
      ? input.reportedMaxTokens
      : null;

  const percent =
    maxTokens !== null
      ? Math.min(100, Math.max(0, Math.round((totalTokens / maxTokens) * 100)))
      : null;

  return {
    totalTokens,
    maxTokens,
    percent,
    tone: contextUsageTone(percent),
    estimated: true,
    categories: [
      {
        id: "conversation",
        tokens: conversationTokens,
        removable: false,
      },
      {
        id: "attached_files",
        tokens: attachedFilesTokens,
        count: attachedCount,
        removable: attachedCount > 0,
      },
      {
        id: "mentioned_files",
        tokens: mentionedFilesTokens,
        count: input.mentionedCount,
        removable: input.mentionedCount > 0,
      },
      {
        id: "project_summary",
        tokens: projectSummaryTokens,
        removable: false,
      },
      {
        id: "project_memory",
        tokens: projectMemoryTokens,
        count: input.memoryFactCount,
        removable: false,
      },
      {
        id: "tools",
        tokens: toolsTokens,
        removable: false,
      },
    ],
  };
}
