import type { EnvironmentId } from "@von/contracts";
import { msg, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BriefcaseIcon,
  Code2Icon,
  MessageSquareIcon,
  PenToolIcon,
  PlusIcon,
  ScaleIcon,
  TypeIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DEFAULT_SANS_FONT_STACK, resolveDefaultFamilyLabel } from "../../theme/appearanceFonts";
import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
import { useSmoothCaret } from "../../hooks/useSmoothCaret";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { supabaseAuthAtoms } from "../../state/supabaseAuth";
import { useAtomCommand } from "../../state/use-atom-command";
import { ClaudeAI, GeminiIcon, OpenAI } from "../common/Icons";
import { FontFamilyPicker } from "../settings/appearance/FontFamilyPicker";
import { ThemeLibrary } from "../settings/appearance/ThemeSettings";

const ONBOARDING_SURVEY_STORAGE_PREFIX = "deckcode:onboarding-survey:v1";

export interface OnboardingSurveyProfile {
  readonly useCase: string;
  readonly customUseCase?: string;
  readonly usedAiBefore: boolean;
  readonly aiTools: readonly string[];
  readonly otherAiTools?: string;
  readonly username: string;
  readonly completedAt: string;
}

function onboardingSurveyStorageKey(userId: string | null): string {
  return `${ONBOARDING_SURVEY_STORAGE_PREFIX}:${userId?.trim() || "default"}`;
}

export function readOnboardingSurveyProfile(userId: string | null): OnboardingSurveyProfile | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(onboardingSurveyStorageKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingSurveyProfile>;
    if (typeof parsed.completedAt !== "string" || typeof parsed.username !== "string") {
      return null;
    }
    return {
      useCase: typeof parsed.useCase === "string" ? parsed.useCase : "",
      ...(typeof parsed.customUseCase === "string" ? { customUseCase: parsed.customUseCase } : {}),
      usedAiBefore: Boolean(parsed.usedAiBefore),
      aiTools: Array.isArray(parsed.aiTools)
        ? parsed.aiTools.filter((item): item is string => typeof item === "string")
        : [],
      ...(typeof parsed.otherAiTools === "string" ? { otherAiTools: parsed.otherAiTools } : {}),
      username: parsed.username,
      completedAt: parsed.completedAt,
    };
  } catch {
    return null;
  }
}

export function saveOnboardingSurveyProfile(
  userId: string | null,
  profile: OnboardingSurveyProfile,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(onboardingSurveyStorageKey(userId), JSON.stringify(profile));
  } catch {
    // Ignore storage quota / privacy mode errors so onboarding still completes.
  }
}

type SurveyStep = "username" | "use-case" | "ai-tools" | "appearance";
const STEPS: readonly SurveyStep[] = ["username", "use-case", "ai-tools", "appearance"];

const USE_CASE_OPTIONS = [
  { id: "software-development", label: msg("Development"), Icon: Code2Icon },
  { id: "design", label: msg("Design"), Icon: PenToolIcon },
  { id: "law", label: msg("Law"), Icon: ScaleIcon },
  { id: "office", label: msg("Office"), Icon: BriefcaseIcon },
  { id: "chatting", label: msg("Chatting"), Icon: MessageSquareIcon },
  { id: "custom", label: msg("Other"), Icon: PlusIcon },
] as const;

const AI_TOOL_OPTIONS = [
  { id: "chatgpt", label: msg("ChatGPT"), Icon: OpenAI, isBrand: true },
  { id: "claude", label: msg("Claude"), Icon: ClaudeAI, isBrand: true },
  { id: "gemini", label: msg("Gemini"), Icon: GeminiIcon, isBrand: true },
  { id: "others", label: msg("Other"), Icon: PlusIcon, isBrand: false },
] as const;

