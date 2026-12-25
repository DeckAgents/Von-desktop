import { formatSpeechTranscript } from "@von/shared/speech";

interface VoiceToken {
  readonly key: string;
  readonly text: string;
  readonly isSpace: boolean;
}

function tokenizePreservingSpace(prefix: string, text: string): VoiceToken[] {
  const tokens: VoiceToken[] = [];
  const pattern = /\S+|\s+/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = match[0];
    tokens.push({
      key: `${prefix}:${match.index}:${value}`,
      text: value,
      isSpace: /^\s+$/.test(value),
    });
  }
  return tokens;
}

/**
 * Renders live formatted dictation text inside the composer with a smooth
 * per-word fade-in animation. Committed words sit at full contrast while
 * tentative words fade in slightly softer until confirmed.
 */
export function LiveVoicePreviewOverlay(props: {
  readonly existingText: string;
  readonly committed: string;
  readonly tentative: string;
  readonly language?: string | undefined;
}) {
  const formattedCommitted = props.committed.trim()
    ? formatSpeechTranscript(props.committed, props.language, undefined, { finalize: false })
    : "";
  const formattedTentative = props.tentative.trim()
    ? formatSpeechTranscript(props.tentative, props.language, undefined, { finalize: false })
    : "";
  const hasExisting = props.existingText.length > 0;
  const needsLeadingSpace =
    hasExisting &&
    !/\s$/.test(props.existingText) &&
    (formattedCommitted.length > 0 || formattedTentative.length > 0);
  const needsMidSpace = formattedCommitted.length > 0 && formattedTentative.length > 0;

  const committedTokens = tokenizePreservingSpace("c", formattedCommitted);
  const tentativeTokens = tokenizePreservingSpace("t", formattedTentative);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute inset-0 overflow-y-auto bg-transparent whitespace-pre-wrap wrap-break-word leading-relaxed text-foreground"
    >
      {hasExisting ? <span>{props.existingText}</span> : null}
      {needsLeadingSpace ? " " : null}
      {committedTokens.map((token) =>
        token.isSpace ? (
          <span key={token.key}>{token.text}</span>
        ) : (
          <span key={token.key} className="animate-von-voice-word inline">
            {token.text}
          </span>
        ),
      )}
      {needsMidSpace ? " " : null}
      {tentativeTokens.map((token) =>
        token.isSpace ? (
          <span key={token.key}>{token.text}</span>
        ) : (
          <span key={token.key} className="animate-von-voice-word inline text-foreground/65">
            {token.text}
          </span>
        ),
      )}
    </div>
  );
}
