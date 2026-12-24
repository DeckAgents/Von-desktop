import {
  DEFAULT_MEMORY_CATEGORY_TOGGLES,
  EMPTY_GUIDED_PROFILE_STATE,
  EMPTY_MEMORY_PROFILE,
  type EnvironmentId,
  type MemoryCategory,
  type MemoryCategoryToggles,
  type MemoryFactId,
  type MemoryFactView,
  type MemoryGuidedProfileState,
  type MemoryProfile,
  type MemorySuggestion,
} from "@deckcode/contracts";
import {
  CheckIcon,
  DownloadIcon,
  PencilIcon,
  PinIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { T, msg, useGT, useMessages } from "gt-react";
import { m } from "../../i18n/messages";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/layout/settingsLayout";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  MEMORY_CATEGORY_ORDER,
  filterMemoryFacts,
  groupFactsByCategory,
  memoryFactDisplayText,
  memoryLearnedDate,
} from "./memoryFacts.logic";
import {
  memoryAcceptSuggestion,
  memoryDeleteFact,
  memoryExportAll,
  memoryFacts,
  memoryForgetEverything,
  memoryGuidedProfile,
  memoryPinFact,
  memoryProfile,
  memoryRejectSuggestion,
  memorySaveGuidedProfile,
  memorySettings,
  memorySuggestions,
  memoryUpdateFact,
  memoryUpdateProfile,
  memoryUpdateSettings,
} from "./memoryState";

