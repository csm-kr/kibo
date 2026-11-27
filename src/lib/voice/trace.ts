// VOICE_TRACE=1 (kibo-59 11-27; test tags only, never production, docs/SECURITY.md): one log line per voice event,
// 6 characters of the session id, on one line, capped.

/** The longest line written, with its prefix. */
export const TRACE_LINE_MAX = 300;

export function traceLine(sessionId: string, event: string, text?: string): string {
  const line = `voice trace: s=${sessionId.slice(0, 6)} ${event}${text ? ` ${text.replace(/\s+/g, " ").trim()}` : ""}`;
  return line.length > TRACE_LINE_MAX ? `${line.slice(0, TRACE_LINE_MAX - 1)}…` : line;
}
