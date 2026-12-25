import { type ReactNode } from "react";

/**
 * Renders section rows directly so settings are always visible without an extra fold.
 */
export function AdvancedSettings({
  children,
}: {
  readonly targetIds?: ReadonlyArray<string>;
  readonly children: ReactNode;
}) {
  return <>{children}</>;
}
