import { CodeXmlIcon } from "lucide-react";
import { useRef } from "react";
import { useGT } from "gt-react";
import type { ChatSideMode } from "@deckcode/contracts";

import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { cn } from "../../lib/utils";
import { CHAT_SIDE_MODES, chatSideModeLabel, resolveChatSideModeKey } from "./chatSideMode";
import { useChatSideMode } from "./useChatSideMode";

function ChatBubblesIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d="M9.8 16.3A6.3 6.3 0 0 1 7.2 15.7L3.7 16.6L4.2 12.8A6.3 6.3 0 1 1 16.1 10.0" />
      <path d="M18.0 19.4A4.2 4.2 0 1 1 19.6 17.6L20.3 20.2Z" />
    </svg>
  );
}

/**
 * The Chat | Code icon switch. Sits to the right of the Von heading and
 * stays visible while the chat_side feature flag is on. Arrow keys move the
 * selection, matching a radio group; there is deliberately no global keyboard
 * shortcut.
 */
export function ChatSideModeSwitch({
  onBackdrop = false,
  onModeChange,
  className,
}: {
  onBackdrop?: boolean;
  onModeChange?: (next: ChatSideMode) => void;
  className?: string;
} = {}) {
  const gt = useGT();
  const { available, mode, setMode } = useChatSideMode();
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  if (!available) return null;

  const commitMode = (next: ChatSideMode) => {
    if (next === mode) return;
    setMode(next);
    onModeChange?.(next);
  };

  const select = (next: ChatSideMode) => {
    commitMode(next);
    const index = CHAT_SIDE_MODES.indexOf(next);
    buttonRefs.current[index]?.focus();
  };

  return (
    <div
      role="radiogroup"
      aria-label={gt("Workspace mode")}
      className={cn(
        "relative inline-grid shrink-0 grid-cols-2 items-center rounded-lg p-0.5",
        onBackdrop ? "bg-white/10" : "bg-mode-switch-track",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-0.5 left-0.5 h-7.5 w-8.5 rounded-md border shadow-xs transition-transform duration-200 ease-out",
          mode === "chat" ? "translate-x-0" : "translate-x-full",
          onBackdrop
            ? "border-white/20 bg-white/20"
            : "border-mode-switch-thumb-border bg-mode-switch-thumb",
        )}
      />
      {CHAT_SIDE_MODES.map((option, index) => {
        const selected = mode === option;
        const label = gt(chatSideModeLabel(option));
        return (
          <SharedTooltipTrigger
            key={option}
            label={label}
            render={
              <button
                ref={(element) => {
                  buttonRefs.current[index] = element;
                }}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={label}
                tabIndex={selected ? 0 : -1}
                onClick={() => commitMode(option)}
                onKeyDown={(event) => {
                  const next = resolveChatSideModeKey(mode, event.key);
                  if (next === null) return;
                  event.preventDefault();
                  select(next);
                }}
                className={cn(
                  "relative z-10 inline-flex h-7.5 w-8.5 cursor-default items-center justify-center rounded-md outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  selected
                    ? onBackdrop
                      ? "text-white"
                      : "text-mode-switch-foreground"
                    : onBackdrop
                      ? "text-white/65 hover:text-white"
                      : "text-mode-switch-muted-foreground hover:text-mode-switch-foreground",
                )}
              >
                {option === "chat" ? (
                  <ChatBubblesIcon className="size-4 shrink-0" />
                ) : (
                  <CodeXmlIcon aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.9} />
                )}
              </button>
            }
          />
        );
      })}
    </div>
  );
}
