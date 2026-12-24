/* oxlint-disable shadcn/no-raw-colors -- official Google brand colors */
import type { EnvironmentId } from "@deckcode/contracts";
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
import { useEffect, useRef, useState } from "react";

import { APP_BASE_NAME } from "../../theme/branding";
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
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";

function openAuthorizeUrl(url: string) {
  if (window.desktopBridge?.openExternal) {
    void window.desktopBridge.openExternal(url);
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export function SideRingsBackground() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 h-full w-full text-foreground"
      viewBox="0 0 1440 900"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
    >
      <defs>
        <linearGradient id="ring-3d-bl-outer" x1="85%" y1="15%" x2="10%" y2="95%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.65" />
          <stop offset="40%" stopColor="currentColor" stopOpacity="0.2" />
          <stop offset="78%" stopColor="currentColor" stopOpacity="0.04" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.14" />
        </linearGradient>
        <linearGradient id="ring-3d-bl-inner" x1="85%" y1="20%" x2="15%" y2="90%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.45" />
          <stop offset="45%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.04" />
        </linearGradient>
        <linearGradient id="ring-3d-br-outer" x1="15%" y1="15%" x2="90%" y2="95%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.65" />
          <stop offset="40%" stopColor="currentColor" stopOpacity="0.2" />
          <stop offset="78%" stopColor="currentColor" stopOpacity="0.04" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.14" />
        </linearGradient>
        <linearGradient id="ring-3d-br-inner" x1="15%" y1="20%" x2="85%" y2="90%">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.45" />
          <stop offset="45%" stopColor="currentColor" stopOpacity="0.12" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.04" />
        </linearGradient>
      </defs>

      {/* Bottom-left corner: bigger, tilted back toward the left edge */}
      <g className="auth-ring-drift-bl">
        <ellipse
          cx="0"
          cy="0"
          rx="420"
          ry="152"
          stroke="url(#ring-3d-bl-outer)"
          strokeWidth="3.6"
        />
        <ellipse
          cx="0"
          cy="4"
          rx="417"
          ry="148"
          stroke="currentColor"
          strokeOpacity="0.08"
          strokeWidth="1.1"
        />
        <ellipse
          cx="0"
          cy="0"
          rx="362"
          ry="128"
          stroke="url(#ring-3d-bl-inner)"
          strokeWidth="2.4"
        />
        <ellipse
          cx="0"
          cy="3"
          rx="359"
          ry="124"
          stroke="currentColor"
          strokeOpacity="0.06"
          strokeWidth="1"
        />
      </g>

      {/* Bottom-right corner: mirrored bigger, tilted back toward the right edge */}
      <g className="auth-ring-drift-br">
        <ellipse
          cx="0"
          cy="0"
          rx="420"
          ry="152"
          stroke="url(#ring-3d-br-outer)"
          strokeWidth="3.6"
        />
        <ellipse
          cx="0"
          cy="4"
          rx="417"
          ry="148"
          stroke="currentColor"
          strokeOpacity="0.08"
          strokeWidth="1.1"
        />
        <ellipse
          cx="0"
          cy="0"
          rx="362"
          ry="128"
          stroke="url(#ring-3d-br-inner)"
          strokeWidth="2.4"
        />
        <ellipse
          cx="0"
          cy="3"
          rx="359"
          ry="124"
          stroke="currentColor"
          strokeOpacity="0.06"
          strokeWidth="1"
        />
      </g>
    </svg>
  );
}

