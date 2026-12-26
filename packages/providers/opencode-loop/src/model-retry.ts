// 1:1 port of D:\Opencode\packages\core\src\model-retry.ts

import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Pull from "effect/Pull";
import * as Schedule from "effect/Schedule";
import { AIError } from "./types.ts";

export interface RetryInput {
  readonly cause: AIError;
  readonly retry: boolean;
}

export interface RetryDecision {
  readonly attempt: number;
  readonly delay: number;
  readonly retry: boolean;
}

/** Bound provider-requested delays so a hostile or buggy retry-after cannot stall a call for hours. */
export const RETRY_AFTER_MAX = Duration.toMillis("15 minutes");

const retryAfter = (input: RetryInput): number | undefined => {
  if (input.cause.reason._tag === "RateLimit" || input.cause.reason._tag === "Provider") {
    return input.cause.reason.retryAfterMs === undefined
      ? undefined
      : Math.min(input.cause.reason.retryAfterMs, RETRY_AFTER_MAX);
  }
  return undefined;
};

// Exponential from 2s capped at 10s per gap, for 10 retries: 2, 4, 8, then 10 * 7, about 84s of
// waiting when every attempt fails (67-101s with jitter).
const schedule = Schedule.max([
  Schedule.min([Schedule.exponential("2 seconds"), Schedule.spaced("10 seconds")]),
  Schedule.recurs(10),
]).pipe(
  Schedule.jittered,
  Schedule.setInputType<RetryInput>(),
  Schedule.modifyDelay(({ input, duration: delay }) => {
    const minimum = retryAfter(input);
    const duration = minimum === undefined ? delay : Duration.max(delay, Duration.millis(minimum));
    return Effect.succeed(Duration.millis(Math.ceil(Duration.toMillis(duration))));
  }),
);

// Unreachable network failures get their own budget: exponential from 2s capped at 30s per gap,
// for up to an hour after the first one.
const UNREACHABLE_CODES = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ENETDOWN",
]);
export const UNREACHABLE_WINDOW = Duration.hours(1);
const UNREACHABLE_GAP_MAX = 30_000;

/** Whether the failure says this machine has no network path to the provider's host. */
export const isUnreachable = (error: AIError): boolean =>
  error.reason._tag === "Network" &&
  error.reason.code !== undefined &&
  UNREACHABLE_CODES.has(error.reason.code);

// A certificate failure is permanent until the trust store changes, so another attempt cannot fix it.
const CERTIFICATE_FAILURE =
  /(?:ERR_CERT_|ERR_TLS_CERT_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT|CERT_HAS_EXPIRED|CERT_NOT_YET_VALID|CERT_SIGNATURE_FAILURE|CERT_REVOKED|HOSTNAME_MISMATCH|UNKNOWN_CA|certificate verify failed|self[ -]signed certificate)/i;

/** Whether the failure is certificate validation that another attempt cannot fix. */
export const isCertificateFailure = (reason: AIError["reason"]): boolean =>
  reason._tag === "Network" && CERTIFICATE_FAILURE.test(`${reason.code ?? ""} ${reason.message}`);

const unreachableSchedule = Schedule.max([
  Schedule.min([
    Schedule.exponential("2 seconds"),
    Schedule.spaced(Duration.millis(UNREACHABLE_GAP_MAX)),
  ]),
  Schedule.during(UNREACHABLE_WINDOW),
]).pipe(
  Schedule.jittered,
  Schedule.setInputType<RetryInput>(),
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(
      Duration.millis(Math.min(Math.ceil(Duration.toMillis(duration)), UNREACHABLE_GAP_MAX)),
    ),
  ),
);

// A timed-out attempt already waited minutes before failing, so cap those attempts well below general budget.
export const MAX_TIMEOUT_RETRIES = 3;

export const policy = Effect.gen(function* () {
  const step = yield* Schedule.toStep(schedule);
  const unreachable = yield* Schedule.toStep(unreachableSchedule);
  let attempt = 1;
  let timeouts = 0;
  return (input: RetryInput): Effect.Effect<RetryDecision | undefined> =>
    Effect.gen(function* () {
      if (isCertificateFailure(input.cause.reason)) return undefined;
      const now = yield* Clock.currentTimeMillis;
      const next = yield* (input.retry && isUnreachable(input.cause) ? unreachable : step)(
        now,
        input,
      ).pipe(Pull.catchDone(() => Effect.undefined));
      if (!next) return undefined;
      const [, duration] = next;
      attempt++;
      if (input.cause.reason._tag === "Timeout") timeouts++;
      return {
        attempt,
        delay: Math.ceil(Duration.toMillis(duration)),
        retry: input.retry && timeouts <= MAX_TIMEOUT_RETRIES,
      };
    });
});
