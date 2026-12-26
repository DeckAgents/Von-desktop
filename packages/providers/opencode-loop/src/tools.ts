// Thin compatibility shim forwarding legacy imports to ./tools/*.

export * from "./tools/common.ts";
export {
  BUILT_IN_TOOL_DEFINITIONS,
  CORE_TOOLS,
  ToolRegistry,
  buildToolRegistry,
} from "./tools/registry.ts";

import { ToolRegistry, CORE_TOOLS } from "./tools/registry.ts";
import type { ToolExecutionContext } from "./tools/common.ts";

const defaultRegistry = new ToolRegistry(CORE_TOOLS);

export function executeBuiltInTool(
  name: string,
  input: Record<string, unknown>,
  options: ToolExecutionContext,
): Promise<string> {
  return defaultRegistry.execute(name, input, options);
}
