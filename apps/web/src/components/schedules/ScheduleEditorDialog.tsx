import { scheduleTimeZoneLabel } from "@deckcode/client-runtime/scheduled-task-time-zone";
import { thrownErrorMessage } from "@deckcode/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@deckcode/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  clampManagedRuntimeMode,
  type EnvironmentId,
  type ProjectId,
  type ScheduledTask,
  type ThreadId,
} from "@deckcode/contracts";
import { useAtomValue } from "@effect/atom-react";
import { msg, T, useGT, useLocale, useMessages } from "gt-react";
import { type ReactNode, useRef, useState } from "react";

import { resolveModeDefaultModelSelection } from "../../chat-side/conversation/notebookThreadCreation";
import { findDefaultChatContainer } from "../../chat-side/notebooks/defaultChatContainer";
import { useEnsureDefaultChatContainer } from "../../chat-side/notebooks/useEnsureDefaultChatContainer";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { providerInstanceEntriesFor } from "../../models/providerInstances";
import { useProjects } from "../../state/entities";
import { useEnvironment } from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  defaultScheduledTaskProjectId,
  scheduledTaskDefaultModel,
  weekdayShortLabel,
} from "../settings/projects/scheduledTasksSettings.logic";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import {
  buildScheduleFromFormDraft,
  buildSchedulesPageUpsertInput,
  createEmptyScheduleFormDraft,
  draftFromRecentChat,
  formatOrdinalDay,
  getLocalTimeZone,
  resolveContainerDisplayTitle,
  taskToScheduleFormDraft,
  validateScheduleFormDraft,
  type CustomScheduleKind,
  type IntervalUnit,
  type ScheduleFormDraft,
  type ScheduleFrequency,
} from "./schedulesPage.logic";

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_SHORT = [
  msg("Su", { $context: "two-letter Sunday" }),
  msg("Mo", { $context: "two-letter Monday" }),
  msg("Tu", { $context: "two-letter Tuesday" }),
  msg("We", { $context: "two-letter Wednesday" }),
  msg("Th", { $context: "two-letter Thursday" }),
  msg("Fr", { $context: "two-letter Friday" }),
  msg("Sa", { $context: "two-letter Saturday" }),
] as const;

const DAYS_OF_MONTH = Array.from({ length: 28 }, (_, index) => index + 1);

const FREQUENCY_OPTIONS: ReadonlyArray<{
  readonly value: ScheduleFrequency;
  readonly label: string;
}> = [
  { value: "daily", label: msg("Every day") },
  { value: "weekdays", label: msg("Weekdays") },
  { value: "weekly", label: msg("Weekly") },
  { value: "monthly", label: msg("Monthly") },
  { value: "custom", label: msg("Custom") },
];

export interface ScheduleEditorChatSource {
  readonly id: ThreadId;
  readonly title: string;
  readonly projectId: ProjectId;
}

export interface ScheduleEditorDialogProps {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly timeZone: string | undefined;
  readonly presetFrequency?: ScheduleFrequency | undefined;
  readonly presetTitle?: string | undefined;
  readonly presetPrompt?: string | undefined;
  readonly fromChat?: boolean | undefined;
  readonly recentChats: ReadonlyArray<ScheduleEditorChatSource>;
  readonly onClose: () => void;
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  readonly label: string;
  readonly hint?: string;
  readonly htmlFor?: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between" htmlFor={htmlFor}>
        <span>{label}</span>
        {hint ? (
          <span className="font-normal text-2xs text-muted-foreground/80">{hint}</span>
        ) : null}
      </Label>
      {children}
    </div>
  );
}

