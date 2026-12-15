export type BrowserController = "human" | "agent" | "none";

export function agentBrowserCursorOpacity(
  active: boolean,
  controller: BrowserController,
  aiWorking = false,
): number {
  if (aiWorking || active) return 1;
  return controller === "human" ? 0.25 : 0.9;
}
