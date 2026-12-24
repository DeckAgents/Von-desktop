import { useGT } from "gt-react";
import { CodeIcon, FileTextIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "../../ui/button";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock";

/**
 * A `markdown` / `md` fence renders as formatted Markdown, like a document card,
 * with the raw source behind a toggle. `renderMarkdown` comes from the enclosing
 * ChatMarkdown so links, files, skills and math resolve against the same context.
 */
export function MarkdownMarkdownCodeBlock({
  code,
  fenceTitle,
  theme,
  isStreaming,
  renderMarkdown,
  children,
}: {
  code: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  isStreaming: boolean;
  renderMarkdown: (source: string, cache: boolean) => ReactNode;
  children: ReactNode;
}) {
  const gt = useGT();
  const [showSource, setShowSource] = useState(false);
  const toggleLabel = showSource ? gt("Show formatted Markdown") : gt("Show Markdown source");
  return (
    <MarkdownCodeBlock
      code={code}
      language="markdown"
      fenceTitle={fenceTitle}
      theme={theme}
      isStreaming={isStreaming}
      canWrap={showSource}
      viewToggle={
        isStreaming ? null : (
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-xs"
                onClick={() => setShowSource((value) => !value)}
                aria-label={toggleLabel}
              />
            }
            label={toggleLabel}
          >
            {showSource ? <FileTextIcon className="size-3" /> : <CodeIcon className="size-3" />}
          </SharedTooltipTrigger>
        )
      }
    >
      {showSource ? (
        children
      ) : (
        <div
          dir="auto"
          data-markdown-fence-body=""
          className="chat-markdown w-full min-w-0 px-3.5 py-2.5 text-sm leading-relaxed text-foreground/[calc(90%+var(--appearance-contrast-boost)/10)]"
        >
          {renderMarkdown(code, !isStreaming)}
        </div>
      )}
    </MarkdownCodeBlock>
  );
}