function SmoothTypedHeading({
  text,
  fast,
  onBodyReveal,
}: {
  readonly text: string;
  readonly fast: boolean;
  readonly onBodyReveal: () => void;
}) {
  const lineRef = useRef<HTMLSpanElement | null>(null);
  const caretRef = useRef<HTMLSpanElement | null>(null);
  const revealRef = useRef(onBodyReveal);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- keeps the reveal callback ref current for the active typing sweep without restarting it.
  useEffect(() => {
    revealRef.current = onBodyReveal;
  }, [onBodyReveal]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- runs a single-pass rAF feathered mask sweep locked to the gliding cursor with zero DOM reflow.
  useEffect(() => {
    const line = lineRef.current;
    const caret = caretRef.current;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!line || !caret || reduced) {
      line?.classList.remove("is-typing");
      caret?.classList.remove("active");
      revealRef.current();
      return;
    }

    let rafId: number | null = null;
    let caretTimer: number | null = null;
    const duration = fast
      ? Math.max(320, Math.min(500, text.length * 16))
      : Math.max(520, Math.min(860, text.length * 28));
    const startDelay = fast ? 30 : 90;

    line.classList.add("is-typing");
    line.style.setProperty("--feather", "7%");
    line.style.setProperty("--reveal", "-7%");
    caret.style.transform = "translate3d(0px, -50%, 0)";
    caret.classList.add("active");

    const revealTimer = window.setTimeout(
      () => {
        revealRef.current();
      },
      fast ? 140 : 320,
    );

    const ease = (t: number) => {
      const s = 0.5 - 0.5 * Math.cos(Math.PI * t);
      const q = 1 - Math.pow(1 - t, 2.2);
      return s * 0.55 + q * 0.45;
    };

    const startTimer = window.setTimeout(() => {
      const start = performance.now();
      const tick = (now: number) => {
        const raw = Math.min(1, (now - start) / duration);
        const p = ease(raw);
        const w = line.offsetWidth;
        const pct = p * 107 - 7;
        line.style.setProperty("--reveal", `${pct.toFixed(2)}%`);
        caret.style.transform = `translate3d(${(p * w).toFixed(2)}px, -50%, 0)`;

        if (raw < 1) {
          rafId = requestAnimationFrame(tick);
        } else {
          rafId = null;
          line.classList.remove("is-typing");
          line.style.setProperty("--reveal", "100%");
          line.style.setProperty("--feather", "0%");
          revealRef.current();
          caretTimer = window.setTimeout(() => {
            caret.classList.remove("active");
          }, 220);
        }
      };
      rafId = requestAnimationFrame(tick);
    }, startDelay);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      window.clearTimeout(revealTimer);
      window.clearTimeout(startTimer);
      if (caretTimer !== null) window.clearTimeout(caretTimer);
    };
  }, [text, fast]);

  return (
    <h1 className="von-ob-question" aria-label={text}>
      <span ref={lineRef} className="von-ob-type-line" aria-hidden="true">
        {text}
        <span ref={caretRef} className="von-ob-type-caret" />
      </span>
    </h1>
  );
}

function CenteredUnderlineInput({
  id,
  value,
  placeholder,
  autoFocus,
  autoComplete,
  compact = false,
  onChange,
}: {
  readonly id: string;
  readonly value: string;
  readonly placeholder: string;
  readonly autoFocus?: boolean;
  readonly autoComplete?: string;
  readonly compact?: boolean;
  readonly onChange: (next: string) => void;
}) {
  const { inputRef, caretRef } = useSmoothCaret([value]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- focuses the centered input smoothly once the step settles.
  useEffect(() => {
    if (!autoFocus) return;
    const timer = window.setTimeout(() => {
      const el = inputRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        try {
          el.setSelectionRange(len, len);
        } catch {
          // ignore
        }
      }
    }, 160);
    return () => window.clearTimeout(timer);
  }, [autoFocus, inputRef]);

  return (
    <div className={cn("von-ob-field", compact && "compact")}>
      <div className={cn("von-ob-input-wrap", compact && "compact")}>
        <input
          ref={inputRef}
          id={id}
          type="text"
          autoComplete={autoComplete}
          spellCheck={false}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn("von-ob-input has-smooth-caret", compact && "compact")}
        />
        <span ref={caretRef} className="von-smooth-caret" aria-hidden="true" />
      </div>
    </div>
  );
}

