import {
  type ComputerControlMode,
  type ComputerViewportInputAction,
  type ScopedThreadRef,
  TrimmedNonEmptyString,
} from "@deckcode/contracts";
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  Globe2,
  Hand,
  Monitor,
  MousePointer2,
  Pause,
  Play,
  RotateCw,
} from "lucide-react";
import {
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type WheelEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useGT } from "gt-react";

import {
  selectThreadComputerViewport,
  useComputerViewportStore,
  type ComputerDesktopPointer,
} from "~/computerViewportStore";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { computerEnvironment } from "~/state/computer";
import { useAtomCommand } from "~/state/use-atom-command";

import { AgentCursorMark } from "../preview/AgentBrowserCursor";
import { PreviewPanelShell, type PreviewPanelMode } from "../preview/PreviewPanelShell";

const DESKTOP_VIEWPORT = { width: 1280, height: 800 } as const;

function DesktopAgentCursor(props: {
  readonly pointer: ComputerDesktopPointer | null;
  readonly hostRef: React.RefObject<HTMLDivElement | null>;
  readonly controller: "human" | "agent" | "none";
  readonly aiWorking: boolean;
}) {
  const { pointer, hostRef, controller, aiWorking } = props;
  const [box, setBox] = useState({ width: 0, height: 0 });

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- observes the desktop stream frame size so desktop coordinates map onto it
  useEffect(() => {
    const element = hostRef.current;
    if (!element) return;
    return observeResize(element, ([entry]) => {
      if (!entry) return;
      setBox({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
  }, [hostRef]);

  if (pointer === null || box.width <= 0 || box.height <= 0) return null;

  const scale = Math.min(box.width / DESKTOP_VIEWPORT.width, box.height / DESKTOP_VIEWPORT.height);
  const offsetX = (box.width - DESKTOP_VIEWPORT.width * scale) / 2;
  const offsetY = (box.height - DESKTOP_VIEWPORT.height * scale) / 2;

  return (
    <AgentCursorMark
      phase={pointer.phase}
      sequence={pointer.sequence}
      left={offsetX + pointer.x * scale}
      top={offsetY + pointer.y * scale}
      controller={controller}
      aiWorking={aiWorking}
    />
  );
}

interface AiScreenPanelProps {
  readonly mode: PreviewPanelMode;
  readonly threadRef: ScopedThreadRef;
}

function withViewOnlyParam(streamURL: string, viewOnly: boolean): string {
  try {
    const parsed = new URL(streamURL);
    if (viewOnly) parsed.searchParams.set("view_only", "1");
    else parsed.searchParams.delete("view_only");
    return parsed.toString();
  } catch {
    return streamURL;
  }
}

export function AiScreenPanel({ mode, threadRef }: AiScreenPanelProps) {
  const gt = useGT();
  const state = useComputerViewportStore((store) =>
    selectThreadComputerViewport(store.byThreadKey, threadRef),
  );
  const setActiveTab = useComputerViewportStore((store) => store.setActiveTab);
  const setControlModeLocal = useComputerViewportStore((store) => store.setControlModeLocal);

  const sendInput = useAtomCommand(computerEnvironment.input, { reportFailure: false });
  const setControl = useAtomCommand(computerEnvironment.setControl, { reportFailure: false });

  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const desktopRef = useRef<HTMLDivElement | null>(null);

  const isTakeover = state.controlMode === "takeover";
  const isPaused = state.controlMode === "paused";
  const anyActive = state.browser.active || state.desktop.active;

  const updateControl = (nextMode: ComputerControlMode) => {
    setControlModeLocal(threadRef, nextMode);
    void setControl({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, mode: nextMode },
    });
  };

  const dispatchBrowserInput = (input: ComputerViewportInputAction) => {
    void sendInput({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, input },
    });
  };

  const handleUrlSubmit = (event: FormEvent) => {
    event.preventDefault();
    const raw = (urlDraft ?? state.browser.url).trim();
    if (!raw) return;
    const normalized =
      /^https?:\/\//i.test(raw) || raw.startsWith("data:") ? raw : `https://${raw}`;
    setUrlDraft(null);
    dispatchBrowserInput({ type: "navigate", url: TrimmedNonEmptyString.make(normalized) });
  };

  const handleFrameClick = (event: MouseEvent<HTMLImageElement>) => {
    if (!isTakeover) return;
    const el = imgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.round(((event.clientX - rect.left) / rect.width) * state.browser.frameWidth);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * state.browser.frameHeight);
    dispatchBrowserInput({ type: "click", x, y });
  };

  const handleFrameWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (!isTakeover || Math.abs(event.deltaY) < 4) return;
    dispatchBrowserInput({
      type: "scroll",
      direction: event.deltaY > 0 ? "down" : "up",
      amount: Math.min(900, Math.max(120, Math.round(Math.abs(event.deltaY)))),
    });
  };

  const handleFrameKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!isTakeover) return;
    if (
      event.key === "Shift" ||
      event.key === "Control" ||
      event.key === "Alt" ||
      event.key === "Meta"
    ) {
      return;
    }
    event.preventDefault();
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      dispatchBrowserInput({ type: "type", text: event.key });
      return;
    }
    const modifiers: Array<string> = [];
    if (event.ctrlKey) modifiers.push("Control");
    if (event.metaKey) modifiers.push("Meta");
    if (event.altKey) modifiers.push("Alt");
    if (event.shiftKey && event.key.length > 1) modifiers.push("Shift");
    const key = modifiers.length > 0 ? `${modifiers.join("+")}+${event.key}` : event.key;
    if (key.trim().length > 0) {
      dispatchBrowserInput({ type: "key", key: TrimmedNonEmptyString.make(key) });
    }
  };

  const activeAction =
    state.activeTab === "browser" ? state.browser.lastAction : state.desktop.lastAction;

  return (
    <PreviewPanelShell mode={mode}>
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        {/* Top segmented header + Pause / Take Control actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <div
            className="inline-flex items-center rounded-lg border border-border/70 bg-muted/40 p-0.5"
            role="tablist"
            aria-label={gt("AI Screen surfaces")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={state.activeTab === "browser"}
              onClick={() => setActiveTab(threadRef, "browser")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                state.activeTab === "browser"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Globe2 className="size-3.5" />
              <span>{gt("Browser")}</span>
              {state.browser.active ? (
                <span className="size-1.5 rounded-full bg-success" aria-hidden />
              ) : null}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={state.activeTab === "desktop"}
              onClick={() => setActiveTab(threadRef, "desktop")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                state.activeTab === "desktop"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Monitor className="size-3.5" />
              <span>{gt("Desktop")}</span>
              {state.desktop.active ? (
                <span className="size-1.5 rounded-full bg-success" aria-hidden />
              ) : null}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {activeAction ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span className="hidden max-w-44 truncate rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-2xs text-muted-foreground sm:inline-flex sm:items-center sm:gap-1" />
                  }
                >
                  <MousePointer2 className="size-2.5 text-primary" />
                  <span className="truncate">
                    {activeAction.detail
                      ? `${activeAction.action} · ${activeAction.detail}`
                      : activeAction.action}
                  </span>
                </TooltipTrigger>
                <TooltipPopup side="bottom">
                  {activeAction.detail
                    ? `${activeAction.action}: ${activeAction.detail}`
                    : activeAction.action}
                </TooltipPopup>
              </Tooltip>
            ) : null}

            <Button
              size="xs"
              variant={isPaused ? "default" : "outline"}
              disabled={!anyActive}
              onClick={() => updateControl(isPaused ? "ai" : "paused")}
            >
              {isPaused ? <Play className="size-3" /> : <Pause className="size-3" />}
              <span>{isPaused ? gt("Resume AI") : gt("Pause")}</span>
            </Button>

            <Button
              size="xs"
              variant={isTakeover ? "default" : "outline"}
              disabled={!anyActive}
              onClick={() => updateControl(isTakeover ? "ai" : "takeover")}
            >
              <Hand className="size-3" />
              <span>{isTakeover ? gt("Hand Back") : gt("Take Control")}</span>
            </Button>
          </div>
        </div>

        {state.activeTab === "browser" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Browser URL + navigation bar */}
            <form
              onSubmit={handleUrlSubmit}
              className="flex items-center gap-1.5 border-b border-border/50 px-3 py-1.5"
            >
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={!state.browser.active}
                aria-label={gt("Back")}
                onClick={() => dispatchBrowserInput({ type: "back" })}
              >
                <ArrowLeft className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={!state.browser.active}
                aria-label={gt("Forward")}
                onClick={() => dispatchBrowserInput({ type: "forward" })}
              >
                <ArrowRight className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                disabled={!state.browser.active}
                aria-label={gt("Reload")}
                onClick={() => dispatchBrowserInput({ type: "reload" })}
              >
                <RotateCw className="size-3.5" />
              </Button>
              <Input
                value={urlDraft ?? state.browser.url}
                readOnly={!isTakeover && !state.browser.active}
                onChange={(event) => setUrlDraft(event.target.value)}
                onBlur={() => setUrlDraft(null)}
                placeholder={gt("about:blank")}
                aria-label={gt("AI browser URL")}
                size="sm"
                className="flex-1"
              />
            </form>

            {/* Live CDP screencast canvas */}
            {state.browser.frameDataUrl ? (
              <div
                tabIndex={isTakeover ? 0 : -1}
                onWheel={handleFrameWheel}
                onKeyDown={handleFrameKeyDown}
                className={cn(
                  "scrollbar-gutter-both relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-muted/25 p-2 outline-none",
                  isTakeover && "ring-2 ring-inset ring-primary/60",
                )}
              >
                {isTakeover ? (
                  <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full bg-primary px-3 py-1 text-2xs font-medium text-primary-foreground shadow-sm">
                    {gt("Take Control active: click, scroll, or type in the browser")}
                  </div>
                ) : isPaused ? (
                  <div className="pointer-events-none absolute top-3 left-1/2 z-10 -translate-x-1/2 rounded-full border border-border bg-background/90 px-3 py-1 text-2xs font-medium text-foreground shadow-xs">
                    {gt("AI browser paused")}
                  </div>
                ) : null}

                <img
                  ref={imgRef}
                  src={state.browser.frameDataUrl}
                  alt={state.browser.title || gt("AI browser live view")}
                  onClick={handleFrameClick}
                  draggable={false}
                  className={cn(
                    "max-h-full max-w-full rounded-md border border-border/60 bg-background object-contain shadow-sm select-none",
                    isTakeover ? "cursor-pointer" : "cursor-default",
                  )}
                />
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                <Globe2 className="size-8 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">
                  {state.browser.active
                    ? gt("Starting live AI browser stream...")
                    : gt("AI Browser is idle")}
                </p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  {gt(
                    "When the agent uses browser tools, its isolated Chromium session and blue AI cursor stream here without moving your OS mouse.",
                  )}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {state.desktop.streamURL ? (
              <>
                <div className="flex items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5 text-xs text-muted-foreground">
                  <span className="truncate font-mono">{state.desktop.streamURL}</span>
                  <a
                    href={state.desktop.streamURL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-foreground hover:underline"
                  >
                    <span>{gt("Pop out")}</span>
                    <ExternalLink className="size-3" />
                  </a>
                </div>
                <div
                  ref={desktopRef}
                  className={cn(
                    "relative min-h-0 flex-1 overflow-hidden bg-black",
                    isTakeover && "ring-2 ring-inset ring-primary/60",
                  )}
                >
                  <iframe
                    src={withViewOnlyParam(state.desktop.streamURL, !isTakeover)}
                    title={gt("AI Virtual Desktop")}
                    sandbox="allow-scripts allow-forms allow-pointer-lock"
                    className="h-full w-full border-0"
                    allow="clipboard-read; clipboard-write"
                  />
                  <DesktopAgentCursor
                    pointer={state.desktop.pointer}
                    hostRef={desktopRef}
                    controller={isTakeover ? "human" : "agent"}
                    aiWorking={state.controlMode === "ai" && state.desktop.active}
                  />
                </div>
              </>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 p-8 text-center">
                <Monitor className="size-8 text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">
                  {gt("Virtual Desktop is idle")}
                </p>
                <p className="max-w-sm text-xs text-muted-foreground">
                  {gt(
                    "When the agent uses computer tools, its isolated XFCE desktop container (or E2B sandbox) streams here via noVNC.",
                  )}
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </PreviewPanelShell>
  );
}
