"use client";

import { useEffect, useRef, useState } from "react";
import { CARD, FOCUS, PRIMARY, SECONDARY } from "@/components/assistant/styles";
import { wavFile } from "@/lib/voice/levelGap";
import { cueAt, KIBO_GAP_S, PLAYLIST, schedule, TAKES, TALK_OVER_CONSTRAINTS, talkOverMarks, toInt16, type TakeCue, type TakeId } from "@/lib/voice/talkOver";
import { Both, HERO } from "./LevelGapRecorder";

// The talk-over takes (src/lib/voice/talkOver.ts): KIBO's recorded voice plays on the microphone's own AudioContext
// straight to the speaker, as useLiveVoice plays it, and a second recorder taps exactly what goes out. Both recordings
// and the marks stay in memory until the person saves them on this phone.

const TAKE_LABEL: Record<TakeId, { ko: string; en: string }> = {
  over: { ko: "키보가 말하는 중에 주문 말하기", en: "Say the order over KIBO" },
  shortYes: { ko: "키보가 말하는 중에 짧게 대답하기", en: "A short answer over KIBO" },
  move: { ko: "말없이 휴대폰을 가까이 했다가 되돌리기", en: "Move the phone, no talking" },
  neighbour: { ko: "옆 사람도 같이 말하기 (두 명)", en: "With a neighbour talking (two people)" },
};
const CUE: Record<TakeCue, { ko: string; en: string }> = {
  silent: { ko: "조용히 계세요", en: "Stay silent" },
  order: { ko: "지금 주문을 말하세요", en: "Say the order now" },
  yes: { ko: "지금 “네, 결제해 주세요”", en: "Say “Yes, please pay.” now" },
  closer: { ko: "휴대폰을 입 가까이 (10cm)", en: "Bring the phone to 10 cm" },
  back: { ko: "휴대폰을 원래 자리로", en: "Phone back where it was" },
  neighbour: { ko: "옆 사람: 지금부터 끝까지 말하세요", en: "Neighbour: talk from now to the end" },
  end: { ko: "끝났어요", en: "Done" },
};

interface Take {
  ctx: AudioContext;
  stream: MediaStream | null;
  nodes: AudioWorkletNode[];
  mic: { first: number | null; chunks: Float32Array[]; samples: number };
  ref: { first: number | null; chunks: Float32Array[]; samples: number };
  clips: { url: string; sha256: string; startS: number; seconds: number }[];
  cues: { cue: TakeCue; at: number }[];
  stamps: { contextTime: number; performanceTime: number }[];
  startedAt: Date;
  timer: ReturnType<typeof setInterval> | null;
}

interface Saved {
  name: string;
  mic: string;
  ref: string;
  json: string;
  seconds: number;
}

