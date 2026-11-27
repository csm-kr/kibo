import { z } from "zod";
import { CommandError } from "@/lib/commands/errors";
import { sessionId } from "@/lib/commands/schemas";
import { bearer, clientIp, fail, ok, parseBody, readJson } from "@/lib/http";
import { checkIpLimit, TRACE_PER_MINUTE } from "@/lib/limits/ip";
import { checkPhone } from "@/lib/session/service";
import { getStore } from "@/lib/store";
import { voiceTrace } from "@/lib/voice/input";
import { TRACE_LINE_MAX, traceLine } from "@/lib/voice/trace";

export { TRACE_LINE_MAX, TRACE_PER_MINUTE };

// VOICE_TRACE=1 (kibo-59 11-27; test tags only, never production, docs/SECURITY.md): one line per voice event from the
// session's phone, so a phone test can be read back from the logs. It only logs: nothing is stored or answered.

const EVENTS = ["user", "kibo", "gate", "press", "release", "lost", "notice"] as const;
/** Phones already checked on this instance ("sessionId bearer"): a transaction per line could hold a command on the
 *  same session for a round trip (kibo-fd). Bounded; a token replaced later still traces, which only writes a log. */
const checked = new Set<string>();
const CHECKED_MAX = 1000;

const bodySchema = z.strictObject({ sessionId, event: z.enum(EVENTS), text: z.string().max(4000).optional() });

export async function POST(req: Request) {
  try {
    if (!voiceTrace()) throw new CommandError("NOT_FOUND", "Not found.");
    checkIpLimit(clientIp(req), "trace");
    const input = parseBody(bodySchema, await readJson(req));
    const key = `${input.sessionId} ${bearer(req)}`;
    if (!checked.has(key)) {
      await checkPhone(getStore(), input.sessionId, bearer(req));
      if (checked.size >= CHECKED_MAX) checked.clear();
      checked.add(key);
    }
    console.info(traceLine(input.sessionId, input.event, input.text));
    return ok({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
