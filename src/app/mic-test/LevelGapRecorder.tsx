"use client";

import { useEffect, useRef, useState } from "react";
import { CARD, FOCUS, PRIMARY, SECONDARY } from "@/components/assistant/styles";
import { greetingClipUrl, loadClip } from "@/lib/voice/greetingClip";
import { cueAt, RECORD_RATE, recordingMarks, recordingName, wavFile, type Cue } from "@/lib/voice/levelGap";
import { downsampleTo16k } from "@/lib/voice/pcm";

// The level-gap recording (src/lib/voice/levelGap.ts): the app's microphone path into memory for a fixed time, then
// a WAV and its marks saved on this phone. The greeting clip is the one the open-microphone phone says first, played
// the way useLiveVoice plays it: a buffer source on the microphone's own AudioContext, straight to the speaker.

const CLIP_URL = greetingClipUrl("greetingDine", "ko", true);
const LENGTHS = [30, 60, 90];
export const HERO = {
  ko: "치즈버거 세트 두 개, 하나는 피클 빼고. 음료는 제로콜라랑 사이다.",
  en: "Two cheeseburger sets, one without pickles, drinks zero cola and cider.",
};
const CUE: Record<Cue, { ko: string; en: string }> = {
  silent: { ko: "조용히 계세요", en: "Stay silent" },
  order: { ko: "지금 주문을 말하세요", en: "Say the order now" },
  again: { ko: "한 번 더 말하세요", en: "Say it once more" },
};

interface Rec {
  ctx: AudioContext;
  stream: MediaStream | null;
  node: AudioWorkletNode | null;
  chunks: Int16Array[];
  samples: number;
  limit: number;
  startedAt: Date;
  /** When the page started and ended the clip, in seconds of recording; the end is null while it plays. */
  clip: [number, number | null] | null;
}

interface Done {
  name: string;
  wav: string;
  json: string;
  seconds: number;
  clip: [number, number] | null;
  clipAsked: boolean;
}

function teardown(r: Rec) {
  if (r.node) r.node.port.onmessage = null;
  r.node?.disconnect();
  r.stream?.getTracks().forEach((t) => t.stop());
  if (r.ctx.state !== "closed") void r.ctx.close().catch(() => {});
}

const round = (s: number) => Math.round(s * 1000) / 1000;

/** Korean first, English under it, as the field testers read it. */
export function Both({ ko, en, big }: { ko: string; en: string; big?: boolean }) {
  return (
    <>
      <span lang="ko" className={`block ${big ? "text-[28px] font-bold leading-tight" : ""}`}>
        {ko}
      </span>
      <span lang="en" className="block text-base text-[#4B463F]">
        {en}
      </span>
    </>
  );
}

