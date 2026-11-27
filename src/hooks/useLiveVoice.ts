"use client";

import type { FunctionCall, FunctionResponse, LiveServerMessage } from "@google/genai";
import { useEffect, useState } from "react";
import type { AgentAction } from "@/lib/agent/actions";
import { offerTracker, type OfferTracker } from "@/lib/agent/offers";
import { aiLanguageField, ApiError, liveToken, sendCommand } from "@/lib/client/api";
import type { SpeechLanguage } from "@/lib/i18n/languages";
import { errorCopy } from "@/lib/i18n/errors";
import { pt } from "@/lib/i18n/phone";
import { holdToTalk } from "@/lib/voice/hold";
import type { VoiceInput } from "@/lib/voice/input";
import { heardLog } from "@/lib/voice/heard";
import { frameDb } from "@/lib/voice/loudGate";
import { LOOK_BACK_FRAMES, openMic, type BargeLog, type TurnLevels } from "@/lib/voice/openMic";
import { playRef } from "@/lib/voice/playRef";
import { CATCH_UP_GAP_MS, END, heldBack } from "@/lib/voice/heldBack";
import { e2eFrame, e2eMarks, e2eOutput, frameRms } from "@/lib/voice/e2eMarks";
import { base64ToFloat32, downsampleTo16k, int16ToBase64 } from "@/lib/voice/pcm";
import { connectRelay, relayCloseOutcome, type LiveLink } from "@/lib/voice/relayLink";
import { runToolCalls } from "@/lib/voice/toolRunner";
import { initialTurns, noiseStep, raiseSeq, turnEvents, turnsReducer, type TurnEvent } from "@/lib/voice/turns";
import type { KioskData, Locale } from "@/types/menu";
import type { CartLine, DineOption, Session, SessionStatus } from "@/types/session";
import { dineNote } from "@/lib/voice/dineNote";
import { greeter, HELD_RESULT, type GreetingTurn } from "@/lib/voice/greeting";
import { loadClip } from "@/lib/voice/greetingClip";
import { scheduleOffers } from "@/lib/voice/offerScheduling";
import { cutOff } from "@/lib/phone/chat";

// The phone's Gemini Live connection (ADR-003, docs/ARCHITECTURE.md "Voice"): audio goes straight to Gemini with a
// one-use token, or through the Vertex relay when /api/live-token says so (ADR-012; the same Live messages, so one
// handler serves both); tool calls go to /api/command. Hold to talk (src/lib/voice/hold.ts), or with VOICE_INPUT=open
// the loudness gate pressing and releasing for the finger (src/lib/voice/openMic.ts); half-duplex, reconnect, then
// text. Audio, transcripts and tokens are never logged.

/** `ready`: connected and waiting for the user to hold the mic; `listening`: the mic is held and goes to Live. */
// "starting": the tap was taken and the microphone is being opened; a hold cannot count yet. "connecting": the
// microphone is open and the connection is being made; what is said in a hold waits for it (I-439).
/** What the open microphone can do now: "cut" KIBO's voice off by talking, nothing ("deaf": KIBO speaks or a reply
 *  is under way and barge-in cannot apply), or "hears" as usual. */
export type Hearing = "cut" | "deaf" | "hears";

export type VoiceState = "off" | "starting" | "connecting" | "ready" | "listening" | "thinking" | "speaking" | "reconnecting" | "error";

export interface LiveVoiceOptions {
  sessionId: string | null;
  deviceToken: string | null;
  kiosk: KioskData;
  locale: Locale;
  /** What the AI speaks and hears, when the user chose a language the screens do not have (14-final:4). */
  language?: SpeechLanguage;
  /** Voice stops when the order is paid or expired. */
  status: SessionStatus | null;
  /** The cartVersion on the confirm card the user is looking at. */
  getCartVersion: () => number;
  /** What it heard, one finished utterance at a time (UX A5). */
  onUserText(text: string): void;
  /** What the AI said, one reply at a time; the only output when `voiceOutput` is off. */
  onAiText(text: string): void;
  /** Voice stopped for good; the screen switches to text and shows `reason`. */
  onFallback(reason: string): void;
  /** Two spoken turns in a row did nothing (UX "Noise"): suggest typing or the buttons. */
  onNoise(): void;
  /** The mic was tapped, not held: say to keep holding while talking. */
  onShortHold?(): void;
  /** A hold could not reach the AI whole (the connection was lost, or took too long): say it again. */
  onMissed?(): void;
  voiceOutput: boolean;
  /** The last utteranceSeq used by typed or spoken turns, shared with the chat so the server sees one counter. */
  utterances: { current: number };
  /** The cart on the screen, so a reported remove or update can name its line. */
  getCart?: () => CartLine[];
  /** The latest session from the stream, so a learned kiosk's next tool call waits for the bridge (I-155). */
  getSession?: () => Session | null;
  /** /demo: each tool call as ids and a result code, for "What the AI did". */
  onAction?: (action: AgentAction) => void;
  /** The AI's first line, said when voice opens; null once anything was said, after the review starts, or off the phone. */
  greeting?: string | null;
  /** That line as a prepared clip (src/lib/voice/greetingClip.ts): the phone says it at once and Live does not. */
  greetingClip?: string | null;
  /** The line is already on screen (an earlier voice start said it and failed): it is said again, not shown again. */
  greetingShown?: boolean;
  /** "open": no press, the gate decides when the microphone goes to Live; a hold still works and wins. Default "hold". */
  input?: VoiceInput;
  /** Open microphone: someone kept talking under the gate's bar for about 3 s while the person could talk (not over
   *  KIBO's voice or a reply under way); suggest talking closer (I-480). */
  onQuiet?(): void;
  /** Open microphone: the customer can cut KIBO's reply off by talking over it (openMic.ts barge-in, I-474). The
   *  server's VOICE_BARGE_IN=off turns it off without a rebuild. */
  bargeIn?: boolean;
  /** Barge-in's cuts so far (went up, found to be echo, turned off), for the screen's diagnostics. */
  onBarge?(log: BargeLog): void;
  /** Open microphone: something said while KIBO spoke neither cut in nor went up (openMic "lost", I-485). */
  onLost?(): void;
  /** Open microphone: what talking does now, on each change (the words under the mic, I-485 and I-492). */
  onHearing?(h: Hearing): void;
  /** Rehearsal only (VOICE_GATE_LOG=1, off by default): each gate turn's levels and verdict go to `window.__kiboGate`,
   *  for scripts/rehearse-open.ts (I-517). Levels only, never audio. */
  gateLog?: boolean;
  /** Open microphone: a spoken confirm was refused as not the customer's yes (toolRunner.ts onConfirmAgain). */
  onConfirmAgain?(): void;
  /** VOICE_TRACE=1 (test tags only): one line per voice event, for the server's log (/api/trace). */
  onTrace?(event: "gate" | "press" | "release" | "kibo", text?: string): void;
}

