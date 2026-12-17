import { AgentFeedbackKind, AgentFeedbackTrace } from "@deckcode/contracts";
import { resolveT3McpToolId } from "@deckcode/shared/deckMcpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({ description: "Deck tool name, `deck` command, or `general`." }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

/** What `deck_feedback` answers: the report, with only the size of what its trace attached. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `deck_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

export const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in Von under Settings > Labs, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `deck feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `deck feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "deck feedback cli";

/** Listed `deck` command paths a report may name. A CLI test keeps this in step with binCli. */
export const DECK_CLI_COMMANDS: ReadonlyArray<string> = [
  "deck",
  "deck help",
  "deck serve",
  "deck app",
  "deck pair",
  "deck auth",
  "deck auth connect-device",
  "deck auth connect-device approve",
  "deck auth connect-device list",
  "deck auth connect-device revoke",
  "deck auth pairing",
  "deck auth pairing create",
  "deck auth pairing list",
  "deck auth pairing revoke",
  "deck auth session",
  "deck auth session issue",
  "deck auth session list",
  "deck auth session revoke",
  "deck environment",
  "deck environment link",
  "deck environment list",
  "deck environment unlink",
  "deck browser",
  "deck browser setup",
  "deck project",
  "deck project add",
  "deck project remove",
  "deck project rename",
  "deck thread",
  "deck thread list",
  "deck thread start",
  "deck thread send",
  "deck thread show",
  "deck feedback",
  "deck feedback list",
  "deck workflow",
  "deck workflow start",
  "deck workflow list",
  "deck workflow show",
  "deck workflow resume",
  "deck workflow cancel",
  "deck workflow signal",
  "deck workflow withdraw",
  "deck workflow questions",
  "deck workflow hooks",
  "deck workflow store",
  "deck workflow store list",
  "deck workflow store set",
  "deck workflow store delete",
  "deck up",
  "deck status",
  "deck service",
  "deck service install",
  "deck service restart",
  "deck service uninstall",
  "deck service status",
  "deck service protect",
  "deck update",
  "deck install",
  "deck uninstall",
  "deck theme",
  "deck theme set",
  "deck theme clear",
  "deck theme show",
  "deck trace",
  "deck trace summary",
  "deck doctor",
  "deck policy",
  "deck policy show",
  "deck policy check",
  "deck policy templates",
  "deck policy settings",
  "deck triage",
  "deck connect",
  "deck connect link",
  "deck connect login",
  "deck connect logout",
  "deck connect publish",
  "deck connect status",
  "deck connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

export const FEEDBACK_SUBJECT_MESSAGE =
  "Set subject to the exact Deck tool name, the deck command, or `general`.";

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `deck-code-direct` for Deck tools it keeps out of Code Mode.
const DECK_PREFIX = /^(?:mcp__deck[-_]?code(?:[-_]direct)?__|deck[-_]?code(?:[-_]direct)?[.:/])/iu;

/** The bare name of a registered Deck tool however a provider prefixed it, else undefined. */
export const resolveT3ToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveT3McpToolId(name) ?? name.replace(DECK_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `deck-code-<thread>_`, underscores and all: the longest name wins.
  if (!/^deck-code-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/** The stored subject, or undefined when the value names no Deck tool, `deck` command, or `general`. */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (subject === "general" || DECK_CLI_COMMANDS.includes(subject)) return subject;
  return resolveT3ToolName(subject, toolNames);
};
