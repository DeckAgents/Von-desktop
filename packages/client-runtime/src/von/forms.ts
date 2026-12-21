import type { ProviderUserInputAnswers } from "@deckcode/contracts";

import type { VonHttpClient } from "./http.ts";

/** Wire types for `Form.Value`, `Form.Answer`, and `Form.Reply` (`packages/schema/src/form.ts`). */
export type VonFormAnswerValue = string | number | boolean | ReadonlyArray<string>;
export type VonFormAnswer = Readonly<Record<string, VonFormAnswerValue>>;

export interface ReplyVonFormInput {
  readonly sessionID: string;
  readonly formID: string;
  readonly answers: ProviderUserInputAnswers;
  readonly signal?: AbortSignal | undefined;
}

export interface CancelVonFormInput {
  readonly sessionID: string;
  readonly formID: string;
  readonly message?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}

/**
 * Normalize desktop `ProviderUserInputAnswers` (`Record<string, unknown>`) into
 * Von's `Form.Answer` wire shape without fabricating keys or coercing invalid
 * types silently.
 */
export function normalizeVonFormAnswer(answers: ProviderUserInputAnswers): VonFormAnswer {
  const normalized: Record<string, VonFormAnswerValue> = {};
  for (const [key, value] of Object.entries(answers)) {
    if (value === undefined) continue;
    if (typeof value === "string" || typeof value === "boolean") {
      normalized[key] = value;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      normalized[key] = value;
      continue;
    }
    if (
      Array.isArray(value) &&
      value.every((entry): entry is string => typeof entry === "string")
    ) {
      normalized[key] = value;
      continue;
    }
    throw new TypeError(
      `Unsupported form answer value for field "${key}": expected string, finite number, boolean, or string[].`,
    );
  }
  return normalized;
}

/**
 * Submit an answer to a pending Von form, forwarding `sessionID` and `formID`
 * unchanged.
 */
export async function replyVonForm(
  http: Pick<VonHttpClient, "replyForm">,
  input: ReplyVonFormInput,
): Promise<void> {
  const answer = normalizeVonFormAnswer(input.answers);
  await http.replyForm(input.sessionID, input.formID, { answer }, input.signal);
}

/**
 * Cancel a pending Von form, forwarding `sessionID` and `formID` unchanged.
 */
export async function cancelVonForm(
  http: Pick<VonHttpClient, "cancelForm">,
  input: CancelVonFormInput,
): Promise<void> {
  const message =
    typeof input.message === "string" && input.message.length > 0 ? input.message : undefined;
  await http.cancelForm(input.sessionID, input.formID, message, input.signal);
}
