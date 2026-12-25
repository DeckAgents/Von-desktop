import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_TITLE_MAX_LENGTH,
  type MemoryEntry,
} from "@von/contracts";
import { msg, T, useGT } from "gt-react";
import { BrainIcon, CheckIcon, PencilIcon, PinIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import "./memoryEmptyDemo.css";

import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { usePrimaryEnvironment } from "~/state/environments";
import {
  clearMemories,
  deleteMemory,
  memoryList,
  saveMemory,
  setMemoryEnabled,
} from "~/state/memory";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Switch } from "~/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Textarea } from "~/components/ui/textarea";
import { SettingsGroup } from "../layout/SettingsGroup";

interface EditorState {
  readonly open: boolean;
  readonly editing: MemoryEntry | null;
  readonly title: string;
  readonly content: string;
  readonly pinned: boolean;
  readonly error: string | null;
}

const CLOSED_EDITOR: EditorState = {
  open: false,
  editing: null,
  title: "",
  content: "",
  pinned: false,
  error: null,
};

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === "object" && error !== null && "detail" in error) {
    const detail = (error as { readonly detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim().length > 0) return detail;
  }
  return fallback;
}

export function MemorySettingsPanel() {
  const gt = useGT();
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentId =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;

  const query = useEnvironmentQuery(
    environmentId ? memoryList({ environmentId, input: {} }) : null,
  );
  const saveCmd = useAtomCommand(saveMemory, { label: "save memory" });
  const deleteCmd = useAtomCommand(deleteMemory, { label: "delete memory" });
  const clearCmd = useAtomCommand(clearMemories, { label: "clear memories" });
  const setEnabledCmd = useAtomCommand(setMemoryEnabled, { label: "toggle memory" });

  const [editor, setEditor] = useState<EditorState>(CLOSED_EDITOR);
  const [saving, setSaving] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);

  const exampleMemory = {
    title: m(msg("Answer style")),
    content: m(msg("Use plain English and keep answers short.")),
  };

  const enabled = query.data?.enabled ?? true;
  const memories = query.data?.memories ?? [];

  const openAdd = (preset?: { readonly title: string; readonly content: string }) => {
    setEditor({
      open: true,
      editing: null,
      title: preset?.title ?? "",
      content: preset?.content ?? "",
      pinned: false,
      error: null,
    });
  };

  const openEdit = (entry: MemoryEntry) => {
    setEditor({
      open: true,
      editing: entry,
      title: entry.title,
      content: entry.content,
      pinned: entry.pinned,
      error: null,
    });
  };

  const handleToggleEnabled = async (checked: boolean) => {
    if (!environmentId) return;
    setRowError(null);
    try {
      await setEnabledCmd({ environmentId, input: { enabled: checked } });
    } catch (error) {
      setRowError(extractErrorMessage(error, gt("Could not update memory setting.")));
    }
  };

  const handleSave = async () => {
    if (!environmentId || saving) return;
    const title = editor.title.trim();
    const content = editor.content.trim();
    if (!title) {
      setEditor((prev) => ({ ...prev, error: gt("Title is required.") }));
      return;
    }
    if (!content) {
      setEditor((prev) => ({ ...prev, error: gt("Memory is required.") }));
      return;
    }

    setSaving(true);
    setEditor((prev) => ({ ...prev, error: null }));
    try {
      await saveCmd({
        environmentId,
        input: {
          ...(editor.editing ? { id: editor.editing.id } : {}),
          title,
          content,
          pinned: editor.pinned,
        },
      });
      setEditor(CLOSED_EDITOR);
    } catch (error) {
      setEditor((prev) => ({
        ...prev,
        error: extractErrorMessage(error, gt("Could not save memory.")),
      }));
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePin = async (entry: MemoryEntry) => {
    if (!environmentId) return;
    setRowError(null);
    try {
      await saveCmd({
        environmentId,
        input: {
          id: entry.id,
          title: entry.title,
          content: entry.content,
          pinned: !entry.pinned,
        },
      });
    } catch (error) {
      setRowError(extractErrorMessage(error, gt("Could not update memory.")));
    }
  };

  const handleDelete = async (entry: MemoryEntry) => {
    if (!environmentId) return;
    setRowError(null);
    try {
      await deleteCmd({ environmentId, input: { id: entry.id } });
    } catch (error) {
      setRowError(extractErrorMessage(error, gt("Could not delete memory.")));
    }
  };

  const handleClearAll = async () => {
    if (!environmentId || clearing) return;
    setClearing(true);
    setRowError(null);
    try {
      await clearCmd({ environmentId, input: {} });
      setConfirmClearOpen(false);
    } catch (error) {
      setRowError(extractErrorMessage(error, gt("Could not clear memories.")));
    } finally {
      setClearing(false);
    }
  };

  return (
    <section id="memory" aria-label={gt("Memory")} className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3 px-1">
        <div className="min-w-0 space-y-0.5">
          <h3 className="text-sm font-medium text-foreground">
            <T>Memory</T>
          </h3>
          <p className="text-xs text-muted-foreground">
            <T>
              Short notes Von remembers across chats. Stored on your computer and never saves
              passwords or keys.
            </T>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Switch
            aria-label={gt("Enable memory")}
            checked={enabled}
            disabled={!environmentId}
            onCheckedChange={handleToggleEnabled}
          />
          {memories.length > 0 ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!environmentId}
                onClick={() => openAdd()}
              >
                <PlusIcon className="size-3.5" />
                <T>Add</T>
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost-muted"
                disabled={!environmentId}
                onClick={() => setConfirmClearOpen(true)}
              >
                <T>Forget all</T>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {rowError ? (
        <p className="px-1 text-xs text-destructive" role="alert">
          {rowError}
        </p>
      ) : null}

      <SettingsGroup divided={false} className="overflow-hidden border-border/65">
        {!environmentId ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            <T>Connect to view and manage saved memories.</T>
          </p>
        ) : query.isPending && !query.data ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            <T>Loading memories...</T>
          </p>
        ) : memories.length === 0 ? (
          <div className="relative overflow-hidden px-6 pt-12 pb-10">
            <div
              aria-hidden="true"
              data-mem-demo="glow"
              className="pointer-events-none absolute inset-x-0 top-0 h-44"
            />

            <div className="relative mx-auto flex max-w-sm flex-col items-center text-center">
              <BrainIcon className="mb-3.5 size-7 text-foreground/85" strokeWidth={1.5} />

              <h4 className="text-sm font-medium tracking-tight text-foreground">
                <T>No memories yet</T>
              </h4>

              <Button
                type="button"
                size="sm"
                className="mt-4"
                disabled={!environmentId}
                onClick={() => openAdd()}
              >
                <PlusIcon className="size-3.5" />
                <T>Add memory</T>
              </Button>
            </div>

            <div data-mem-demo="stage" className="relative mx-auto mt-9 w-full max-w-[500px]">
              <button
                type="button"
                data-mem-demo="frame"
                disabled={!environmentId}
                onClick={() => openAdd(exampleMemory)}
                aria-label={gt("Add memory")}
                className="relative block w-full cursor-pointer overflow-hidden rounded-xl border border-border/70 bg-background/50 text-left transition-colors hover:border-border focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <div className="grid h-[34px] grid-cols-[140px_1fr_68px] items-center border-b border-border/60 bg-muted/20 px-3.5 text-2xs font-medium text-muted-foreground/75">
                  <span>
                    <T>Title</T>
                  </span>
                  <span>
                    <T>Memory</T>
                  </span>
                  <span />
                </div>

                <div className="grid h-[40px] grid-cols-[140px_1fr_68px] items-center border-b border-border/50 px-3.5 text-xs">
                  <span className="truncate pr-3 font-medium text-foreground/70">
                    {exampleMemory.title}
                  </span>
                  <span className="truncate pr-3 text-muted-foreground/70">
                    {exampleMemory.content}
                  </span>
                  <span />
                </div>

                <div
                  data-mem-demo="row"
                  className="relative grid h-[44px] grid-cols-[140px_1fr_68px] items-center px-3.5 text-xs"
                >
                  <div className="relative flex h-7 items-center pr-3">
                    <span
                      aria-hidden="true"
                      data-mem-demo="field-title"
                      className="pointer-events-none absolute -left-2 right-1.5 inset-y-0 rounded-md border border-foreground/30 bg-foreground/4"
                    />
                    <span
                      aria-hidden="true"
                      data-mem-demo="ripple-title"
                      className="pointer-events-none absolute left-10 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground/35"
                    />
                    <span
                      data-mem-demo="title-placeholder"
                      className="absolute left-0 truncate text-muted-foreground/50"
                    >
                      <T>Add title...</T>
                    </span>
                    <span data-mem-demo="title-text" className="font-medium text-foreground/90">
                      <T>Short answers</T>
                    </span>
                  </div>

                  <div className="relative flex h-7 items-center pr-3">
                    <span
                      aria-hidden="true"
                      data-mem-demo="field-memory"
                      className="pointer-events-none absolute -left-2 right-1.5 inset-y-0 rounded-md border border-foreground/30 bg-foreground/4"
                    />
                    <span
                      aria-hidden="true"
                      data-mem-demo="ripple-memory"
                      className="pointer-events-none absolute left-14 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground/35"
                    />
                    <span
                      data-mem-demo="memory-placeholder"
                      className="absolute left-0 truncate text-muted-foreground/50"
                    >
                      <T>Add memory...</T>
                    </span>
                    <span data-mem-demo="memory-text" className="text-muted-foreground/90">
                      <T>Keep replies brief and clear.</T>
                    </span>
                  </div>

                  <div className="relative flex items-center justify-end">
                    <span
                      aria-hidden="true"
                      data-mem-demo="ripple-save"
                      className="pointer-events-none absolute right-[16px] top-1/2 size-5 -translate-y-1/2 rounded-full border border-foreground/40"
                    />
                    <span
                      data-mem-demo="save-btn"
                      className="relative inline-flex h-6 w-[52px] items-center justify-center rounded-md border border-border/70 text-2xs font-medium"
                    >
                      <span data-mem-demo="save-label">
                        <T>Save</T>
                      </span>
                      <span
                        data-mem-demo="saved-check"
                        className="absolute inset-0 inline-flex items-center justify-center"
                      >
                        <CheckIcon className="size-3.5 text-white" />
                      </span>
                    </span>
                  </div>
                </div>

                <svg
                  aria-hidden="true"
                  data-mem-demo="cursor"
                  className="size-[18px]"
                  viewBox="0 0 24 24"
                  fill="none"
                >
                  <path
                    d="M5.5 3.5L19 12.1L12.3 13.4L9.2 19.6L5.5 3.5Z"
                    fill="var(--foreground)"
                    stroke="var(--background)"
                    strokeWidth="1.8"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[210px]">
                  <span className="px-2 text-xs text-muted-foreground">
                    <T>Title</T>
                  </span>
                </TableHead>
                <TableHead>
                  <span className="px-2 text-xs text-muted-foreground">
                    <T>Memory</T>
                  </span>
                </TableHead>
                <TableHead className="w-[96px]" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {memories.map((entry) => (
                <TableRow key={entry.id} className="group">
                  <TableCell className="align-top whitespace-normal">
                    <div className="flex items-center gap-1.5 px-2 py-0.5 font-medium text-foreground">
                      {entry.pinned ? (
                        <PinIcon
                          aria-label={gt("Pinned")}
                          className="size-3 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                      <span className="wrap-break-word">{entry.title}</span>
                    </div>
                  </TableCell>
                  <TableCell className="align-top whitespace-normal">
                    <div className="px-2 py-0.5 text-muted-foreground">
                      <span className="wrap-break-word">{entry.content}</span>
                    </div>
                  </TableCell>
                  <TableCell className="align-top text-right">
                    <div className="inline-flex items-center gap-0.5 px-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={entry.pinned ? gt("Unpin memory") : gt("Pin memory")}
                        onClick={() => handleTogglePin(entry)}
                      >
                        <PinIcon className={cn("size-3.5", entry.pinned && "text-foreground")} />
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt("Edit memory")}
                        onClick={() => openEdit(entry)}
                      >
                        <PencilIcon className="size-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt("Delete memory")}
                        onClick={() => handleDelete(entry)}
                      >
                        <Trash2Icon className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SettingsGroup>

      <Dialog
        open={editor.open}
        onOpenChange={(open) => {
          if (!open && !saving) setEditor(CLOSED_EDITOR);
        }}
      >
        <DialogPopup className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editor.editing ? gt("Edit memory") : gt("Add memory")}</DialogTitle>
            <DialogDescription>
              <T>
                Keep it short and lasting, like a preference or a fact you don&apos;t want to
                repeat.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="space-y-3">
              <div className="space-y-1.5">
                <label htmlFor="memory-title-input" className="text-xs font-medium text-foreground">
                  <T>Title</T>
                </label>
                <Input
                  id="memory-title-input"
                  value={editor.title}
                  maxLength={MEMORY_TITLE_MAX_LENGTH}
                  placeholder={gt("e.g. Answer style")}
                  onChange={(event) =>
                    setEditor((prev) => ({ ...prev, title: event.target.value, error: null }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="memory-content-input"
                  className="text-xs font-medium text-foreground"
                >
                  <T>Memory</T>
                </label>
                <Textarea
                  id="memory-content-input"
                  rows={3}
                  value={editor.content}
                  maxLength={MEMORY_CONTENT_MAX_LENGTH}
                  placeholder={gt("e.g. Use plain English and keep answers short.")}
                  onChange={(event) =>
                    setEditor((prev) => ({ ...prev, content: event.target.value, error: null }))
                  }
                />
              </div>
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-xs text-muted-foreground">
                  <T>Always keep pinned</T>
                </span>
                <Switch
                  aria-label={gt("Pin memory")}
                  checked={editor.pinned}
                  onCheckedChange={(checked) => setEditor((prev) => ({ ...prev, pinned: checked }))}
                />
              </div>
              {editor.error ? (
                <p className="text-xs text-destructive" role="alert">
                  {editor.error}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => setEditor(CLOSED_EDITOR)}
            >
              <T>Cancel</T>
            </Button>
            <Button type="button" disabled={saving} onClick={handleSave}>
              {saving ? gt("Saving...") : gt("Save")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>

      <Dialog
        open={confirmClearOpen}
        onOpenChange={(open) => {
          if (!open && !clearing) setConfirmClearOpen(false);
        }}
      >
        <DialogPopup className="max-w-sm">
          <DialogHeader>
            <DialogTitle>
              <T>Forget all memories?</T>
            </DialogTitle>
            <DialogDescription>
              <T>This deletes every saved row from your memory table. You can&apos;t undo this.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={clearing}
              onClick={() => setConfirmClearOpen(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={clearing}
              onClick={handleClearAll}
            >
              {clearing ? gt("Clearing...") : gt("Forget all")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </section>
  );
}
