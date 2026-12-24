/* oxlint-disable shadcn/no-raw-colors -- official Google and Gemini brand colors */
import type { EnvironmentId } from "@deckcode/contracts";
import { msg, useGT, useMessages } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  BriefcaseIcon,
  CheckCircle2Icon,
  CheckIcon,
  Code2Icon,
  EyeOffIcon,
  LayoutGridIcon,
  MessageSquareIcon,
  PaletteIcon,
  PencilIcon,
  ScaleIcon,
  SunMoonIcon,
  TypeIcon,
  UserIcon,
  XCircleIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DEFAULT_SANS_FONT_STACK, resolveDefaultFamilyLabel } from "../../theme/appearanceFonts";
import { persistClientSettingsPatch, useClientSettings } from "../../hooks/useSettings";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { supabaseAuthAtoms } from "../../state/supabaseAuth";
import { useAtomCommand } from "../../state/use-atom-command";
import { SideRingsBackground } from "../auth/SupabaseAuthGate";
import { ClaudeAI, OpenAI } from "../common/Icons";
import { FontFamilyPicker } from "../settings/appearance/FontFamilyPicker";
import { ThemeLibrary } from "../settings/appearance/ThemeSettings";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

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

type SurveyStep = "use-case" | "ai-experience" | "ai-tools" | "username" | "appearance";

const USE_CASE_OPTIONS = [
  { id: "software-development", label: msg("Software development"), Icon: Code2Icon },
  { id: "design", label: msg("Design"), Icon: PaletteIcon },
  { id: "law", label: msg("Law"), Icon: ScaleIcon },
  { id: "office", label: msg("Office"), Icon: BriefcaseIcon },
  { id: "chatting", label: msg("Chatting"), Icon: MessageSquareIcon },
  { id: "prefer-not-to-say", label: msg("Prefer not to say"), Icon: EyeOffIcon },
  { id: "custom", label: msg("Write my own"), Icon: PencilIcon },
] as const;

function GeminiMark({ className = "size-4 shrink-0" }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24" fill="none">
      <defs>
        <radialGradient id="gemini-grad-tl" cx="0%" cy="0%" r="90%">
          <stop offset="0%" stopColor="#EA4335" />
          <stop offset="65%" stopColor="#EA4335" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="gemini-grad-bl" cx="0%" cy="100%" r="90%">
          <stop offset="0%" stopColor="#FBBC05" />
          <stop offset="65%" stopColor="#FBBC05" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="gemini-grad-br" cx="100%" cy="100%" r="90%">
          <stop offset="0%" stopColor="#34A853" />
          <stop offset="65%" stopColor="#34A853" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id="gemini-grad-base"
          x1="2"
          y1="2"
          x2="22"
          y2="22"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#4285F4" />
          <stop offset="50%" stopColor="#4285F4" />
          <stop offset="100%" stopColor="#34A853" />
        </linearGradient>
        <clipPath id="gemini-star-clip">
          <path d="M12 0C12 6.6274 6.6274 12 0 12C6.6274 12 12 17.3726 12 24C12 17.3726 17.3726 12 24 12C17.3726 12 12 6.6274 12 0Z" />
        </clipPath>
      </defs>
      <g clipPath="url(#gemini-star-clip)">
        <rect x="0" y="0" width="24" height="24" fill="url(#gemini-grad-base)" />
        <rect x="0" y="0" width="24" height="24" fill="url(#gemini-grad-tl)" />
        <rect x="0" y="0" width="24" height="24" fill="url(#gemini-grad-bl)" />
        <rect x="0" y="0" width="24" height="24" fill="url(#gemini-grad-br)" />
      </g>
    </svg>
  );
}

const AI_TOOL_OPTIONS = [
  { id: "chatgpt", label: msg("ChatGPT"), Icon: OpenAI },
  { id: "claude", label: msg("Claude"), Icon: ClaudeAI },
  { id: "gemini", label: msg("Gemini"), Icon: GeminiMark },
  { id: "others", label: msg("Others"), Icon: LayoutGridIcon },
] as const;

