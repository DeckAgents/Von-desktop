import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { layer } from "@effect/vitest";
import {
  DEFAULT_CHAT_CONTAINER_FOLDER,
  DEFAULT_CHAT_CONTAINER_TITLE,
  DOCUMENTS_DIRECTORY_NAME,
} from "@deckcode/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerSettings from "../runtime/serverSettings.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as DeckProjectFileLoader from "./DeckProjectFileLoader.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";

const testLayer = RuntimeLayer.layerProjectService.pipe(
  Layer.provideMerge(ProjectEnrichmentService.layer),
  Layer.provideMerge(RepositoryIdentityResolver.layer),
  Layer.provideMerge(
    ProjectFaviconResolver.layer.pipe(
      Layer.provide(WorkspacePaths.layer),
      Layer.provide(DeckProjectFileLoader.layer),
    ),
  ),
  Layer.provideMerge(WorkspacePaths.layer),
  Layer.provideMerge(
    ServerSettings.layer.pipe(
      Layer.provide(Layer.merge(ServerSecretStore.layer, ManagedPolicy.layer)),
    ),
  ),
  Layer.provideMerge(SqlitePersistence.layerConfig),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "deck-project-service-test-" })),
  Layer.provideMerge(NodeCrypto.layer),
  Layer.provideMerge(NodeServices.layer),
);

layer(testLayer)("ProjectService.ensureDefaultChatContainer", (it) => {
  it.effect(
    "creates the default Chats container when the Documents/Von/Chats folder does not exist yet",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const projects = yield* ProjectService.ProjectService;
        const documentsDirectory = yield* fs.makeTempDirectoryScoped({
          prefix: "deck-chat-docs-",
        });
        const expectedRoot = path.join(
          documentsDirectory,
          DOCUMENTS_DIRECTORY_NAME,
          DEFAULT_CHAT_CONTAINER_FOLDER,
        );
        expect(yield* fs.exists(expectedRoot)).toBe(false);

        const created = yield* projects.ensureDefaultChatContainer({ documentsDirectory });
        expect(created.title).toBe(DEFAULT_CHAT_CONTAINER_TITLE);
        expect(created.kind).toBe("chat");
        expect(created.isDefaultChat).toBe(true);
        expect(created.workspaceRoot).toBe(path.resolve(expectedRoot));
        expect(yield* fs.exists(expectedRoot)).toBe(true);

        const again = yield* projects.ensureDefaultChatContainer({ documentsDirectory });
        expect(again.id).toBe(created.id);
      }),
  );
});