function teardown(t: Take) {
  if (t.timer) clearInterval(t.timer);
  t.nodes.forEach((n) => {
    n.port.onmessage = null;
    n.disconnect();
  });
  t.stream?.getTracks().forEach((x) => x.stop());
  if (t.ctx.state !== "closed") void t.ctx.close().catch(() => {});
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const round = (s: number) => Math.round(s * 10000) / 10000;
const stamp = (ctx: AudioContext) => {
  const s = ctx.getOutputTimestamp?.();
  return s && typeof s.contextTime === "number" && typeof s.performanceTime === "number" ? { contextTime: s.contextTime, performanceTime: s.performanceTime } : null;
};
const two = (n: number) => String(n).padStart(2, "0");

export function TalkOverRecorder({ onStart }: { onStart(): void }) {
  const [take, setTake] = useState<TakeId>("over");
  const [note, setNote] = useState("");
  const [cue, setCue] = useState<TakeCue | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const rec = useRef<Take | null>(null);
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

  function finish(t: Take) {
    if (rec.current !== t) return;
    rec.current = null;
    const end = stamp(t.ctx);
    if (end) t.stamps.push(end);
    const rate = t.ctx.sampleRate;
    const latency = (x: number | undefined) => (typeof x === "number" ? round(x) : null);
    const marks = talkOverMarks({
      take,
      startedAt: t.startedAt,
      rate,
      mic: { firstSampleS: t.mic.first ?? 0, samples: t.mic.samples },
      ref: { firstSampleS: t.ref.first ?? 0, samples: t.ref.samples },
      clips: t.clips,
      cues: t.cues,
      outputTimestamps: t.stamps,
      outputLatencyS: latency(t.ctx.outputLatency),
      baseLatencyS: latency(t.ctx.baseLatency),
      settings: t.stream?.getAudioTracks()[0]?.getSettings() ?? {},
      userAgent: navigator.userAgent,
      note,
    });
    teardown(t);
    const d = t.startedAt;
    const name = `kibo-talkover-${take}-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
    const blob = (bytes: Uint8Array, type: string) => {
      const u = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type }));
      urls.current.push(u);
      return u;
    };
    const wav = (r: Take["mic"]) => blob(wavFile(r.chunks.map(toInt16), rate), "audio/wav");
    setCue(null);
    setSaved({
      name,
      mic: wav(t.mic),
      ref: wav(t.ref),
      json: blob(new TextEncoder().encode(`${JSON.stringify(marks, null, 1)}\n`), "application/json"),
      seconds: Math.round(t.mic.samples / rate),
    });
  }

  async function start() {
    onStart();
    forget();
    setSaved(null);
    setFailed(false);
    // Made inside the tap, as useLiveVoice does: iOS starts audio only from a user gesture.
    const ctx = new AudioContext();
    void ctx.resume();
    const t: Take = {
      ctx,
      stream: null,
      nodes: [],
      mic: { first: null, chunks: [], samples: 0 },
      ref: { first: null, chunks: [], samples: 0 },
      clips: [],
      cues: [],
      stamps: [],
      startedAt: new Date(),
      timer: null,
    };
    rec.current = t;
    setCue("silent");
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("no getUserMedia");
      // KIBO's clips with their hashes, decoded on this context (as useLiveVoice decodes its greeting).
      const clips = Promise.all(
        PLAYLIST.map(async ({ url }) => {
          const bytes = await (await fetch(url)).arrayBuffer();
          const sha256 = hex(await crypto.subtle.digest("SHA-256", bytes));
          return { url, sha256, buf: await ctx.decodeAudioData(bytes.slice(0)) };
        }),
      );
      t.stream = await navigator.mediaDevices.getUserMedia({ audio: TALK_OVER_CONSTRAINTS });
      await ctx.audioWorklet.addModule("/audio/take-recorder-worklet.js");
      const keep = (into: Take["mic"]) => (e: MessageEvent<{ at: number; frame: Float32Array }>) => {
        if (rec.current !== t) return;
        into.first ??= round(e.data.at);
        into.chunks.push(e.data.frame);
        into.samples += e.data.frame.length;
      };
      const micNode = new AudioWorkletNode(ctx, "take-recorder");
      const refNode = new AudioWorkletNode(ctx, "take-recorder");
      micNode.port.onmessage = keep(t.mic);
      refNode.port.onmessage = keep(t.ref);
      ctx.createMediaStreamSource(t.stream).connect(micNode);
      // Both output silence; connected, the browser keeps pulling audio through them.
      micNode.connect(ctx.destination);
      refNode.connect(ctx.destination);
      t.nodes = [micNode, refNode];
      const decoded = await clips;
      if (rec.current !== t) return;
      const first = stamp(ctx);
      if (first) t.stamps.push(first);
      // KIBO starts 0.3 s on, so both recordings hold the room before it.
      let at = ctx.currentTime + 0.3;
      for (const c of decoded) {
        const src = ctx.createBufferSource();
        src.buffer = c.buf;
        src.connect(ctx.destination);
        src.connect(refNode);
        src.start(at);
        t.clips.push({ url: c.url, sha256: c.sha256, startS: round(at), seconds: round(c.buf.duration) });
        at += c.buf.duration + KIBO_GAP_S;
      }
      t.cues = schedule(
        take,
        t.clips.map((c) => ({ at: c.startS, seconds: c.seconds })),
      ).map((c) => ({ cue: c.cue, at: round(c.at) }));
      const end = t.cues[t.cues.length - 1].at;
      t.timer = setInterval(() => {
        if (rec.current !== t) return;
        setCue(cueAt(t.cues, ctx.currentTime));
        if (ctx.currentTime >= end) finish(t);
      }, 100);
    } catch {
      teardown(t);
      if (rec.current === t) rec.current = null;
      setCue(null);
      setFailed(true);
    }
  }

  const recording = cue !== null;

  return (
    <section className={`${CARD} flex flex-col gap-3`} aria-labelledby="talkover-h" data-testid="talkover">
      <h2 id="talkover-h" className="text-xl font-bold">
        <Both ko="키보 말 위에 말하기 녹음" en="Talk-over recording" />
      </h2>
      <p className="text-base">
        <Both
          ko="키보 목소리가 약 13초 나와요. 처음 5초는 조용히, 그다음엔 화면이 시키는 대로 하세요. 녹음 파일 두 개와 표시 파일은 이 휴대폰에만 저장돼요."
          en="KIBO's voice plays for about 13 s. Stay silent for the first 5 s, then do what the screen says. The two recordings and the marks are saved on this phone only."
        />
      </p>
      <fieldset className="flex flex-col gap-2" disabled={recording}>
        <legend className="mb-1 text-base">
          <Both ko="녹음 종류" en="Take" />
        </legend>
        {TAKES.map((id) => (
          <label
            key={id}
            className={`relative flex min-h-15 items-center gap-3 rounded-[18px] border-2 px-4 py-2 text-base ${take === id ? "border-[#3446D4] bg-[#EEF0FC]" : "border-[#15171C] bg-white"}`}
          >
            {/* The radio covers the whole row, so the row is the target and carries the focus ring. */}
            <input
              type="radio"
              name="talkover-take"
              className={`absolute inset-0 h-full w-full cursor-pointer appearance-none rounded-[16px] ${FOCUS}`}
              checked={take === id}
              onChange={() => setTake(id)}
            />
            <span aria-hidden="true" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-[#15171C] bg-white">
              {take === id && <span className="h-3 w-3 rounded-full bg-[#3446D4]" />}
            </span>
            <span>
              <Both ko={TAKE_LABEL[id].ko} en={TAKE_LABEL[id].en} />
            </span>
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1 text-base">
        <span>
          <Both ko="휴대폰 기종과 미디어 볼륨 (예: 갤럭시 S25, 70%)" en="Phone model and media volume (e.g. Galaxy S25, 70%)" />
        </span>
        <input
          type="text"
          value={note}
          disabled={recording}
          onChange={(e) => setNote(e.target.value)}
          className={`min-h-14 rounded-[14px] border-2 border-[#15171C] bg-white px-3 text-xl ${FOCUS}`}
        />
      </label>
      {(take === "over" || take === "neighbour") && (
        <p className="rounded-[18px] bg-[#F3EEE4] p-3">
          <Both ko={HERO.ko} en={HERO.en} />
        </p>
      )}
      {recording ? (
        <>
          <div data-testid="talkover-cue" className="rounded-[18px] border-2 border-[#3446D4] p-3">
            <span aria-live="polite" className="block">
              <Both ko={CUE[cue].ko} en={CUE[cue].en} big />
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
            Start the take
          </span>
        </button>
      )}
      {failed && (
        <p aria-live="polite" className="text-base">
          <Both ko="마이크를 열 수 없었어요. 위의 마이크 시험부터 해 보세요." en="The microphone could not start. Try the microphone test above first." />
        </p>
      )}
      {saved && (
        <div className="flex flex-col gap-3" aria-live="polite" data-testid="talkover-done">
          <p className="text-base">
            <Both ko={`${saved.seconds}초 녹음했어요. 세 파일을 모두 저장해서 팀에 보내 주세요.`} en={`Recorded ${saved.seconds} s. Save all three files and send them to the team.`} />
          </p>
          <a className={`${PRIMARY} flex-col gap-0 py-2`} href={saved.mic} download={`${saved.name}-mic.wav`}>
            <span lang="ko">마이크 녹음 저장</span>
            <span lang="en" className="text-base font-normal">
              Save microphone WAV
            </span>
          </a>
          <a className={`${SECONDARY} flex-col gap-0 py-2`} href={saved.ref} download={`${saved.name}-ref.wav`}>
            <span lang="ko">키보 음성 저장</span>
            <span lang="en" className="text-base font-normal">
              Save KIBO voice WAV
            </span>
          </a>
          <a className={`${SECONDARY} flex-col gap-0 py-2`} href={saved.json} download={`${saved.name}.json`}>
            <span lang="ko">표시 파일 저장</span>
            <span lang="en" className="text-base font-normal">
              Save marks (JSON)
            </span>
          </a>
        </div>
      )}
    </section>
  );
}
