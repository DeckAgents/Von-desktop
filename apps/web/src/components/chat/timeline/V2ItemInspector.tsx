import { parseDiffFromFile, type FileDiffMetadata } from "@pierre/diffs";
import { FileDiff } from "@pierre/diffs/react";
import { T, Var, useGT } from "gt-react";
import type { ToolCallDiffTarget } from "../../../stores/diffPanelStore";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
  ScopedThreadRef,
} from "@von/contracts";
import {
  isJsonToolText,
  toolCallLines,
  turnItemDetailRevision,
  turnItemNeedsDetailFetch,
  turnItemOutputImages,
  turnItemOutputText,
} from "@von/client-runtime/work-log/item-detail";
import { isJavaScriptReplTool } from "@von/shared/toolActivity";
import { ExternalLinkIcon } from "lucide-react";
import { memo, type ReactNode, Suspense, use, useState } from "react";
import { OcErrorCard, OcFailedTag } from "../opencode/OcErrorCard";
import { OcFileAccordionCard } from "../opencode/OcFileAccordionCard";
import { OcFold } from "../opencode/OcFold";
import { OcShellCard } from "../opencode/OcShellCard";

import { canOpenLinksInApp, resolveLinkTarget } from "../../../browser/browserLinkTarget";
import { useOpenLink } from "../../../browser/useOpenLink";
import { useClientSettings } from "../../../hooks/useSettings";
import { useRenderedAppearance } from "../../../hooks/useTheme";
import { cn } from "../../../lib/utils";
import {
  getDiffLineStat,
  getRenderablePatch,
  resolveDiffThemeName,
  resolveFileDiffPath,
} from "../../../lib/diffRendering";
import {
  PREFERRED_HIGHLIGHTER,
  getSyntaxHighlighterPromise,
} from "../../../lib/syntaxHighlighting";
import { toolCallDiff } from "../../../lib/toolCallDiff";
import { DIFF_VIEW_UNSAFE_CSS } from "../../diffs/StyledDiffCodeView";
import { DiffWorkerPoolProvider } from "../../diffs/DiffWorkerPoolProvider";
import { useThreadCheckpointSummaries } from "../../../state/entities";
import { useCheckpointDiff, useTurnItemDetail } from "../../../state/queries";
import { formatWorkspaceRelativePath } from "../../../utils/filePathDisplay";
import ChatMarkdown from "../../composer/ChatMarkdown";
import { ChatMarkdownAssetImage } from "../markdown/ChatMarkdownMedia";
import { RenderErrorBoundary } from "../../system/RenderErrorBoundary";
import { FileSearchResults } from "../media/FileSearchResults";
import { CommandOutputPanel, useCommandOutputStreaming } from "../markdown/CommandOutputPanel";
import { resolveExternalWebLinkHref } from "../workspace/externalLinkContextMenu";
import type { ExpandedImagePreview } from "../media/ExpandedImagePreview";
import { ShellCommandBlock } from "../markdown/ShellCommandBlock";
import { useInitialOutputReady, type TurnItemSource } from "./timelineRowContext";

interface V2ItemInspectorProps {
  readonly onInitialOutputReady?: (() => void) | undefined;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly environmentId: EnvironmentId;
  readonly cwd?: string | undefined;
  readonly workspaceRoot?: string | undefined;
  readonly onOpenToolDiff?: ((target: ToolCallDiffTarget) => void) | undefined;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  readonly source?: TurnItemSource | undefined;
}

function SyntaxTokens({ text, language }: { readonly text: string; readonly language: string }) {
  const resolvedTheme = useRenderedAppearance();
  const highlighter = use(getSyntaxHighlighterPromise(language));
  const { tokens } = highlighter.codeToTokens(text, {
    lang: language,
    theme: resolveDiffThemeName(resolvedTheme),
  });
  return tokens.flatMap((line, lineIndex) => [
    lineIndex > 0 ? "\n" : "",
    ...line.map((token) => (
      <span key={token.offset} style={{ color: token.color }}>
        {token.content}
      </span>
    )),
  ]);
}

