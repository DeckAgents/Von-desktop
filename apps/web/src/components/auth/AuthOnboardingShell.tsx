import { type ReactNode } from "react";

import { LiquidGlassBackground } from "./LiquidGlassBackground";

export function AuthOnboardingShell({
  onboarding,
  children,
}: {
  readonly onboarding: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className="von-auth-root" data-onboarding={onboarding ? "true" : undefined}>
      <LiquidGlassBackground />
      {children}
    </div>
  );
}
