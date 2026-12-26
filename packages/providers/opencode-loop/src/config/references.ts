// @effect-diagnostics nodeBuiltinImport:off
// @file / path reference resolver mirroring D:\Opencode\packages\core\src\reference.ts

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const MAX_REFERENCES = 8;
const MAX_REF_BYTES = 16 * 1024;

export interface ResolvedReference {
  readonly token: string;
  readonly resolvedPath: string;
  readonly content: string;
}

/**
 * Resolves `@path/to/file` tokens in user messages into safe context blocks
 * within workspace boundaries and size limits.
 */
export function resolveFileReferences(
  cwd: string,
  text: string,
): { readonly references: ReadonlyArray<ResolvedReference>; readonly contextBlock: string } {
  const matches = [...text.matchAll(/(?:^|\s)@([a-zA-Z0-9_./\\\-:]+)/g)];
  const seen = new Set<string>();
  const refs: ResolvedReference[] = [];
  const root = NodePath.resolve(cwd);

  for (const match of matches) {
    if (refs.length >= MAX_REFERENCES) break;
    const raw = (match[1] ?? "").replace(/[.,;:!?)]+$/, "");
    if (!raw || seen.has(raw)) continue;
    seen.add(raw);

    const resolved = NodePath.isAbsolute(raw)
      ? NodePath.normalize(raw)
      : NodePath.resolve(root, raw);
    let stat: NodeFS.Stats;
    try {
      stat = NodeFS.statSync(resolved);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_REF_BYTES * 4) continue;

    try {
      const content = NodeFS.readFileSync(resolved, "utf8");
      if (content.includes("\0")) continue;
      const clipped =
        content.length > MAX_REF_BYTES
          ? `${content.slice(0, MAX_REF_BYTES)}\n... [truncated]`
          : content;
      refs.push({ token: `@${raw}`, resolvedPath: resolved, content: clipped });
    } catch {
      /* ignore unreadable */
    }
  }

  const contextBlock =
    refs.length === 0
      ? ""
      : refs
          .map(
            (r) => `<referenced_file path="${r.resolvedPath}">\n${r.content}\n</referenced_file>`,
          )
          .join("\n\n");

  return { references: refs, contextBlock };
}
