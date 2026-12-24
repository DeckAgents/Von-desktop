import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@deckcode/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  isListedThreadLineage,
  type EnvironmentId,
  type ScheduledTask,
} from "@deckcode/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import {
  CalendarDaysIcon,
  ClockIcon,
  MessageSquareIcon,
  PencilIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "../../utils/confirmDialog";
import { useChatSideMode } from "../../chat-side/mode/useChatSideMode";
import { useEnsureDefaultChatContainer } from "../../chat-side/notebooks/useEnsureDefaultChatContainer";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useConnectedEnvironmentIds, usePrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  EmptyCard,
  HeroCard,
  ListRow,
  PageHeading,
  PageShell,
  PillTabs,
  SearchField,
  SectionHeading,
} from "../page-kit";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { MenuItem, MenuSeparator } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { ScheduleEditorDialog, type ScheduleEditorChatSource } from "./ScheduleEditorDialog";
import {
  filterSchedulesPageTasks,
  formatCadenceBadge,
  formatLastRunDisplay,
  formatNextRunDisplay,
  hasAnyNonWebhookTasks,
  resolveContainerDisplayTitle,
  type ScheduleFrequency,
  type SchedulesRowEntry,
  type SchedulesTab,
} from "./schedulesPage.logic";

const schedulesPageTasksListAtom = environmentAtomList(
  "web-schedules-page-tasks",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

interface EnvironmentScheduleRow extends SchedulesRowEntry {
  readonly environmentId: EnvironmentId;
  readonly timeZone: string | undefined;
}

interface EditorState {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly timeZone: string | undefined;
  readonly presetFrequency?: ScheduleFrequency | undefined;
  readonly presetTitle?: string | undefined;
  readonly presetPrompt?: string | undefined;
  readonly fromChat?: boolean | undefined;
}

function ScheduleTaskRow({
  row,
  nowMs,
  onEdit,
}: {
  readonly row: EnvironmentScheduleRow;
  readonly nowMs: number;
  readonly onEdit: (row: EnvironmentScheduleRow) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId, task, containerTitle, timeZone } = row;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const [busy, setBusy] = useState(false);

  const toggleCmd = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
  });
  const runCmd = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
  });
  const deleteCmd = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
  });

  const handleToggle = async (enabled: boolean) => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setBusy(true);
    const result = await toggleCmd({ environmentId, input: { id: task.id, enabled } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not update scheduled task"),
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };

  const handleRunNow = async () => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    setBusy(true);
    const result = await runCmd({ environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not run scheduled task"),
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };

  const handleDelete = async () => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    const message = `${gt('Delete "{title}"?', { title: task.title })}\n${gt("This cannot be undone.")}`;
    const confirmed =
      (await requestConfirmDialog(message, { variant: "destructive" })) ?? window.confirm(message);
    if (!confirmed) return;
    setBusy(true);
    const result = await deleteCmd({ environmentId, input: { id: task.id } });
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt("Could not delete scheduled task"),
          description: String(squashAtomCommandFailure(result)),
        }),
      );
    }
  };

  const lastRun = formatLastRunDisplay(task, nowMs, messages);
  const nextRun = formatNextRunDisplay(task, nowMs, messages);

  return (
    <ListRow
      icon={<ClockIcon className="size-7 shrink-0 text-muted-foreground" />}
      title={task.title}
      badge={
        <Badge size="sm" variant="outline">
          {formatCadenceBadge(task.schedule, { timeZone, resolve: messages })}
        </Badge>
      }
      menu={{
        label: gt("Manage {name}", { name: task.title }),
        items: (
          <>
            <MenuItem disabled={busy || !canOperate} onClick={() => void handleRunNow()}>
              <PlayIcon className="size-3.5" />
              <span>
                <T>Run now</T>
              </span>
            </MenuItem>
            <MenuItem disabled={busy || !canOperate} onClick={() => onEdit(row)}>
              <PencilIcon className="size-3.5" />
              <span>
                <T>Edit</T>
              </span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              disabled={busy || !canOperate}
              onClick={() => void handleDelete()}
            >
              <Trash2Icon className="size-3.5" />
              <span>
                <T>Delete</T>
              </span>
            </MenuItem>
          </>
        ),
      }}
      meta={
        <>
          {lastRun.isMissedCatchUp ? (
            <span className="font-medium text-warning-foreground">{lastRun.text}</span>
          ) : (
            <span>{lastRun.text}</span>
          )}
          {" · "}
          <span>{nextRun}</span>
          {" · "}
          <span>{containerTitle}</span>
        </>
      }
      trailing={
        <Switch
          aria-label={gt("Toggle {name}", { name: task.title })}
          checked={task.enabled}
          disabled={busy || !canOperate}
          size="sm"
          onCheckedChange={(checked) => void handleToggle(checked)}
        />
      }
    />
  );
}

