# firstline: the greeting-window gate, chosen and checked offline

Replays of the phone's open-microphone loudness gate on mixes rebuilt the way `scripts/rehearse-open.ts` builds them. These replays chose `AMBIENT_MARGIN_DB = 4` (with F and N) and checked the Live runs at `676aafa`. No API calls. kibo-fd, 11-27.

- `table.mts` reproduces the candidates × gates table sent to kibo-59 (job 2), producing `table.txt`. It covers G1 (replay = log, with the neighbour onset fitted per row), G1b (one onset for all rows: the timing band), G2/G3 for each candidate at 6.4 s, 2.7 s and 0 dB, the bench flow column, and the port check (`676aafa`'s own openMic against the scored candidate).
- `replaylive.mts` runs pass line (d) on the three `676aafa` Live files, with a sensitivity sweep and a control build, producing `replaylive.txt`.
- `margins.mts` compares margins +4/+5/+6 and off at gaps of 10/8/6 dB over 2,304 alignments per file, producing `margins.txt`.
- `loudGate-cand.ts` is the scored candidate code: f4d04b8's gate plus options, all off by default. `mix.ts` rebuilds the mixes, `phone.ts` is the phone's loop, `paths.ts` handles arguments.

Reproduce from the repo root. The field branch's files come from `git archive`, so no checkout is needed. The bench column also needs `spikes/speaker-gate/bench/inputs/`, which is git-ignored and built by `build-flow.ts`; without it the column prints "skipped".

```
D=$(mktemp -d); mkdir -p $D/f4d04b8
git archive 9f1548b src/lib/voice/loudGate.ts src/lib/voice/openMic.ts e2e/fixtures/open evidence/open-mic-live | tar -x -C $D
git archive f4d04b8 src/lib/voice/loudGate.ts src/lib/voice/openMic.ts | tar -x -C $D/f4d04b8
F=spikes/speaker-gate/field/firstline
npx tsx $F/table.mts --field $D --gate $D/f4d04b8/src/lib/voice/loudGate.ts > $F/table.txt
npx tsx $F/replaylive.mts --field $D --control $D/f4d04b8/src/lib/voice/loudGate.ts > $F/replaylive.txt
npx tsx $F/margins.mts --field $D > $F/margins.txt
```

`--gate` defaults to the `--field` copy (`676aafa`). `--field` defaults to `.claude/worktrees/fast-hello`, which moves with its branch, so pin by `git archive`. Each output starts with the sha1 of every gate and row file it read.

The regenerated table differs from the sent one in two "max added close" cells, if that column is read as the larger of the two timings (as its other cells fit). A +4 is +40 ms at 6.4 s and +120 ms at 2.7 s, where the sent table said +40. A+6+F+N is +40 ms at 6.4 s and 0 at 2.7 s, where the sent table said 0.

The margin, from `margins.txt`: for a 10 dB gap, ship +4, not rule 2's +5. +5 cuts the chat neighbour's first turns from 2-4% of alignments to under 1%, but if the real gap is 2 dB narrower it keeps the first line whole in only 41-69% of alignments, against 88-99% for +4, and only +4 has Live rows. Under rule 2, +6 is already short at 10 dB and +5 stops at 8 dB. +4 stops at 8 dB on one cell only (87.6% whole at 2.7 s, against a 90% bar set after the run). Nothing works at 6 dB. levelgap.mts reads the 10 dB mixes as 7.8-10.2 dB and the 8 dB mixes as 6.0-8.2, so only a reading over 8.2 dB says +4. Below that, hold to talk.

Limits:
- Headless rows only: one fake microphone, no echo cancellation, gain control or speaker path, and synthetic voices. These are three neighbour clips and one customer line, so a share of alignments is not a rate across real rooms.
- One nuisance parameter is fitted per row: the neighbour's onset, which is not logged. G1's 12/12 rests on that fit. With the onset held at 40 ms, `replaylive` gives 12/12, 11/12 and 7/12.
- The margin was chosen on these same sessions, so the Live numbers on them are not held out. +5 and +6 have no Live rows, and the Live budget is closed.
- The early file's control does not tell the two builds apart, because the old gate also kept the neighbour out at 2.7 s.
- The clip window runs through the 300 ms mute tail. A customer who starts inside it would feed the ambient estimate; nothing here tests that.
- `margins.mts` rule 1 was written before the run and turned out degenerate. Rule 2 was added after seeing it. Both are printed.
- The 2.7 s "whole" shares come from the replay that scored 7/12 on the early file. It predicted splits there that Live did not show (Live heard the line whole 12/12).
- The levelgap readings come from mixes with no greeting audio. On a phone recording, the clip's playback falls into "other talk".
- In `margins.txt`, "off" counts the neighbour's still-open turn as holding the line, and it ignores KIBO's reply to the neighbour, which on Live made the 6.4 s line deaf.