export function ScheduleEditorDialog({
  environmentId,
  task,
  timeZone,
  presetFrequency,
  presetTitle,
  presetPrompt,
  fromChat,
  recentChats,
  onClose,
}: ScheduleEditorDialogProps) {
  const [saving, setSaving] = useState(false);

  return (
    <Dialog
      open
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogPopup className="max-w-xl">
        <ScheduleEditorForm
          environmentId={environmentId}
          task={task}
          timeZone={timeZone}
          presetFrequency={presetFrequency}
          presetTitle={presetTitle}
          presetPrompt={presetPrompt}
          fromChat={fromChat}
          recentChats={recentChats}
          saving={saving}
          onSavingChange={setSaving}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

function ScheduleEditorForm({
  environmentId,
  task,
  timeZone,
  presetFrequency,
  presetTitle,
  presetPrompt,
  fromChat,
  recentChats,
  saving,
  onSavingChange: setSaving,
  onClose,
}: ScheduleEditorDialogProps & {
  readonly saving: boolean;
  readonly onSavingChange: (saving: boolean) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const environment = useEnvironment(environmentId);
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const settings = useEnvironmentSettings(environmentId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
  });
  const ensureDefaultChat = useEnsureDefaultChatContainer();

  const allProjects = useProjects();
  const envProjects = allProjects.filter((project) => project.environmentId === environmentId);
  const activeContainers = envProjects
    .filter((project) => project.archivedAt == null || project.id === task?.projectId)
    .toSorted((left, right) => {
      if (Boolean(left.isDefaultChat) !== Boolean(right.isDefaultChat)) {
        return left.isDefaultChat ? -1 : 1;
      }
      if ((left.kind === "chat") !== (right.kind === "chat")) {
        return left.kind === "chat" ? -1 : 1;
      }
      return resolveContainerDisplayTitle(left).localeCompare(resolveContainerDisplayTitle(right));
    });

  const defaultChat = findDefaultChatContainer(envProjects, environmentId);
  const initialProjectId =
    task?.projectId ??
    defaultChat?.id ??
    defaultScheduledTaskProjectId(envProjects, {
      kind: "all",
      label: "",
      members: [],
      environmentIds: [environmentId],
    });

  const initialChat = fromChat ? (recentChats[0] ?? null) : null;
  const [selectedChatId, setSelectedChatId] = useState<string>(initialChat?.id ?? "");
  const [draft, setDraft] = useState<ScheduleFormDraft>(() => {
    if (task !== null) return taskToScheduleFormDraft(task);
    if (fromChat) {
      return draftFromRecentChat(initialChat, initialProjectId, messages);
    }
    return createEmptyScheduleFormDraft(initialProjectId, {
      frequency: presetFrequency,
      title: presetTitle,
      prompt: presetPrompt,
    });
  });

  const submissionPending = useRef(false);
  const selectedProjectId = draft.projectId || activeContainers[0]?.id || "";
  const selectedProject = activeContainers.find((project) => project.id === selectedProjectId);

  const instanceEntries = providerInstanceEntriesFor(
    providers,
    settings,
    selectedProject?.id ?? null,
  );

  const resolveModelSelection = () => {
    if (task !== null) return task.modelSelection;
    const modeDefault = resolveModeDefaultModelSelection(settings, selectedProject?.kind);
    if (
      modeDefault &&
      instanceEntries.some(
        (entry) =>
          entry.instanceId === modeDefault.instanceId &&
          entry.enabled &&
          entry.installed &&
          entry.isAvailable &&
          entry.snapshot.auth.status !== "unauthenticated",
      )
    ) {
      return modeDefault;
    }
    return scheduledTaskDefaultModel(settings, selectedProject ?? null, instanceEntries);
  };

  const resolvedTimeZone = timeZone ?? getLocalTimeZone();
  const shortZone = scheduleTimeZoneLabel(resolvedTimeZone);
  const timeZoneDisplay =
    shortZone && shortZone !== resolvedTimeZone
      ? `${resolvedTimeZone} (${shortZone})`
      : resolvedTimeZone;

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          error instanceof Error ? (thrownErrorMessage(error, m) ?? error.message) : String(error),
      }),
    );
  };

  const handleSubmit = async () => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      submissionPending.current ||
      saving ||
      !connected
    ) {
      return;
    }

    let targetProjectId = selectedProjectId;
    if (!targetProjectId) {
      const ensured = await ensureDefaultChat(environmentId);
      if (ensured !== null) {
        targetProjectId = ensured.projectId;
      }
    }

    const effectiveDraft: ScheduleFormDraft = {
      ...draft,
      projectId: targetProjectId,
    };

    const errors = validateScheduleFormDraft(effectiveDraft, messages);
    if (errors.length > 0) {
      for (const error of errors) {
        reportFailure(error.title, error.description);
      }
      return;
    }

    const schedule = buildScheduleFromFormDraft(effectiveDraft);
    if (schedule === null) {
      reportFailure(gt("Invalid schedule"), gt("Check the cadence fields and try again."));
      return;
    }

    const selection = resolveModelSelection();
    if (selection === null) {
      reportFailure(
        gt("No model available"),
        gt("Connect a provider or add an API key in Settings > Providers to run scheduled tasks."),
      );
      return;
    }

    const baseRuntimeMode = task?.runtimeMode ?? "full-access";
    const runtimeMode =
      clampManagedRuntimeMode(environment?.serverConfig?.managedPolicy, baseRuntimeMode) ??
      baseRuntimeMode;

    const input = buildSchedulesPageUpsertInput({
      draft: effectiveDraft,
      schedule,
      modelSelection: selection,
      existingTask: task,
      runtimeMode,
    });

    submissionPending.current = true;
    setSaving(true);
    const result = await upsertTask({ environmentId, input });
    setSaving(false);
    if (result._tag === "Failure") {
      submissionPending.current = false;
      if (!isAtomCommandInterrupted(result)) {
        reportFailure(gt("Could not save scheduled task"), squashAtomCommandFailure(result));
      }
      return;
    }
    onClose();
  };

  const showsTimeField = draft.frequency !== "custom";
  const selectedFrequencyLabel =
    FREQUENCY_OPTIONS.find((option) => option.value === draft.frequency)?.label ?? msg("Every day");

  return (
    <>
      <DialogHeader>
        <DialogTitle>{task !== null ? gt("Edit task") : gt("New task")}</DialogTitle>
        <DialogDescription>
          <T>
            Each run arrives as a new chat in the chosen notebook. Missed runs catch up once when
            your machine wakes.
          </T>
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        <fieldset disabled={saving} className="min-w-0 space-y-4">
          {!connected ? (
            <p className="text-destructive text-sm">
              <T>Reconnect this environment before saving.</T>
            </p>
          ) : null}

          {fromChat && task === null && recentChats.length > 0 ? (
            <Field label={gt("Starting from chat")} htmlFor="schedule-source-chat">
              <Select
                value={selectedChatId}
                onValueChange={(chatId) => {
                  const picked = recentChats.find((chat) => chat.id === chatId);
                  if (!picked) return;
                  setSelectedChatId(picked.id);
                  setDraft((current) => ({
                    ...draftFromRecentChat(picked, current.projectId, messages),
                    frequency: current.frequency,
                    timeOfDay: current.timeOfDay,
                    weekdays: current.weekdays,
                    dayOfMonth: current.dayOfMonth,
                  }));
                }}
              >
                <SelectTrigger id="schedule-source-chat" size="sm">
                  <SelectValue placeholder={gt("Pick a recent chat")}>
                    {recentChats.find((chat) => chat.id === selectedChatId)?.title}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {recentChats.slice(0, 15).map((chat) => (
                    <SelectItem key={chat.id} value={chat.id} label={chat.title}>
                      <span className="block truncate">{chat.title}</span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
          ) : null}

          <Field label={gt("Name")} htmlFor="schedule-task-name">
            <Input
              id="schedule-task-name"
              placeholder={gt("e.g. Morning news brief")}
              value={draft.title}
              onChange={(event) =>
                setDraft((current) => ({ ...current, title: event.target.value }))
              }
            />
          </Field>

          <Field label={gt("What it should do")} htmlFor="schedule-task-prompt">
            <Textarea
              id="schedule-task-prompt"
              className="max-h-56 overflow-y-auto"
              rows={4}
              placeholder={gt("Write the instructions to run each time...")}
              value={draft.prompt}
              onChange={(event) =>
                setDraft((current) => ({ ...current, prompt: event.target.value }))
              }
            />
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={gt("How often")} htmlFor="schedule-task-frequency">
              <Select
                value={draft.frequency}
                onValueChange={(value) => {
                  if (
                    value === "daily" ||
                    value === "weekdays" ||
                    value === "weekly" ||
                    value === "monthly" ||
                    value === "custom"
                  ) {
                    setDraft((current) => ({ ...current, frequency: value }));
                  }
                }}
              >
                <SelectTrigger id="schedule-task-frequency" size="sm">
                  <SelectValue>{messages(selectedFrequencyLabel)}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {FREQUENCY_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {messages(option.label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            {showsTimeField ? (
              <Field label={gt("Time")} htmlFor="schedule-task-time">
                <Input
                  id="schedule-task-time"
                  type="time"
                  nativeInput
                  value={draft.timeOfDay}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, timeOfDay: event.target.value }))
                  }
                />
              </Field>
            ) : (
              <Field label={gt("Custom type")}>
                <ToggleGroup
                  aria-label={gt("Custom schedule type")}
                  value={[draft.customKind]}
                  onValueChange={(values) => {
                    const kind = values[0] as CustomScheduleKind | undefined;
                    if (kind === "interval" || kind === "once") {
                      setDraft((current) => ({ ...current, customKind: kind }));
                    }
                  }}
                >
                  <Toggle value="interval">
                    <T>Repeating</T>
                  </Toggle>
                  <Toggle value="once">
                    <T>One time</T>
                  </Toggle>
                </ToggleGroup>
              </Field>
            )}
          </div>

          {draft.frequency === "weekly" ? (
            <Field label={gt("Days")}>
              <ToggleGroup
                multiple
                variant="outline"
                size="sm"
                aria-label={gt("Days to run")}
                value={[...draft.weekdays].map(String)}
                onValueChange={(values) => {
                  if (values.length === 0) return;
                  setDraft((current) => ({
                    ...current,
                    weekdays: new Set(values.map(Number)),
                  }));
                }}
              >
                {WEEKDAY_ORDER.map((day) => (
                  <Toggle key={day} value={String(day)} aria-label={weekdayShortLabel(day, locale)}>
                    {messages(WEEKDAY_SHORT[day])}
                  </Toggle>
                ))}
              </ToggleGroup>
            </Field>
          ) : null}

          {draft.frequency === "monthly" ? (
            <Field
              label={gt("Day of month")}
              hint={gt("1st to 28th so every month works")}
              htmlFor="schedule-task-day-of-month"
            >
              <Select
                value={draft.dayOfMonth}
                onValueChange={(value) => {
                  if (value) setDraft((current) => ({ ...current, dayOfMonth: value }));
                }}
              >
                <SelectTrigger id="schedule-task-day-of-month" size="sm">
                  <SelectValue>{formatOrdinalDay(Number(draft.dayOfMonth) || 1)}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {DAYS_OF_MONTH.map((day) => (
                    <SelectItem key={day} value={String(day)}>
                      {formatOrdinalDay(day)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>
          ) : null}

          {draft.frequency === "custom" && draft.customKind === "interval" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label={gt("Every")} htmlFor="schedule-task-interval-amount">
                <Input
                  id="schedule-task-interval-amount"
                  type="number"
                  nativeInput
                  min={1}
                  step="1"
                  value={draft.intervalAmount}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, intervalAmount: event.target.value }))
                  }
                />
              </Field>
              <Field label={gt("Unit")} htmlFor="schedule-task-interval-unit">
                <Select
                  value={draft.intervalUnit}
                  onValueChange={(value) => {
                    if (value === "minutes" || value === "hours") {
                      setDraft((current) => ({ ...current, intervalUnit: value as IntervalUnit }));
                    }
                  }}
                >
                  <SelectTrigger id="schedule-task-interval-unit" size="sm">
                    <SelectValue>
                      {draft.intervalUnit === "hours" ? gt("Hours") : gt("Minutes")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="minutes">
                      <T>Minutes</T>
                    </SelectItem>
                    <SelectItem value="hours">
                      <T>Hours</T>
                    </SelectItem>
                  </SelectPopup>
                </Select>
              </Field>
            </div>
          ) : null}

          {draft.frequency === "custom" && draft.customKind === "once" ? (
            <Field label={gt("Date and time")} htmlFor="schedule-task-run-at">
              <Input
                id="schedule-task-run-at"
                type="datetime-local"
                nativeInput
                value={draft.runAt}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, runAt: event.target.value }))
                }
              />
            </Field>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label={gt("Time zone")} htmlFor="schedule-task-timezone">
              <Input id="schedule-task-timezone" readOnly value={timeZoneDisplay} />
            </Field>

            <Field label={gt("Notebook")} htmlFor="schedule-task-notebook">
              <Select
                value={selectedProjectId}
                onValueChange={(projectId) => {
                  if (projectId) setDraft((current) => ({ ...current, projectId }));
                }}
              >
                <SelectTrigger id="schedule-task-notebook" size="sm">
                  <SelectValue placeholder={gt("Select a notebook")}>
                    {selectedProject ? resolveContainerDisplayTitle(selectedProject) : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {activeContainers.map((project) => {
                    const label = resolveContainerDisplayTitle(project);
                    return (
                      <SelectItem key={project.id} value={project.id} label={label}>
                        <span className="block truncate">{label}</span>
                      </SelectItem>
                    );
                  })}
                </SelectPopup>
              </Select>
            </Field>
          </div>
        </fieldset>
      </DialogPanel>

      <DialogFooter>
        <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button
          size="sm"
          disabled={!canOperate || saving || !connected}
          onClick={() => void handleSubmit()}
        >
          {saving ? <T>Saving...</T> : task !== null ? <T>Save task</T> : <T>Create task</T>}
        </Button>
      </DialogFooter>
    </>
  );
}
