import type { EnvironmentId, GeneratedDocument } from "@deckcode/contracts";
import { resolveAssetUrl } from "@deckcode/client-runtime/state/assets";
import { squashAtomCommandFailure } from "@deckcode/client-runtime/state/runtime";
import { msg } from "gt-react";

import { downloadMedia } from "~/components/media/mediaContent";
import { toastManager } from "~/components/ui/toast";
import { useFileContextMenu } from "~/utils/fileContextMenu";
import { m } from "~/i18n/messages";
import { assetEnvironment } from "~/state/assets";
import { readPreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

/**
 * Shared Download, Open in native app, and Open folder actions for generated documents.
 * Used by the inline document canvas, the right-hand `DocumentPanel`, and the `/artifacts`
 * page row menus.
 */
export function useDocumentFileActions(environmentId: EnvironmentId | null) {
  const fileContextMenu = useFileContextMenu(environmentId);
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });

  const fileActionTarget = (doc: GeneratedDocument, workspaceRoot: string | null) => ({
    environmentId,
    filePath: doc.absolutePath,
    workspaceRoot: workspaceRoot ?? undefined,
  });

  const openNative = (doc: GeneratedDocument, workspaceRoot: string | null) => {
    if (environmentId === null) return;
    void fileContextMenu.activate("open", fileActionTarget(doc, workspaceRoot));
  };

  const openFolder = (doc: GeneratedDocument, workspaceRoot: string | null) => {
    if (environmentId === null) return;
    void fileContextMenu.activate("reveal-in-folder", fileActionTarget(doc, workspaceRoot));
  };

  const download = async (doc: GeneratedDocument) => {
    if (environmentId === null) return;
    try {
      const connection = readPreparedConnection(environmentId);
      if (!connection) {
        throw new Error(m(msg("Reconnect to this environment and try again.")));
      }
      const result = await createAssetUrl({
        environmentId,
        input: {
          resource: {
            _tag: "media-file",
            threadId: doc.threadId,
            path: doc.absolutePath,
            disposition: "attachment",
          },
        },
      });
      if (result._tag === "Failure") throw squashAtomCommandFailure(result);
      const url = resolveAssetUrl(connection.httpBaseUrl, result.value.relativeUrl);
      if (!url) throw new Error(m(msg("The environment returned an invalid media URL.")));
      await downloadMedia(url, doc.fileName);
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: m(msg("Could not download this file")),
        description: cause instanceof Error ? cause.message : undefined,
      });
    }
  };

  return {
    canOpenNative: fileContextMenu.capabilities.canOpenDefault,
    canOpenFolder: fileContextMenu.capabilities.revealLabel !== undefined,
    revealLabel: fileContextMenu.capabilities.revealLabel,
    download,
    openNative,
    openFolder,
  };
}