/** One closed gate turn, as the rehearsal reads it from `window.__kiboGate`. */
function gateLog(entry: TurnLevels & { own: boolean; at: number }) {
  const w = window as unknown as { __kiboGate?: unknown[] };
  (w.__kiboGate ??= []).push(entry);
}

const OUTPUT_RATE = 24000;
/** The mic stays shut this long after the AI voice ends, so the AI does not hear its own tail. */
const MUTE_TAIL_MS = 300;
const MAX_RETRIES = 2;
const RETRY_DELAY_MS = 1000;
/** The SDK's connect waits for setupComplete and never settles if the socket closes first. */
const SETUP_TIMEOUT_MS = 10_000;
/** The relay checks the session and opens Vertex first, with its own 10 s limits; give it room to say why it failed. */
const RELAY_SETUP_TIMEOUT_MS = 15_000;
/** Where pressing the mic stops the AI's voice at once. Not on the order review: only a yes said after the AI finished
 *  (or a tap) confirms there, so the AI's own "say yes" can never come back through the mic as the person's answer;
 *  a hold started while it speaks there begins to send when it has finished. */
const CUT_IN_STATES = new Set<SessionStatus | null>(["connected", "ordering"]);
/** With nothing coming back (a hold without words, a greeting never answered), "thinking" gives way to "ready". */
const ANSWER_WAIT_MS = 5000;
/** A level for VOICE_TRACE's lines. */
const dB = (x: number | null | undefined) => (x === null || x === undefined ? "-" : x.toFixed(1));

interface Run {
  ctx: AudioContext;
  stream: MediaStream | null;
  worklet: AudioWorkletNode | null;
  live: LiveLink | null;
  /** The current connection; callbacks of an older one see another id and do nothing. */
  liveSessionId: string;
  release: (() => void) | null;
  sources: Set<AudioBufferSourceNode>;
  playEnd: number;
  mutedUntil: number;
  /** Runs after a release until the AI answers. */
  answerTimer: ReturnType<typeof setTimeout> | null;
  /** What waited for the connection is going up (heldBack.ts). */
  catching: boolean;
  /** The person cut in: the rest of the running reply is not played. */
  dropReply: boolean;
  /** The reply now was cut off by the customer (cutIn): its text so far shows as unfinished. */
  aiCut: boolean;
  /** Reconnects since the last successful setup. */
  retries: number;
  deadline: number;
  timer: ReturnType<typeof setInterval> | null;
  /** Tool calls run one batch after another. */
  tools: Promise<void>;
  userText: string;
  aiText: string;
  stopped: boolean;
  /** What the phone plays, as a level envelope on the context's clock: barge-in judges the microphone against it. */
  ref: ReturnType<typeof playRef>;
  /** For UX "Noise": the running response answered something the user said, and ran a tool. */
  respHeard: boolean;
  respTools: boolean;
  /** The running response's tool call names; a new array per response, so a late answer still reads its own. */
  respCalls: string[];
  /** A reply that opened the order review (requestCheckout) is under way or still playing: no barge-in over it, even
   *  before the session's status has reached `confirming` (the review's spoken confirm guard). */
  reviewReply: boolean;
  /** Barge-in cut KIBO off and the check after the cut runs: the turn's audio waits in heldBack, none goes up. */
  checking: boolean;
  /** What the AI said aloud for one utteranceSeq, for offerScheduling.ts. */
  said: { seq: number; text: string };
  /** The connection uses an ephemeral token (offerChoices NON_BLOCKING there), not the relay. */
  direct: boolean;
  misses: number;
  /** The dine option the open session knows: pinned with its token, or told since. */
  toldDine: DineOption | null;
  /** Choice buttons offered for the current utterance, across tool call messages and reconnects (offers.ts). */
  offers: OfferTracker;
  /** The greeting, once per voice start (src/lib/voice/greeting.ts). */
  greeter: ReturnType<typeof greeter>;
  /** The phone has said the greeting from its clip, or knows it cannot: Live may be told, or asked to greet. */
  clipDecided: boolean;
  /** The phone's own greeting while it plays: it does not depend on the connection, so a retry lets it finish. */
  clip: AudioBufferSourceNode | null;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The browser will not ask: the microphone opens without a question (false where it cannot be known). */
async function micAllowed(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "microphone" as PermissionName })).state === "granted";
  } catch {
    return false;
  }
}

/** One tab per phone holds Live (docs/SECURITY.md "Reliability"). Resolves to a release function, or null if taken. */
function holdLock(name: string): Promise<(() => void) | null> {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((resolve) => {
    navigator.locks
      .request(name, { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null);
        return new Promise<void>((release) => resolve(() => release()));
      })
      .catch(() => resolve(() => {}));
  });
}

