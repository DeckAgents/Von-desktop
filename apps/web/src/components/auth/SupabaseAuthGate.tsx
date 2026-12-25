/* oxlint-disable shadcn/no-raw-colors -- official Google brand colors */
import type { EnvironmentId } from "@von/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react";
import {
  AlertCircleIcon,
  ArrowLeftIcon,
  CheckCircle2Icon,
  EyeIcon,
  EyeOffIcon,
  Loader2Icon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useSmoothCaret } from "../../hooks/useSmoothCaret";
import { unwrapCommandResult } from "../../state/customize";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerConfigAtom } from "../../state/server";
import { supabaseAuthAtoms } from "../../state/supabaseAuth";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  OnboardingSurvey,
  readOnboardingSurveyProfile,
  saveOnboardingSurveyProfile,
} from "../onboarding/OnboardingSurvey";
import { AuthOnboardingShell } from "./AuthOnboardingShell";

function openAuthorizeUrl(url: string) {
  if (window.desktopBridge?.openExternal) {
    void window.desktopBridge.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

function SplitAuthFrame({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <div className="von-split-shell">
      <aside className="von-hero-panel" aria-hidden="true">
        <div className="flex flex-1 flex-col items-start justify-center text-left max-w-[560px]">
          <h2 className="von-hero-quote">
            {gt("Build with clarity,")}
            <br />
            {gt("not clutter.")}
          </h2>
        </div>
      </aside>
      <main className="von-auth-pane">
        <div className="von-glass-card">{children}</div>
      </main>
    </div>
  );
}

function SmoothAuthInput({
  id,
  type,
  value,
  placeholder,
  autoFocus,
  autoComplete,
  disabled,
  invalid,
  hasEnd,
  onChange,
  onKeyDown,
  onKeyUp,
  onBlur,
}: {
  readonly id: string;
  readonly type: "email" | "password" | "text";
  readonly value: string;
  readonly placeholder: string;
  readonly autoFocus?: boolean;
  readonly autoComplete?: string;
  readonly disabled?: boolean;
  readonly invalid?: boolean;
  readonly hasEnd?: boolean;
  readonly onChange: (next: string) => void;
  readonly onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  readonly onKeyUp?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  readonly onBlur?: () => void;
}) {
  const { inputRef, caretRef } = useSmoothCaret([value, type, invalid]);

  return (
    <>
      <input
        ref={inputRef}
        id={id}
        type={type}
        required
        autoFocus={autoFocus}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={onBlur}
        onChange={(e) => onChange(e.target.value)}
        className={`von-auth-input has-smooth-caret${hasEnd ? " has-end" : ""}`}
      />
      <span ref={caretRef} className="von-smooth-caret" aria-hidden="true" />
    </>
  );
}

const OTP_LENGTH = 6;
const OTP_RESEND_SECONDS = 30;
const MIN_PASSWORD_LENGTH = 6;

type PasswordStepMode = "create" | "verify" | "reset";

function getPasswordStrength(value: string): {
  readonly score: 0 | 1 | 2 | 3;
  readonly barClass: string;
} {
  if (!value) return { score: 0, barClass: "bg-border" };
  if (value.length < MIN_PASSWORD_LENGTH) return { score: 1, barClass: "bg-destructive" };
  let points = 0;
  if (value.length >= 8) points += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) points += 1;
  if (/\d/.test(value)) points += 1;
  if (/[^A-Za-z0-9]/.test(value)) points += 1;
  if (points >= 3 || (value.length >= 12 && points >= 2)) {
    return { score: 3, barClass: "bg-success" };
  }
  if (points >= 1) return { score: 2, barClass: "bg-warning" };
  return { score: 1, barClass: "bg-destructive" };
}

function PasswordStepScreen({
  email,
  mode,
  password,
  confirmPassword,
  submitting,
  errorMessage,
  onPasswordChange,
  onConfirmPasswordChange,
  onSubmit,
  onForgotPassword,
  onSkip,
  onBack,
}: {
  readonly email: string;
  readonly mode: PasswordStepMode;
  readonly password: string;
  readonly confirmPassword: string;
  readonly submitting: boolean;
  readonly errorMessage: string | null;
  readonly onPasswordChange: (next: string) => void;
  readonly onConfirmPasswordChange: (next: string) => void;
  readonly onSubmit: (event: React.FormEvent) => void;
  readonly onForgotPassword: () => void;
  readonly onSkip: () => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);

  const isSettingPassword = mode === "create" || mode === "reset";
  const strength = getPasswordStrength(password);
  const passwordsMatch = confirmPassword.length > 0 && password === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && password !== confirmPassword;
  const strengthLabel =
    strength.score === 3
      ? gt("Strong")
      : strength.score === 2
        ? gt("Good")
        : password.length > 0
          ? gt("Weak")
          : gt("At least 6 characters");

  const handleCapsLockEvent = (event: React.KeyboardEvent<HTMLInputElement>) => {
    setCapsLockOn(event.getModifierState("CapsLock"));
  };

  return (
    <SplitAuthFrame>
      <div className="mb-5 flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={submitting}
          onClick={onBack}
          className="-ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
        >
          <ArrowLeftIcon className="size-3.5" />
          <T>Back</T>
        </button>
      </div>

      <div className="mb-6">
        <h1 className="von-auth-title">
          {mode === "create" ? (
            <T>Set password</T>
          ) : mode === "reset" ? (
            <T>New password</T>
          ) : (
            <T>Enter password</T>
          )}
        </h1>
        <p className="mt-1.5 truncate text-xs text-muted-foreground">{email}</p>
      </div>

      <form key={mode} noValidate className="auth-panel-in space-y-3.5" onSubmit={onSubmit}>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="von-auth-step-password" className="text-xs font-medium text-foreground">
              {mode === "reset" ? <T>New password</T> : <T>Password</T>}
            </label>
            {capsLockOn ? (
              <span className="text-2xs font-medium text-warning">
                <T>Caps Lock is on</T>
              </span>
            ) : isSettingPassword ? (
              <span className="text-2xs text-muted-foreground">{strengthLabel}</span>
            ) : null}
          </div>
          <div className="von-auth-input-wrap">
            <SmoothAuthInput
              id="von-auth-step-password"
              type={showPassword ? "text" : "password"}
              autoFocus
              hasEnd
              disabled={submitting}
              invalid={Boolean(errorMessage)}
              autoComplete={isSettingPassword ? "new-password" : "current-password"}
              placeholder={isSettingPassword ? gt("At least 6 characters") : gt("Password")}
              value={password}
              onKeyDown={handleCapsLockEvent}
              onKeyUp={handleCapsLockEvent}
              onBlur={() => setCapsLockOn(false)}
              onChange={onPasswordChange}
            />
            <button
              type="button"
              disabled={submitting}
              aria-pressed={showPassword}
              aria-label={showPassword ? gt("Hide password") : gt("Show password")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setShowPassword((current) => !current)}
              className="absolute right-1 z-[3] inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              {showPassword ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
            </button>
          </div>

          {isSettingPassword && password.length > 0 ? (
            <div className="flex items-center gap-1 pt-1" aria-hidden="true">
              {([1, 2, 3] as const).map((segment) => (
                <span
                  key={segment}
                  className={`h-[3px] flex-1 rounded-full transition-colors duration-200 ${
                    strength.score >= segment ? strength.barClass : "bg-border/70"
                  }`}
                />
              ))}
            </div>
          ) : null}
        </div>

        {isSettingPassword ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="von-auth-step-confirm-password"
                className="text-xs font-medium text-foreground"
              >
                <T>Confirm</T>
              </label>
              {passwordsMatch ? (
                <span className="text-2xs font-medium text-success-foreground">
                  <T>Matches</T>
                </span>
              ) : passwordsMismatch ? (
                <span className="text-2xs font-medium text-destructive">
                  <T>Doesn&apos;t match</T>
                </span>
              ) : null}
            </div>
            <div className="von-auth-input-wrap">
              <SmoothAuthInput
                id="von-auth-step-confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                hasEnd
                disabled={submitting}
                invalid={passwordsMismatch}
                autoComplete="new-password"
                placeholder={gt("Repeat password")}
                value={confirmPassword}
                onKeyDown={handleCapsLockEvent}
                onKeyUp={handleCapsLockEvent}
                onBlur={() => setCapsLockOn(false)}
                onChange={onConfirmPasswordChange}
              />
              <button
                type="button"
                disabled={submitting}
                aria-pressed={showConfirmPassword}
                aria-label={
                  showConfirmPassword ? gt("Hide confirm password") : gt("Show confirm password")
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setShowConfirmPassword((current) => !current)}
                className="absolute right-1 z-[3] inline-flex size-7 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {showConfirmPassword ? (
                  <EyeOffIcon className="size-4" />
                ) : (
                  <EyeIcon className="size-4" />
                )}
              </button>
            </div>
          </div>
        ) : null}

        {errorMessage ? (
          <div
            key={errorMessage}
            role="alert"
            className="auth-panel-in auth-shake flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <div className="space-y-2.5 pt-1">
          <button type="submit" className="von-auth-cta" disabled={submitting}>
            {submitting ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : isSettingPassword ? (
              <T>Save password</T>
            ) : (
              <T>Sign in</T>
            )}
          </button>

          {mode === "verify" ? (
            <button
              type="button"
              disabled={submitting}
              onClick={onForgotPassword}
              className="w-full py-0.5 text-center text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              <T>Forgot password? Email me a code</T>
            </button>
          ) : mode === "create" ? (
            <button
              type="button"
              disabled={submitting}
              onClick={onSkip}
              className="w-full py-0.5 text-center text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
            >
              <T>Skip for now</T>
            </button>
          ) : null}
        </div>
      </form>
    </SplitAuthFrame>
  );
}