function MemoryFactRow({
  fact,
  busy,
  onEdit,
  onPin,
  onRemove,
}: {
  readonly fact: MemoryFactView;
  readonly busy: boolean;
  readonly onEdit: (factId: MemoryFactId, text: string) => Promise<void>;
  readonly onPin: (factId: MemoryFactId, pinned: boolean) => Promise<void>;
  readonly onRemove: (factId: MemoryFactId) => Promise<void>;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(fact.text);
  const displayText = memoryFactDisplayText(fact.text);

  const sourceLabel =
    fact.source === "stated"
      ? gt("stated")
      : fact.source === "learned"
        ? gt("learned")
        : gt("imported");
  const confidenceLabel =
    fact.confidence === "certain"
      ? gt("certain")
      : fact.confidence === "likely"
        ? gt("likely")
        : gt("unverified");
  const dateLabel = memoryLearnedDate(fact.lastUsedAt ?? fact.learnedAt);
  const metaParts = [
    sourceLabel,
    confidenceLabel,
    fact.lastUsedAt ? gt("used {date}", { date: dateLabel }) : dateLabel,
    ...(fact.containerTitle ? [fact.containerTitle] : []),
    ...(fact.reconfirmDue ? [gt("Needs reconfirmation")] : []),
  ];

  const handleSave = async () => {
    const trimmed = draftText.trim();
    if (!trimmed || trimmed === fact.text) {
      setEditing(false);
      setDraftText(fact.text);
      return;
    }
    await onEdit(fact.factId, trimmed);
    setEditing(false);
  };

  return (
    <div
      className="group flex items-start justify-between gap-3 px-3 py-2.5 sm:px-4"
      data-memory-fact-id={fact.factId}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {editing ? (
          <div className="flex items-center gap-1.5">
            <Input
              value={draftText}
              onChange={(event) => setDraftText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSave();
                } else if (event.key === "Escape") {
                  setEditing(false);
                  setDraftText(fact.text);
                }
              }}
              aria-label={gt("Edit memory")}
              autoFocus
            />
            <Button
              size="icon-xs"
              variant="ghost"
              disabled={busy || draftText.trim().length === 0}
              aria-label={gt("Save memory")}
              onClick={() => void handleSave()}
            >
              <CheckIcon />
            </Button>
            <Button
              size="icon-xs"
              variant="ghost-muted"
              disabled={busy}
              aria-label={gt("Cancel edit")}
              onClick={() => {
                setEditing(false);
                setDraftText(fact.text);
              }}
            >
              <XIcon />
            </Button>
          </div>
        ) : (
          <p className="text-sm leading-snug text-foreground break-words">{displayText}</p>
        )}
        <p className="text-xs text-muted-foreground">{metaParts.join(" · ")}</p>
      </div>

      {!editing ? (
        <div className="flex shrink-0 items-center gap-0.5">
          <Button
            size="icon-xs"
            variant={fact.pinned ? "secondary" : "ghost-muted"}
            disabled={busy}
            aria-label={fact.pinned ? gt("Unpin memory") : gt("Pin memory")}
            aria-pressed={fact.pinned}
            onClick={() => void onPin(fact.factId, !fact.pinned)}
          >
            <PinIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={busy}
            aria-label={gt("Edit memory")}
            onClick={() => {
              setDraftText(fact.text);
              setEditing(true);
            }}
          >
            <PencilIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            disabled={busy}
            aria-label={gt("Forget memory")}
            onClick={() => void onRemove(fact.factId)}
          >
            <Trash2Icon />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function SuggestedFactRow({
  suggestion,
  busy,
  onAccept,
  onReject,
}: {
  readonly suggestion: MemorySuggestion;
  readonly busy: boolean;
  readonly onAccept: (suggestionId: string, text?: string) => Promise<void>;
  readonly onReject: (suggestionId: string) => Promise<void>;
}) {
  const gt = useGT();
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(suggestion.text);

  return (
    <div
      className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-4"
      data-memory-suggestion-id={suggestion.suggestionId}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        {editing ? (
          <Input
            value={draftText}
            onChange={(event) => setDraftText(event.target.value)}
            aria-label={gt("Edit suggested memory")}
            autoFocus
          />
        ) : (
          <p className="text-sm leading-snug text-foreground break-words">{suggestion.text}</p>
        )}
        <p className="text-xs text-muted-foreground">{suggestion.evidence}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {editing ? (
          <>
            <Button
              size="xs"
              variant="default"
              disabled={busy || draftText.trim().length === 0}
              onClick={() => {
                void onAccept(suggestion.suggestionId, draftText.trim()).then(() =>
                  setEditing(false),
                );
              }}
            >
              <T>Save & Accept</T>
            </Button>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => {
                setEditing(false);
                setDraftText(suggestion.text);
              }}
            >
              <T>Cancel</T>
            </Button>
          </>
        ) : (
          <>
            <Button
              size="xs"
              variant="default"
              disabled={busy}
              onClick={() => void onAccept(suggestion.suggestionId)}
            >
              <T>Accept</T>
            </Button>
            <Button
              size="xs"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setDraftText(suggestion.text);
                setEditing(true);
              }}
            >
              <T>Edit</T>
            </Button>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={busy}
              onClick={() => void onReject(suggestion.suggestionId)}
            >
              <T>Reject</T>
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

const GUIDED_QUESTIONS: ReadonlyArray<{
  readonly key: string;
  readonly prompt: string;
  readonly placeholder: string;
}> = [
  { key: "name", prompt: msg("What is your name?"), placeholder: msg("e.g. Ayaan") },
  {
    key: "addressAs",
    prompt: msg("How should the assistant address you?"),
    placeholder: msg("e.g. Ayaan, or first name only"),
  },
  {
    key: "role",
    prompt: msg("What is your role?"),
    placeholder: msg("e.g. Product Engineer / Founder"),
  },
  {
    key: "whatYouBuild",
    prompt: msg("What are you building right now?"),
    placeholder: msg("e.g. Local-first AI workspace"),
  },
  {
    key: "designTaste",
    prompt: msg("Describe your design taste (typefaces, palette, density, do/don't)."),
    placeholder: msg("e.g. Crisp sans-serif, high contrast, no drop shadows"),
  },
  {
    key: "tone",
    prompt: msg("What writing and response tone do you prefer?"),
    placeholder: msg("e.g. Direct, concise, no filler"),
  },
  {
    key: "codeStyle",
    prompt: msg("Any strict code style preferences?"),
    placeholder: msg("e.g. TypeScript strict, functional helpers, early returns"),
  },
  {
    key: "stack",
    prompt: msg("What tools, languages, and frameworks do you use most?"),
    placeholder: msg("e.g. React, Effect-TS, SQLite, pnpm"),
  },
  {
    key: "goals",
    prompt: msg("What are your main goals this month?"),
    placeholder: msg("e.g. Ship v2 milestone cleanly"),
  },
  {
    key: "petPeeves",
    prompt: msg("What should the assistant never do?"),
    placeholder: msg("e.g. Never invent facts or skip verification"),
  },
];

export function MemorySettingsPanel() {
  const gt = useGT();
  const messages = useMessages();
  const primaryEnvironment = usePrimaryEnvironment();
  const environmentId: EnvironmentId | null =
    primaryEnvironment && primaryEnvironment.connection.phase === "connected"
      ? primaryEnvironment.environmentId
      : null;

  const settingsQuery = useEnvironmentQuery(
    environmentId ? memorySettings({ environmentId, input: {} }) : null,
    messages,
  );
  const factsQuery = useEnvironmentQuery(
    environmentId ? memoryFacts({ environmentId, input: {} }) : null,
    messages,
  );
  const profileQuery = useEnvironmentQuery(
    environmentId ? memoryProfile({ environmentId, input: {} }) : null,
    messages,
  );
  const suggestionsQuery = useEnvironmentQuery(
    environmentId ? memorySuggestions({ environmentId, input: {} }) : null,
    messages,
  );
  const guidedQuery = useEnvironmentQuery(
    environmentId ? memoryGuidedProfile({ environmentId, input: {} }) : null,
    messages,
  );

  const updateSettingsCommand = useAtomCommand(memoryUpdateSettings, "Update memory settings");
  const updateProfileCommand = useAtomCommand(memoryUpdateProfile, "Update profile");
  const updateFactCommand = useAtomCommand(memoryUpdateFact, "Edit memory");
  const pinFactCommand = useAtomCommand(memoryPinFact, "Pin memory");
  const deleteFactCommand = useAtomCommand(memoryDeleteFact, "Forget memory");
  const forgetEverythingCommand = useAtomCommand(memoryForgetEverything, "Delete all memory");
  const exportAllCommand = useAtomCommand(memoryExportAll, "Export memory");
  const acceptSuggestionCommand = useAtomCommand(memoryAcceptSuggestion, "Accept suggestion");
  const rejectSuggestionCommand = useAtomCommand(memoryRejectSuggestion, "Reject suggestion");
  const saveGuidedProfileCommand = useAtomCommand(memorySaveGuidedProfile, "Save guided profile");

  const [toggling, setToggling] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSavedNote, setProfileSavedNote] = useState(false);
  const [profileEdits, setProfileEdits] = useState<Partial<MemoryProfile>>({});
  const [busyIds, setBusyIds] = useState<ReadonlySet<MemoryFactId>>(() => new Set());
  const [forgetting, setForgetting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmForgetOpen, setConfirmForgetOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [busySuggestionIds, setBusySuggestionIds] = useState<ReadonlySet<string>>(() => new Set());
  const [guidedOpen, setGuidedOpen] = useState(false);
  const [guidedEdits, setGuidedEdits] = useState<Record<string, string>>({});
  const [guidedStepOverride, setGuidedStepOverride] = useState<number | null>(null);
  const [savingGuided, setSavingGuided] = useState(false);

  const profileDraft: MemoryProfile = {
    ...(profileQuery.data ?? EMPTY_MEMORY_PROFILE),
    ...profileEdits,
  };

  if (!environmentId) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to view and manage saved memories.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  const enabled = settingsQuery.data?.enabled ?? true;
  const learnAboutMe = settingsQuery.data?.learnAboutMe ?? true;
  const learnProjectFacts = settingsQuery.data?.learnProjectFacts ?? true;
  const askBeforeSaving = settingsQuery.data?.askBeforeSaving ?? false;
  const categoryToggles = settingsQuery.data?.categoryToggles ?? DEFAULT_MEMORY_CATEGORY_TOGGLES;

  const facts = factsQuery.data?.facts ?? [];
  const suggestions = suggestionsQuery.data?.suggestions ?? [];
  const guidedState: MemoryGuidedProfileState = guidedQuery.data ?? EMPTY_GUIDED_PROFILE_STATE;
  const guidedAnswers: Record<string, string> = {
    ...(profileDraft.name ? { name: profileDraft.name } : {}),
    ...(profileDraft.addressAs ? { addressAs: profileDraft.addressAs } : {}),
    ...(profileDraft.role ? { role: profileDraft.role } : {}),
    ...(profileDraft.designTaste ? { designTaste: profileDraft.designTaste } : {}),
    ...(profileDraft.tone ? { tone: profileDraft.tone } : {}),
    ...(profileDraft.stack ? { stack: profileDraft.stack } : {}),
    ...(profileDraft.goals ? { goals: profileDraft.goals } : {}),
    ...guidedState.answers,
    ...guidedEdits,
  };
  const currentGuidedStep = Math.min(
    GUIDED_QUESTIONS.length - 1,
    Math.max(0, guidedStepOverride ?? guidedState.currentStep),
  );
  const activeGuidedQuestion = GUIDED_QUESTIONS[currentGuidedStep]!;
  const filteredFacts = filterMemoryFacts(facts, searchQuery);
  const categoryGroups = groupFactsByCategory(filteredFacts);

  const categoryTitle = (category: MemoryCategory): string => {
    switch (category) {
      case "about_me":
        return gt("About me");
      case "taste":
        return gt("Taste");
      case "rule":
        return gt("Rules");
      case "project":
        return gt("Projects");
      case "person":
        return gt("People");
      case "goal":
        return gt("Goals");
    }
  };

  const withBusyFact = async (factId: MemoryFactId, work: () => Promise<void>) => {
    setBusyIds((prev) => new Set(prev).add(factId));
    try {
      await work();
      factsQuery.refresh();
    } finally {
      setBusyIds((prev) => {
        const next = new Set(prev);
        next.delete(factId);
        return next;
      });
    }
  };

  const handleUpdateSettings = async (patch: {
    readonly enabled?: boolean;
    readonly learnAboutMe?: boolean;
    readonly learnProjectFacts?: boolean;
    readonly askBeforeSaving?: boolean;
    readonly categoryToggles?: MemoryCategoryToggles;
  }) => {
    setToggling(true);
    try {
      await updateSettingsCommand({ environmentId, input: patch });
      settingsQuery.refresh();
    } finally {
      setToggling(false);
    }
  };

  const handleAcceptSuggestion = async (suggestionId: string, text?: string) => {
    setBusySuggestionIds((prev) => new Set(prev).add(suggestionId));
    try {
      await acceptSuggestionCommand({
        environmentId,
        input: { suggestionId, ...(text ? { text } : {}) },
      });
      suggestionsQuery.refresh();
      factsQuery.refresh();
    } finally {
      setBusySuggestionIds((prev) => {
        const next = new Set(prev);
        next.delete(suggestionId);
        return next;
      });
    }
  };

  const handleRejectSuggestion = async (suggestionId: string) => {
    setBusySuggestionIds((prev) => new Set(prev).add(suggestionId));
    try {
      await rejectSuggestionCommand({ environmentId, input: { suggestionId } });
      suggestionsQuery.refresh();
    } finally {
      setBusySuggestionIds((prev) => {
        const next = new Set(prev);
        next.delete(suggestionId);
        return next;
      });
    }
  };

  const handleSaveGuidedStep = async (
    nextStep: number,
    options?: { complete?: boolean; skip?: boolean },
  ) => {
    setSavingGuided(true);
    try {
      const nextState: MemoryGuidedProfileState = {
        completed: options?.complete ?? guidedState.completed,
        skipped: options?.skip ?? false,
        currentStep: Math.min(GUIDED_QUESTIONS.length - 1, Math.max(0, nextStep)),
        answers: guidedAnswers,
      };
      await saveGuidedProfileCommand({ environmentId, input: nextState });
      setGuidedStepOverride(nextState.currentStep);
      guidedQuery.refresh();
      if (nextState.completed) {
        profileQuery.refresh();
        setGuidedOpen(false);
      }
      if (options?.skip) {
        setGuidedOpen(false);
      }
    } finally {
      setSavingGuided(false);
    }
  };

  const handleSaveProfile = async () => {
    setSavingProfile(true);
    setProfileSavedNote(false);
    try {
      await updateProfileCommand({ environmentId, input: profileDraft });
      setProfileEdits({});
      profileQuery.refresh();
      setProfileSavedNote(true);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const payload = await exportAllCommand({ environmentId, input: {} });
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "deckcode-memory-export.json";
      anchor.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  const handleForgetEverything = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE") return;
    setForgetting(true);
    try {
      await forgetEverythingCommand({ environmentId, input: {} });
      setConfirmForgetOpen(false);
      setDeleteConfirmText("");
      setSearchQuery("");
      setProfileEdits({});
      factsQuery.refresh();
      profileQuery.refresh();
    } finally {
      setForgetting(false);
    }
  };

  const profileFields: ReadonlyArray<{
    readonly key: keyof MemoryProfile;
    readonly label: string;
    readonly placeholder: string;
  }> = [
    { key: "name", label: gt("Name"), placeholder: gt("Your name") },
    { key: "addressAs", label: gt("Address as"), placeholder: gt("Preferred form of address") },
    { key: "role", label: gt("Role"), placeholder: gt("What you do") },
    {
      key: "designTaste",
      label: gt("Design taste"),
      placeholder: gt("Typefaces, palette, density, do/don't"),
    },
    { key: "tone", label: gt("Tone"), placeholder: gt("Preferred writing & response tone") },
    { key: "stack", label: gt("Stack"), placeholder: gt("Primary languages, frameworks, tools") },
    { key: "goals", label: gt("Goals"), placeholder: gt("Current priorities and objectives") },
  ];

  return (
    <SettingsPageContainer>
      {suggestions.length > 0 ? (
        <SettingsSection title={gt("Suggested")}>
          <div className="divide-y divide-border/50">
            {suggestions.map((suggestion) => (
              <SuggestedFactRow
                key={suggestion.suggestionId}
                suggestion={suggestion}
                busy={busySuggestionIds.has(suggestion.suggestionId)}
                onAccept={handleAcceptSuggestion}
                onReject={handleRejectSuggestion}
              />
            ))}
          </div>
        </SettingsSection>
      ) : null}

      <SettingsSection
        title={gt("Guided profile")}
        headerAction={
          <Button size="xs" variant="outline" onClick={() => setGuidedOpen((open) => !open)}>
            {guidedOpen
              ? gt("Hide")
              : guidedState.completed
                ? gt("Review interview")
                : guidedState.currentStep > 0
                  ? gt("Resume ({step}/{total})", {
                      step: currentGuidedStep + 1,
                      total: GUIDED_QUESTIONS.length,
                    })
                  : gt("Start interview")}
          </Button>
        }
      >
        {guidedOpen ? (
          <div className="space-y-3 p-3 sm:p-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {gt("Question {current} of {total}", {
                  current: currentGuidedStep + 1,
                  total: GUIDED_QUESTIONS.length,
                })}
              </span>
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={savingGuided}
                onClick={() => void handleSaveGuidedStep(currentGuidedStep, { skip: true })}
              >
                <T>Skip for now</T>
              </Button>
            </div>
            <p className="text-sm font-medium text-foreground">{m(activeGuidedQuestion.prompt)}</p>
            <Input
              value={guidedAnswers[activeGuidedQuestion.key] ?? ""}
              placeholder={m(activeGuidedQuestion.placeholder)}
              disabled={savingGuided}
              onChange={(event) => {
                const value = event.target.value;
                setGuidedEdits((prev) => ({ ...prev, [activeGuidedQuestion.key]: value }));
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <Button
                size="xs"
                variant="outline"
                disabled={savingGuided || currentGuidedStep === 0}
                onClick={() => void handleSaveGuidedStep(currentGuidedStep - 1)}
              >
                <T>Back</T>
              </Button>
              {currentGuidedStep < GUIDED_QUESTIONS.length - 1 ? (
                <Button
                  size="xs"
                  variant="default"
                  disabled={savingGuided}
                  onClick={() => void handleSaveGuidedStep(currentGuidedStep + 1)}
                >
                  <T>Next</T>
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="default"
                  disabled={savingGuided}
                  onClick={() => void handleSaveGuidedStep(currentGuidedStep, { complete: true })}
                >
                  <T>Finish & Save</T>
                </Button>
              )}
            </div>
          </div>
        ) : (
          <p className="px-3 py-3 text-xs text-muted-foreground sm:px-4">
            {guidedState.completed ? (
              <T>Guided profile completed. You can revisit or update your answers anytime.</T>
            ) : (
              <T>
                Answer 10 short questions so the assistant knows your identity, design taste, tone,
                and rules. Skippable and resumable anytime.
              </T>
            )}
          </p>
        )}
      </SettingsSection>

      <SettingsSection
        title={gt("Profile")}
        headerAction={
          <div className="flex items-center gap-2">
            {profileSavedNote ? (
              <span className="text-xs text-muted-foreground">
                <T>Saved</T>
              </span>
            ) : null}
            <Button
              size="xs"
              variant="outline"
              disabled={savingProfile || profileQuery.isPending}
              onClick={() => void handleSaveProfile()}
            >
              <T>Save profile</T>
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 p-3 sm:grid-cols-2 sm:p-4">
          {profileFields.map((field) => (
            <label key={field.key} className="space-y-1">
              <span className="block text-xs font-medium text-muted-foreground">{field.label}</span>
              <Input
                value={profileDraft[field.key]}
                placeholder={field.placeholder}
                disabled={profileQuery.isPending || savingProfile}
                onChange={(event) => {
                  const value = event.target.value;
                  setProfileSavedNote(false);
                  setProfileEdits((prev) => ({ ...prev, [field.key]: value }));
                }}
              />
            </label>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title={gt("Learning")}>
        <SettingsRow
          title={gt("Remember across conversations")}
          description={gt("Master switch for saving and recalling memories.")}
          control={
            <Switch
              checked={enabled}
              disabled={toggling || settingsQuery.isPending}
              aria-label={gt("Remember across conversations")}
              onCheckedChange={(checked) => void handleUpdateSettings({ enabled: checked })}
            />
          }
        />
        <SettingsRow
          title={gt("Learn about me")}
          description={gt("Save personal preferences, taste, and rules.")}
          control={
            <Switch
              checked={learnAboutMe}
              disabled={!enabled || toggling || settingsQuery.isPending}
              aria-label={gt("Learn about me")}
              onCheckedChange={(checked) => void handleUpdateSettings({ learnAboutMe: checked })}
            />
          }
        />
        <SettingsRow
          title={gt("Learn project facts")}
          description={gt("Save conventions, decisions, and architecture notes per project.")}
          control={
            <Switch
              checked={learnProjectFacts}
              disabled={!enabled || toggling || settingsQuery.isPending}
              aria-label={gt("Learn project facts")}
              onCheckedChange={(checked) =>
                void handleUpdateSettings({ learnProjectFacts: checked })
              }
            />
          }
        />
        <SettingsRow
          title={gt("Ask before saving")}
          description={gt("Route inferred facts to Suggested for review before activating.")}
          control={
            <Switch
              checked={askBeforeSaving}
              disabled={!enabled || toggling || settingsQuery.isPending}
              aria-label={gt("Ask before saving")}
              onCheckedChange={(checked) => void handleUpdateSettings({ askBeforeSaving: checked })}
            />
          }
        />
        <div className="flex flex-wrap items-center gap-4 px-3 py-2.5 sm:px-4">
          {MEMORY_CATEGORY_ORDER.map((category) => (
            <label key={category} className="flex items-center gap-2 text-xs text-foreground">
              <Switch
                checked={categoryToggles[category]}
                disabled={!enabled || toggling || settingsQuery.isPending}
                aria-label={categoryTitle(category)}
                onCheckedChange={(checked) =>
                  void handleUpdateSettings({
                    categoryToggles: { ...categoryToggles, [category]: checked },
                  })
                }
              />
              <span>{categoryTitle(category)}</span>
            </label>
          ))}
        </div>
      </SettingsSection>

      <SettingsSection
        title={gt("Saved memories")}
        headerAction={
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={exporting}
              onClick={() => void handleExport()}
            >
              <DownloadIcon className="mr-1 size-3" aria-hidden="true" />
              <T>Export memory</T>
            </Button>
            {facts.length > 0 || Object.values(profileDraft).some((v) => v.trim().length > 0) ? (
              <Button
                size="xs"
                variant="ghost-destructive"
                disabled={forgetting}
                onClick={() => setConfirmForgetOpen(true)}
              >
                <T>Delete all memory</T>
              </Button>
            ) : null}
          </div>
        }
      >
        <div className="flex items-center gap-2 border-b border-border/50 px-3 py-2 sm:px-4">
          <SearchIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder={gt("Search memories…")}
            aria-label={gt("Search memories")}
            className="h-6 w-full min-w-0 bg-transparent text-sm text-foreground outline-none placeholder:text-placeholder [&::-webkit-search-cancel-button]:appearance-none"
          />
          {searchQuery.trim().length > 0 ? (
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt("Clear search")}
              onClick={() => setSearchQuery("")}
            >
              <XIcon />
            </Button>
          ) : null}
        </div>

        {factsQuery.isPending ? (
          <p className="px-3 py-4 text-sm text-muted-foreground sm:px-4">
            <T>Loading memories…</T>
          </p>
        ) : factsQuery.error ? (
          <p className="px-3 py-3 text-xs text-destructive sm:px-4">{factsQuery.error}</p>
        ) : facts.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted-foreground sm:px-4">
            <T>
              No saved memories yet. Stated preferences and project conventions will appear here.
            </T>
          </p>
        ) : categoryGroups.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted-foreground sm:px-4">
            <T>No matching memories.</T>
          </p>
        ) : (
          <div className="divide-y divide-border/50">
            {categoryGroups.map((group) => (
              <div key={group.category}>
                <div className="flex items-center justify-between border-b border-border/50 bg-muted/20 px-3 py-1.5 text-xs font-medium text-muted-foreground sm:px-4">
                  <span>{categoryTitle(group.category)}</span>
                  <span>{group.facts.length}</span>
                </div>
                <div className="divide-y divide-border/50">
                  {group.facts.map((fact) => (
                    <MemoryFactRow
                      key={fact.factId}
                      fact={fact}
                      busy={busyIds.has(fact.factId)}
                      onEdit={(factId, text) =>
                        withBusyFact(factId, async () => {
                          await updateFactCommand({ environmentId, input: { factId, text } });
                        })
                      }
                      onPin={(factId, pinned) =>
                        withBusyFact(factId, async () => {
                          await pinFactCommand({ environmentId, input: { factId, pinned } });
                        })
                      }
                      onRemove={(factId) =>
                        withBusyFact(factId, async () => {
                          await deleteFactCommand({ environmentId, input: { factId } });
                        })
                      }
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </SettingsSection>

      <AlertDialog
        open={confirmForgetOpen}
        onOpenChange={(open) => {
          setConfirmForgetOpen(open);
          if (!open) setDeleteConfirmText("");
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete all memory?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                This permanently deletes your profile, all saved memories, and memory history. Type
                DELETE to confirm.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="px-1 py-2">
            <Input
              value={deleteConfirmText}
              onChange={(event) => setDeleteConfirmText(event.target.value)}
              placeholder="DELETE"
              aria-label={gt("Type DELETE to confirm")}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={forgetting} />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={forgetting || deleteConfirmText.trim().toUpperCase() !== "DELETE"}
              onClick={() => void handleForgetEverything()}
            >
              <T>Delete all memory</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </SettingsPageContainer>
  );
}