export function LevelGapRecorder({ onStart }: { onStart(): void }) {
  const [withClip, setWithClip] = useState(true);
  const [length, setLength] = useState(60);
  const [elapsed, setElapsed] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const rec = useRef<Rec | null>(null);
  const urls = useRef<string[]>([]);

  const forget = () => {
    urls.current.forEach((u) => URL.revokeObjectURL(u));
    urls.current = [];
  };
  useEffect(
    () => () => {
      if (rec.current) teardown(rec.current);
      forget();
    },
    [],
  );

  function finish(r: Rec) {
    if (rec.current !== r) return;
    rec.current = null;
    const latency = typeof r.ctx.outputLatency === "number" ? round(r.ctx.outputLatency) : null;
    teardown(r);
    const end = r.samples / RECORD_RATE;
    const clip: [number, number] | null = r.clip ? [round(r.clip[0]), round(r.clip[1] ?? end)] : null;
    const name = recordingName(r.startedAt, clip);
    const marks = recordingMarks({ startedAt: r.startedAt, samples: r.samples, clipUrl: clip ? CLIP_URL : null, clip, outputLatencyS: latency, userAgent: navigator.userAgent });
    const bytes = wavFile(r.chunks, RECORD_RATE);
    const wav = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "audio/wav" }));
    const json = URL.createObjectURL(new Blob([`${JSON.stringify(marks, null, 1)}\n`], { type: "application/json" }));
    urls.current.push(wav, json);
    setElapsed(null);
    setDone({ name, wav, json, seconds: Math.round(end), clip, clipAsked: withClip });
  }

  async function playClip(r: Rec, clip: Promise<AudioBuffer | null>) {
    const buf = await clip;
    if (!buf || rec.current !== r) return;
    const src = r.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(r.ctx.destination);
    const marks: [number, number | null] = [r.samples / RECORD_RATE, null];
    r.clip = marks;
    src.onended = () => {
      marks[1] = r.samples / RECORD_RATE;
    };
    src.start();
  }

  async function start() {
    onStart();
    forget();
    setDone(null);
    setFailed(false);
    // Made inside the tap, as useLiveVoice does: iOS starts audio only from a user gesture.
    const ctx = new AudioContext();
    void ctx.resume();
    const r: Rec = { ctx, stream: null, node: null, chunks: [], samples: 0, limit: length * RECORD_RATE, startedAt: new Date(), clip: null };
    rec.current = r;
    setElapsed(0);
    const clip = withClip ? loadClip(CLIP_URL) : null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no getUserMedia");
      r.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      });
      await ctx.audioWorklet.addModule("/audio/pcm-recorder-worklet.js");
      const node = new AudioWorkletNode(ctx, "pcm-recorder");
      node.port.onmessage = (e: MessageEvent<Float32Array>) => {
        if (rec.current !== r) return;
        const pcm = downsampleTo16k(e.data, ctx.sampleRate);
        // The clip starts with the first frame kept, so the file holds the room before it too.
        if (r.samples === 0 && clip) void playClip(r, clip);
        r.chunks.push(pcm);
        r.samples += pcm.length;
        setElapsed(Math.floor(r.samples / RECORD_RATE));
        if (r.samples >= r.limit) finish(r);
      };
      ctx.createMediaStreamSource(r.stream).connect(node);
      // The node outputs silence; connecting it keeps the browser pulling audio through it.
      node.connect(ctx.destination);
      r.node = node;
    } catch {
      teardown(r);
      if (rec.current === r) rec.current = null;
      setElapsed(null);
      setFailed(true);
    }
  }

  const recording = elapsed !== null;
  const cue = cueAt(elapsed ?? 0);

  return (
    <section className={`${CARD} flex flex-col gap-3`} aria-labelledby="levelgap-h" data-testid="levelgap">
      <h2 id="levelgap-h" className="text-xl font-bold">
        <Both ko="소리 크기 차이 녹음" en="Level-gap recording" />
      </h2>
      <p className="text-base">
        <Both
          ko="현장 주문 전에 한 번. 키보를 쓸 때처럼 휴대폰을 들고, 주변이 평소대로일 때 녹음해요. 파일은 이 휴대폰에만 저장되고 어디로도 보내지 않아요."
          en="Once, before the field orders. Hold the phone as you will for KIBO while the place goes on. The file is saved on this phone and sent nowhere."
        />
      </p>
      <ol className="list-decimal pl-6 text-base">
        <li>
          <Both ko="처음 10초는 조용히 계세요." en="Stay silent for the first 10 s." />
        </li>
        <li>
          <Both ko="10초쯤과 35초쯤에 이 주문을 말하세요. 말한 시각을 적어 두세요." en="At about 10 s and 35 s say this order, and note the seconds." />
        </li>
      </ol>
      <p className="rounded-[18px] bg-[#F3EEE4] p-3">
        <Both ko={HERO.ko} en={HERO.en} />
      </p>
      <button
        type="button"
        role="switch"
        aria-checked={withClip}
        disabled={recording}
        onClick={() => setWithClip((w) => !w)}
        className={`flex min-h-15 w-full items-center gap-3 rounded-[18px] border-2 border-[#15171C] bg-white px-4 py-2 text-left text-base disabled:opacity-60 ${FOCUS}`}
      >
        <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md border-2 border-[#15171C] text-lg font-bold ${withClip ? "bg-[#3446D4] text-white" : "bg-white"}`}>
          {withClip ? "✓" : ""}
        </span>
        <span>
          <Both ko="시작할 때 인사 음성 틀기 (에코 제거 확인)" en="Play the greeting at the start (echo check)" />
        </span>
      </button>
      <label className="flex min-h-14 items-center justify-between gap-3 text-base">
        <span>
          <Both ko="녹음 길이" en="Length" />
        </span>
        <select
          className={`min-h-14 rounded-[14px] border-2 border-[#15171C] bg-white px-3 text-xl ${FOCUS}`}
          value={length}
          disabled={recording}
          onChange={(e) => setLength(Number(e.target.value))}
        >
          {LENGTHS.map((s) => (
            <option key={s} value={s}>
              {s} s
            </option>
          ))}
        </select>
      </label>
      {recording ? (
        <>
          <div data-testid="levelgap-cue" className="rounded-[18px] border-2 border-[#3446D4] p-3">
            {/* The cue is announced when it changes; the seconds are not, every second. */}
            <span aria-live="polite" className="block">
              <Both ko={CUE[cue].ko} en={CUE[cue].en} big />
            </span>
            <span className="mt-1 block text-base tabular-nums" data-testid="levelgap-elapsed">
              {elapsed} s / {length} s
            </span>
          </div>
          <button type="button" className={`${SECONDARY} flex-col gap-0 py-2`} onClick={() => rec.current && finish(rec.current)}>
            <span lang="ko">녹음 멈추기</span>
            <span lang="en" className="text-base font-normal">
              Stop
            </span>
          </button>
        </>
      ) : (
        <button type="button" className={`${PRIMARY} flex-col gap-0 py-2`} onClick={() => void start()}>
          <span lang="ko">녹음 시작</span>
          <span lang="en" className="text-base font-normal">
            Start recording
          </span>
        </button>
      )}
      {failed && (
        <p aria-live="polite" className="text-base">
          <Both ko="마이크를 열 수 없었어요. 위의 마이크 시험부터 해 보세요." en="The microphone could not start. Try the microphone test above first." />
        </p>
      )}
      {done && (
        <div className="flex flex-col gap-3" aria-live="polite" data-testid="levelgap-done">
          <p className="text-base">
            <Both ko={`${done.seconds}초 녹음했어요.`} en={`Recorded ${done.seconds} s.`} />
          </p>
          <p className="text-base" data-testid="levelgap-clip">
            {done.clip ? (
              <Both
                ko={`인사 음성: ${done.clip[0].toFixed(2)}초부터 ${done.clip[1].toFixed(2)}초까지`}
                en={`Greeting clip: ${done.clip[0].toFixed(2)} s to ${done.clip[1].toFixed(2)} s`}
              />
            ) : done.clipAsked ? (
              <Both ko="인사 음성을 틀지 못했어요." en="The greeting clip could not play." />
            ) : (
              <Both ko="인사 음성 없이 녹음했어요." en="Recorded without the greeting." />
            )}
          </p>
          <a className={`${PRIMARY} flex-col gap-0 py-2`} href={done.wav} download={`${done.name}.wav`}>
            <span lang="ko">녹음 파일 저장</span>
            <span lang="en" className="text-base font-normal">
              Save WAV
            </span>
          </a>
          <a className={`${SECONDARY} flex-col gap-0 py-2`} href={done.json} download={`${done.name}.json`}>
            <span lang="ko">표시 파일 저장</span>
            <span lang="en" className="text-base font-normal">
              Save marks (JSON)
            </span>
          </a>
          <p className="text-base [overflow-wrap:anywhere]">
            <Both
              ko="두 파일을 팀에 보내 주세요. 읽는 명령:"
              en="Send both files to the team. To read it:"
            />
            <code className="mt-1 block text-base">npx tsx spikes/speaker-gate/field/levelgap.mts {done.name}.wav --customer 10-16,35-41</code>
          </p>
        </div>
      )}
    </section>
  );
}