export function SchedulesPage() {
  const gt = useGT();
  const messages = useMessages();
  const { available: chatSideAvailable, mode: chatSideMode } = useChatSideMode();
  const chatMode = chatSideAvailable && chatSideMode === "chat";
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connectedIds = useConnectedEnvironmentIds();
  const projects = useProjects();
  const threads = useVisibleThreadShells(true);
  const ensureDefaultChat = useEnsureDefaultChatContainer();
  const nowMinute = useNowMinute();
  const nowMs = Date.parse(`${nowMinute}:00.000Z`);

  const [activeTab, setActiveTab] = useState<SchedulesTab>("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);

  const taskQueries = useAtomValue(schedulesPageTasksListAtom(environmentIdsKey(connectedIds)));

  const projectsByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project]),
  );

  const timeZoneByEnvironment = new Map<EnvironmentId, string | undefined>();
  const allRows: Array<EnvironmentScheduleRow> = [];
  let anyLoading = false;

  for (let index = 0; index < connectedIds.length; index += 1) {
    const environmentId = connectedIds[index]!;
    const query = taskQueries[index];
    if (!query) continue;
    const data = AsyncResult.getOrElse(query, () => null);
    if (data === null && query._tag !== "Failure") {
      anyLoading = true;
      continue;
    }
    if (data === null) continue;
    timeZoneByEnvironment.set(environmentId, data.timeZone);
    for (const task of data.tasks) {
      const project = projectsByKey.get(`${environmentId}:${task.projectId}`);
      allRows.push({
        environmentId,
        task,
        containerTitle: resolveContainerDisplayTitle(project),
        timeZone: data.timeZone,
      });
    }
  }

  const targetEnvironmentId =
    primaryEnvironmentId && connectedIds.includes(primaryEnvironmentId)
      ? primaryEnvironmentId
      : (connectedIds[0] ?? primaryEnvironmentId);

  const targetTimeZone =
    targetEnvironmentId !== null ? timeZoneByEnvironment.get(targetEnvironmentId) : undefined;

  const recentChatsForTarget: ReadonlyArray<ScheduleEditorChatSource> =
    targetEnvironmentId === null
      ? []
      : threads
          .filter(
            (thread) =>
              thread.environmentId === targetEnvironmentId &&
              thread.archivedAt === null &&
              isListedThreadLineage(thread.lineage) &&
              thread.title.trim().length > 0,
          )
          .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
          .map((thread) => ({
            id: thread.id,
            title: thread.title.trim(),
            projectId: thread.projectId,
          }));

  const needle = searchQuery.trim();
  const hasAnyTasks = hasAnyNonWebhookTasks(allRows.map((row) => row.task));
  const filteredRows = filterSchedulesPageTasks(allRows, {
    tab: activeTab,
    searchQuery,
    timeZone: targetTimeZone,
    resolve: messages,
  });

  const openNewTask = (options?: {
    readonly presetFrequency?: ScheduleFrequency;
    readonly presetTitle?: string;
    readonly presetPrompt?: string;
    readonly fromChat?: boolean;
  }) => {
    if (!targetEnvironmentId) return;
    if (
      !projects.some(
        (project) => project.environmentId === targetEnvironmentId && project.archivedAt == null,
      )
    ) {
      void ensureDefaultChat(targetEnvironmentId, { silent: true });
    }
    setEditor({
      environmentId: targetEnvironmentId,
      task: null,
      timeZone: targetTimeZone,
      presetFrequency: options?.presetFrequency,
      presetTitle: options?.presetTitle,
      presetPrompt: options?.presetPrompt,
      fromChat: options?.fromChat,
    });
  };

  const openEditTask = (row: EnvironmentScheduleRow) => {
    setEditor({
      environmentId: row.environmentId,
      task: row.task,
      timeZone: row.timeZone,
    });
  };

  return (
    <PageShell title={<T>Schedules</T>}>
      <div className="flex flex-col gap-3">
        <PageHeading
          title={<T>Scheduled tasks</T>}
          right={
            <PillTabs
              options={[
                { value: "active", label: <T>Active</T> },
                { value: "paused", label: <T>Paused</T> },
              ]}
              value={activeTab}
              onChange={(tab) => {
                setActiveTab(tab);
              }}
            />
          }
        />

        <SearchField
          placeholder={gt("Search tasks...")}
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>

      {!targetEnvironmentId ? (
        <div className="py-12 text-center text-muted-foreground text-sm">
          <T>Connect to a Von environment to manage scheduled tasks.</T>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {needle.length === 0 ? (
            <HeroCard
              artActions={[
                {
                  icon: <ClockIcon className="size-7 text-foreground" />,
                  label: gt("New task"),
                  onClick: () => openNewTask(),
                },
                {
                  icon: <MessageSquareIcon className="size-7 text-foreground" />,
                  label: gt("From a chat"),
                  onClick: () => openNewTask({ fromChat: true }),
                },
                {
                  icon: <CalendarDaysIcon className="size-7 text-foreground" />,
                  label: gt("Monthly task"),
                  onClick: () => openNewTask({ presetFrequency: "monthly" }),
                },
              ]}
              eyebrow={<T>Automations</T>}
              title={<T>Let it run on its own</T>}
              body={
                <T>
                  Write what you want and pick a cadence. The result arrives as a new chat; nothing
                  runs while the machine is asleep and missed runs catch up when it wakes.
                </T>
              }
              actions={
                <>
                  <Button size="sm" onClick={() => openNewTask()}>
                    <PlusIcon className="size-3.5" />
                    <span>
                      <T>New task</T>
                    </span>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => openNewTask({ fromChat: true })}
                  >
                    <MessageSquareIcon className="size-3.5" />
                    <span>
                      <T>From a chat</T>
                    </span>
                  </Button>
                </>
              }
            />
          ) : null}

          {needle.length === 0 && chatMode ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground text-xs font-medium">
                <T>Quick templates:</T>
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  openNewTask({
                    presetFrequency: "daily",
                    presetTitle: gt("Morning briefing"),
                    presetPrompt: gt(
                      "Give me a concise morning briefing: key priorities, open tasks, and anything I should follow up on today.",
                    ),
                  })
                }
              >
                <T>Morning briefing</T>
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  openNewTask({
                    presetFrequency: "weekly",
                    presetTitle: gt("Weekly recap"),
                    presetPrompt: gt(
                      "Summarize what I worked on this week and draft a short list of next week's priorities.",
                    ),
                  })
                }
              >
                <T>Weekly recap</T>
              </Button>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  openNewTask({
                    presetFrequency: "daily",
                    presetTitle: gt("Topic digest"),
                    presetPrompt: gt(
                      "Search for the latest updates on [topic] and summarize the 3 most important takeaways.",
                    ),
                  })
                }
              >
                <T>Topic digest</T>
              </Button>
            </div>
          ) : null}

          {anyLoading && allRows.length === 0 ? (
            <div className="flex items-center justify-center py-16 text-muted-foreground text-sm">
              <Spinner className="mr-2 size-4" />
              <span>
                <T>Loading scheduled tasks...</T>
              </span>
            </div>
          ) : !hasAnyTasks && needle.length === 0 ? (
            <EmptyCard
              message={<T>No scheduled tasks yet.</T>}
              actions={
                <Button size="sm" onClick={() => openNewTask()}>
                  <PlusIcon className="size-3.5" />
                  <span>
                    <T>New task</T>
                  </span>
                </Button>
              }
            />
          ) : filteredRows.length === 0 ? (
            <EmptyCard
              message={<T>No tasks found.</T>}
              actions={
                <Button size="sm" onClick={() => openNewTask()}>
                  <PlusIcon className="size-3.5" />
                  <span>
                    <T>New task</T>
                  </span>
                </Button>
              }
            />
          ) : (
            <section className="flex flex-col gap-3">
              <SectionHeading
                title={activeTab === "active" ? <T>Active</T> : <T>Paused</T>}
                subtitle={
                  activeTab === "active" ? (
                    <T>Tasks that run on a schedule you set.</T>
                  ) : (
                    <T>Won't run again until you turn them back on.</T>
                  )
                }
              />

              <div className="grid grid-cols-1 gap-x-10 gap-y-2 md:grid-cols-2">
                {filteredRows.map((row) => (
                  <ScheduleTaskRow
                    key={`${row.environmentId}:${row.task.id}`}
                    row={row}
                    nowMs={nowMs}
                    onEdit={openEditTask}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {editor ? (
        <ScheduleEditorDialog
          key={`${editor.environmentId}:${editor.task?.id ?? (editor.fromChat ? "from-chat" : (editor.presetFrequency ?? "new"))}`}
          environmentId={editor.environmentId}
          task={editor.task}
          timeZone={editor.timeZone}
          presetFrequency={editor.presetFrequency}
          presetTitle={editor.presetTitle}
          presetPrompt={editor.presetPrompt}
          fromChat={editor.fromChat}
          recentChats={recentChatsForTarget}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </PageShell>
  );
}