function formatCountdown(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function OtpVerificationScreen({
  email,
  code,
  submitting,
  errorMessage,
  resendSecondsLeft,
  onCodeChange,
  onVerify,
  onResend,
  onBack,
}: {
  readonly email: string;
  readonly code: string;
  readonly submitting: boolean;
  readonly errorMessage: string | null;
  readonly resendSecondsLeft: number;
  readonly onCodeChange: (next: string) => void;
  readonly onVerify: (code: string) => void;
  readonly onResend: () => void;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => code[idx] ?? "");

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- focuses the first verification digit box when the screen mounts.
  useEffect(() => {
    inputRefs.current[0]?.focus();
  }, []);

  const updateDigitAt = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, "");
    if (!clean) {
      const next = [...digits];
      next[index] = "";
      onCodeChange(next.join(""));
      return;
    }

    if (clean.length > 1) {
      const nextCode = clean.slice(0, OTP_LENGTH);
      onCodeChange(nextCode);
      const focusIdx = Math.min(nextCode.length, OTP_LENGTH - 1);
      inputRefs.current[focusIdx]?.focus();
      if (nextCode.length === OTP_LENGTH) onVerify(nextCode);
      return;
    }

    const next = [...digits];
    next[index] = clean;
    const joined = next.join("");
    onCodeChange(joined);
    if (index < OTP_LENGTH - 1) inputRefs.current[index + 1]?.focus();
    if (joined.length === OTP_LENGTH && next.every((d) => d.length === 1)) onVerify(joined);
  };

  const handleKeyDown = (index: number, event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Backspace") {
      if (!digits[index] && index > 0) {
        event.preventDefault();
        const next = [...digits];
        next[index - 1] = "";
        onCodeChange(next.join(""));
        inputRefs.current[index - 1]?.focus();
      }
    } else if (event.key === "ArrowLeft" && index > 0) {
      event.preventDefault();
      inputRefs.current[index - 1]?.focus();
    } else if (event.key === "ArrowRight" && index < OTP_LENGTH - 1) {
      event.preventDefault();
      inputRefs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, OTP_LENGTH);
    if (!pasted) return;
    event.preventDefault();
    onCodeChange(pasted);
    const focusIdx = Math.min(pasted.length, OTP_LENGTH - 1);
    inputRefs.current[focusIdx]?.focus();
    if (pasted.length === OTP_LENGTH) onVerify(pasted);
  };

  return (
    <SplitAuthFrame>
      <div className="mb-5 flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={submitting}
          onClick={onBack}
          className="-ml-1.5 inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
        >
          <ArrowLeftIcon className="size-3.5" />
          <T>Back</T>
        </button>
      </div>

      <div className="mb-6">
        <h1 className="von-auth-title">
          <T>Enter code</T>
        </h1>
        <p className="mt-1.5 text-xs text-muted-foreground">
          <T>Sent to </T>
          <span className="font-medium text-foreground">{email}</span>
        </p>
      </div>

      <div
        key={errorMessage ? `err-${errorMessage}` : "ok"}
        className={`flex items-center justify-center gap-2${errorMessage ? " auth-shake" : ""}`}
      >
        {digits.map((digit, index) => (
          <input
            // oxlint-disable-next-line react/no-array-index-key -- fixed 6-slot OTP digit array.
            key={index}
            ref={(el) => {
              inputRefs.current[index] = el;
            }}
            type="text"
            inputMode="numeric"
            autoComplete={index === 0 ? "one-time-code" : "off"}
            maxLength={index === 0 ? OTP_LENGTH : 1}
            aria-label={gt("Verification digit {digit}", { digit: index + 1 })}
            disabled={submitting}
            value={digit}
            onChange={(e) => updateDigitAt(index, e.target.value)}
            onKeyDown={(e) => handleKeyDown(index, e)}
            onPaste={handlePaste}
            onFocus={(e) => e.currentTarget.select()}
            className={`h-12 w-10 rounded-md border bg-transparent text-center font-mono text-lg font-medium text-foreground outline-none transition-colors duration-150 focus:border-foreground/50 disabled:opacity-60 ${
              errorMessage
                ? "border-destructive"
                : digit
                  ? "border-foreground/30"
                  : "border-foreground/15"
            }`}
          />
        ))}
      </div>

      {submitting ? (
        <div className="mt-5 flex justify-center text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" />
        </div>
      ) : errorMessage ? (
        <p className="mt-4 text-center text-xs text-destructive">{errorMessage}</p>
      ) : null}

      <div className="mt-6 text-center text-xs text-muted-foreground">
        {resendSecondsLeft > 0 ? (
          <>
            <T>Resend in </T>
            <span className="font-mono text-foreground">{formatCountdown(resendSecondsLeft)}</span>
          </>
        ) : (
          <button
            type="button"
            disabled={submitting}
            onClick={onResend}
            className="font-medium text-foreground transition-opacity hover:opacity-75 disabled:opacity-50"
          >
            <T>Resend code</T>
          </button>
        )}
      </div>
    </SplitAuthFrame>
  );
}

