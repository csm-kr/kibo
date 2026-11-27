# bargein: voice barge-in judged offline

Replays of the phone's barge-in (I-474) before any Live run. The build's own `openMic.ts` and `playRef.ts` (`cd8ca90` on feat/field-open) are driven the way `useLiveVoice.ts` `listen()` drives them, over rebuilt microphone signals that carry KIBO's echo. No API calls. kibo-fd, 11-27.

Verdict on `cd8ca90`: no-go for a Live run. G1 passes; G2 and G3 fail as written (G2b passes, G3b fails), and a 10 dB rise in the coupling makes KIBO cut itself off for the rest of the session. The number for the owner's phone is levelgap.mts's barge-in reading, from a greeting played with nobody talking: 18 dB or more (8 measured, plus 10 assumed for the phone moving in the hand).

- `bargein.mts` builds the sessions and prints every table. The go criteria were written in its header before the first full run.
- `session.ts` is the phone's loop: deaf while a source plays plus a 300 ms tail (no tail after a cut), the reference added at each start and cleared on a cut, and the echo D ms late.
- `echo.ts` holds KIBO's voice (six Live greeting clips, 4.8-6.9 s, played at -24 dBFS) and the echo models. "clean" is a scaled copy. "speaker" adds tanh soft clipping, a 300 Hz high-pass and a 0.3 s Schroeder room tail 10 dB under the dry signal.
- `burst.mts` checks short loud sounds (noise bursts of 150-450 ms) over KIBO's reply; `burst.txt` is its output for `cd8ca90` and the need6 copy.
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
```

Each output starts with the sha1 of the gate, openMic and playRef files it ran. Section 10 needs the bench TTS folder, which is git-ignored; without it the section prints "skipped". The run takes about 4 minutes.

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

Limits:
- levelgap's reading counts any talk during the greeting as echo, so a recording with someone talking through the greeting understates the gap; reading this table needs a greeting played with nobody talking.
- Synthetic voices and one customer voice (Achird). KIBO's voice is the six greeting clips, plus the bench TTS for the check in section 10.
- A real echo canceller leaves a residual that is not a scaled copy of what played, and it changes as the filter adapts. Its double-talk suppression can pull the customer down; section 9 models that as -6 dB, and the order lines then cut in only 17-46%.
- The coupling jump is held for the rest of the session. A real one may be a burst that the canceller corrects.
- For the customer at -34 the gate's level came out at -34.2, not the -31 that the louder customers' pattern predicts.
- The criteria G2 and G3 count pay-en and yes-en as "lines of 1 s or more" (1.26 and 1.32 s). G2b and G3b, printed beside them, were added after the first run.