const monoClassName =
  "font-mono text-(length:--font-size-code,var(--text-2xs)) leading-relaxed whitespace-pre-wrap break-words select-text";

function StructuredValue({
  value,
  highlightJson = false,
  language,
}: {
  readonly value: unknown;
  readonly highlightJson?: boolean;
  readonly language?: string;
}) {
  const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const isJson = highlightJson && isJsonToolText(text);
  if (!text) return null;
  return (
    <pre className={cn("max-h-80 overflow-auto text-muted-foreground", monoClassName)}>
      {language || isJson ? (
        <RenderErrorBoundary fallback={text}>
          <Suspense fallback={text}>
            <SyntaxTokens text={text} language={language ?? "json"} />
          </Suspense>
        </RenderErrorBoundary>
      ) : (
        text
      )}
    </pre>
  );
}

function useFetchedTurnItem(
  projectedItem: OrchestrationV2ProjectedTurnItem,
  environmentId: EnvironmentId,
  source: TurnItemSource | undefined,
  skip = false,
) {
  const gt = useGT();
  const wireItem = projectedItem.item;
  const fetches =
    !skip &&
    (turnItemNeedsDetailFetch(wireItem) ||
      (wireItem.type === "file_change" &&
        !wireItem.diffStr?.trim() &&
        wireItem.oldStr === undefined &&
        wireItem.newStr === undefined));
  const detail = useTurnItemDetail(
    fetches
      ? {
          environmentId,
          threadId: projectedItem.sourceThreadId,
          itemId: projectedItem.sourceItemId,
          revision: turnItemDetailRevision(wireItem),
        }
      : null,
    source?.detail,
  );
  const fetchedItem = detail.data?.item;
  const item = fetchedItem?.type === wireItem.type ? fetchedItem : wireItem;
  return {
    item,
    output: {
      output: turnItemOutputText(item),
      images: turnItemOutputImages(item),
      environmentId,
      pending: item === wireItem && detail.isPending,
      error:
        item !== wireItem
          ? null
          : detail.data?.item === null
            ? gt("Output is no longer available.")
            : detail.error,
      empty: fetches && item !== wireItem,
    },
  };
}

interface ToolOutputState {
  readonly output: string | null;
  readonly images: ReturnType<typeof turnItemOutputImages>;
  readonly environmentId: EnvironmentId;
  readonly pending: boolean;
  readonly error: string | null;
  readonly empty: boolean;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
}

function ToolOutputImages(props: ToolOutputState) {
  const gt = useGT();
  return props.images.map((resource) => (
    <ChatMarkdownAssetImage
      key={resource.index}
      environmentId={props.environmentId}
      resource={resource}
      alt={gt("Tool output image")}
      maxHeightRem={16}
      onImageExpand={props.onImageExpand}
    />
  ));
}

function ToolOutput(props: ToolOutputState) {
  return props.output ? (
    <StructuredValue value={props.output} highlightJson />
  ) : props.pending ? (
    <div className="text-muted-foreground italic">
      <T>Loading output…</T>
    </div>
  ) : props.error ? (
    <div className="text-destructive">
      <T>
        Couldn&apos;t load output: <Var>{props.error}</Var>
      </T>
    </div>
  ) : props.empty && props.images.length === 0 ? (
    <div className="text-muted-foreground italic">
      <T>No output.</T>
    </div>
  ) : null;
}

export function FetchedToolOutput(props: {
  readonly onInitialOutputReady?: (() => void) | undefined;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly environmentId: EnvironmentId;
  readonly onImageExpand?: ((preview: ExpandedImagePreview) => void) | undefined;
  readonly source?: TurnItemSource | undefined;
}) {
  const { output } = useFetchedTurnItem(props.projectedItem, props.environmentId, props.source);
  useInitialOutputReady(output.pending, props.onInitialOutputReady);
  return (
    <div className={cn("mt-1.5 space-y-1.5", monoClassName)}>
      <ToolOutputImages {...output} onImageExpand={props.onImageExpand} />
      <ToolOutput {...output} onImageExpand={props.onImageExpand} />
    </div>
  );
}