function createVoice(initial: LiveVoiceOptions, show: (s: VoiceState) => void, setSecondsLeft: (n: number | null) => void) {
  let o = initial;
  let run: Run | null = null;
  /** Until the microphone is open the mic says "One moment", whatever the connection does meanwhile: a hold cannot count yet. */
  function setState(s: VoiceState) {
    if (run && !run.stopped && !run.worklet && s !== "starting") return;
    show(s);
  }
  // Survives reconnects and restarts, so utteranceSeq never goes back during this order.
  let turns = initialTurns();
  // Latency marks for the voice E2E (`?e2e=1` only); null otherwise.
  const marks = e2eMarks();
  const hold = holdToTalk();
  // What is said while there is no connection waits here (heldBack.ts).
  const back = heldBack();
  // VOICE_INPUT=open: the gate, the last frames it heard (its look-back reaches into them), and the finger, which wins.
  const mic = openMic();
  /** VOICE_TRACE: the reply's words so far, and what cut it. */
  let replyTrace = "";
  let cutBy: "press" | "barge" | null = null;
  const heard: string[] = [];
  // Barge-in: the frames heard since KIBO began playing (the look-back of a cut-in), and whether the last was deaf.
  const played: string[] = [];
  let wasDeaf = false;
  /** The last `hearing` told (onHearing). */
  let heardAs: Hearing = "hears";
  let finger = false;
  // Whose words each utterance was, and what Live heard, for a spoken confirm (heard.ts; the server decides).
  const said = heardLog();
  // A token sent voice to the relay (Vertex Live): its voice is not the clip's (median pitch 108 to 130 Hz against the
  // clip's 229 Hz en, 207 Hz ko; kibo-fd 11-27), so later voice starts let Live greet itself.
  let relayed = false;

  /** No connection: the first one is being made, or a lost one is being made again. */
  const linkState = (r: Run): VoiceState => (r.retries > 0 ? "reconnecting" : "connecting");

  /** Connected with nothing going on: the mic is held, or waits for a hold. */
  function rest(r: Run) {
    // The gate is shut after a real hold until the reply (openMic.ts): the phone shows it waits, not "ready" (REVIEW-1b 4).
    if (!hold.held && mic.shut()) return awaitAnswer(r);
    if (r.answerTimer) clearTimeout(r.answerTimer);
    r.answerTimer = null;
    setState(hold.held ? "listening" : "ready");
  }

  /** What the mic shows when no event says it: a voice plays, the mic is held, there is no connection, or an answer is due. */
  function settle(r: Run) {
    if (r.sources.size > 0) return setState("speaking");
    if (hold.held) return setState("listening");
    if (!r.live) return setState(linkState(r));
    if (r.answerTimer || turns.responding || back.waiting) return setState("thinking");
    rest(r);
  }

  /** The AI is about to answer (a release, or the greeting): "thinking", and back to "ready" if nothing comes. */
  function awaitAnswer(r: Run) {
    if (r.answerTimer) clearTimeout(r.answerTimer);
    setState("thinking");
    r.answerTimer = setTimeout(() => {
      r.answerTimer = null;
      if (run === r && !r.stopped && !hold.held && !turns.responding && r.sources.size === 0) {
        setState("ready");
        mic.reopen();
      }
    }, ANSWER_WAIT_MS);
  }

  const aiSpeaking = (r: Run) => r.sources.size > 0 || performance.now() < r.mutedUntil;

  function flushUser(r: Run) {
    const text = r.userText.trim();
    r.userText = "";
    if (text) o.onUserText(text);
  }

  function flushText(r: Run) {
    flushUser(r);
    const text = r.aiText.trim();
    r.aiText = "";
    // Cut off by the customer: the bubble must not read as said in full (open-mic polish, 11-27).
    if (text) o.onAiText(r.aiCut ? cutOff(text) : text);
    r.aiCut = false;
  }

  /** `keepClip`: the phone's greeting plays on (a retried connection); Live's own audio stops. */
  function stopPlayback(r: Run, keepClip = false) {
    const clip = keepClip && r.clip && r.sources.has(r.clip) ? r.clip : null;
    // The mute tail is for a voice that was playing. Live's `interrupted` after a cut-in finds nothing playing; a tail
    // then made the gate deaf and closed the customer's turn mid-line (Live run 1, 11-27: the order went up as two).
    const wasPlaying = r.sources.size > (clip ? 1 : 0);
    for (const src of r.sources) {
      if (src === clip) continue;
      src.onended = null;
      try {
        src.stop();
      } catch {
        // Not started yet or already stopped.
      }
    }
    r.sources.clear();
    if (clip) return void r.sources.add(clip);
    r.ref.clear();
    r.clip = null;
    r.playEnd = 0;
    if (wasPlaying) r.mutedUntil = performance.now() + MUTE_TAIL_MS;
  }

  /** The person answered the greeting by a tap (a choice or a dine option): the phone's clip stops. */
  function hush() {
    const r = run;
    if (!r?.clip || r.stopped) return;
    r.playEnd = r.ctx.currentTime;
    // onended takes it out of the sources and settles the mic.
    r.clip.stop();
  }

  /** Frees everything the run holds; safe to call again for resources acquired after a stop. */
  function free(r: Run) {
    r.stopped = true;
    r.liveSessionId = "";
    const live = r.live;
    r.live = null;
    try {
      live?.close();
    } catch {
      // Already closed.
    }
    stopPlayback(r);
    if (r.worklet) {
      r.worklet.port.onmessage = null;
      r.worklet.disconnect();
      r.worklet = null;
    }
    r.stream?.getTracks().forEach((t) => t.stop());
    r.stream = null;
    if (r.ctx.state !== "closed") void r.ctx.close().catch(() => {});
    r.release?.();
    r.release = null;
    if (r.timer) clearInterval(r.timer);
    r.timer = null;
    if (r.answerTimer) clearTimeout(r.answerTimer);
    r.answerTimer = null;
    hold.answered();
    back.clear();
  }

  function end(r: Run, next: "off" | "error", reason?: string) {
    if (r.stopped) return;
    flushText(r);
    turns = turnsReducer(turns, { type: "responseEnd" });
    free(r);
    if (run === r) run = null;
    setSecondsLeft(null);
    setState(next);
    if (reason) o.onFallback(reason);
  }

  function failure(e: unknown): string {
    // This order's own voice is used up, not shared load (I-410).
    if (e instanceof ApiError && e.detail?.limit === "session") return pt("voiceTimeUp", o.locale);
    return failureFor(e instanceof ApiError ? e.code : null);
  }

  function failureFor(code: string | null): string {
    if (code === "RATE_LIMITED") return pt("voiceBusy", o.locale);
    if (code === "UPSTREAM") return errorCopy("UPSTREAM", o.locale);
    return pt("voiceFailed", o.locale);
  }

  function sendAudio(r: Run, data: string) {
    try {
      r.live?.sendRealtimeInput({ audio: { data, mimeType: "audio/pcm;rate=16000" } });
    } catch {
      // The socket is closing; onclose reconnects.
    }
  }

  function sendFrame(r: Run, frame: Float32Array) {
    // Hold to talk: the microphone is used only while the button is held (hold.ts).
    if (!hold.held) return;
    // Half-duplex: nothing goes up while the AI voice plays or just after. Without a connection nothing plays.
    const canSend = !r.live || !aiSpeaking(r);
    // The voice E2E's fake mic loops its sentence; it sends one whole utterance per page (e2eMarks.ts). With an open
    // microphone the gate decides what an utterance is.
    const whole = !marks || !canSend || o.input === "open" || e2eFrame(marks, frameRms(frame), performance.now());
    if (!hold.frame(canSend && whole)) return;
    const data = int16ToBase64(downsampleTo16k(frame, r.ctx.sampleRate));
    // Straight up with a connection and nothing waiting; else behind what waits (heldBack.ts).
    if (r.live && !back.waiting && !r.checking) return sendAudio(r, data);
    // More waits than a connection should ever take: this hold has failed.
    if (!back.add(data)) miss(r);
  }

  /**
   * VOICE_INPUT=open: one microphone frame through the gate, before sendFrame. It hears nothing while the phone's voice
   * plays or a reply it will play is under way (half-duplex, for the whole reply), so neither the greeting clip nor
   * KIBO's answers can open a turn or become the customer's level; the greeting clip's frames only tell the gate how
   * loud the room is (openMic.ts). An opening is a press whose words reach back to
   * where the person began: those frames wait in heldBack and go up at four times real time, the frame now and the
   * ones after behind them (sendFrame). A closing is a release.
   */
  function listen(r: Run, frame: Float32Array, t: number): boolean {
    // Barge-in (I-474): where a press may cut KIBO off, so may the voice. Then the gate is deaf only while KIBO's
    // voice plays (and its mute tail), not for a whole reply: in its pauses and while a tool call runs it hears as
    // usual, and while it plays openMic judges each frame against what plays (playRef.ts).
    const playing = aiSpeaking(r);
    if (!playing && !turns.responding) r.reviewReply = false;
    // Only once a first turn has set the customer's level: before that (Live's own greeting on the relay, a failed
    // clip) a neighbour could open a turn inside it. Once it has turned itself off (openMic.ts), the old half-duplex.
    const canCut = o.bargeIn === true && r.live !== null && CUT_IN_STATES.has(o.status) && r.clip === null && !r.reviewReply && mic.anchored() && !mic.bargeLog().off;
    const deaf = canCut ? playing : playing || (turns.responding && !r.dropReply);
    const step = mic.frame(frameDb(frame), deaf, r.clip !== null, canCut, playing ? r.ref.at(t) : null);
    const hearing: Hearing = canCut && playing ? "cut" : deaf && !canCut ? "deaf" : "hears";
    if (hearing !== heardAs) {
      heardAs = hearing;
      o.onHearing?.(hearing);
    }
    if (deaf && !wasDeaf) played.length = 0;
    wasDeaf = deaf;
    // While the gate is shut nothing is kept, so a turn opening as it ends cannot reach back into it (REVIEW-1b 7).
    if (mic.shut()) heard.length = 0;
    else if (!finger && (!deaf || canCut)) {
      const into = deaf ? played : heard;
      into.push(int16ToBase64(downsampleTo16k(frame, r.ctx.sampleRate)));
      if (into.length > LOOK_BACK_FRAMES) into.shift();
    }
    if (step.kind === "close") {
      said.ended(mic.epoch(), step.own);
      o.onTrace?.("gate", `close own=${step.own} anchor=${dB(step.turn.anchor)} bar=${dB(step.turn.bar)} peak=${dB(step.turn.frames.length ? Math.max(...step.turn.frames) : null)}`);
      if (o.gateLog) gateLog({ ...step.turn, own: step.own, at: Math.round(performance.now()) });
      release(true);
    }
    // The quiet hint only where the person is expected to talk: not over KIBO's voice, nor while a reply is coming.
    else if (step.kind === "hint") {
      if (!playing && !turns.responding && !r.answerTimer) o.onQuiet?.();
    } else if (step.kind === "lost") o.onLost?.();
    else if (step.kind === "bargeHeard" && r.checking) {
      // The customer talked on after KIBO stopped: what waited goes up (the frame loop's catchUp).
      r.checking = false;
      said.spoke(step.own, undefined, mic.epoch());
      o.onBarge?.(mic.bargeLog());
      return true;
    } else if (step.kind === "bargeDropped" && r.checking) {
      // The sound ended with KIBO: its echo, or a person's short line that looked like it. Nothing went up, nothing
      // will (no audio, no end signal), so Live never hears its own voice. The reply stays cut off, so the screen
      // asks to say it again: a person whose line was lost is told, and after echo it is only an invitation to speak.
      r.checking = false;
      back.dropOpen();
      hold.answered();
      o.onMissed?.();
      o.onBarge?.(mic.bargeLog());
      // The reply was cut off and the phone hears again: the pill says listening, as the note asks (QA Q8).
      if (turns.responding && !r.dropReply) setState("thinking");
      else rest(r);
    } else if ((step.kind === "open" || step.kind === "barge") && !hold.held) {
      // The customer talked over KIBO, or the gate opened in a pause of a reply still under way: KIBO stops, as for
      // a press. A cut that looks like KIBO's risen echo holds its turn until the check after it (openMic.ts) says it
      // was a person; any other goes up now.
      o.onTrace?.("gate", `${step.kind} own=${step.own} level=${dB(mic.level())}`);
      if (step.kind === "barge" || (canCut && turns.responding)) cutIn(r, "barge");
      r.greeter.skip();
      hold.press(performance.now());
      r.checking = step.kind === "barge" && step.hold;
      if (!r.checking) said.spoke(step.own, undefined, mic.epoch());
      if (step.kind === "barge") o.onBarge?.(mic.bargeLog());
      // Everything but the frame now: sendFrame takes that one.
      for (const earlier of (step.kind === "barge" ? played : heard).slice(-step.back, -1)) if (!back.add(earlier)) break;
      if (r.answerTimer) clearTimeout(r.answerTimer);
      r.answerTimer = null;
      setState("listening");
      return !r.checking;
    }
    return false;
  }

  /** The hold now down cannot reach Live whole: it ends here, and the screen asks to say it again. */
  function miss(r: Run) {
    back.dropOpen();
    hold.answered();
    o.onMissed?.();
    if (r.live) rest(r);
    else setState(linkState(r));
  }

  /** Sends what waited for the connection, four times faster than it was said, each hold with its end signal. */
  function catchUp(r: Run) {
    if (r.catching) return;
    r.catching = true;
    const live = r.live;
    const step = () => {
      const next = r.live === live && !r.stopped ? back.next() : null;
      if (next === null) return void (r.catching = false);
      if (next === END) {
        endAudio(r);
        if (!hold.held && !turns.responding && r.sources.size === 0) awaitAnswer(r);
      } else sendAudio(r, next);
      setTimeout(step, CATCH_UP_GAP_MS);
    };
    step();
  }

  /** Tells Live the audio of this hold ended: the turn closes without its second of silence. */
  function endAudio(r: Run) {
    try {
      r.live?.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      // The socket is closing; onclose reconnects.
    }
  }

  /** KIBO stops at once and the rest of the reply under way is not played: a press, or the voice (barge-in). */
  function cutIn(r: Run, by: "press" | "barge") {
    cutBy = by;
    r.dropReply = turns.responding;
    r.aiCut = turns.responding;
    stopPlayback(r);
    r.mutedUntil = 0;
  }

  /** The mic button went down. Call from the pointer or key event. */
  function press() {
    const r = run;
    // Before the microphone is open ("starting") nothing could be kept, so that press does not count.
    if (!r || r.stopped || hold.held || !r.worklet) return;
    // Once the person has started to speak, this voice start plays and asks for no greeting (review 11-27).
    r.greeter.skip();
    if (!r.live) {
      // Connecting, or reconnecting: what is said now waits and goes up when the connection opens (heldBack.ts).
      // The phone's own greeting gives way like the AI's voice: the person comes first.
      if (r.sources.size > 0) {
        stopPlayback(r);
        r.mutedUntil = 0;
      }
      if (marks) Object.assign(marks, { open: false, quietSince: null });
      hold.press(performance.now());
      setState("listening");
      return;
    }
    // The person comes first (owner 10-18): the AI stops at once and the rest of its reply is not played.
    if (aiSpeaking(r) && CUT_IN_STATES.has(o.status)) cutIn(r, "press");
    // The fake mic may be mid-sentence: wait for its next silence, then send one whole utterance.
    if (marks) Object.assign(marks, { open: false, quietSince: null });
    hold.press(performance.now());
    if (r.answerTimer) clearTimeout(r.answerTimer);
    r.answerTimer = null;
    // On the review a hold started while the AI speaks shows "speaking" until it has finished.
    if (r.sources.size === 0) setState("listening");
  }

  /** The mic button came up (or the hold was cancelled: the pointer left, the tab went away), or the gate closed. */
  function release(byGate = false) {
    const r = run;
    // A second release (pointer up, then the capture ending) must not undo "thinking".
    if (!hold.held) return;
    const { end, short } = hold.release(performance.now());
    if (!r || r.stopped) return;
    // Told to the greeting too: a tool call that follows these words is the person's, not the greeting's.
    if (end) r.greeter.onMessage([{ type: "userSpeech" }]);
    if (!r.live) {
      // Nothing went up yet: a tap leaves nothing behind, a sentence waits with its end signal.
      if (short) {
        back.dropOpen();
        if (!byGate) o.onShortHold?.();
      } else back.end();
      return setState(linkState(r));
    }
    // The turn closes now, without Live waiting for a second of silence it may never hear in a loud place; behind
    // frames that still wait, the end signal waits too.
    if (back.waiting) back.end();
    else if (end) endAudio(r);
    if (short && !byGate) o.onShortHold?.();
    // The AI's voice is playing: "speaking" stays.
    if (r.sources.size > 0) return;
    // A reply is under way with nothing playing (cut off by this press, or between two chunks): its end moves on.
    if (turns.responding) return setState("thinking");
    if (!end || short) return rest(r);
    awaitAnswer(r);
  }

  function play(r: Run, b64: string) {
    const data = base64ToFloat32(b64);
    if (data.length === 0) return;
    // A 24 kHz buffer in a context at the device rate: the browser resamples on playback.
    const buf = r.ctx.createBuffer(1, data.length, OUTPUT_RATE);
    buf.copyToChannel(data, 0);
    playBuffer(r, buf);
  }

  function playBuffer(r: Run, buf: AudioBuffer): AudioBufferSourceNode {
    const src = r.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(r.ctx.destination);
    const at = Math.max(r.ctx.currentTime, r.playEnd);
    src.start(at);
    if (o.input === "open") r.ref.add(at, buf.getChannelData(0), buf.sampleRate);
    r.playEnd = at + buf.duration;
    r.sources.add(src);
    setState("speaking");
    src.onended = () => {
      r.sources.delete(src);
      if (r.clip === src) r.clip = null;
      if (r.sources.size > 0) return;
      r.mutedUntil = performance.now() + MUTE_TAIL_MS;
      // A gap between audio chunks of one reply keeps "speaking"; turnComplete then moves on.
      if (!r.stopped && !turns.responding) settle(r);
    };
    return src;
  }

  function runTools(r: Run, id: string, calls: FunctionCall[]) {
    const { sessionId, deviceToken } = o;
    if (!sessionId || !deviceToken) return;
    // The seq of the response these calls belong to, taken before any await.
    const utteranceSeq = turns.seq;
    const respCalls = r.respCalls;
    // The greeting's own response asked for something: nothing is run, and the model is told to wait for the user.
    if (r.greeter.holdsTools) {
      const held = calls.map((c) => ({ ...(c.id ? { id: c.id } : {}), name: c.name ?? "", response: HELD_RESULT }));
      r.tools = r.tools.then(() => {
        if (r.liveSessionId !== id || !r.live) return;
        try {
          r.live.sendToolResponse({ functionResponses: held });
        } catch {
          // The socket is closing; onclose reconnects.
        }
      });
      return;
    }
    setState("thinking");
    r.tools = r.tools.then(async () => {
      const responses = await runToolCalls(calls, {
        liveSessionId: id,
        utteranceSeq,
        cartVersion: () => o.getCartVersion(),
        kiosk: o.kiosk,
        locale: o.locale,
        send: (cmd) => sendCommand({ sessionId, token: deviceToken, ...cmd }),
        cart: () => o.getCart?.() ?? [],
        session: () => o.getSession?.() ?? null,
        onAction: (action) => o.onAction?.(action),
        offers: r.offers,
        ...(o.input === "open" ? { heard: () => said.of(utteranceSeq, mic.epoch()), onConfirmAgain: () => o.onConfirmAgain?.() } : {}),
      });
      // After a reconnect the new instructions already hold the cart, so a lost answer loses nothing.
      if (r.liveSessionId !== id || !r.live) return;
      // Read now, after the round trip: by then the response that made these calls has said and called everything.
      const heard = { said: r.said.seq === utteranceSeq ? r.said.text : "", calls: respCalls };
      try {
        r.live.sendToolResponse({ functionResponses: (r.direct ? scheduleOffers(responses, heard) : responses) as FunctionResponse[] });
      } catch {
        // The socket is closing; onclose reconnects.
      }
    });
  }

  /** Counts on from the shared counter and writes back, so typed and spoken turns never reuse a seq. */
  function countTurns(events: TurnEvent[]) {
    turns = events.reduce(turnsReducer, raiseSeq(turns, o.utterances.current));
    o.utterances.current = Math.max(o.utterances.current, turns.seq);
  }

  function onMessage(r: Run, id: string, m: LiveServerMessage) {
    const events = turnEvents(m);
    const wasResponding = turns.responding;
    countTurns(events);
    if (!wasResponding && turns.responding) {
      if (hold.held && r.greeter.holdsTools) {
        // The greeting begins after the person began to talk (I-439): it gives way. It is not played, and Live cuts
        // it off when it hears the person (spikes/crowd-voice/first-press.ts).
        r.dropReply = true;
      } else {
        // The AI began to answer. A hold still down is over: more audio would cut the answer off (hold.ts).
        if (hold.held) setState("thinking");
        if (hold.answered()) endAudio(r);
        mic.answered();
        // A turn the reply cut short ended now: its epoch is the gate's after that close.
        said.ended(mic.epoch());
        said.answered(turns.seq);
      }
      if (r.answerTimer) clearTimeout(r.answerTimer);
      r.answerTimer = null;
    }
    r.greeter.onMessage(events);
    const sc = m.serverContent;
    if (marks) {
      const now = performance.now();
      if (m.toolCall?.functionCalls?.length) e2eOutput(marks, "tool", now);
      if (events.some((e) => e.type === "modelOutput")) e2eOutput(marks, "text", now);
      if (sc?.modelTurn?.parts?.some((p) => p.inlineData?.mimeType?.startsWith("audio/"))) e2eOutput(marks, "audio", now);
    }

    if (m.setupComplete) {
      r.retries = 0;
      // An answer is on its way (the greeting sent as the connection opened): "thinking" goes on.
      if ((r.answerTimer || back.waiting) && !hold.held) setState("thinking");
      // The phone's own greeting may still be playing: "speaking" stays until it ends.
      else if (r.sources.size === 0) rest(r);
    }
    if (events.some((e) => e.type === "userSpeech")) r.respHeard = true;
    if (m.toolCall?.functionCalls?.length) r.respTools = true;
    if (sc?.turnComplete) {
      const n = noiseStep(r.misses, { heard: r.respHeard, tools: r.respTools });
      r.misses = n.misses;
      if (n.suggest) o.onNoise();
    }
    if (sc?.turnComplete || sc?.interrupted) {
      r.respHeard = false;
      r.respTools = false;
      r.respCalls = [];
    }
    if (sc?.inputTranscription?.text) r.userText += sc.inputTranscription.text;
    if (events.some((e) => e.type === "modelOutput")) {
      said.transcript(turns.seq, r.userText);
      flushUser(r);
    }
    if (sc?.outputTranscription?.text) replyTrace += sc.outputTranscription.text;
    if (sc?.outputTranscription?.text && !r.dropReply) {
      r.aiText += sc.outputTranscription.text;
      if (r.said.seq !== turns.seq) r.said = { seq: turns.seq, text: "" };
      r.said.text += sc.outputTranscription.text;
    }
    if (sc?.interrupted) stopPlayback(r);
    if (o.voiceOutput && !r.dropReply) {
      for (const part of sc?.modelTurn?.parts ?? []) {
        if (part.inlineData?.data && part.inlineData.mimeType?.startsWith("audio/")) play(r, part.inlineData.data);
      }
    }
    if (sc?.turnComplete || sc?.interrupted) {
      // "live": Live itself stopped the reply (its own voice detection), not the phone.
      if (replyTrace || sc.interrupted) o.onTrace?.("kibo", `${sc.interrupted ? `cut by ${cutBy ?? "live"}` : "done"} "${replyTrace.trim()}"`);
      replyTrace = "";
      cutBy = null;
      flushText(r);
      r.dropReply = false;
      if (r.sources.size === 0) rest(r);
    }
    const calls = m.toolCall?.functionCalls ?? [];
    for (const c of calls) {
      r.respCalls.push(c.name ?? "");
      if (c.name === "requestCheckout") r.reviewReply = true;
    }
    if (calls.length > 0) runTools(r, id, calls);
    if (m.goAway) void reconnect(r);
  }

  function startClock(r: Run, seconds: number) {
    r.deadline = Date.now() + seconds * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((r.deadline - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left === 0) end(r, "error", pt("voiceTimeUp", o.locale));
    };
    tick();
    r.timer = setInterval(tick, 1000);
  }

  /** Asks /api/live-token how to start and opens a connection. Token errors throw; a dropped socket goes to
   *  reconnect, which asks again, so a key that works again sends the phone back to the direct path. */
  async function connect(r: Run) {
    const { sessionId, deviceToken, locale } = o;
    if (!sessionId || !deviceToken) throw new Error("no session");
    // Only an AI-only language goes along, so a ko/en phone sends what the deployed relay already accepts.
    const aiLang = aiLanguageField({ locale, language: o.language });
    // The token pins the order as it is now; a dine option tapped after this is told to the session (tellDine).
    const dineAtToken = o.getSession?.()?.dineOption ?? null;
    // The SDK loads while the token is on its way (the relay path does not use it).
    const sdk = import("@google/genai");
    sdk.catch(() => {});
    const t = await liveToken({ sessionId, token: deviceToken, locale, ...aiLang });
    if (r.stopped) return;
    r.direct = t.mode === "direct";
    if (t.mode === "relay") relayed = true;
    // The countdown runs from the first token of this start (the relay's arrives when it is ready); reconnects keep it.
    if (t.mode === "direct" && r.deadline === 0) startClock(r, t.voiceSeconds);
    const id = crypto.randomUUID();
    r.liveSessionId = id;
    const setupTimer = setTimeout(
      () => {
        if (r.liveSessionId === id && !r.live) void reconnect(r);
      },
      t.mode === "relay" ? RELAY_SETUP_TIMEOUT_MS : SETUP_TIMEOUT_MS,
    );
    const onmessage = (m: LiveServerMessage) => {
      if (r.liveSessionId === id) onMessage(r, id, m);
    };
    const opened = (live: LiveLink) => {
      clearTimeout(setupTimer);
      if (r.liveSessionId !== id) return live.close();
      r.live = live;
      r.toldDine = dineAtToken;
      const talking = hold.held || back.waiting;
      // The person already talks, or has: their words go up instead of the greeting.
      if (talking) r.greeter.skip();
      const turn = greetingTurn(r);
      // What the phone said itself goes up first, as context: a dine option tapped since then, or the person's
      // words, may answer its question.
      if (turn && !turn.turnComplete) greet(r, turn);
      tellDine(r);
      if (turn?.turnComplete) greet(r, turn);
      if (talking) {
        if (!hold.held) setState("thinking");
        catchUp(r);
      }
    };

    if (t.mode === "relay") {
      // The relay holds the instructions (with the current cart, marked applied) and tools; the device token goes
      // in its first message.
      void connectRelay(t.url, { sessionId, deviceToken, locale, ...aiLang }, {
        onready: (info) => {
          if (r.liveSessionId === id && r.deadline === 0) startClock(r, info.voiceSeconds);
        },
        onmessage,
        onclose: (code) => {
          clearTimeout(setupTimer);
          if (r.liveSessionId !== id) return;
          const outcome = relayCloseOutcome(code);
          if (outcome === "retry") return void reconnect(r);
          end(r, "error", outcome === "timeUp" ? pt("voiceTimeUp", o.locale) : failureFor(outcome));
        },
      }).then(opened);
      return;
    }

    const { GoogleGenAI } = await sdk;
    // Stopped or replaced while the SDK loaded.
    if (r.liveSessionId !== id) return clearTimeout(setupTimer);
    // Model, instructions (with the current cart, marked applied) and tools are pinned in the token.
    const ai = new GoogleGenAI({ apiKey: t.token, httpOptions: { apiVersion: "v1alpha" } });
    ai.live
      .connect({
        model: t.model,
        callbacks: {
          onmessage,
          onclose: () => {
            clearTimeout(setupTimer);
            if (r.liveSessionId === id) void reconnect(r);
          },
          // onclose follows every error.
          onerror: () => {},
        },
      })
      .then(opened)
      .catch(() => {
        clearTimeout(setupTimer);
        if (r.liveSessionId === id) void reconnect(r);
      });
  }

  async function reconnect(r: Run) {
    if (r.stopped) return;
    // Part of what the person said may have gone up on the lost connection, and the rest alone would be a sentence
    // with its head cut off. On a connection that never opened nothing went up, so what waits stays.
    if (r.live && (hold.held || back.waiting)) {
      back.clear();
      hold.answered();
      o.onMissed?.();
    }
    r.catching = false;
    flushText(r);
    // The phone's greeting does not depend on the connection: it finishes (the review of 11-27, finding 2).
    stopPlayback(r, true);
    r.dropReply = false;
    turns = turnsReducer(turns, { type: "responseEnd" });
    const old = r.live;
    r.live = null;
    r.liveSessionId = "";
    try {
      old?.close();
    } catch {
      // Already closed.
    }
    if (r.retries >= MAX_RETRIES) return end(r, "error", pt("voiceFailed", o.locale));
    r.retries++;
    setState(hold.held ? "listening" : r.sources.size > 0 ? "speaking" : "reconnecting");
    await wait(RETRY_DELAY_MS);
    if (r.stopped) return;
    try {
      await connect(r);
    } catch (e) {
      // Only a lost connection is worth another try; a limit or a refusal will not change.
      const retry = !(e instanceof ApiError) || e.code === "NETWORK" || e.code === "INTERNAL";
      if (retry) return reconnect(r);
      end(r, "error", failure(e));
    }
  }

  async function start() {
    const { sessionId, deviceToken } = o;
    if (run || !sessionId || !deviceToken) return;
    // Still inside the tap: iOS plays sound only from an AudioContext made or resumed in a user gesture.
    const ctx = new AudioContext();
    void ctx.resume();
    const r: Run = {
      ctx,
      stream: null,
      worklet: null,
      live: null,
      liveSessionId: "",
      release: null,
      sources: new Set(),
      playEnd: 0,
      mutedUntil: 0,
      answerTimer: null,
      catching: false,
      dropReply: false,
      aiCut: false,
      retries: 0,
      deadline: 0,
      timer: null,
      tools: Promise.resolve(),
      userText: "",
      ref: playRef(),
      aiText: "",
      stopped: false,
      respHeard: false,
      respTools: false,
      respCalls: [],
      reviewReply: false,
      checking: false,
      said: { seq: -1, text: "" },
      direct: false,
      misses: 0,
      toldDine: null,
      offers: offerTracker(),
      greeter: greeter(),
      clipDecided: false,
      clip: null,
    };
    run = r;
    setState("starting");

    r.release = await holdLock(`kibo-live-${sessionId}`);
    if (r.stopped) return free(r);
    if (!r.release) return end(r, "error", pt("voiceOtherTab", o.locale));

    // The first hello (11-26): when the browser will not ask about the microphone, the connection is made and the
    // greeting said while the microphone opens, not after it. When it will ask, both wait for the person's answer:
    // a refusal must not spend a voice start (I-148), and the greeting never talks under the browser's question.
    const begin = () => {
      void connect(r).catch((e) => end(r, "error", failure(e)));
      void sayGreeting(r);
    };
    const allowed = await micAllowed();
    if (r.stopped) return free(r);
    if (allowed) begin();

    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no microphone");
      const recorder = ctx.audioWorklet.addModule("/audio/pcm-recorder-worklet.js");
      recorder.catch(() => {});
      r.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      if (r.stopped) return free(r);
      if (allowed) greetLate(r);
      else begin();
      await recorder;
      if (r.stopped) return free(r);
      const node = new AudioWorkletNode(ctx, "pcm-recorder");
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        const opened = o.input === "open" && listen(r, e.data, ctx.currentTime);
        sendFrame(r, e.data);
        // The look-back waits in heldBack: on an open connection it goes up now.
        if (opened && r.live) catchUp(r);
      };
      ctx.createMediaStreamSource(r.stream).connect(node);
      // The node outputs silence; connecting it keeps the browser pulling audio through it.
      node.connect(ctx.destination);
      r.worklet = node;
    } catch {
      return end(r, "error", pt("voiceNoMic", o.locale));
    }
    // From here on a hold is kept, connection or not.
    settle(r);
  }

  /**
   * The phone says the greeting itself from its prepared clip, while Live still connects; Live is told when it opens
   * (`opened`) and does not say it. Not when Live was already asked to greet (the clip came too late), nor when the
   * person already talks. With the AI voice off the line is only shown, as Live's would be.
   */
  async function sayGreeting(r: Run) {
    // The clip and its line are taken together: if the screen moved on while the clip loaded (a dine option tapped),
    // it is not played, and Live gets the line for the screen now (the review of 11-27, finding 1).
    const url = relayed ? null : o.greetingClip;
    const line = o.greeting ?? null;
    const clip = url ? await loadClip(url) : null;
    if (r.stopped) return;
    const same = o.greetingClip === url && (o.greeting ?? null) === line;
    if (clip && same && !hold.held && !back.waiting && r.greeter.canPlay(line, o.status)) {
      r.greeter.played(line);
      if (!o.greetingShown) o.onAiText(line);
      if (o.voiceOutput) r.clip = playBuffer(r, clip);
    }
    r.clipDecided = true;
    greetLate(r);
  }

  /**
   * What Live gets about the greeting, once per voice start: what the phone said, or the line to say. Null until
   * the microphone is open and the phone has said the greeting or knows it cannot: Live never greets under the
   * browser's question about the microphone, or on top of the phone's own clip.
   */
  function greetingTurn(r: Run): GreetingTurn | null {
    return r.stream && r.clipDecided ? r.greeter.onConnected(o.greeting ?? null, o.status) : null;
  }

  /** The connection was open before the microphone was, or before the clip was decided: Live hears of the greeting now. */
  function greetLate(r: Run) {
    if (!r.live) return;
    const turn = greetingTurn(r);
    if (turn) greet(r, turn);
  }

  /**
   * A dine option set by a tap after the token was issued (P1's mic, then P2's eat-in) goes to the open session as
   * context, without ending a turn, so the model never asks it again (14-final:4). Not a user turn: no utteranceSeq.
   */
  function tellDine(r: Run) {
    const dine = o.getSession?.()?.dineOption ?? null;
    if (!r.live || r.stopped || dine === null || dine === r.toldDine) return;
    try {
      r.live.sendClientContent({ turns: [{ role: "user", parts: [{ text: dineNote(dine) }] }], turnComplete: false });
      r.toldDine = dine;
    } catch {
      // A closing socket: the next connection's token carries the dine option.
    }
  }

  /**
   * The AI speaks first (owner 10-17): the phone's greeting as one text turn when the first connection of this voice
   * start opens, or, when the phone said it from its clip, what it said. Not counted as an utterance (no
   * countTurns), so it can never be the "yes" that confirms.
   */
  function greet(r: Run, turn: GreetingTurn) {
    if (!r.live) return;
    try {
      r.live.sendClientContent(turn);
      // "Thinking" until the greeting is heard: a hold started before it would be ended by it. What the phone said
      // itself gets no answer.
      if (turn.turnComplete) awaitAnswer(r);
    } catch {
      // A closing socket: nothing to greet.
    }
  }

  /** A tapped answer (a choice button) as one user turn on the open connection; false when there is none. */
  function sendText(text: string): boolean {
    const r = run;
    if (!r?.live || r.stopped) return false;
    r.greeter.skip();
    try {
      r.live.sendClientContent({ turns: [{ role: "user", parts: [{ text }] }], turnComplete: true });
    } catch {
      return false;
    }
    flushUser(r);
    countTurns([{ type: "userSpeech" }]);
    said.spoke(true, text);
    r.respHeard = true;
    return true;
  }

  return {
    start,
    sendText,
    hush,
    /** The finger: it always wins over the gate, and what it holds becomes the gate's level (openMic.ts). */
    press() {
      finger = true;
      o.onTrace?.("press");
      mic.press();
      // A gate turn the press cut short ends here, in this epoch, as at 540a1f1; it keeps its verdict (REVIEW-1b 1, 5).
      said.ended(mic.epoch());
      said.pressed();
      // A finger during the check after a voice cut-in: the finger's word wins, and what waited goes up with the hold.
      if (run?.checking) {
        run.checking = false;
        if (run.live) catchUp(run);
      }
      press();
    },
    release() {
      // A release with no finger down (a blur, the dock re-rendering) must not end a turn the gate opened.
      if (!finger) return;
      release();
      finger = false;
      // A real hold (the finger's own 400 ms, with speech) shuts the gate until the reply; a tap changes nothing.
      const real = mic.release();
      said.released(real);
      o.onTrace?.("release", `real=${real}`);
    },
    stop() {
      if (run) end(run, "off");
    },
    update(next: LiveVoiceOptions) {
      if (o.voiceOutput && !next.voiceOutput && run) stopPlayback(run);
      o = next;
      if (run) tellDine(run);
    },
  };
}