export function OnboardingSurvey({
  environmentId,
  userId,
  initialDisplayName,
  onComplete,
}: {
  readonly environmentId: EnvironmentId;
  readonly userId: string | null;
  readonly initialDisplayName: string | null;
  readonly onComplete: (profile: OnboardingSurveyProfile) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const saveOnboarding = useAtomCommand(supabaseAuthAtoms.saveOnboarding, {
    label: "supabase save onboarding",
    reportFailure: false,
  });
  const { appearanceMode, resolvedTheme, setAppearanceMode } = useTheme();
  const fontFamilySans = useClientSettings((settings) => settings.fontFamilySans);
  const defaultSansFamily =
    resolveDefaultFamilyLabel(DEFAULT_SANS_FONT_STACK) ?? gt("System default");

  const [step, setStep] = useState<SurveyStep>("username");
  const [navDir, setNavDir] = useState<"fwd" | "back">("fwd");
  const [leaving, setLeaving] = useState(false);
  const [bodyVisible, setBodyVisible] = useState(false);
  const [launching, setLaunching] = useState(false);

  const [username, setUsername] = useState(() => initialDisplayName?.trim() ?? "");
  const [useCase, setUseCase] = useState("");
  const [customUseCase, setCustomUseCase] = useState("");
  const [usedAiBefore, setUsedAiBefore] = useState<boolean | null>(null);
  const [aiTools, setAiTools] = useState<string[]>([]);
  const [otherAiTools, setOtherAiTools] = useState("");

  const transitionTimerRef = useRef<number | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const clearTimers = () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- cancels pending step transition timers on unmount.
  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
    };
  }, []);

  const transitionTo = (nextStep: SurveyStep) => {
    if (leaving || launching || nextStep === step) return;
    clearTimers();
    const dir = STEPS.indexOf(nextStep) < STEPS.indexOf(step) ? "back" : "fwd";
    setNavDir(dir);
    setLeaving(true);
    transitionTimerRef.current = window.setTimeout(() => {
      setBodyVisible(false);
      setStep(nextStep);
      setLeaving(false);
    }, 200);
  };

  const canAdvanceName = username.trim().length > 0;
  const canAdvanceUseCase = Boolean(useCase && (useCase !== "custom" || customUseCase.trim()));
  const canAdvanceAi = usedAiBefore === false || (usedAiBefore === true && aiTools.length > 0);

  const handleUseCaseSelect = (optionId: string) => {
    clearTimers();
    setUseCase(optionId);
    if (optionId !== "custom") {
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        transitionTo("ai-tools");
      }, 300);
    }
  };

  const handleAiExperienceSelect = (usedBefore: boolean) => {
    clearTimers();
    setUsedAiBefore(usedBefore);
    if (!usedBefore) {
      setAiTools([]);
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        transitionTo("appearance");
      }, 300);
    }
  };

  const toggleAiTool = (toolId: string) => {
    setAiTools((current) =>
      current.includes(toolId) ? current.filter((item) => item !== toolId) : [...current, toolId],
    );
  };

  const handleBack = () => {
    if (step === "use-case") transitionTo("username");
    else if (step === "ai-tools") transitionTo("use-case");
    else if (step === "appearance") transitionTo("ai-tools");
  };

  const handleLaunch = async () => {
    const trimmedName = username.trim();
    if (!trimmedName || launching) return;

    const customUseCaseValue = useCase === "custom" ? customUseCase.trim() || undefined : undefined;
    const otherAiToolsValue =
      aiTools.includes("others") && otherAiTools.trim() ? otherAiTools.trim() : undefined;

    const profile: OnboardingSurveyProfile = {
      useCase: useCase === "custom" ? (customUseCaseValue ?? "custom") : useCase,
      ...(customUseCaseValue ? { customUseCase: customUseCaseValue } : {}),
      usedAiBefore: Boolean(usedAiBefore),
      aiTools,
      ...(otherAiToolsValue ? { otherAiTools: otherAiToolsValue } : {}),
      username: trimmedName,
      completedAt: new Date().toISOString(),
    };

    setLaunching(true);
    saveOnboardingSurveyProfile(userId, profile);
    try {
      await saveOnboarding({
        environmentId,
        input: {
          useCase: profile.useCase,
          ...(customUseCaseValue ? { customUseCase: customUseCaseValue } : {}),
          usedAiBefore: profile.usedAiBefore,
          aiTools: [...profile.aiTools],
          ...(otherAiToolsValue ? { otherAiTools: otherAiToolsValue } : {}),
          username: trimmedName,
          theme: appearanceMode,
          font: fontFamilySans.trim() || defaultSansFamily,
        },
      });
    } catch {
      // Best-effort sync; local profile is saved so the user can still enter the app.
    }

    transitionTimerRef.current = window.setTimeout(() => {
      onComplete(profile);
    }, 240);
  };

  const advanceCurrent = () => {
    if (step === "username" && canAdvanceName) transitionTo("use-case");
    else if (step === "use-case" && canAdvanceUseCase) transitionTo("ai-tools");
    else if (step === "ai-tools" && canAdvanceAi) transitionTo("appearance");
    else if (step === "appearance") void handleLaunch();
  };

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- handles Enter/Escape step navigation while respecting open popovers and buttons.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const active = document.activeElement;
      if (event.key === "Enter" && !event.shiftKey) {
        if (active?.tagName === "BUTTON") return;
        if (active?.closest("[role='listbox'], [role='dialog']")) return;
        event.preventDefault();
        advanceCurrent();
      } else if (event.key === "Escape") {
        if (document.querySelector("[role='listbox']")) return;
        if (step !== "username") {
          event.preventDefault();
          handleBack();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const activeIndex = STEPS.indexOf(step) + 1;
  const questionText =
    step === "username"
      ? gt("What should we call you?")
      : step === "use-case"
        ? gt("What will you use Von for?")
        : step === "ai-tools"
          ? gt("Have you used AI tools before?")
          : gt("Make Von yours");

  return (
    <section className={cn("von-onboard-stage", launching && "is-leaving")}>
      <div className="von-onboard-scrim" aria-hidden="true" />

      {step !== "username" ? (
        <button
          type="button"
          className="von-ob-back"
          aria-label={gt("Go back")}
          onClick={handleBack}
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          <span>{gt("Back")}</span>
        </button>
      ) : null}

      <div className="von-ob-topbar" aria-hidden="true">
        <div className="von-ob-progress">
          {STEPS.map((s, idx) => (
            <span
              key={s}
              className={cn(idx + 1 < activeIndex && "done", idx + 1 === activeIndex && "active")}
            />
          ))}
        </div>
      </div>

      <div
        key={step}
        className={cn(
          "von-ob-content",
          leaving ? "leaving" : navDir === "back" ? "entering-back" : "entering",
        )}
      >
        <div className="von-ob-eyebrow">{`${activeIndex} / ${STEPS.length}`}</div>
        <SmoothTypedHeading
          text={questionText}
          fast={navDir === "back"}
          onBodyReveal={() => setBodyVisible(true)}
        />

        <div className={cn("von-ob-body-reveal", bodyVisible && "in")}>
          {step === "username" ? (
            <>
              <CenteredUnderlineInput
                id="von-ob-username"
                value={username}
                autoComplete="name"
                autoFocus
                placeholder={gt("Type your name")}
                onChange={setUsername}
              />
              <div className="von-ob-actions">
                <button
                  type="button"
                  className="von-ob-btn"
                  disabled={!canAdvanceName}
                  onClick={advanceCurrent}
                >
                  <span>{gt("Continue")}</span>
                  <ArrowRightIcon className="size-4" aria-hidden />
                </button>
                <span className={cn("von-ob-keyhint", canAdvanceName && "visible")}>
                  {gt("Press")} <kbd>Enter</kbd>
                </span>
              </div>
            </>
          ) : null}

          {step === "use-case" ? (
            <>
              <div className="von-ob-grid-3x2">
                {USE_CASE_OPTIONS.map((option) => {
                  const selected = useCase === option.id;
                  const Icon = option.Icon;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      className={cn("von-ob-tile", selected && "selected")}
                      onClick={() => handleUseCaseSelect(option.id)}
                    >
                      <Icon aria-hidden />
                      <span>{m(option.label)}</span>
                    </button>
                  );
                })}
              </div>

              <div className={cn("von-ob-collapse", useCase === "custom" && "open")}>
                <div className="von-ob-collapse-inner">
                  {useCase === "custom" ? (
                    <CenteredUnderlineInput
                      id="von-ob-custom-uc"
                      compact
                      autoFocus
                      value={customUseCase}
                      placeholder={gt("Tell us in a few words")}
                      onChange={setCustomUseCase}
                    />
                  ) : null}
                </div>
              </div>

              <div className="von-ob-actions">
                <button
                  type="button"
                  className="von-ob-btn"
                  disabled={!canAdvanceUseCase}
                  onClick={advanceCurrent}
                >
                  <span>{gt("Continue")}</span>
                  <ArrowRightIcon className="size-4" aria-hidden />
                </button>
                <span className={cn("von-ob-keyhint", canAdvanceUseCase && "visible")}>
                  {gt("Press")} <kbd>Enter</kbd>
                </span>
              </div>
            </>
          ) : null}

          {step === "ai-tools" ? (
            <>
              <div
                className={cn(
                  "von-ob-yn",
                  usedAiBefore === true && "has-yes",
                  usedAiBefore === false && "has-no",
                )}
                role="radiogroup"
                aria-label={gt("Have you used AI tools before?")}
              >
                <span className="von-ob-yn-thumb" aria-hidden="true" />
                <button
                  type="button"
                  role="radio"
                  aria-checked={usedAiBefore === true}
                  className={cn("von-ob-yn-btn", usedAiBefore === true && "selected")}
                  onClick={() => handleAiExperienceSelect(true)}
                >
                  {gt("Yes")}
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={usedAiBefore === false}
                  className={cn("von-ob-yn-btn", usedAiBefore === false && "selected")}
                  onClick={() => handleAiExperienceSelect(false)}
                >
                  {gt("No")}
                </button>
              </div>

              <div className={cn("von-ob-collapse", usedAiBefore === true && "open")}>
                <div className="von-ob-collapse-inner">
                  <div className="von-ob-divider-label">{gt("Which ones?")}</div>
                  <div className="von-ob-grid-4">
                    {AI_TOOL_OPTIONS.map((option) => {
                      const selected = aiTools.includes(option.id);
                      const Icon = option.Icon;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          aria-pressed={selected}
                          className={cn("von-ob-tile", selected && "selected")}
                          onClick={() => toggleAiTool(option.id)}
                        >
                          <Icon className={option.isBrand ? "brand-logo" : undefined} aria-hidden />
                          <span>{m(option.label)}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className={cn("von-ob-collapse", aiTools.includes("others") && "open")}>
                    <div className="von-ob-collapse-inner">
                      {aiTools.includes("others") ? (
                        <CenteredUnderlineInput
                          id="von-ob-other-tools"
                          compact
                          autoFocus
                          value={otherAiTools}
                          placeholder={gt("Other tools")}
                          onChange={setOtherAiTools}
                        />
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              <div className="von-ob-actions">
                <button
                  type="button"
                  className="von-ob-btn"
                  disabled={!canAdvanceAi}
                  onClick={advanceCurrent}
                >
                  <span>{gt("Continue")}</span>
                  <ArrowRightIcon className="size-4" aria-hidden />
                </button>
                <span className={cn("von-ob-keyhint", canAdvanceAi && "visible")}>
                  {gt("Press")} <kbd>Enter</kbd>
                </span>
              </div>
            </>
          ) : null}

          {step === "appearance" ? (
            <>
              <div className="von-ob-prefs">
                <div className="flex w-full flex-col items-start gap-2.5">
                  <div className="inline-flex items-center gap-1.5 pl-0.5 text-xs font-medium text-muted-foreground">
                    <span>{gt("Theme")}</span>
                  </div>
                  <ThemeLibrary
                    appearanceMode={appearanceMode}
                    resolvedTheme={resolvedTheme}
                    setAppearanceMode={setAppearanceMode}
                    variant="onboarding"
                  />
                </div>

                <div className="von-fp-bar">
                  <div className="inline-flex shrink-0 items-center gap-2 text-xs font-medium text-foreground">
                    <TypeIcon className="size-3.5 text-muted-foreground" aria-hidden />
                    <span>{gt("Interface font")}</span>
                  </div>
                  <span className="hidden min-w-0 flex-1 truncate pr-1 text-right text-xs text-muted-foreground/75 sm:block">
                    {gt("Build with clarity")}
                  </span>
                  <FontFamilyPicker
                    ariaLabel={gt("Interface font family")}
                    defaultFamily={defaultSansFamily}
                    selectedFamily={fontFamilySans.trim()}
                    onSelect={(nextFamily) => {
                      void persistClientSettingsPatch({ fontFamilySans: nextFamily });
                    }}
                  />
                </div>
              </div>

              <div className="von-ob-actions mt-7">
                <button
                  type="button"
                  className="von-ob-btn"
                  disabled={!canAdvanceName || launching}
                  onClick={() => void handleLaunch()}
                >
                  <span>{gt("Launch Von")}</span>
                  <ArrowRightIcon className="size-4" aria-hidden />
                </button>
                <span className="von-ob-keyhint visible">
                  {gt("Press")} <kbd>Enter</kbd>
                </span>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </section>
  );
}