function WebSearchResultLink(props: {
  readonly href: string;
  readonly threadRef: ScopedThreadRef;
  readonly children: ReactNode;
}) {
  const openLink = useOpenLink(props.threadRef);
  // Subscribe so the synchronous _blank decision sees hydrated settings, as ChatMarkdown does.
  const linkTargetPreference = useClientSettings((settings) => settings.browserLinkTarget);
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
      onClick={(event) => {
        if (
          resolveLinkTarget({
            url: props.href,
            event,
            preference: linkTargetPreference,
            canOpenInApp: canOpenLinksInApp(props.threadRef),
          }) !== "app"
        ) {
          return;
        }
        event.preventDefault();
        void openLink(props.href, { event }).catch(console.error);
      }}
    >
      {props.children}
      <ExternalLinkIcon className="size-3" />
    </a>
  );
}

function WebSearchResultsList(props: {
  readonly results: ReadonlyArray<{
    title?: string | null | undefined;
    url?: string | null | undefined;
    snippet?: string | null | undefined;
  }>;
  readonly environmentId: EnvironmentId;
  readonly sourceThreadId: ScopedThreadRef["threadId"];
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const visible = props.results.slice(0, 10);
  const overflow = props.results.slice(10);

  const renderItem = (result: (typeof props.results)[number]) => {
    const safeHref = resolveExternalWebLinkHref(result.url);
    return (
      <li key={JSON.stringify(result)}>
        {safeHref ? (
          <WebSearchResultLink
            href={safeHref}
            threadRef={{
              environmentId: props.environmentId,
              threadId: props.sourceThreadId,
            }}
          >
            {result.title ?? result.url}
          </WebSearchResultLink>
        ) : (
          <p className="font-medium text-foreground">
            {result.title ?? result.url ?? gt("Search result")}
          </p>
        )}
        {result.snippet ? <p className="text-muted-foreground">{result.snippet}</p> : null}
      </li>
    );
  };

  return (
    <div className="space-y-1.5">
      <ul className="space-y-1.5">{visible.map(renderItem)}</ul>
      {overflow.length > 0 ? (
        <>
          <OcFold open={expanded}>
            <ul className="space-y-1.5 pt-1.5">{overflow.map(renderItem)}</ul>
          </OcFold>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="oc-ui-text oc-text-muted hover:oc-text-ink cursor-pointer"
          >
            {expanded ? gt("Show fewer") : gt("+{count} more", { count: overflow.length })}
          </button>
        </>
      ) : null}
    </div>
  );
}

function ToolCallBody(
  props: ToolOutputState & {
    readonly command?: string;
    readonly args?: unknown;
    readonly toolName?: string | null;
    readonly exitCode?: number | undefined;
    /** Replaces fetched output. */
    readonly outputSlot?: ReactNode;
  },
) {
  const gt = useGT();
  const call = toolCallLines({ command: props.command, args: props.args });
  return (
    <div className={cn("space-y-1.5", monoClassName)}>
      <ToolOutputImages {...props} />
      {call.command ? <ShellCommandBlock command={call.command} /> : null}
      {call.args ? (
        <div className="text-foreground/85">
          {call.args.map(([key, value]) => (
            <div key={key}>
              <span className="text-muted-foreground">{key} </span>
              {key === "html" ? (
                <StructuredValue value={value} language="html" />
              ) : key === "code" && isJavaScriptReplTool(props.toolName) ? (
                <StructuredValue value={value} language="typescript" />
              ) : isJsonToolText(value) ? (
                <StructuredValue value={value} language="json" />
              ) : (
                value
              )}
            </div>
          ))}
        </div>
      ) : null}
      {call.argsText ? <StructuredValue value={call.argsText} highlightJson /> : null}
      {props.outputSlot ?? <ToolOutput {...props} />}
      {props.exitCode !== undefined && props.exitCode !== 0 ? (
        <div className="pt-1">
          <OcFailedTag label={gt("exit {code}", { code: props.exitCode })} />
        </div>
      ) : null}
    </div>
  );
}

const TRUNCATED_HEADER_RE = /^\[Earlier output truncated\]\s*\r?\n?/u;
const INLINE_DIFF_CONTEXT_LINES = 3;

const INLINE_DIFF_UNSAFE_CSS = `${DIFF_VIEW_UNSAFE_CSS}
:host,
[data-diff],
[data-file] {
  --diffs-font-size: 12px;
  --diffs-line-height: 1.55;
  --diffs-bg-deletion-override: light-dark(
    color-mix(in srgb, var(--code-background) 55%, var(--diff-deletion)),
    color-mix(in srgb, var(--code-background) 70%, var(--diff-deletion))
  );
  --diffs-bg-deletion-number-override: light-dark(
    color-mix(in srgb, var(--code-background) 42%, var(--diff-deletion)),
    color-mix(in srgb, var(--code-background) 58%, var(--diff-deletion))
  );
  --diffs-bg-addition-override: light-dark(
    color-mix(in srgb, var(--code-background) 55%, var(--diff-addition)),
    color-mix(in srgb, var(--code-background) 70%, var(--diff-addition))
  );
  --diffs-bg-addition-number-override: light-dark(
    color-mix(in srgb, var(--code-background) 42%, var(--diff-addition)),
    color-mix(in srgb, var(--code-background) 58%, var(--diff-addition))
  );
}

:is([data-line], [data-column-number], [data-gutter-buffer])[data-line-type="change-deletion"] {
  background-color: var(--diffs-bg-deletion-override) !important;
}

:is([data-line], [data-column-number], [data-gutter-buffer])[data-line-type="change-addition"] {
  background-color: var(--diffs-bg-addition-override) !important;
}

[data-line][data-line-type="change-deletion"] {
  box-shadow: inset 2.5px 0 0 var(--diff-deletion);
}

[data-line][data-line-type="change-addition"] {
  box-shadow: inset 2.5px 0 0 var(--diff-addition);
}

[data-column-number][data-line-type="change-deletion"] {
  color: var(--diff-deletion-foreground) !important;
  background-color: var(--diffs-bg-deletion-number-override) !important;
}

[data-column-number][data-line-type="change-addition"] {
  color: var(--diff-addition-foreground) !important;
  background-color: var(--diffs-bg-addition-number-override) !important;
}
`;

function detectDiffLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (/\.(?:html?|xml|svg)$/.test(lower)) return "html";
  if (/\.(?:css|scss|less)$/.test(lower)) return "css";
  if (/\.(?:tsx?|mts|cts)$/.test(lower)) return "typescript";
  if (/\.(?:jsx?|mjs|cjs)$/.test(lower)) return "javascript";
  if (/\.jsonc?$/.test(lower)) return "json";
  return "text";
}