export function useLiveVoice(opts: LiveVoiceOptions): {
  state: VoiceState;
  /** Call from a tap: iOS needs a user gesture to start audio. */
  start(): Promise<void>;
  stop(): void;
  /** A tapped answer as one user turn on the open connection; false when there is none (send it as text). */
  sendText(text: string): boolean;
  /** The mic button went down: the microphone goes to Live until `release`. */
  press(): void;
  release(): void;
  /** A tap answered the greeting (a choice or a dine option): the phone's clip stops. */
  hush(): void;
  secondsLeft: number | null;
} {
  const [state, setState] = useState<VoiceState>("off");
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [voice] = useState(() => createVoice(opts, setState, setSecondsLeft));

  useEffect(() => {
    voice.update(opts);
  });

  // The greeting clip is a static file: ready before the tap, and no voice start is spent on a page view.
  useEffect(() => {
    if (opts.greetingClip) void loadClip(opts.greetingClip);
  }, [opts.greetingClip]);

  // [Try again] unmounts the panel, which stops voice too.
  useEffect(() => () => voice.stop(), [voice]);

  useEffect(() => {
    if (opts.status === "paid" || opts.status === "expired") voice.stop();
  }, [opts.status, voice]);

  // A hold cannot outlive the screen: the tab hidden or the window out of focus releases it.
  useEffect(() => {
    const release = () => voice.release();
    const hidden = () => document.hidden && voice.release();
    window.addEventListener("blur", release);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("blur", release);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [voice]);

  return { state, start: voice.start, stop: voice.stop, sendText: voice.sendText, press: voice.press, release: voice.release, hush: voice.hush, secondsLeft };
}
