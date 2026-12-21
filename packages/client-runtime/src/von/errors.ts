import { mFallback, msg } from "gt-i18n";
import * as Schema from "effect/Schema";
import * as RpcClientError from "effect/rpc/RpcClientError";

import { translatableDetail } from "../errors/translatable.ts";
import { ConnectionBlockedError, ConnectionTransientError } from "../connection/model.ts";

/**
 * Error tagged identically to `ConnectionBlockedError` (`reason: "unsupported"`)
 * so callers and UI layers render the standard "host does not support this" path
 * established in `connection/compatibility.ts` and `state/outdatedServerUpdate.ts`.
 */
export class VonUnsupportedError extends Schema.TaggedError<VonUnsupportedError>()(
  "VonUnsupportedError",
  {
    reason: Schema.Literal("unsupported"),
    tag: Schema.String,
    detail: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.detail;
  }
}

export class VonHttpError extends Schema.TaggedError<VonHttpError>()("VonHttpError", {
  status: Schema.Number,
  method: Schema.String,
  path: Schema.String,
  body: Schema.String,
}) {
  override get message(): string {
    return this.body.length > 0
      ? `Von HTTP ${this.method} ${this.path} failed (${this.status}): ${this.body}`
      : `Von HTTP ${this.method} ${this.path} failed (${this.status}).`;
  }
}

export function isVonUnsupportedError(error: unknown): error is VonUnsupportedError {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "VonUnsupportedError"
  );
}

export function isVonHttpError(error: unknown): error is VonHttpError {
  return (
    typeof error === "object" && error !== null && "_tag" in error && error._tag === "VonHttpError"
  );
}

export function vonUnsupportedRpcError(
  tag: string,
  detail = mFallback(msg('The Von service does not support "{tag}".', { tag })),
): RpcClientError.RpcClientError {
  const cause = new VonUnsupportedError({
    reason: "unsupported",
    tag,
    detail,
  });
  return new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({
      message: detail,
      cause,
    }),
  });
}

export function vonTransportRpcError(
  message: string,
  cause?: unknown,
): RpcClientError.RpcClientError {
  return new RpcClientError.RpcClientError({
    reason: new RpcClientError.RpcClientDefect({
      message,
      cause,
    }),
  });
}

export function vonBlockedUnsupportedError(hostLabel: string, detail: string) {
  return new ConnectionBlockedError({
    reason: "unsupported",
    ...translatableDetail(
      msg("This client is not supported by {host}. {detail}", { host: hostLabel, detail }),
    ),
    hop: "server",
    via: "direct",
  });
}

export function vonTransientError(detail: string, httpStatus?: number) {
  return new ConnectionTransientError({
    reason: httpStatus !== undefined ? "remote-unavailable" : "transport",
    detail,
    hop: "server",
    via: "direct",
    ...(httpStatus !== undefined ? { httpStatus } : {}),
  });
}