function stripTruncationHeader(raw: string): {
  readonly text: string;
  readonly truncated: boolean;
} {
  if (!TRUNCATED_HEADER_RE.test(raw)) return { text: raw, truncated: false };
  return { text: raw.replace(TRUNCATED_HEADER_RE, ""), truncated: true };
}

function normalizeDiffMatchPath(value: string): string {
  return value
    .replaceAll("\\", "/")
    .replace(/^\.\/+/, "")
    .toLowerCase();
}

function diffFileMatchesTarget(diffPath: string, targets: ReadonlyArray<string>): boolean {
  const normDiff = normalizeDiffMatchPath(diffPath);
  return targets.some((target) => {
    const normTarget = normalizeDiffMatchPath(target);
    return (
      normDiff === normTarget ||
      normTarget.endsWith(`/${normDiff}`) ||
      normDiff.endsWith(`/${normTarget}`)
    );
  });
}

function splitDisplayPath(path: string): { readonly dir: string; readonly name: string } {
  const sep = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (sep === -1) return { dir: "", name: path };
  return { dir: path.slice(0, sep + 1), name: path.slice(sep + 1) };
}

function InlineFileChangeDiff({
  item,
  environmentId,
  threadId,
  workspaceRoot,
  pending,
  showFileHeader = false,
}: {
  readonly item: Extract<OrchestrationV2TurnItem, { type: "file_change" }>;
  readonly environmentId: EnvironmentId;
  readonly threadId: ScopedThreadRef["threadId"];
  readonly workspaceRoot?: string | undefined;
  readonly pending: boolean;
  readonly showFileHeader?: boolean;
}) {
  const gt = useGT();
  const resolvedTheme = useRenderedAppearance();
  const [showSnippet, setShowSnippet] = useState(false);

  const parsed = toolCallDiff(item, workspaceRoot);
  const directRenderable = parsed.patch
    ? getRenderablePatch(parsed.patch, "inline-tool-diff")
    : null;
  const hasDirectFiles = directRenderable?.kind === "files" && directRenderable.files.length > 0;
  const displayName = formatWorkspaceRelativePath(item.fileName, workspaceRoot);

  const cleanedBefore = item.oldStr !== undefined ? stripTruncationHeader(item.oldStr) : null;
  const cleanedAfter = item.newStr !== undefined ? stripTruncationHeader(item.newStr) : null;
  const hasRecordedPair = !hasDirectFiles && (cleanedBefore !== null || cleanedAfter !== null);
  const pairFileDiff: FileDiffMetadata | null = hasRecordedPair
    ? parseDiffFromFile(
        { name: displayName, contents: (cleanedBefore?.text ?? "").replaceAll("\r\n", "\n") },
        { name: displayName, contents: (cleanedAfter?.text ?? "").replaceAll("\r\n", "\n") },
        { context: INLINE_DIFF_CONTEXT_LINES },
      )
    : null;
  const hasPairDiff = pairFileDiff !== null && pairFileDiff.hunks.length > 0;

  // Always consult the turn's checkpoint diff when neither the patch nor recorded pair has hunks,
  // including older saved items whose oldStr/newStr were identical truncated tails.
  const needsCheckpointFallback = !hasDirectFiles && !hasPairDiff && !pending;
  const checkpointSummaries = useThreadCheckpointSummaries(
    needsCheckpointFallback ? { environmentId, threadId } : null,
  );
  const turnSummary = checkpointSummaries.find((summary) => summary.runId === item.runId);
  const checkpointTurnCount = turnSummary?.checkpointTurnCount;
  const checkpointDiff = useCheckpointDiff(
    {
      environmentId: needsCheckpointFallback && turnSummary ? environmentId : null,
      threadId: needsCheckpointFallback && turnSummary ? threadId : null,
      fromTurnCount:
        typeof checkpointTurnCount === "number" ? Math.max(0, checkpointTurnCount - 1) : null,
      toTurnCount: typeof checkpointTurnCount === "number" ? checkpointTurnCount : null,
      ignoreWhitespace: false,
      cacheScope: turnSummary ? `turn:${turnSummary.runId}` : null,
    },
    { enabled: needsCheckpointFallback && typeof checkpointTurnCount === "number" },
  );
  const checkpointRenderable =
    needsCheckpointFallback && checkpointDiff.data?.diff
      ? getRenderablePatch(checkpointDiff.data.diff, "inline-checkpoint-diff")
      : null;
  const targetPaths = [
    item.fileName,
    displayName,
    ...(item.changes?.flatMap((change) => [
      change.path,
      formatWorkspaceRelativePath(change.path, workspaceRoot),
      ...(change.oldPath ? [change.oldPath] : []),
    ]) ?? []),
  ];
  const matchedCheckpointFiles =
    checkpointRenderable?.kind === "files"
      ? checkpointRenderable.files.filter((file) =>
          diffFileMatchesTarget(resolveFileDiffPath(file), targetPaths),
        )
      : [];

  const filesToRender: ReadonlyArray<FileDiffMetadata> = hasDirectFiles
    ? directRenderable.files
    : hasPairDiff && pairFileDiff
      ? [pairFileDiff]
      : matchedCheckpointFiles;
  const isTruncated =
    parsed.truncated || cleanedBefore?.truncated === true || cleanedAfter?.truncated === true;
  const waitingForCheckpoint =
    needsCheckpointFallback && turnSummary !== undefined && checkpointDiff.isPending;

  if (filesToRender.length > 0) {
    const stat = getDiffLineStat(filesToRender);
    const headerPath = splitDisplayPath(displayName);
    const options = {
      diffStyle: "split" as const,
      lineDiffType: "word-alt" as const,
      overflow: "wrap" as const,
      disableFileHeader: true,
      theme: resolveDiffThemeName(resolvedTheme),
      themeType: resolvedTheme,
      preferredHighlighter: PREFERRED_HIGHLIGHTER,
      unsafeCSS: INLINE_DIFF_UNSAFE_CSS,
    };
    const fallback = (
      <div className="px-3 py-2">
        <StructuredValue value={parsed.patch ?? item.diffStr ?? checkpointDiff.data?.diff ?? ""} />
      </div>
    );
    return (
      <div>
        {showFileHeader ? (
          <div className="flex items-center justify-between gap-3 border-b border-border/50 px-3 py-1.5 text-xs">
            <span className="min-w-0 truncate font-mono text-2xs">
              {headerPath.dir ? (
                <span className="text-muted-foreground">{headerPath.dir}</span>
              ) : null}
              <span className="text-foreground">{headerPath.name}</span>
            </span>
            {stat.additions > 0 || stat.deletions > 0 ? (
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-2xs tabular-nums">
                {stat.additions > 0 ? (
                  <span className="text-diff-addition">+{stat.additions}</span>
                ) : null}
                {stat.deletions > 0 ? (
                  <span className="text-diff-deletion">-{stat.deletions}</span>
                ) : null}
              </span>
            ) : null}
          </div>
        ) : null}
        <div className="diff-render-surface max-h-96 overflow-x-hidden overflow-y-auto">
          <RenderErrorBoundary fallback={fallback}>
            <DiffWorkerPoolProvider>
              {filesToRender.map((file, idx) => (
                <FileDiff
                  // oxlint-disable-next-line react/no-array-index-key -- patch file order is fixed per item
                  key={`${file.name}:${idx}`}
                  fileDiff={file}
                  options={options}
                />
              ))}
            </DiffWorkerPoolProvider>
          </RenderErrorBoundary>
        </div>
        {isTruncated && !matchedCheckpointFiles.length ? (
          <div className="oc-meta-text border-t border-border/50 px-3 py-1.5 italic">
            <T>Output truncated for transport.</T>
          </div>
        ) : null}
      </div>
    );
  }

  if (pending || waitingForCheckpoint) {
    return (
      <div className="px-3 py-2 text-xs text-muted-foreground italic">
        <T>Loading diff…</T>
      </div>
    );
  }

  if (item.diffStr?.trim()) {
    return (
      <div className="px-3 py-2">
        <StructuredValue value={item.diffStr} />
      </div>
    );
  }

  if (parsed.content.length > 0) {
    const language = detectDiffLanguage(displayName);
    const snippetText = stripTruncationHeader(parsed.content[0]!.text).text;
    if (parsed.content.length === 1) {
      return (
        <div
          className="max-h-96 overflow-auto px-3 py-2"
          style={{ backgroundColor: "var(--code-background)", color: "var(--code-foreground)" }}
        >
          <div className="oc-meta-text pb-1.5">{parsed.content[0]!.label}</div>
          <StructuredValue value={snippetText} language={language} />
        </div>
      );
    }
    return (
      <div style={{ backgroundColor: "var(--code-background)", color: "var(--code-foreground)" }}>
        <div className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {isTruncated
              ? gt("Diff unavailable: captured snippet was truncated.")
              : gt("No line differences in the recorded snippet.")}
          </span>
          {snippetText.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowSnippet((prev) => !prev)}
              className="oc-meta-text shrink-0 cursor-pointer hover:text-foreground"
            >
              {showSnippet ? gt("Hide snippet") : gt("Show snippet")}
            </button>
          ) : null}
        </div>
        <OcFold open={showSnippet}>
          <div className="max-h-72 overflow-auto border-t border-border/50 px-3 py-2">
            <StructuredValue value={snippetText} language={language} />
          </div>
        </OcFold>
      </div>
    );
  }

  if (item.changes !== undefined && item.changes.length > 0) {
    return (
      <ul className="oc-divide-muted">
        {item.changes.map((change) => {
          const relPath = formatWorkspaceRelativePath(change.path, workspaceRoot);
          const { dir, name } = splitDisplayPath(relPath);
          const opTone =
            change.operation === "add"
              ? "text-diff-addition"
              : change.operation === "delete"
                ? "text-diff-deletion"
                : "oc-text-muted";
          const opLabel =
            change.operation === "add"
              ? "Created"
              : change.operation === "delete"
                ? "Deleted"
                : change.operation;
          return (
            <li
              key={JSON.stringify([change.operation, change.oldPath, change.path])}
              className="oc-file-path flex min-h-8 items-center justify-between gap-3 px-2.5 py-1.5"
            >
              <span className="oc-truncate-fade-fit min-w-0">
                {change.oldPath ? (
                  <span className="oc-text-muted">
                    {formatWorkspaceRelativePath(change.oldPath, workspaceRoot)} →{" "}
                  </span>
                ) : null}
                {dir ? <span className="oc-text-muted">{dir}</span> : null}
                <span className="oc-text-ink">{name}</span>
              </span>
              <span className={cn("oc-file-badge shrink-0", opTone)}>{opLabel}</span>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div className="px-3 py-2 text-xs text-muted-foreground italic">
      <T>No diff recorded.</T>
    </div>
  );
}

export const V2ItemInspector = memo(function V2ItemInspector(props: V2ItemInspectorProps) {
  const gt = useGT();
  // Command rows stream their output, including the final output, from the server.
  const environmentStreamsOutput = useCommandOutputStreaming(props.environmentId);
  const streamsOutput =
    (props.source === undefined
      ? environmentStreamsOutput
      : props.source.commandOutput !== undefined) &&
    props.projectedItem.item.type === "command_execution";
  const fetched = useFetchedTurnItem(
    props.projectedItem,
    props.environmentId,
    props.source,
    streamsOutput,
  );
  const item = fetched.item;
  const outputState = fetched.output;
  useInitialOutputReady(streamsOutput || outputState.pending, props.onInitialOutputReady);
  return (
    <div className="space-y-2 text-xs" data-v2-item-inspector={item.type}>
      {item.type === "reasoning" && item.text ? (
        <div className="oc-thought-prose oc-thought-body-enter">
          <ChatMarkdown
            className="oc-ui-body oc-text-muted not-italic"
            text={item.text}
            cwd={props.cwd}
            threadRef={{
              environmentId: props.environmentId,
              threadId: props.projectedItem.sourceThreadId,
            }}
            lineBreaks
          />
        </div>
      ) : null}

      {item.type === "command_execution" ? (
        <OcShellCard
          command={item.input?.trim() ? <ShellCommandBlock command={item.input} /> : undefined}
          copyText={outputState.output ?? (item.input?.trim() || undefined)}
        >
          <ToolCallBody
            exitCode={item.exitCode}
            {...outputState}
            onImageExpand={props.onImageExpand}
            outputSlot={
              streamsOutput ? (
                <CommandOutputPanel
                  embedded
                  onInitialOutputReady={props.onInitialOutputReady}
                  environmentId={props.environmentId}
                  threadId={props.projectedItem.sourceThreadId}
                  itemId={props.projectedItem.sourceItemId}
                  source={props.source?.commandOutput}
                />
              ) : undefined
            }
          />
        </OcShellCard>
      ) : null}

      {item.type === "file_change" ? (
        (item.changes?.length ?? 0) > 1 ? (
          <OcFileAccordionCard
            defaultOpenIds={new Set([props.projectedItem.sourceItemId])}
            items={[
              {
                id: props.projectedItem.sourceItemId,
                path: formatWorkspaceRelativePath(item.fileName, props.workspaceRoot),
                statusLabel:
                  item.changes?.[0]?.operation === "add"
                    ? gt("Created")
                    : item.changes?.[0]?.operation === "delete"
                      ? gt("Deleted")
                      : undefined,
                statusTone:
                  item.changes?.[0]?.operation === "add"
                    ? "add"
                    : item.changes?.[0]?.operation === "delete"
                      ? "delete"
                      : undefined,
                additions: item.additions,
                deletions: item.deletions,
                body: (
                  <InlineFileChangeDiff
                    item={item}
                    environmentId={props.environmentId}
                    threadId={props.projectedItem.sourceThreadId}
                    workspaceRoot={props.workspaceRoot}
                    pending={outputState.pending}
                  />
                ),
              },
            ]}
          />
        ) : (
          <div className="overflow-hidden rounded-md border border-border/60">
            <InlineFileChangeDiff
              item={item}
              environmentId={props.environmentId}
              threadId={props.projectedItem.sourceThreadId}
              workspaceRoot={props.workspaceRoot}
              pending={outputState.pending}
              showFileHeader
            />
          </div>
        )
      ) : null}

      {/* The row label already shows the pattern unless the provider titled the search itself. */}
      {item.type === "file_search" &&
      item.pattern?.trim() &&
      item.title &&
      !item.title.includes(item.pattern.trim()) ? (
        <div className={cn("text-foreground/85", monoClassName)}>{item.pattern}</div>
      ) : null}

      {item.type === "web_search" && item.patterns?.length ? (
        <div className={cn("text-foreground/85", monoClassName)}>{item.patterns.join("\n")}</div>
      ) : null}

      {item.type === "file_search" && item.results?.length ? (
        <FileSearchResults
          pattern={item.pattern}
          results={item.results}
          workspaceRoot={props.workspaceRoot}
        />
      ) : null}

      {item.type === "web_search" && item.results?.length ? (
        <WebSearchResultsList
          results={item.results}
          environmentId={props.environmentId}
          sourceThreadId={props.projectedItem.sourceThreadId}
        />
      ) : null}

      {item.type === "dynamic_tool" ? (
        <ToolCallBody
          toolName={item.toolName}
          args={item.input}
          {...outputState}
          onImageExpand={props.onImageExpand}
        />
      ) : null}

      {item.type === "approval_request" ? <StructuredValue value={item.prompt} /> : null}
      {item.type === "user_input_request" ? (
        <StructuredValue
          value={item.questions
            .map((question) =>
              [question.question, ...question.options.map((option) => `• ${option.label}`)].join(
                "\n",
              ),
            )
            .join("\n\n")}
        />
      ) : null}
      {item.type === "notification" ? <StructuredValue value={item.detail} /> : null}
      {item.type === "system_notice" ? <StructuredValue value={item.message} /> : null}
      {item.type === "error" ? (
        <OcErrorCard errorText={item.failure.message}>
          <StructuredValue value={item.failure.message} />
        </OcErrorCard>
      ) : null}
      {item.type === "todo_list" ? (
        <StructuredValue
          value={item.steps
            .map(
              (step) =>
                `${step.status === "completed" ? "✓" : step.status === "running" ? "◉" : "○"} ${step.text}`,
            )
            .join("\n")}
        />
      ) : null}
    </div>
  );
});
