import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { DECK_PROJECT_FILE_NAME, type DeckProjectFile } from "@von/contracts";
import { DeckProjectFileFromJson } from "@von/shared/deckProjectFile";

const decodeT3ProjectFileJson = Schema.decodeEffect(DeckProjectFileFromJson);

export class DeckProjectFileLoadError extends Schema.TaggedError<
  DeckProjectFileLoadError,
  { readonly brand: unique symbol }
>()("DeckProjectFileLoadError", {
  operation: Schema.Literals(["read", "decode"]),
  workspaceRoot: Schema.String,
  filePath: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Failed to ${this.operation} ${DECK_PROJECT_FILE_NAME} at ${this.filePath}.`;
  }
}

export class DeckProjectFileLoader extends Context.Service<
  DeckProjectFileLoader,
  {
    /** Never fails; missing/unreadable/invalid files return none, with warnings for invalid files. */
    readonly load: (workspaceRoot: string) => Effect.Effect<Option.Option<DeckProjectFile>>;
  }
>()("von/project/DeckProjectFileLoader") {}

const logT3ProjectFileLoadError = (error: DeckProjectFileLoadError) =>
  Effect.logWarning(error).pipe(
    Effect.annotateLogs({
      operation: error.operation,
      workspaceRoot: error.workspaceRoot,
      filePath: error.filePath,
      errorTag: error._tag,
    }),
  );

/** @public */
export const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const load: DeckProjectFileLoader["Service"]["load"] = Effect.fn("DeckProjectFileLoader.load")(
    function* (workspaceRoot) {
      const filePath = path.join(workspaceRoot, DECK_PROJECT_FILE_NAME);
      const raw = yield* fileSystem.readFileString(filePath).pipe(
        Effect.asSome,
        Effect.catchTags({
          PlatformError: (error) =>
            error.reason._tag === "NotFound"
              ? Effect.succeed(Option.none<string>())
              : logT3ProjectFileLoadError(
                  new DeckProjectFileLoadError({
                    operation: "read",
                    workspaceRoot,
                    filePath,
                    cause: error,
                  }),
                ).pipe(Effect.as(Option.none<string>())),
        }),
      );
      if (Option.isNone(raw)) {
        return Option.none<DeckProjectFile>();
      }
      return yield* decodeT3ProjectFileJson(raw.value).pipe(
        Effect.asSome,
        Effect.catchTags({
          SchemaError: (error) =>
            logT3ProjectFileLoadError(
              new DeckProjectFileLoadError({
                operation: "decode",
                workspaceRoot,
                filePath,
                cause: error,
              }),
            ).pipe(Effect.as(Option.none<DeckProjectFile>())),
        }),
      );
    },
  );

  return DeckProjectFileLoader.of({ load });
});

export const layer = Layer.effect(DeckProjectFileLoader, make);