function VonLogoMark({ className = "size-10 text-foreground" }: { readonly className?: string }) {
  return (
    <svg aria-hidden="true" className={className} viewBox="106 102 300 308" fill="none">
      <path
        d="M0 0 C0.66 0 1.32 0 2 0 C12.29 0.02 22.15 0.56 32.31 2.19 C33.65 2.35 34.98 2.51 36.31 2.67 C58.21 5.5 79.64 13.36 99.31 23.19 C100.04 23.54 100.77 23.9 101.53 24.26 C118.09 32.35 132.55 43.02 146.31 55.19 C147.23 55.98 148.15 56.78 149.09 57.59 C154.28 62.15 158.88 66.9 163.31 72.19 C164.12 73.1 164.93 74.01 165.77 74.95 C187.18 99.17 202.91 129.47 209.83 161.08 C210.43 163.72 211.13 166.32 211.81 168.94 C218.2 194.45 217.98 222.12 214.59 248.07 C214.32 250.1 214.09 252.14 213.88 254.18 C207.34 310.4 173.44 366.33 129.38 401.23 C106.82 418.6 81.81 432.5 54.31 440.19 C53.39 440.47 52.46 440.75 51.51 441.05 C43.65 443.38 35.61 444.63 27.52 445.85 C25.58 446.15 23.65 446.48 21.72 446.82 C-22.69 453.79 -71.45 444.72 -110.69 423.19 C-111.3 422.85 -111.91 422.52 -112.55 422.17 C-116.64 419.92 -120.67 417.57 -124.69 415.19 C-126.05 414.39 -126.05 414.39 -127.44 413.59 C-143.76 403.71 -159.62 389.96 -171.69 375.19 C-172.65 374.06 -173.61 372.93 -174.57 371.81 C-182.4 362.55 -189.16 352.88 -195.34 342.45 C-196.18 341.04 -197.04 339.62 -197.9 338.22 C-209.56 319.33 -216.78 294.95 -220.69 273.19 C-220.9 272.13 -220.9 272.13 -221.12 271.06 C-223.88 257.35 -224 243.56 -224.06 229.62 C-224.07 228.72 -224.08 227.82 -224.09 226.89 C-224.21 208.58 -222.15 190.88 -217.25 173.21 C-216.64 171.03 -216.07 168.85 -215.5 166.66 C-199.69 107.08 -158.48 56.6 -105.57 25.74 C-73.16 7.53 -36.9 -0.03 0 0 Z M-134.07 80.5 C-136 83.02 -137.85 85.6 -139.69 88.19 C-140.29 89.01 -140.9 89.83 -141.53 90.68 C-154.02 107.94 -164.3 127.24 -171.69 147.19 C-172.05 148.09 -172.42 148.99 -172.8 149.93 C-190.6 195.06 -182.81 254.72 -164.23 298.38 C-163.08 300.99 -161.89 303.59 -160.69 306.19 C-160.29 307.05 -159.9 307.91 -159.49 308.8 C-152.25 324.34 -143.58 338.91 -132.69 352.19 C-131.72 353.43 -131.72 353.43 -130.73 354.7 C-126.67 359.89 -122.45 364.64 -117.69 369.19 C-112.69 374.19 -112.69 374.19 -111.23 375.82 C-87.4 401.52 -51.09 416.48 -17.17 421.8 C-15.01 422.14 -12.85 422.5 -10.7 422.88 C11.25 426.33 33.13 423.72 54.62 418.75 C55.47 418.56 56.31 418.36 57.17 418.17 C62.12 416.95 66.63 415.32 71.23 413.14 C73.43 412.13 75.66 411.31 77.94 410.5 C94.32 403.97 108.64 392.18 121.31 380.19 C122.56 379.02 122.56 379.02 123.84 377.82 C130.1 371.78 135.33 365.31 140.31 358.19 C141.02 357.2 141.73 356.21 142.45 355.19 C175.78 306.22 180.85 243.31 170.94 186.12 C170.56 184.13 170.15 182.15 169.73 180.17 C169.3 178.11 168.9 176.04 168.51 173.97 C165.63 159.57 160.25 143.58 148.31 134.19 C140.79 129.89 133.96 127.02 125.28 127.14 C124.07 127.15 122.85 127.16 121.59 127.18 C120.27 127.19 118.95 127.21 117.59 127.23 C116.21 127.24 114.82 127.25 113.44 127.26 C107.58 127.31 101.73 127.35 95.87 127.43 C75.61 127.71 56.24 127.51 37.31 119.19 C36.35 118.77 35.39 118.35 34.41 117.92 C9.99 106.49 -5.34 84.7 -19.33 62.59 C-25.49 52.98 -32.79 45.01 -42.69 39.19 C-43.42 38.75 -44.15 38.32 -44.91 37.87 C-77.57 21.79 -115.65 57.25 -134.07 80.5 Z "
        fill="currentColor"
        transform="translate(256, 256) scale(0.661) translate(3.0050, -226.8800)"
      />
    </svg>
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
  if (!value) {
    return { score: 0, barClass: "bg-border" };
  }
  if (value.length < MIN_PASSWORD_LENGTH) {
    return { score: 1, barClass: "bg-destructive" };
  }
  let points = 0;
  if (value.length >= 8) points += 1;
  if (/[a-z]/.test(value) && /[A-Z]/.test(value)) points += 1;
  if (/\d/.test(value)) points += 1;
  if (/[^A-Za-z0-9]/.test(value)) points += 1;
  if (points >= 3 || (value.length >= 12 && points >= 2)) {
    return { score: 3, barClass: "bg-primary" };
  }
  if (points >= 1) {
    return { score: 2, barClass: "bg-warning" };
  }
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
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-background p-6">
      <SideRingsBackground />
      <div className="auth-card-in relative z-10 w-full max-w-sm rounded-2xl border border-border bg-card px-7 py-7 shadow-sm sm:px-8 sm:py-8">
        <div className="mb-6 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={submitting}
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 -ml-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground disabled:opacity-50"
          >
            <ArrowLeftIcon className="size-3.5" />
            <T>Back</T>
          </button>
          <div className="flex items-center gap-1.5" aria-label={gt("Sign-in step 3 of 3")}>
            <span className="h-1 w-4 rounded-full bg-foreground/30" />
            <span className="h-1 w-4 rounded-full bg-foreground/30" />
            <span className="h-1 w-5 rounded-full bg-foreground" />
          </div>
        </div>

        <div className="mb-6 text-center">
          <VonLogoMark className="auth-logo-enter mx-auto mb-4 size-10 text-foreground" />
          <h1
            className="auth-rise-in text-xl font-medium tracking-tight text-foreground"
            style={{ animationDelay: "50ms" }}
          >
            {mode === "create" ? (
              <T>Create a password</T>
            ) : mode === "reset" ? (
              <T>Reset your password</T>
            ) : (
              <T>Enter your password</T>
            )}
          </h1>
          <p
            className="auth-rise-in mt-1 text-xs leading-relaxed text-muted-foreground"
            style={{ animationDelay: "90ms" }}
          >
            {mode === "create" ? (
              <T>Protect your account for future sign-ins</T>
            ) : mode === "reset" ? (
              <T>Choose a new password for your verified account</T>
            ) : (
              <T>Confirm your password to finish signing in</T>
            )}
          </p>
          <div
            className="auth-rise-in mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-xs text-muted-foreground"
            style={{ animationDelay: "120ms" }}
          >
            <CheckCircle2Icon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate font-medium text-foreground">{email}</span>
          </div>
        </div>

        <form key={mode} noValidate className="auth-panel-in space-y-4" onSubmit={onSubmit}>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="von-auth-step-password"
                className="text-xs font-medium text-foreground/85"
              >
                {mode === "reset" ? <T>New password</T> : <T>Password</T>}
              </label>
              {capsLockOn ? (
                <span className="text-2xs font-medium text-warning">
                  <T>Caps Lock is on</T>
                </span>
              ) : null}
            </div>
            <InputGroup>
              <InputGroupInput
                id="von-auth-step-password"
                type={showPassword ? "text" : "password"}
                size="lg"
                autoFocus
                disabled={submitting}
                aria-invalid={Boolean(errorMessage) || undefined}
                autoComplete={isSettingPassword ? "new-password" : "current-password"}
                placeholder={
                  isSettingPassword ? gt("Create a password") : gt("Enter your password")
                }
                value={password}
                onKeyDown={handleCapsLockEvent}
                onKeyUp={handleCapsLockEvent}
                onBlur={() => setCapsLockOn(false)}
                onChange={(e) => onPasswordChange(e.target.value)}
              />
              <InputGroupAddon align="inline-end">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  disabled={submitting}
                  aria-pressed={showPassword}
                  aria-label={showPassword ? gt("Hide password") : gt("Show password")}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowPassword((current) => !current)}
                >
                  {showPassword ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
                </Button>
              </InputGroupAddon>
            </InputGroup>

            {isSettingPassword ? (
              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="flex flex-1 items-center gap-1" aria-hidden="true">
                  {([1, 2, 3] as const).map((segment) => (
                    <span
                      key={segment}
                      className={`h-1 flex-1 rounded-full transition-colors duration-200 ${
                        strength.score >= segment ? strength.barClass : "bg-border/70"
                      }`}
                    />
                  ))}
                </div>
                <span
                  className={`shrink-0 text-2xs font-medium tabular-nums ${
                    strength.score === 3
                      ? "text-primary"
                      : strength.score === 2
                        ? "text-warning"
                        : password.length > 0
                          ? "text-destructive"
                          : "text-muted-foreground"
                  }`}
                >
                  {strengthLabel}
                </span>
              </div>
            ) : null}
          </div>

          {isSettingPassword ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="von-auth-step-confirm-password"
                  className="text-xs font-medium text-foreground/85"
                >
                  <T>Confirm password</T>
                </label>
                {passwordsMatch ? (
                  <span className="inline-flex items-center gap-1 text-2xs font-medium text-primary">
                    <CheckCircle2Icon className="size-3" />
                    <T>Matches</T>
                  </span>
                ) : passwordsMismatch ? (
                  <span className="text-2xs font-medium text-destructive">
                    <T>Doesn&apos;t match</T>
                  </span>
                ) : null}
              </div>
              <InputGroup>
                <InputGroupInput
                  id="von-auth-step-confirm-password"
                  type={showConfirmPassword ? "text" : "password"}
                  size="lg"
                  disabled={submitting}
                  aria-invalid={passwordsMismatch || undefined}
                  autoComplete="new-password"
                  placeholder={gt("Re-enter your password")}
                  value={confirmPassword}
                  onKeyDown={handleCapsLockEvent}
                  onKeyUp={handleCapsLockEvent}
                  onBlur={() => setCapsLockOn(false)}
                  onChange={(e) => onConfirmPasswordChange(e.target.value)}
                />
                <InputGroupAddon align="inline-end">
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost-muted"
                    disabled={submitting}
                    aria-pressed={showConfirmPassword}
                    aria-label={
                      showConfirmPassword
                        ? gt("Hide confirm password")
                        : gt("Show confirm password")
                    }
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowConfirmPassword((current) => !current)}
                  >
                    {showConfirmPassword ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
                  </Button>
                </InputGroupAddon>
              </InputGroup>
            </div>
          ) : null}

          {errorMessage ? (
            <div
              key={errorMessage}
              role="alert"
              className="auth-panel-in auth-shake flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
            >
              <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          <div className="space-y-2.5 pt-1">
            <Button type="submit" size="lg" className="w-full" disabled={submitting}>
              {submitting ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : mode === "create" ? (
                <T>Create password</T>
              ) : mode === "reset" ? (
                <T>Save new password</T>
              ) : (
                <T>Sign in</T>
              )}
            </Button>

            {mode === "verify" ? (
              <button
                type="button"
                disabled={submitting}
                onClick={onForgotPassword}
                className="w-full py-0.5 text-center text-xs font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
              >
                <T>Forgot password? Reset it</T>
              </button>
            ) : null}
          </div>
        </form>
      </div>
    </div>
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
      if (nextCode.length === OTP_LENGTH) {
        onVerify(nextCode);
      }
      return;
    }

    const next = [...digits];
    next[index] = clean;
    const joined = next.join("");
    onCodeChange(joined);
    if (index < OTP_LENGTH - 1) {
      inputRefs.current[index + 1]?.focus();
    }
    if (joined.length === OTP_LENGTH && next.every((d) => d.length === 1)) {
      onVerify(joined);
    }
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
    if (pasted.length === OTP_LENGTH) {
      onVerify(pasted);
    }
  };

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center bg-background p-6">
      <button
        type="button"
        disabled={submitting}
        onClick={onBack}
        className="auth-rise-in fixed top-5 left-5 z-20 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-all hover:bg-accent/60 hover:text-foreground active:scale-[0.97] disabled:opacity-50"
      >
        <ArrowLeftIcon className="size-3.5" />
        <T>Back</T>
      </button>
      <div className="auth-card-in w-full max-w-[460px] rounded-2xl border border-border bg-card px-8 py-10 text-center shadow-sm sm:px-10">
        <VonLogoMark className="auth-logo-enter mx-auto mb-6 size-11 text-foreground" />

        <h1
          className="auth-rise-in text-2xl font-medium tracking-tight text-foreground"
          style={{ animationDelay: "70ms" }}
        >
          <T>Enter verification code</T>
        </h1>
        <p
          className="auth-rise-in mt-2.5 text-sm leading-relaxed text-muted-foreground"
          style={{ animationDelay: "120ms" }}
        >
          <T>We have sent a verification code to email</T>
          <br />
          <T>address </T>
          <span className="font-medium text-foreground">{email}</span>
        </p>

        <div
          key={errorMessage ? `err-${errorMessage}` : "ok"}
          className={`mt-8 flex items-center justify-center gap-2.5 sm:gap-3${errorMessage ? " auth-shake" : ""}`}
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
              style={{ animationDelay: `${160 + index * 45}ms` }}
              className={`auth-digit-in h-14 w-11 rounded-xl border border-input bg-background text-center text-2xl font-medium tabular-nums text-foreground outline-none transition-[border-color,box-shadow,transform] duration-200 focus:scale-[1.03] focus:border-ring focus:ring-2 focus:ring-inset focus:ring-ring/25 disabled:opacity-60 sm:h-[58px] sm:w-[52px]${digit ? " auth-digit-pop border-foreground/30" : ""}`}
            />
          ))}
        </div>

        {submitting ? (
          <div className="auth-panel-in mt-5 flex justify-center text-muted-foreground">
            <Loader2Icon className="size-4 animate-spin" />
          </div>
        ) : errorMessage ? (
          <p className="auth-panel-in mt-5 text-xs text-destructive">{errorMessage}</p>
        ) : null}

        <div
          className="auth-rise-in mt-7 text-sm text-muted-foreground"
          style={{ animationDelay: "420ms" }}
        >
          {resendSecondsLeft > 0 ? (
            <>
              <T>Resend code in </T>
              <span className="font-medium tabular-nums text-primary">
                {formatCountdown(resendSecondsLeft)}
              </span>
            </>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={onResend}
              className="font-medium text-primary transition-all hover:opacity-80 active:scale-[0.97] disabled:opacity-50"
            >
              <T>Resend code</T>
            </button>
          )}
        </div>
      </div>
    </div>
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
    if (!oauthPending || isAuthenticated) {
      return;
    }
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
    if (resendSecondsLeft <= 0) {
      return;
    }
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

  if (isAuthenticated && !passwordStep && !otpVerifyingGate) {
    const hasCompletedSurvey =
      completedSurveyUserKey === currentUserKey ||
      Boolean(session?.onboardingCompleted) ||
      readOnboardingSurveyProfile(currentUserId) !== null;

    if (!hasCompletedSurvey) {
      return (
        <OnboardingSurvey
          environmentId={environmentId}
          userId={currentUserId}
          initialDisplayName={session?.user?.displayName ?? null}
          onComplete={() => setCompletedSurveyUserKey(currentUserKey)}
        />
      );
    }

    return <>{children}</>;
  }

  const handleSendOtp = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (submitting) return;
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) return;
    setSubmitting(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const result = unwrapCommandResult(
        await sendEmailOtp({ environmentId, input: { email: trimmedEmail } }),
      );
      if (!result.ok) {
        setErrorMessage(result.message);
      } else {
        setEmail(result.value.email);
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
          input: { email: otpSentTo, code: cleanCode, type: "email" },
        }),
      );
      if (!result.ok) {
        setOtpVerifyingGate(false);
        setErrorMessage(result.message);
        setOtpCode("");
      } else {
        setPassword("");
        setConfirmPassword("");
        setPasswordStep({
          email: otpSentTo,
          mode: result.value.hasPassword ? "verify" : "create",
        });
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

  const handleBackFromPassword = async () => {
    setPasswordStep(null);
    setOtpVerifyingGate(false);
    setOtpSentTo(null);
    setOtpCode("");
    setPassword("");
    setConfirmPassword("");
    setResendSecondsLeft(0);
    resetMessages();
    try {
      await signOut({ environmentId, input: {} });
    } catch {
      // ignore sign out errors when returning to step 1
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

  if (passwordStep) {
    return (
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
        onForgotPassword={() => {
          setPassword("");
          setConfirmPassword("");
          setErrorMessage(null);
          setPasswordStep({ email: passwordStep.email, mode: "reset" });
        }}
        onBack={() => void handleBackFromPassword()}
      />
    );
  }

  if (otpSentTo) {
    return (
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
        onResend={() => void handleSendOtp()}
        onBack={() => {
          setOtpSentTo(null);
          setOtpCode("");
          setOtpVerifyingGate(false);
          setResendSecondsLeft(0);
          resetMessages();
        }}
      />
    );
  }

  return (
    <div className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-background p-6">
      <SideRingsBackground />
      <div className="relative z-10 w-full max-w-[360px]">
        <div className="mb-7 text-center">
          <VonLogoMark className="auth-logo-enter mx-auto mb-5 size-11 text-foreground" />
          <h1
            className="auth-rise-in text-2xl font-medium tracking-tight text-foreground"
            style={{ animationDelay: "60ms" }}
          >
            <T>Welcome to </T>
            {APP_BASE_NAME}
          </h1>
          <p
            className="auth-rise-in mt-1.5 text-sm text-muted-foreground"
            style={{ animationDelay: "110ms" }}
          >
            <T>Enter your email to get a 6-digit login code</T>
          </p>
        </div>

        <form
          className="auth-rise-in space-y-3.5"
          style={{ animationDelay: "170ms" }}
          onSubmit={(e) => void handleSendOtp(e)}
        >
          <div className="space-y-1.5">
            <label
              htmlFor="von-auth-otp-email"
              className="block text-xs font-medium text-foreground/85"
            >
              <T>Email address</T>
            </label>
            <Input
              id="von-auth-otp-email"
              type="email"
              size="lg"
              required
              autoFocus
              autoComplete="email"
              placeholder={gt("you@gmail.com")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          {errorMessage ? (
            <div
              role="alert"
              className="auth-panel-in auth-shake flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
            >
              <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          ) : null}

          {infoMessage ? (
            <div className="auth-panel-in flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2.5 text-xs text-foreground">
              <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-primary" />
              <span>{infoMessage}</span>
            </div>
          ) : null}

          <Button type="submit" size="lg" className="w-full" disabled={submitting || oauthPending}>
            {submitting ? (
              <Loader2Icon className="size-4 animate-spin" />
            ) : (
              <T>Continue with email</T>
            )}
          </Button>
        </form>

        <div className="my-5 flex items-center gap-3">
          <div
            className="auth-line-grow-left h-px flex-1 bg-border/70"
            style={{ animationDelay: "230ms" }}
          />
          <span
            className="auth-rise-in text-2xs font-medium tracking-wider text-muted-foreground uppercase"
            style={{ animationDelay: "250ms" }}
          >
            <T>or</T>
          </span>
          <div
            className="auth-line-grow-right h-px flex-1 bg-border/70"
            style={{ animationDelay: "230ms" }}
          />
        </div>

        <div className="auth-rise-in" style={{ animationDelay: "280ms" }}>
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            disabled={submitting || oauthPending}
            onClick={() => void handleGoogleSignIn()}
          >
            {oauthPending ? (
              <>
                <Loader2Icon className="size-4 animate-spin" />
                <T>Waiting for Google sign-in...</T>
              </>
            ) : (
              <>
                <GoogleMark />
                <T>Continue with Google</T>
              </>
            )}
          </Button>
        </div>

        {oauthPending ? (
          <button
            type="button"
            className="auth-panel-in mt-2.5 w-full text-center text-xs text-muted-foreground transition-colors hover:text-foreground"
            onClick={() => setOauthPending(false)}
          >
            <T>Cancel Google sign-in</T>
          </button>
        ) : null}
      </div>
    </div>
  );
}