export function GoogleMark({ className = "size-4 shrink-0" }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

export function SupabaseAuthGate({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: React.ReactNode;
}) {
  const serverConfig = useAtomValue(primaryServerConfigAtom);
  const environmentId = serverConfig?.environment.environmentId ?? null;

  if (!enabled) {
    return <>{children}</>;
  }

  if (!environmentId) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-background text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
      </div>
    );
  }

  return <SupabaseAuthGateInner environmentId={environmentId}>{children}</SupabaseAuthGateInner>;
}

function SupabaseAuthGateInner({
  environmentId,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly children: React.ReactNode;
}) {
  const gt = useGT();
  const sessionAtom = supabaseAuthAtoms.session({ environmentId, input: {} });
  const sessionQuery = useEnvironmentQuery(sessionAtom);
  const signInPassword = useAtomCommand(supabaseAuthAtoms.signInPassword, {
    label: "supabase sign in",
  });
  const sendEmailOtp = useAtomCommand(supabaseAuthAtoms.sendEmailOtp, {
    label: "supabase send email otp",
  });
  const verifyEmailOtp = useAtomCommand(supabaseAuthAtoms.verifyEmailOtp, {
    label: "supabase verify email otp",
  });
  const setUserPassword = useAtomCommand(supabaseAuthAtoms.setPassword, {
    label: "supabase set password",
  });
  const signOut = useAtomCommand(supabaseAuthAtoms.signOut, {
    label: "supabase sign out",
  });
  const startGoogleOAuth = useAtomCommand(supabaseAuthAtoms.startGoogleOAuth, {
    label: "supabase google oauth",
  });

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");
  const [otpPurpose, setOtpPurpose] = useState<"login" | "reset">("login");
  const [passwordStep, setPasswordStep] = useState<{
    readonly email: string;
    readonly mode: PasswordStepMode;
  } | null>(null);
  const [otpVerifyingGate, setOtpVerifyingGate] = useState(false);
  const [resendSecondsLeft, setResendSecondsLeft] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const verifyingRef = useRef(false);
  const [oauthPending, setOauthPending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [completedSurveyUserKey, setCompletedSurveyUserKey] = useState<string | null>(null);

  const session = sessionQuery.data;
  const isAuthenticated = Boolean(session?.authenticated);
  const currentUserId = session?.user?.id ?? null;
  const currentUserKey = currentUserId ?? "__anon__";
  const remoteOnboardingProfile = session?.onboardingProfile ?? null;

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- polls the auth session while a Google OAuth flow is pending.
  useEffect(() => {
    if (!oauthPending || isAuthenticated) return;
    const interval = window.setInterval(() => {
      sessionQuery.refresh();
    }, 1500);
    return () => window.clearInterval(interval);
  }, [oauthPending, isAuthenticated, sessionQuery]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- clears the pending flag once the poll observes the authenticated session.
  useEffect(() => {
    if (isAuthenticated && oauthPending) {
      // oxlint-disable-next-line react/set-state-in-effect -- the pending flag must clear when the external auth poll reports success.
      setOauthPending(false);
    }
  }, [isAuthenticated, oauthPending]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- mirrors the remote Supabase onboarding profile into localStorage so other devices and the sidebar stay in sync.
  useEffect(() => {
    if (isAuthenticated && currentUserId && remoteOnboardingProfile) {
      saveOnboardingSurveyProfile(currentUserId, {
        useCase: remoteOnboardingProfile.useCase,
        ...(remoteOnboardingProfile.customUseCase !== undefined
          ? { customUseCase: remoteOnboardingProfile.customUseCase }
          : {}),
        usedAiBefore: remoteOnboardingProfile.usedAiBefore,
        aiTools: remoteOnboardingProfile.aiTools,
        ...(remoteOnboardingProfile.otherAiTools !== undefined
          ? { otherAiTools: remoteOnboardingProfile.otherAiTools }
          : {}),
        username: remoteOnboardingProfile.username,
        completedAt: remoteOnboardingProfile.completedAt,
      });
    }
  }, [isAuthenticated, currentUserId, remoteOnboardingProfile]);

  // oxlint-disable-next-line deckcode/no-unreasoned-state-sync -- ticks the OTP resend countdown every second while active.
  useEffect(() => {
    if (resendSecondsLeft <= 0) return;
    const timer = window.setTimeout(() => {
      setResendSecondsLeft((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [resendSecondsLeft]);

  if (sessionQuery.isPending && !session) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-background text-muted-foreground">
        <Loader2Icon className="size-5 animate-spin" />
      </div>
    );
  }

  if (session && !session.configured) {
    return <>{children}</>;
  }

  const showOnboarding =
    isAuthenticated &&
    !passwordStep &&
    !otpVerifyingGate &&
    completedSurveyUserKey !== currentUserKey &&
    !session?.onboardingCompleted &&
    readOnboardingSurveyProfile(currentUserId) === null;

  if (isAuthenticated && !passwordStep && !otpVerifyingGate && !showOnboarding) {
    return <>{children}</>;
  }

  const handleSendOtp = async (
    event?: React.FormEvent,
    options?: { readonly forceOtp?: boolean; readonly emailOverride?: string },
  ) => {
    event?.preventDefault();
    if (submitting) return;
    const trimmedEmail = (options?.emailOverride ?? email).trim().toLowerCase();
    if (!trimmedEmail) {
      setErrorMessage(gt("Enter your email address."));
      document.getElementById("von-auth-otp-email")?.focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage(gt("Enter a valid email address."));
      document.getElementById("von-auth-otp-email")?.focus();
      return;
    }
    const forceOtp = options?.forceOtp === true;
    setSubmitting(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const result = unwrapCommandResult(
        await sendEmailOtp({
          environmentId,
          input: {
            email: trimmedEmail,
            ...(forceOtp ? { forceOtp: true } : {}),
          },
        }),
      );
      if (!result.ok) {
        setErrorMessage(result.message);
      } else if (result.value.next === "password" || !result.value.sent) {
        setEmail(result.value.email);
        setOtpSentTo(null);
        setOtpCode("");
        setPassword("");
        setConfirmPassword("");
        setPasswordStep({ email: result.value.email, mode: "verify" });
      } else {
        setEmail(result.value.email);
        setPasswordStep(null);
        setOtpPurpose(forceOtp ? "reset" : "login");
        setOtpSentTo(result.value.email);
        setOtpCode("");
        setResendSecondsLeft(OTP_RESEND_SECONDS);
        setInfoMessage(result.value.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async (codeOverride?: string) => {
    if (submitting || verifyingRef.current || !otpSentTo) return;
    const cleanCode = (codeOverride ?? otpCode).replace(/\D/g, "").trim();
    if (cleanCode.length < 6) {
      setErrorMessage(gt("Enter the 6-digit code from your email."));
      return;
    }
    verifyingRef.current = true;
    setOtpVerifyingGate(true);
    setSubmitting(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const result = unwrapCommandResult(
        await verifyEmailOtp({
          environmentId,
          input: { email: otpSentTo, code: cleanCode },
        }),
      );
      if (!result.ok) {
        setOtpVerifyingGate(false);
        setErrorMessage(result.message);
        setOtpCode("");
      } else if (otpPurpose === "reset") {
        setPassword("");
        setConfirmPassword("");
        setPasswordStep({ email: otpSentTo, mode: "reset" });
      } else if (!result.value.hasPassword) {
        setPassword("");
        setConfirmPassword("");
        setPasswordStep({ email: otpSentTo, mode: "create" });
      } else {
        setPasswordStep(null);
        setOtpVerifyingGate(false);
        setOtpSentTo(null);
        setOtpCode("");
      }
    } finally {
      verifyingRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePasswordStepSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting || !passwordStep) return;
    if (!password) {
      setErrorMessage(gt("Enter your password."));
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setErrorMessage(gt("Password must be at least 6 characters."));
      return;
    }
    const isSettingPassword = passwordStep.mode === "create" || passwordStep.mode === "reset";
    if (isSettingPassword && password !== confirmPassword) {
      setErrorMessage(gt("Passwords do not match."));
      return;
    }
    setSubmitting(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      if (isSettingPassword) {
        const result = unwrapCommandResult(
          await setUserPassword({ environmentId, input: { password } }),
        );
        if (!result.ok) {
          setErrorMessage(result.message);
        } else {
          setPasswordStep(null);
          setOtpVerifyingGate(false);
          setOtpSentTo(null);
          setOtpCode("");
          setPassword("");
          setConfirmPassword("");
        }
      } else {
        const result = unwrapCommandResult(
          await signInPassword({
            environmentId,
            input: { email: passwordStep.email, password },
          }),
        );
        if (!result.ok) {
          setErrorMessage(result.message);
        } else {
          setPasswordStep(null);
          setOtpVerifyingGate(false);
          setOtpSentTo(null);
          setOtpCode("");
          setPassword("");
          setConfirmPassword("");
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleForgotPassword = () => {
    if (!passwordStep || submitting) return;
    void handleSendOtp(undefined, { forceOtp: true, emailOverride: passwordStep.email });
  };

  const handleSkipPassword = () => {
    setPasswordStep(null);
    setOtpVerifyingGate(false);
    setOtpSentTo(null);
    setOtpCode("");
    setPassword("");
    setConfirmPassword("");
    resetMessages();
  };

  const handleBackFromPassword = async () => {
    const needsSignOut = passwordStep?.mode === "create" || passwordStep?.mode === "reset";
    setPasswordStep(null);
    setOtpVerifyingGate(false);
    setOtpSentTo(null);
    setOtpCode("");
    setPassword("");
    setConfirmPassword("");
    setResendSecondsLeft(0);
    resetMessages();
    if (needsSignOut) {
      try {
        await signOut({ environmentId, input: {} });
      } catch {
        // ignore sign out errors when returning to step 1
      }
    }
  };

  const handleGoogleSignIn = async () => {
    if (submitting) return;
    setErrorMessage(null);
    setInfoMessage(null);
    setOauthPending(true);
    const result = unwrapCommandResult(await startGoogleOAuth({ environmentId, input: {} }));
    if (!result.ok) {
      setOauthPending(false);
      setErrorMessage(result.message);
      return;
    }
    openAuthorizeUrl(result.value.authorizeUrl);
  };

  const resetMessages = () => {
    setErrorMessage(null);
    setInfoMessage(null);
  };

  return (
    <AuthOnboardingShell onboarding={showOnboarding}>
      {showOnboarding ? (
        <OnboardingSurvey
          environmentId={environmentId}
          userId={currentUserId}
          initialDisplayName={session?.user?.displayName ?? null}
          onComplete={() => setCompletedSurveyUserKey(currentUserKey)}
        />
      ) : passwordStep ? (
        <PasswordStepScreen
          email={passwordStep.email}
          mode={passwordStep.mode}
          password={password}
          confirmPassword={confirmPassword}
          submitting={submitting}
          errorMessage={errorMessage}
          onPasswordChange={(next) => {
            setPassword(next);
            if (errorMessage) setErrorMessage(null);
          }}
          onConfirmPasswordChange={(next) => {
            setConfirmPassword(next);
            if (errorMessage) setErrorMessage(null);
          }}
          onSubmit={(e) => void handlePasswordStepSubmit(e)}
          onForgotPassword={handleForgotPassword}
          onSkip={handleSkipPassword}
          onBack={() => void handleBackFromPassword()}
        />
      ) : otpSentTo ? (
        <OtpVerificationScreen
          email={otpSentTo}
          code={otpCode}
          submitting={submitting}
          errorMessage={errorMessage}
          resendSecondsLeft={resendSecondsLeft}
          onCodeChange={(next) => {
            setOtpCode(next);
            if (errorMessage) setErrorMessage(null);
          }}
          onVerify={(fullCode) => void handleVerifyOtp(fullCode)}
          onResend={() =>
            void handleSendOtp(undefined, {
              forceOtp: otpPurpose === "reset",
              emailOverride: otpSentTo,
            })
          }
          onBack={() => {
            setOtpSentTo(null);
            setOtpCode("");
            setOtpVerifyingGate(false);
            setOtpPurpose("login");
            setResendSecondsLeft(0);
            resetMessages();
          }}
        />
      ) : (
        <SplitAuthFrame>
          <div className="mb-6">
            <h1 className="von-auth-title">
              <T>Sign in</T>
            </h1>
            <p className="mt-1.5 text-xs text-muted-foreground">
              <T>Enter your email to continue to Von</T>
            </p>
          </div>

          <form noValidate className="space-y-3.5" onSubmit={(e) => void handleSendOtp(e)}>
            <div className="space-y-1.5">
              <label
                htmlFor="von-auth-otp-email"
                className="block text-xs font-medium text-foreground"
              >
                <T>Email</T>
              </label>
              <div className="von-auth-input-wrap">
                <SmoothAuthInput
                  id="von-auth-otp-email"
                  type="email"
                  autoFocus
                  autoComplete="email"
                  placeholder={gt("you@example.com")}
                  value={email}
                  invalid={Boolean(errorMessage)}
                  onChange={(next) => {
                    setEmail(next);
                    if (errorMessage) setErrorMessage(null);
                  }}
                />
              </div>
            </div>

            {errorMessage ? (
              <div
                key={errorMessage}
                role="alert"
                className="auth-panel-in auth-shake flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircleIcon className="size-3.5 shrink-0" />
                <span>{errorMessage}</span>
              </div>
            ) : null}

            {infoMessage ? (
              <div className="auth-panel-in flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-foreground">
                <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-primary" />
                <span>{infoMessage}</span>
              </div>
            ) : null}

            <button type="submit" className="von-auth-cta" disabled={submitting || oauthPending}>
              {submitting ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <T>Continue with email</T>
              )}
            </button>
          </form>

          <div className="my-4 flex items-center gap-2.5 text-2xs font-medium tracking-wider text-muted-foreground uppercase">
            <span className="h-px flex-1 bg-border" />
            <T>or</T>
            <span className="h-px flex-1 bg-border" />
          </div>

          <button
            type="button"
            className="von-auth-outline"
            disabled={submitting || oauthPending}
            onClick={() => void handleGoogleSignIn()}
          >
            {oauthPending ? (
              <>
                <Loader2Icon className="size-4 animate-spin" />
                <T>Waiting for Google…</T>
              </>
            ) : (
              <>
                <GoogleMark />
                <T>Continue with Google</T>
              </>
            )}
          </button>

          {oauthPending ? (
            <button
              type="button"
              className="mt-2.5 w-full text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
              onClick={() => setOauthPending(false)}
            >
              <T>Cancel</T>
            </button>
          ) : null}
        </SplitAuthFrame>
      )}
    </AuthOnboardingShell>
  );
}