function TypedQuestion({ text, onDone }: { readonly text: string; readonly onDone: () => void }) {
  const [visibleCount, setVisibleCount] = useState(0);
  const doneRef = useRef(onDone);
  const characters = Array.from(text);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- mirrors the latest completion callback into a ref so the typing timer always calls the current one.
  useEffect(() => {
    doneRef.current = onDone;
  }, [onDone]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- drives a typing interval from the question text and clears it on unmount.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- restarts the typing animation whenever the question text changes.
    setVisibleCount(0);
    const chars = Array.from(text);
    let current = 0;
    let finished = false;
    const interval = window.setInterval(() => {
      current += 1;
      if (current >= chars.length) {
        setVisibleCount(chars.length);
        window.clearInterval(interval);
        if (!finished) {
          finished = true;
          doneRef.current();
        }
        return;
      }
      setVisibleCount(current);
    }, 16);

    return () => {
      window.clearInterval(interval);
    };
  }, [text]);

  return (
    <h1 className="min-h-[2.25rem] text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
      {characters.slice(0, visibleCount).map((char, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- reveals a growing prefix of the same question text, so positions are stable.
        <span key={`${text}-${index}`} className="onboarding-char-fade">
          {char}
        </span>
      ))}
    </h1>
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

  const [step, setStep] = useState<SurveyStep>("use-case");
  const [sweepingOut, setSweepingOut] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [answersVisible, setAnswersVisible] = useState(false);

  const [useCase, setUseCase] = useState<string>("");
  const [customUseCase, setCustomUseCase] = useState("");
  const [usedAiBefore, setUsedAiBefore] = useState<boolean | null>(null);
  const [aiTools, setAiTools] = useState<string[]>([]);
  const [otherAiTools, setOtherAiTools] = useState("");
  const [username, setUsername] = useState(() => initialDisplayName?.trim() ?? "");

  const transitionTimerRef = useRef<number | null>(null);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- clears the step sweep timer on unmount so it cannot fire after the survey closes.
  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  const sweepToStep = (nextStep: SurveyStep) => {
    if (sweepingOut || launching) return;
    setSweepingOut(true);
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
    }
    transitionTimerRef.current = window.setTimeout(() => {
      setAnswersVisible(false);
      setStep(nextStep);
      setSweepingOut(false);
    }, 200);
  };

  const handleUseCaseSelect = (optionId: string) => {
    setUseCase(optionId);
    if (optionId !== "custom") {
      sweepToStep("ai-experience");
    }
  };

  const handleAiExperienceSelect = (usedBefore: boolean) => {
    setUsedAiBefore(usedBefore);
    if (usedBefore) {
      sweepToStep("ai-tools");
    } else {
      setAiTools([]);
      sweepToStep("username");
    }
  };

  const toggleAiTool = (toolId: string) => {
    setAiTools((current) =>
      current.includes(toolId) ? current.filter((item) => item !== toolId) : [...current, toolId],
    );
  };

  const handleBack = () => {
    if (step === "ai-experience") {
      sweepToStep("use-case");
    } else if (step === "ai-tools") {
      sweepToStep("ai-experience");
    } else if (step === "username") {
      sweepToStep(usedAiBefore ? "ai-tools" : "ai-experience");
    } else if (step === "appearance") {
      sweepToStep("username");
    }
  };

  const handleLaunch = async (event: React.FormEvent) => {
    event.preventDefault();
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

  const stepOrder: readonly SurveyStep[] =
    usedAiBefore === false
      ? ["use-case", "ai-experience", "username", "appearance"]
      : ["use-case", "ai-experience", "ai-tools", "username", "appearance"];
  const activeStepIndex = Math.max(0, stepOrder.indexOf(step));

  const questionText =
    step === "use-case"
      ? gt("What will you use Von for?")
      : step === "ai-experience"
        ? gt("Have you used any AI tools before?")
        : step === "ai-tools"
          ? gt("Which ones have you used?")
          : step === "username"
            ? gt("What should we call you?")
            : gt("Make Von yours");

  return (
    <div
      className={cn(
        "relative flex min-h-screen w-full items-center justify-center overflow-x-hidden overflow-y-auto bg-background px-6 py-10 [scrollbar-gutter:stable] transition-opacity duration-300",
        launching ? "opacity-0" : "opacity-100",
      )}
    >
      <SideRingsBackground />
      <div className="relative z-10 min-h-[380px] w-full max-w-3xl">
        {/* Progress bar */}
        <div className="mb-7 flex items-center justify-between gap-4">
          <div className="flex flex-1 items-center gap-1.5" aria-label={gt("Onboarding progress")}>
            {(["use-case", "ai-experience", "ai-tools", "username", "appearance"] as const).map(
              (stepKey) => {
                const isCollapsed = stepKey === "ai-tools" && usedAiBefore === false;
                const visibleIndex = stepOrder.indexOf(stepKey);
                const isActive =
                  !isCollapsed && visibleIndex !== -1 && visibleIndex <= activeStepIndex;
                return (
                  <div
                    key={stepKey}
                    className={cn(
                      "h-1 rounded-full transition-all duration-300 ease-out",
                      isCollapsed ? "-ml-1.5 flex-[0_0_0px] opacity-0" : "flex-1 opacity-100",
                      isActive ? "bg-foreground" : "bg-border/70",
                    )}
                  />
                );
              },
            )}
          </div>
          {step !== "use-case" ? (
            <button
              type="button"
              onClick={handleBack}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeftIcon className="size-3.5" />
              {gt("Back")}
            </button>
          ) : null}
        </div>

        <div
          key={step}
          className={cn(sweepingOut ? "onboarding-sweep-out" : "onboarding-sweep-in")}
        >
          <TypedQuestion text={questionText} onDone={() => setAnswersVisible(true)} />

          <div
            className={cn(
              "mt-6 transition-opacity duration-200",
              answersVisible ? "opacity-100" : "pointer-events-none opacity-0",
            )}
          >
            {step === "use-case" ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {USE_CASE_OPTIONS.map((option, index) => {
                    const selected = useCase === option.id;
                    const Icon = option.Icon;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        style={answersVisible ? { animationDelay: `${index * 30}ms` } : undefined}
                        onClick={() => handleUseCaseSelect(option.id)}
                        className={cn(
                          "flex h-11 w-full items-center justify-between rounded-xl border px-3.5 text-left text-sm font-medium transition-colors",
                          option.id === "custom" ? "sm:col-span-2" : "",
                          answersVisible ? "onboarding-answer-fade" : "opacity-0",
                          selected
                            ? "border-foreground bg-accent/50 text-foreground"
                            : "border-border/70 bg-card/50 text-foreground/90 hover:border-border hover:bg-accent/30",
                        )}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <span>{m(option.label)}</span>
                        </span>
                        <CheckIcon
                          className={cn(
                            "size-4 shrink-0 transition-opacity",
                            selected ? "opacity-100" : "opacity-0",
                          )}
                        />
                      </button>
                    );
                  })}
                </div>

                {useCase === "custom" ? (
                  <form
                    className="onboarding-answer-fade flex items-center gap-2 pt-1"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (customUseCase.trim()) {
                        sweepToStep("ai-experience");
                      }
                    }}
                  >
                    <Input
                      autoFocus
                      placeholder={gt("Tell us what you'll use Von for...")}
                      value={customUseCase}
                      onChange={(e) => setCustomUseCase(e.target.value)}
                    />
                    <Button type="submit" disabled={!customUseCase.trim()}>
                      {gt("Continue")}
                      <ArrowRightIcon className="size-4" />
                    </Button>
                  </form>
                ) : null}
              </div>
            ) : null}

            {step === "ai-experience" ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {[
                  { value: true, label: gt("Yes"), Icon: CheckCircle2Icon },
                  { value: false, label: gt("No"), Icon: XCircleIcon },
                ].map((option, index) => {
                  const selected = usedAiBefore === option.value;
                  const Icon = option.Icon;
                  return (
                    <button
                      key={String(option.value)}
                      type="button"
                      style={answersVisible ? { animationDelay: `${index * 45}ms` } : undefined}
                      onClick={() => handleAiExperienceSelect(option.value)}
                      className={cn(
                        "flex h-11 w-full items-center justify-between rounded-xl border px-3.5 text-left text-sm font-medium transition-colors",
                        answersVisible ? "onboarding-answer-fade" : "opacity-0",
                        selected
                          ? "border-foreground bg-accent/50 text-foreground"
                          : "border-border/70 bg-card/50 text-foreground/90 hover:border-border hover:bg-accent/30",
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="size-4 shrink-0 text-muted-foreground" />
                        <span>{option.label}</span>
                      </span>
                      <CheckIcon
                        className={cn(
                          "size-4 shrink-0 transition-opacity",
                          selected ? "opacity-100" : "opacity-0",
                        )}
                      />
                    </button>
                  );
                })}
              </div>
            ) : null}

            {step === "ai-tools" ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {AI_TOOL_OPTIONS.map((option, index) => {
                    const selected = aiTools.includes(option.id);
                    const Icon = option.Icon;
                    return (
                      <button
                        key={option.id}
                        type="button"
                        style={answersVisible ? { animationDelay: `${index * 35}ms` } : undefined}
                        onClick={() => toggleAiTool(option.id)}
                        aria-pressed={selected}
                        className={cn(
                          "flex h-11 w-full items-center justify-between rounded-xl border px-3.5 text-left text-sm font-medium transition-colors",
                          answersVisible ? "onboarding-answer-fade" : "opacity-0",
                          selected
                            ? "border-foreground bg-accent/50 text-foreground"
                            : "border-border/70 bg-card/50 text-foreground/90 hover:border-border hover:bg-accent/30",
                        )}
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="size-4 shrink-0 text-muted-foreground" />
                          <span>{m(option.label)}</span>
                        </span>
                        <span
                          className={cn(
                            "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
                            selected
                              ? "border-foreground bg-foreground text-background"
                              : "border-border/80",
                          )}
                        >
                          {selected ? <CheckIcon className="size-3" /> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {aiTools.includes("others") ? (
                  <div className="onboarding-answer-fade">
                    <Input
                      placeholder={gt("Which other AI tools? (optional)")}
                      value={otherAiTools}
                      onChange={(e) => setOtherAiTools(e.target.value)}
                    />
                  </div>
                ) : null}

                <div
                  className={cn(
                    "flex justify-end pt-1",
                    answersVisible ? "onboarding-answer-fade" : "opacity-0",
                  )}
                  style={answersVisible ? { animationDelay: "140ms" } : undefined}
                >
                  <Button
                    type="button"
                    disabled={aiTools.length === 0}
                    onClick={() => sweepToStep("username")}
                  >
                    {gt("Continue")}
                    <ArrowRightIcon className="size-4" />
                  </Button>
                </div>
              </div>
            ) : null}

            {step === "username" ? (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (username.trim()) {
                    sweepToStep("appearance");
                  }
                }}
              >
                <div
                  className={answersVisible ? "onboarding-answer-fade" : "opacity-0"}
                  style={answersVisible ? { animationDelay: "30ms" } : undefined}
                >
                  <label
                    htmlFor="onboarding-username"
                    className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
                  >
                    <UserIcon className="size-3.5" />
                    <span>{gt("Username")}</span>
                  </label>
                  <Input
                    id="onboarding-username"
                    autoFocus
                    required
                    placeholder={gt("Enter your name")}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>

                <div
                  className={cn(
                    "flex justify-end pt-1",
                    answersVisible ? "onboarding-answer-fade" : "opacity-0",
                  )}
                  style={answersVisible ? { animationDelay: "90ms" } : undefined}
                >
                  <Button type="submit" disabled={!username.trim()}>
                    {gt("Continue")}
                    <ArrowRightIcon className="size-4" />
                  </Button>
                </div>
              </form>
            ) : null}

            {step === "appearance" ? (
              <form className="space-y-5" onSubmit={(e) => void handleLaunch(e)}>
                <div
                  className={answersVisible ? "onboarding-answer-fade" : "opacity-0"}
                  style={answersVisible ? { animationDelay: "30ms" } : undefined}
                >
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <SunMoonIcon className="size-3.5" />
                    <span>{gt("Theme")}</span>
                  </p>
                  <ThemeLibrary
                    appearanceMode={appearanceMode}
                    resolvedTheme={resolvedTheme}
                    setAppearanceMode={setAppearanceMode}
                  />
                </div>

                <div
                  className={answersVisible ? "onboarding-answer-fade" : "opacity-0"}
                  style={answersVisible ? { animationDelay: "90ms" } : undefined}
                >
                  <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                    <TypeIcon className="size-3.5" />
                    <span>{gt("Font")}</span>
                  </p>
                  <FontFamilyPicker
                    ariaLabel={gt("Interface font family")}
                    defaultFamily={defaultSansFamily}
                    selectedFamily={fontFamilySans.trim()}
                    onSelect={(nextFamily) => {
                      void persistClientSettingsPatch({ fontFamilySans: nextFamily });
                    }}
                  />
                </div>

                <div
                  className={cn("pt-1", answersVisible ? "onboarding-answer-fade" : "opacity-0")}
                  style={answersVisible ? { animationDelay: "150ms" } : undefined}
                >
                  <Button type="submit" className="w-full" disabled={!username.trim() || launching}>
                    {gt("Launch Von")}
                    <ArrowRightIcon className="size-4" />
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
