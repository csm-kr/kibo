# bargein: voice barge-in judged offline

Replays of the phone's barge-in (I-474) before any Live run. The build's own `openMic.ts` and `playRef.ts` (`cd8ca90` on feat/field-open) are driven the way `useLiveVoice.ts` `listen()` drives them, over rebuilt microphone signals that carry KIBO's echo. No API calls. kibo-fd, 11-27.

Verdict on `cd8ca90`: no-go for a Live run. G1 passes; G2 and G3 fail as written (G2b passes, G3b fails), and a 10 dB rise in the coupling makes KIBO cut itself off for the rest of the session. The number for the owner's phone is levelgap.mts's barge-in reading, from a greeting played with nobody talking: 18 dB or more (8 measured, plus 10 assumed for the phone moving in the hand).

Verdict on `5035e5a` (kibo-1b's echo check, the best of the copies below; full run): no-go by bar R. kibo-59 accepted that at about 10:55 KST on 11-27, so barge-in stays off and there is no Live run.
- It passes R1, R5, G1 and G2b.
- It fails R2 at one cell, R3 in one row and in its second clause, and R4 on lines that end soon after the cut.
- A person's short line dropped as echo makes the next order line lose its start (`cascade.mts`), which blocks by kibo-59's reading.
- No level-only rule holds both R3 and the cascade: the relearn is what holds R3, and relearning from a person is what makes the cascade. See "The echo check" below.

Override, recorded by kibo-59 on 11-27 at about 11:40 KST: Live run 1 goes ahead on `5035e5a`'s rule as a probe of the cut-in path. The reason: today's product keeps the start of an order line said over KIBO in 0 of 277 (`cascade.mts` section 4, the half-duplex control on the sessions where the short line was dropped; the line reached Live at all in 69%) and on Live in 0 of 12, so the cascade (92%, 85% at -15 dB) is a limit by the 10:04 rule. R2, R3 and R4 stay FAIL as printed. What is worse than today: KIBO stopped mid-reply by a dropped short line, and up to 3 self-cuts on the -12 to -2 jump row.

Go bar restated by kibo-59 on 2026-11-27 at about 10:04 KST, after the cd8ca90 run and before any rerun (bar "R"; G1-G3 as written are still printed beside it). All must hold on kibo-1b's fix commit for Live run 1:
- R1: steady coupling -40 to -5 dB, all delays, both echo models: 0 false cut-ins with nobody talking and with only the neighbour.
- R2: the order lines only (hero-en, enrol-en, hero-ko, enrol-ko) cut in at least 95% with the start kept at least 95%, at every coupling from -40 to -15 dB.
- R3: coupling jump of +10 dB, at every reading from 8 dB down to 0 and below: at most 2 self-cuts per session, then barge-in is off for that session and no further reply is cut. In sessions with no jump it never turns itself off.
- R4: of real customer cut-ins on order lines, including a line that ends within 0.3 s of the cut, at most 2% are classed as echo and dropped. The rate for short words is reported, not gated.
- R5: a dropped echo turn sends Live at most the look-back plus the trigger window of KIBO's own voice (seconds reported).
- Reported as numbers, not gates: the cut-in rate of pay/yes-type lines, the late-cut band by levelgap reading, and bursts of 0.35 s or more cutting KIBO off.
- A short-line lever goes into a build only if it lifts pay-en and yes-en over 80% while R1, R3 and the 0.25 s burst (at most 1 of 48) hold and the neighbour alone never cuts in.

- `bargein.mts` builds the sessions and prints every table. The go criteria were written in its header before the first full run.
- `session.ts` is the phone's loop: deaf while a source plays plus a 300 ms tail (no tail after a cut), the reference added at each start and cleared on a cut, and the echo D ms late.
- `echo.ts` holds KIBO's voice (six Live greeting clips, 4.8-6.9 s, played at -24 dBFS) and the echo models. "clean" is a scaled copy. "speaker" adds tanh soft clipping, a 300 Hz high-pass and a 0.3 s Schroeder room tail 10 dB under the dry signal.
- `burst.mts` checks short loud sounds (noise bursts of 150-450 ms) over KIBO's reply, at fixed levels and then at levels relative to the gate's anchored level, with how many cuts reached Live; `burst.txt` is its output for `cd8ca90` and the need6 copy.
- `bargein.mts` sections 12-16 score bar R. A build has the echo check when its `openMic()` has `bargeLog()`. A cut then holds the turn, and a cut-in counts only when the check sends it. Section 13 adds lines that end soon after the cut: hero-en cut to its first 0.6, 0.8, 1.0 and 1.2 s from the onset (20 ms fade). It also adds the one-word answers "Yes." and its Korean counterpart "ne" (word-ne-ko), from the bench TTS when its folder is there.
- `cascade.mts` runs paired sessions where the only difference is a person's short line dropped as echo, once or twice, and reports what happens to the next order line; `cascade-5035e5a.txt` is its output.
- `session.ts` also takes customer lines placed relative to a reply's start, since a cut moves every later reply. It counts a barge with `hold: false` as sent at once: in `5035e5a`, a cut that does not look like echo goes up with no check.
- `bargein-5035e5a.txt` and `burst-5035e5a.txt` are the full outputs for `5035e5a`.
- `bargein.txt` is the output for `cd8ca90`. The `cand-*.txt` files each change one constant on a copy: `need6` (BARGE_NEED 6) is a full run; `anchor9` (BARGE_UNDER_ANCHOR_DB 9) and `learnover` (coupling also learnt from frames over the bar) are `--quick` runs.

Reproduce from the repo root (macOS `sed -i ''`; on Linux drop the `''`):

```
D=$(mktemp -d); git archive cd8ca90 src/lib/voice/loudGate.ts src/lib/voice/openMic.ts src/lib/voice/playRef.ts e2e/fixtures/open public/audio/greeting | tar -x -C $D
B=spikes/speaker-gate/field/bargein
npx tsx $B/bargein.mts --field $D > $B/bargein.txt
C=$(mktemp -d); cp $D/src/lib/voice/{loudGate,openMic,playRef}.ts $C/
sed -i '' 's/^export const BARGE_NEED = 8;/export const BARGE_NEED = 6;/' $C/openMic.ts
npx tsx $B/bargein.mts --field $D --gate $C/loudGate.ts > $B/cand-need6.txt
# anchor9: on a fresh copy, sed 's/^export const BARGE_UNDER_ANCHOR_DB = 6;/export const BARGE_UNDER_ANCHOR_DB = 9;/'
# learnover: on a fresh copy, sed 's/    if (!isOver \&\& ref !== null/    if (ref !== null/'
# both with --quick
npx tsx $B/burst.mts --field $D --gate $D/src/lib/voice/loudGate.ts --gate $C/loudGate.ts > $B/burst.txt
E=$(mktemp -d); git archive 5035e5a src/lib/voice/loudGate.ts src/lib/voice/openMic.ts src/lib/voice/playRef.ts e2e/fixtures/open public/audio/greeting | tar -x -C $E
npx tsx $B/bargein.mts --field $E > $B/bargein-5035e5a.txt
npx tsx $B/burst.mts --field $E > $B/burst-5035e5a.txt
npx tsx $B/cascade.mts --field $E > $B/cascade-5035e5a.txt
# shape.mts and umodel.mts: each build is cd8ca90's three voice files plus its patch; the outputs drop no lines
for v in a18-arm24 e1 e1t e1p e2 e2b e2bu; do G=$(mktemp -d); git archive cd8ca90 src/lib/voice/loudGate.ts src/lib/voice/openMic.ts src/lib/voice/playRef.ts | tar -x -C $G; (cd $G && patch -s -p1) < $B/builds/$v.patch; eval "G_${v//-/_}=$G/src/lib/voice/loudGate.ts"; done
npx tsx $B/shape.mts --field $D --gate $G_a18_arm24 --quick --only 1 > $B/shape-a18-arm24.txt
npx tsx $B/shape.mts --field $D --gate $G_e1 --quick --only 1 > $B/shape-e1.txt   # likewise e1t, e1p
npx tsx $B/shape.mts --field $D --gate $G_e2 --quick > $B/shape-e2.txt            # likewise e2b
npx tsx $B/shape.mts --field $D --gate $G_e2bu --quick --only f1,f2 > $B/shape-e2bu.txt
npx tsx $B/umodel.mts --field $D --gate $G_e1 > $B/umodel.txt
# Short lines on 5035e5a: each build is 5035e5a's three voice files plus builds/s-<v>.patch; F2 runs on 8670280's fixtures (pay-ko, the longer yes-ko)
H=$(mktemp -d); git archive 8670280 e2e/fixtures/open public/audio/greeting | tar -x -C $H
K_5035e5a=$E/src/lib/voice/loudGate.ts
for v in long longk long8k near9 long9 long9k; do G=$(mktemp -d); git archive 5035e5a src/lib/voice/loudGate.ts src/lib/voice/openMic.ts src/lib/voice/playRef.ts | tar -x -C $G; (cd $G && patch -s -p1) < $B/builds/s-$v.patch; eval "K_$v=$G/src/lib/voice/loudGate.ts"; done
for v in 5035e5a long longk long8k near9 long9 long9k; do eval "g=\$K_$v"; npx tsx $B/shape.mts --field $H --gate $g --quick --only f2 --short pay-en,yes-en,pay-ko,yes-ko,word-yes-en,word-ne-ko,hero-en-600,hero-en-800; echo; done | sed '$d' > $B/short-f2.txt
for v in 5035e5a longk long8k near9 long9; do eval "g=\$K_$v"; npx tsx $B/bargein.mts --field $D --gate $g --quick > $B/short-bench-$v.txt; done
npx tsx $B/burst.mts --field $D --gate $K_5035e5a --gate $K_long --gate $K_longk --gate $K_long8k --gate $K_near9 --gate $K_long9 --gate $K_long9k > $B/short-burst.txt
# 1420239 (the lost step): every table but the build line is 5035e5a's; then the lost counts
L=$(mktemp -d); git archive 1420239 src/lib/voice/loudGate.ts src/lib/voice/openMic.ts src/lib/voice/playRef.ts | tar -x -C $L
npx tsx $B/bargein.mts --field $D --gate $L/src/lib/voice/loudGate.ts --quick | sed 1d | diff - <(sed 1d $B/short-bench-5035e5a.txt)   # likewise burst.mts and cascade.mts --quick against $K_5035e5a
npx tsx $B/lost.mts --field $D --gate $L/src/lib/voice/loudGate.ts > $B/lost-1420239.txt
npx tsx $B/lost.mts --field $D --gate $L/src/lib/voice/loudGate.ts --barge-off > $B/lost-1420239-off.txt
# The owner's talk-over takes (files from the phone, in a fresh folder): analysis, then replays on the builds named
npx tsx $B/take.mts <dir>/kibo-talkover-*.json --gate $K_5035e5a --gate $G_e2b
```

Each output starts with the sha1 of the gate, openMic and playRef files it ran. Section 10 and section 13's one-word answers need the bench TTS folder, which is git-ignored; without it, section 10 prints "skipped" and section 13 leaves the words out. A full run of `bargein.mts` takes about 10 minutes, `cascade.mts` about 2.

What `bargein.txt` says:
- Steady coupling: 0 false cut-ins in 301 min of KIBO's replies, at every coupling from -40 to -5 dB, at 40/120/250 ms, with both echo models, whether nobody was talking or only the neighbour was. At 0 dB the zero means little: the clip's echo became the room's level, the customer's first order did not anchor (99% of sessions clean, 74% speaker), and barge-in was seldom armed.
- The order lines (hero-en, enrol-en; customer at -26 dBFS, neighbour at -36) cut in 100% of the time with the start kept in 97-100%, at a median 0.50-0.61 s after the onset, up to -15 dB coupling. At -10 dB they cut in 94% but the start is kept in only 49-86%; at 0 dB they cut in 0-1%.
- Short lines over KIBO almost never cut in: pay-en 0-1%, yes-en 0-29%. Each is two short phrases, so no 15-frame window holds 8 frames within 6 dB of the anchor, even with no echo.
- Fail-safe: as the coupling rises the rule goes silent; it does not misfire. Between "works" and "silent" there is a band 10-15 dB wide where it cuts in late and loses the start.
- Echo later than the window (300 or 400 ms): the order lines cut in as they do at 40-250 ms. One false cut-in rate appeared, 0.5 per minute, at 400 ms with the speaker model and 0 dB coupling.
- The coupling jumps 10 dB after two replies: once the jumped echo is within about 7 dB of the customer (levelgap reading 7 dB or less), KIBO cuts itself off: at 2 dB in 97 of the 108 replies after the jump, from 0 dB in all 108. It does not recover. Learning the coupling from frames over the bar as well does not cure this (`cand-learnover.txt`), because a reply is cut about 8-15 frames in and the first 8 frames of each stretch are not learnt.
- Any sound of 0.35 s or more at the customer's level cuts KIBO off: 96 of 96 bursts at 350-450 ms (`burst.txt`). A 0.25 s one cut in 1 of 48.
- `cand-need6.txt`: still 0 false cut-ins in 301 min. pay-en cuts in 56-65% and yes-en 76-96%. But a 0.25 s burst now cuts KIBO off in 47 of 48, and the jump's false cut-ins begin at a reading of 8 dB instead of 6-7 dB. Not as is.
- `cand-anchor9.txt`: the neighbour alone cut in, 0.28-0.55 per minute. Rejected.
- At the same echo dBFS, the played level does not matter (section 6). The number that transfers is levelgap.mts's barge-in reading.

The echo check:
- `c679531` as committed: a cut stops KIBO and holds the turn. After 7 frames of KIBO's tail, 2 frames within 6 dB of the anchor in the next 8 send it. Otherwise it is dropped. A drop counts as echo when the run began in KIBO's first 12 frames, and the learnt coupling is then replaced. Barge-in goes off after 2 echo drops or 3 unknown ones. On it, 473 of 887 order-line cut-ins were dropped (53%).
- Copies of it, each a change on top of the last unless it says otherwise. R4 is the count of order-line cut-ins dropped, of 887. R3 is the worst jump session's self-cuts and the echo cuts sent to Live, over 108 jump sessions.
  - Check to frame 30 (`CHECK_FRAMES` 23): R4 296 (33%); R3 worst 3, 0 sent. Echo that begins after a pause in KIBO's voice is not "early", so it is not counted toward turning off.
  - The same with the check's bar at anchor -9 or -12 instead of -6: R4 165 (19%) and 61 (7%); R3 worst 4, with 18 and 94 sent. The neighbour lifts echo cuts over the bar. Keep -6.
  - Cuts that are not early sent at frame 30 (from the -6 copy): R4 24 (3%); R3 worst 3, 39 sent.
  - A level test instead of "early" (from the -6 copy). A cut is "echo-like" when the median of (mic dB - reference dB) over the stretch is at least the learnt coupling + 5 dB. Echo-like cuts are held and checked to frame 30; other cuts are sent at once with their start; off after 2 echo drops; no "unknown". R4 102 (11%); R3 worst 4, 9 sent. Holding every cut instead scored the same.
  - Fewer than 4 stretch frames (a cut in KIBO's first frames) counts as echo-like: R4 102 (11%); R3 worst 3, 4 sent.
  - The rise at 3 dB instead of 5: R4 133 (15%); R3 worst 2, 0 sent. This is the best copy.
- The best copy on bar R:
  - R1 passes: 0 false cut-ins.
  - R3 passes: worst session 2 self-cuts, 0 sent, 0 cuts after it turns off. With no jump it never turns off.
  - R5 passes: KIBO's voice in a dropped echo turn was a median of 0.72 s and a max of 1.28 s (bar 1.8 s).
  - R2 fails at one cell: clean echo, -15 dB, 120 ms, start kept 92% (n=24). That cell is the trigger's, not the check's: `cd8ca90` keeps 94% there (n=48).
  - R4: the full order lines lose 0 of 521 cut-ins. Lines that end soon after the cut lose 133 of 366 (36%), and 64 of the 127 that end within 0.3 s of the cut.
- Why R4 fails on cut-short lines: a line that begins early in KIBO's reply and stops at the cut looks like echo that rose. The stretch is louder than the coupling, and the frames after the cut are quiet. A rise of 5 dB drops fewer of them (102) but lets echo cuts reach Live, so R3 fails. No single rise passes both R3 and R4.
- Bursts on the best copy: a 0.25 s burst at the anchor +3 dB cut KIBO off in 5 of 48, and all 5 reached Live. At 0.35 s or more, 48 of 48 cut KIBO off and 40 to 48 reached Live.
- The 10-of-25 lever (cut when 8 of the last 15 frames are over the bar, or 10 of the last 25) on the best copy, and on the one before it:
  - pay-en and yes-en cut in 50-81% at -40 to -15 dB on the copy before, and 39-75% on the best copy. pay-en kept its start in 17-50%.
  - Many of those cuts were then dropped as echo, and on the best copy 5 echo cuts reached Live.
  - It misses the lever bar.
- The copies' sources are not kept. Each output's first line gives the sha1 of the openMic it ran. kibo-1b committed the best copy as `5035e5a` (openMic `4bf9d845f9a2`).
- `5035e5a`, full run (`bargein-5035e5a.txt`):
  - G1 passes. G2 and G3 fail as written; G2b passes and G3b fails.
  - R1 passes: 0 false cut-ins in 301 min.
  - R2 fails at clean -15 dB / 120 ms: start kept 94% (n=48), the same as `cd8ca90`.
  - R3 fails in one row (clean -12 to -2 dB, reading 0 dB): the worst session had 3 self-cuts, and 1 echo cut reached Live. Every other row: at most 2, none reached Live. No cut came after it turned off.
  - R4 fails: 278 of 1743 cut-ins dropped (16%). The full order lines lost 0 of 1024. The cut-short lines lost 278 of 719, including 127 of the 240 that ended within 0.3 s of the cut.
  - R5 passes: a median of 0.72 s and a max of 1.28 s.
- The cascade (`cascade-5035e5a.txt`; no jump; couplings -40 to -15; 432 sessions per arm):
  - One drop. The short line was dropped in 277 sessions. In those, the next order line cut in 97% with the start kept 92% (85% at -15 dB), against 100% and 100% in the same sessions without the short line.
    - The relearn replaces the coupling with the person's stretch, so it rises 10-14 dB (e.g. -24.1 to -10.0).
    - The next order line then cuts in 1.8-4.3 s late with its start lost, or not at all.
  - Two drops. Barge-in turned itself off in 47 of 432 sessions (11%) with no echo rise. That is a failure of R3's second clause on these sessions: section 14's no-jump sessions had one line each, so they could not turn off.
    - After it turned off, the order line ran as half-duplex: the same as with barge-in off from the start in 44 of 47, and in the other 3 the turn opened 41-94 ms earlier.
  - All 693 dropped short lines were classed as echo; none were "unknown". `5035e5a`'s hook shows nothing for an echo drop, and KIBO's reply stays cut off. The say-again note shows only when KIBO plays again during a check, which did not happen here.
- No relearn on a drop (on `5035e5a`, `--quick`):
  - The cascade goes: the order line after a drop was 100% cut in, 100% start kept.
  - R3 fails worse: worst session 3 in two rows, 2 echo cuts reached Live, and most jump sessions at a reading of 5 dB or less turned off.
  - Two short early lines turned it off in 46 of 144 sessions (32%).

The next candidate, A18 (kibo-59, 11-27; `--quick` on a copy of `cd8ca90`'s openMic; the copy is not kept):
- The rule:
  - Nothing is held, dropped or relearnt. A cut goes up at once, as in `cd8ca90`.
  - Each playback is armed or not as it starts, and stays that way. It is armed when the gap reaches ARM_DB: the anchored level minus KIBO's learnt echo (the median voiced reference plus the median coupling, learnt as `cd8ca90` learns it). The greeting clip counts, so the first reply can be armed.
  - Breaker: a cut after which the microphone falls within 6 dB of the room floor, inside 10 frames, and stays there for 8 frames is a self-cut. After 2, barge-in is off for the session.
- Scale: on this gap, a levelgap reading of 18 dB is about 24 dB (nobody talking, -20 dB coupling: a gap of 23-25 dB).
- At ARM_DB 24:
  - Armed (first reply / third reply, 6 sessions per cell):
    - Nobody talking: 6 and 6 at -40 to -25 dB.
    - The neighbour at -36: 2-5 and 2-5 at -40 to -30 dB, 2-5 and 0 at -25 dB, none from -20 dB.
  - R1, R3 and R4 pass. R4 passes because nothing is dropped.
  - R2 fails: with the neighbour, the order lines cut in 13-67% per cell at -40 to -25 dB, and 0% from -20 dB. In armed replies, 100% cut in with the start kept (78 replies).
  - Jumps from armed replies:
    - +10 dB: no self-cut.
    - +15 dB: at most 2 per session.
    - +20 dB: up to 3 per session. KIBO's voice went to Live in 13 of 126 sessions, 17.7 s in all.
  - Breaker on a person's short lines: 12 of 67 short cut-ins counted as self-cuts, and none of 252 sessions turned off.
- At ARM_DB 18 (about reading 12):
  - With the neighbour, the order lines cut in 58-92% at -40 to -20 dB.
  - Jumps of +15 and +20 dB reach 4 self-cuts in a session, because the breaker misses self-cuts while the neighbour talks (the level never falls to the room).
- Result: at the reading of 18 dB, A18 holds the lock but is mostly off whenever a neighbour talks. That ends the level-only line of work until there is a phone recording.
- Not tested:
  - Learning the coupling only from frames where the microphone follows the reference.
  - A neighbour with no pauses: the rehearsal's loops pause for 1.5 s.
- A lower quantile of (mic - reference) for the echo level is out. With nobody talking, it keeps the gap at 20-27 dB at -10 and -5 dB coupling, so it would arm where KIBO cuts itself off. KIBO's word onsets, before their echo arrives, pull it down.

The reference's shape, E1 and E2 (kibo-59, 11-27; `shape.mts`, `--quick` only; no go on either):
- Bar "S" was written by kibo-59 at about 11:25 KST, before any number. It is in `shape.mts`'s header. A pass on the clean and speaker models alone is not a go.
- A third echo model, "canceller" (`session.ts` `canceller`):
  - the echo's level wanders ±10 dB over 0.5-2 s;
  - it bursts +15 dB for 0.2-0.5 s, at random and after the customer's speech;
  - a residue 10 dB under it follows its loudness but not its shape.
  The sizes are guesses, fixed before the first number.
- The builds are patches on `cd8ca90`'s three voice files (`builds/*.patch`; `a18-arm24` is A18). E1 and later builds take the frame-aligned reference (`Ref.raw`, `session.ts`'s sixth `frame` argument).
- `shape-a18-arm24.txt` checks the script against A18. It reproduces A18's known arming: with nobody talking, every reply down to -25 dB; with a neighbour, 2-9 of 15 at -40 to -30, and none with a neighbour who never pauses.
- E1 (`shape-e1.txt`): the coupling is a regression of the mic's frame power on the lagged power of what played. The coupling used is the slope plus 2 standard errors.
  - S1 passes, S2 fails: with any neighbour, 0 of 15 replies armed in every cell, under all three models.
  - With nobody talking, the fit is within 1-2 dB on clean and speaker.
  - The neighbour falls out of the slope's expectation but not its noise. At -40 dB the echo is 28 dB under the neighbour, and the coupling used floors near -17 dB whatever the truth.
  - Variants (`shape-e1t.txt`, `shape-e1p.txt`): a 30 s memory moves the floor 3 dB. The point slope arms 1-12 of 15, but under-reads the echo by 40-60 dB in its low tail and gave 3 false cut-ins on the canceller model.
- E2 (`shape-e2.txt`): in a reply E1 does not arm, a trigger is tested for whether the stretch's power is explained by what played (one gain, any lag, no intercept). Three or more unexplained frames at anchor - 6 make it a person.
  - Fails S1 (13 false cut-ins, all on the canceller model), S3 (order lines with the neighbour at -40 to -25: 81-86% cut in), S4 and S7 (+10 dB on the canceller model: self-cuts from -30 dB), and S6.
  - S2 and S5 pass by construction.
  - S3's misses mostly never reached the test: the trigger's coupling term, inflated by the person's own quieter frames and the neighbour, put the bar over the customer.
- E2b (`shape-e2b.txt`), a variant chosen after the numbers: in a reply E1 does not arm, the trigger is anchor - 6 alone.
  - Order lines with the neighbour at -40 to -25: 430 of 432 cut in, 419 with the start kept; no cascade (S6 100%/98%, the same as without the short line).
  - The echo side gets worse: 11 false cut-ins on the copy models at -5 and 0 dB, 96 on the canceller model from -25 dB; +10 dB self-cuts from -14 dB on the copy models and from -30 dB on the canceller model.
- `shape-e2bu.txt` (E2b with arming off) answers kibo-59's two questions:
  - The neighbour's power counts as unexplained and helps a quiet customer over: hero-en at -30 dB cut in 33% alone, 58-61% with a neighbour, the start kept in 8-31%.
  - Short lines: hero-en cut to 0.8-1.2 s cut in 75-100%, nearly all sent whole. pay-en cuts in 3-14% and yes-en 19-33%.
- U (`umodel.mts`, `umodel.txt`): per 0.6-1.2 s stretch of echo alone, the 3rd-highest frame left after that one-gain fit, against the stretch's median voiced level. A stretch with echo + U at anchor - 6 or more is a cut under E2b.
  - With 20-frame stretches, the median and 90th percentile are -7 to -10 and -4 to -5 dB on clean, -4 and -2 dB on speaker, and -3 and +2 to +2.5 dB on canceller.
  - The owner's talk-over take is to give U for a real phone. Until then the echo side is unknown.
- Chromium's own echo canceller on a fake capture file (`--use-fake-device-for-media-stream` with a capture file) was a dead end.
  - With the output muted, the canceller got no reference: with noise suppression and gain control off it removed 0.3-0.6 dB, including with the reference sent as WebRTC far-end audio.
  - Giving it a reference would have played KIBO's voice out of the computer's speakers.
  - Such a loop could not show loudspeaker distortion, a room or a phone's own clock in any case.

Short lines on `5035e5a` (kibo-59, 11-27 afternoon; `--quick`; the bar is the lever bar under Limits, with the 0.25 s burst held at `5035e5a`'s own 5 of 48):
- `5035e5a` (`short-f2.txt`, per neighbour none/chat/menu/cont, couplings -40 to -25 dB, the three echo models and delays pooled):
  - pay-en cuts in 0-8% and yes-en 8-14%.
  - The Korean lines already cut in: pay-ko 97-100% and yes-ko 100%, with the start kept. Live run 1b's pay line, which never cut, was English (pay-en, 1.26 s).
  - A single word does not cut in: "yes" 0-14%, "ne" 0-3%.
- The builds (`builds/s-*.patch`). No build passes.
  - `long` (cut on 8 of 15 as before, or 10 of the last 25 frames): pay-en cuts in 19-78% but keeps its start in 3-36%. The customer's run ends after a gap of more than 6 frames (0.24 s), so the look-back can start at the line's second phrase.
  - `longk` (`long`, and the look-back starts at the first over frame in the window if that is earlier):
    - pay-en 19-78% and yes-en 17-58%, with the start kept. Both are lowest with the chat neighbour.
    - R1: 0 false cut-ins. Burst: 5 of 48, the same as `5035e5a`. R3's worst session holds at 2.
    - But after the jump, 5 turns with no customer reached Live, all in sessions with the neighbour (0 on `5035e5a`).
  - `long8k` (8 of the last 25):
    - pay-en 19-89% and yes-en 28-69%.
    - R3 fails: worst session 3, and 10 turns with no customer reached Live, 9 of them in sessions with the neighbour.
  - `near9` (the trigger's frames at anchor -9; the check stays at -6):
    - yes-en 67-81% and pay-en 6-39%. word-yes-en 33-72%.
    - R1 fails: the neighbour alone cut in at 0.28-0.55 per minute. Burst: 7 of 48.
  - `long9` and `long9k` (both changes):
    - pay-en 58-92% and yes-en 78-86%.
    - R1 fails worse on `long9`: 0.27-1.42 per minute with the neighbour alone. Burst: 7 of 48 on both.
    - `long9k` had no bench run. Its cut rule is `long9`'s; only the look-back differs.
- So both ways cost the neighbour (10 dB under the customer). With the trigger lower, the neighbour alone cut in at steady coupling. With the window longer, turns with no customer reached Live after the jump, in sessions with the neighbour.
- `1420239` adds the lost step (I-485). It decides no cut.
  - `bargein.mts --quick`, `burst.mts` and `cascade.mts --quick` print the same tables on it as on `5035e5a`, apart from the build line.
  - `lost.mts` (`lost-1420239.txt`; the sessions and seeds of `bargein.mts` sections 3, 14 and 4):
    - L1, steady coupling from -40 to 0 dB: 0 lost steps in 101 min of KIBO with nobody talking, and 0 in about 200 min with only the neighbour.
    - L2, after a +10 dB jump: KIBO's echo alone gave 8 lost steps in about 62 min, and the neighbour alone 24 in about 125 min.
      - All of them came at -18 to -14 dB before the jump (readings of 2-7 dB). The peak rows were 0.76 per minute with nobody talking and 1.07 with the neighbour.
      - From -12 dB the echo cuts instead.
    - L3, a line over KIBO with the neighbour, -40 to -15 dB:
      - yes-en: cut in 17%, the lost step 66%, neither 17%.
      - pay-en: cut in 1%, the lost step 2%, neither 97%. It is too sparse for 8 frames either way.
      - hero-en cut to 0.6 s: 34% and 0%. "yes" and "ne" alone: 13% and 0% cut in, 0% lost.
      - No lost step came before a line began.
  - With barge-in off (`lost-1420239-off.txt`, `--barge-off`):
    - openMic still counts a lost line when barge is false, and the hook shows it whatever `canCut` is. That covers `VOICE_BARGE_IN=off`, a review reply, the greeting clip, or before anchoring.
    - L1, steady coupling: 0 lost steps, nobody or the neighbour.
    - L2, after the +10 dB jump, KIBO's echo alone gave 186 lost steps in 108 sessions (about 67 min), and with the neighbour 288 in 216 sessions.
      - At -16 to -10 dB before the jump, that is 2-4 per session with nobody talking (peak 6.1 per minute, clean -14).
      - All came in the reply where the coupling jumped and the one after: nobody 118 and 68, neighbour 256 and 32. None came in replies 5-6, once the coupling had relearnt the louder echo.
    - L3, lines over KIBO (nothing can cut):
      - The lost step showed for hero-en 80%, enrol-en 89%, yes-en 82%, and hero-en cut to 0.8-1.2 s 95-99%.
      - pay-en got it in 3%, hero-en cut to 0.6 s in 34%, "yes" alone 13% and "ne" 0%.
      - "Neither" can include lines that ran on past KIBO's reply. The lost count runs only while the phone is deaf, so such a line gets no lost step, and its end goes to Live as usual. Not counted separately.
- `take.mts` reads the owner's talk-over takes (`talkOver.ts`'s files). It reports:
  - the echo's lag and gain;
  - the lead's echo level against the order's level;
  - U per stretch on the 40 ms frame grid, and a 10 ms lag search beside it. The frame grid alone can leave about 20 dB of lag error in U.
  - the canceller's first second against the rest;
  - for the move take, the coupling while closer.
  - It then replays each take through the builds named, anchored by the owner's own order frames and at 3 dB steps around their level, cold and after a warm lead.
  - It is tested on fake takes only. A replay stops at the first cut that is sent, and a held cut's check still hears KIBO's echo, because the take's KIBO did not stop.

Limits:
- The rise of 3 dB was chosen on these same echo models (51 echo cuts and 54 customer cuts on other seeds), so the best copy's pass is in-sample. A real phone's residual echo may sit differently against the learnt coupling.
- The cut-short lines are one voice's hero-en with a fade. A real line that stops at the cut has its own tail.
- levelgap's reading counts any talk during the greeting as echo, so a recording with someone talking through the greeting understates the gap; reading this table needs a greeting played with nobody talking.
- Synthetic voices and one customer voice (Achird). KIBO's voice is the six greeting clips, plus the bench TTS for the check in section 10.
- A real echo canceller leaves a residual that is not a scaled copy of what played, and it changes as the filter adapts. Its double-talk suppression can pull the customer down; section 9 models that as -6 dB, and the order lines then cut in only 17-46%.
- The coupling jump is held for the rest of the session. A real one may be a burst that the canceller corrects.
- For the customer at -34 the gate's level came out at -34.2, not the -31 that the louder customers' pattern predicts.
- The criteria G2 and G3 count pay-en and yes-en as "lines of 1 s or more" (1.26 and 1.32 s). G2b and G3b, printed beside them, were added after the first run.
