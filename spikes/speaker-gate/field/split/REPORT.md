Split-turn cause (kibo-fd, 2026-11-27). Offline only: fixture and synthetic voices, white-noise floors, no phone.

CAUSE: the 1 s hang binds, the floor tips it, and digital silence survives by one frame.
- I replayed current src's loudGate frame by frame on enrol-ko, at -26 dBFS and fixed gain: the 3 s clip goes to hearClip, the line to push.
- The line has 1.12 s (+2.03 to +3.15 s) in which one frame only, at +2.149 s (-27.7 dB), comes within 6 dB of its loudest 0.6 s chunk. The hang is 1.0 s.
- Digital silence: the level is -22.1 and the bar -28.1. The -27.7 frame clears it by 0.4 dB and resets the hang. At +3.109 s the hang is at 1 when the next syllable arrives, so the line stays whole by one frame.
- Any floor (-70, -60 and -50 behave alike): the level is -21.1 and the bar -27.1. The frame misses, the hang runs out at +3.03 s, and a second turn opens at +3.19 s. That is 6 of 6 seeds at fixed gain, 30 of 40 with the bench's jitter, and 504 of 640 on the bench.
- Why the level is 1 dB higher: a 360 ms pause at +0.67 to +1.03 s.
  - Under a floor, the pause's frames (-53 to -58 dB) fall below floor + 10 and the run breaks.
  - The run that resumes commits its first 0.6 s chunk at -21.1. A run's first chunk is never capped by "no louder than the one before".
  - In digital silence the floor sits near -98, so the pause frames count as speech and the run never breaks. The chunk that spans the pause commits at -28.8 and caps the next. The level stays -22.1.
- Your three suspects:
  - The clip bar: not involved; `ambient` is null in every trace.
  - The 1 dB/s rise: not involved; the floor rose 1.8 dB over 2 s of speech, and -70 splits like -50.
  - The hang: binds.
- In silence the bench still splits 10 of the Korean fixture's enrol lines. The likely reason is where the line falls on the 40 ms frame grid; not checked. Most of the 30 silence splits on the enrol line are a different line: Leda en, 19.

WHAT IT DOES TO THE ANCHOR
- The anchor is the first turn's loudest committed 0.6 s chunk, set when that turn closes. After a split it comes from the first fragment alone, set at +3.03 s of a 4.1 s line.
- For the Korean fixture it is slightly HIGH, not low (median; digital, -60, -50):
  - first anchor -21.9, -21.5, -21.0
  - at the review -24.7, -23.4, -22.0
- The larger harm is not the split: the floor decides which single 0.6 s fragment sets the anchor, and by voice it can be high or low.
  - English enrol at -50: the short words never make a 0.6 s run until a chunk commits at +2.67 s. That chunk comes from the quieter middle of the line, -26.0 against -21.8 in silence. Until then the bar is floor + 6.
  - Bench medians, English fixture first anchor: -21.8 (digital), -22.4 (-60), -25.8 (-50).
  - Between the -60 and -50 floors the anchor of the same voice moves by up to 3.4 dB (first anchor) and 3.7 dB (at the review).
  - A 4 dB low anchor is a 4 dB low bar. It is a likely cause of the yes-en leak at -50 in job 3 (30/224); not checked.

PROPOSAL, MEASURED BUT NOT YET PASSING (scratch copies of current src)
- (1) A keep bar for the hang: while a turn is open, a speech frame within 4 dB under the bar (level - 10) resets the hang. It never opens a turn.
- (2) Gap-tolerant runs: a run survives gaps up to 600 ms. The gap's frames are skipped, and the chunk cap carries across.

Bench, customer alone, 1,664 sessions; order lines split, enrol / hero / pay:

| Gate | Digital | -60 | -50 |
|---|---|---|---|
| Current src | 30 / 51 / 0 | 540 / 61 / 0 | 534 / 43 / 0 |
| (2) alone | 30 / 51 / 0 | 443 / 47 / 0 | 719 / 53 / 0 |
| (1) alone | 0 / 3 / 0 | 0 / 2 / 0 | not run |
| (1) + (2) | 0 / 3 / 0 | 0 / 2 / 0 | 0 / 1 / 0 |

- (2) alone is worse at -50 and splits English that was whole (13 to 14 of 40 under a floor, against 0). It must never ship without (1).
- Anchor between -60 and -50, worst voice:
  - On current src and on (1): up to 3.4 dB.
  - With (2): at most 0.8 dB first, 1.2 dB at the review.
  - Against digital silence, (2) puts the anchor up to 3.0 dB higher (Orus en, -21.9 against -24.9). Pause frames no longer pull chunks down.

The cost of (1), measured (tracer, 40 seeds per cell; median close after the line ends, p90 in brackets):
- Customer alone: about the same as now (Korean 0.50 s, English 0.41 to 0.57 s; up to 160 ms later).
- Neighbour babbling 10 dB under from the tap: 1.3 to 1.9 s (p90 2.3 to 2.9 s), against 0.42 to 0.50 s on current src. The neighbour's talk sits at the keep bar, so it holds the customer's turn open about 1 s longer and rides along inside it. No turn reached the 10 s cap.
- On the bench, sessions with a turn still open when KIBO starts to reply: 79 → 221 of 1,664 at -60, and 68 → 186 at -50.

So the split can be removed, but not yet without about 1 s more wait whenever someone talks 10 dB under the customer. Not tried: a keep bar closer to the bar (2 dB), and a keep that extends the hang by a bounded amount.

STALE AFTER ANY GATE CHANGE
- The "press only when unsure" detector numbers (0 of 960 at 10 dB per floor) were measured on today's floor-dependent anchors.
- Bar T's runs were measured the same way.
- Both must be rerun on whatever gate ships.

TEST-FIRST, for kibo-1b
- Replay enrol-ko and enrol-en through loudGate at digital silence, -60 and -50, over 40 start offsets and ±0.5 dB gain.
- Assert:
  - one turn in every case
  - the anchor within 1 dB between -60 and -50
  - with babble 10 dB under, the median close after the line no more than 0.2 s later than current src
- Current src fails the first. (2) alone fails the first. (1) fails the third.

OWN MISTAKE (scratch only): my first variant batch passed "--noise -60" as one argument, so all six floor runs were digital silence. The logs said "noise none". I reran them and renamed the bad files *.WRONG-digital.jsonl.

Scratch files in this folder: trace.mts, trace2.mts, compare.py, gate copies ggap/, gkeep/, gboth/, runs *.jsonl. They carry absolute paths; not for the repo as they are.

ROUND 2 (kibo-fd, 20:26 to 20:35, bounded by kibo-59): NO VARIANT PASSES ALL FOUR ASSERTS. The finding stays an
issue for the phone test. No further variants tonight.
- Assert 4, added by kibo-59 before the round: with only the neighbour talking 10 dB under, the turns sent and their
  total seconds are no higher than current src, both after the order and on a fresh gate (and the neighbour must not
  anchor more often).
- Measured with asserts.mts on the fixture lines (enrol, hero and pay, ko and en), 24 seeds per cell, at digital, -60 and
  -50. Variants are in variants.diff. All forms of (1) were tried with (2).

| Gate | A1 one turn | A2 anchor -60 vs -50 | A3 close with babble vs now | A4 neighbour alone vs now |
|---|---|---|---|---|
| current src | fail: ko enrol 17/24 split | fail: en 3.4 dB | (reference) | (reference) |
| (2) gap alone | fail: ko 7-14/24, en 8/24 | pass: 0.5 dB | pass: at most +0.17 s | fail: ko -60 79 turns/148 s against 42/71; at -50 anchors a fresh gate 8/24 against 0/24 |
| (1) keep 4 dB alone | pass | fail: en 3.4 dB | fail: worst +1.7 s (ko), en +0.8 to +1.1 s | marginal: fresh ko -50 43 s against 36; en -60 2 turns against 0 |
| (1)+(2) keep 4 dB | pass | pass | fail: worst +1.7 s | fail, as (2) |
| keep 2 dB + (2) | pass | pass | fail: worst +1.2 s (ko hero at -60) | fail, as (2) |
| keep 4 dB, bound 600 ms + (2) | fail: en enrol 8/24 | pass | fail: worst +0.5 s | fail, as (2) |
| keep 4 dB, bound 1,000 ms + (2) | pass | pass | fail: worst +0.9 s | fail, as (2) |

- Each change breaks one side:
  - The keep bar removes the split but holds the customer's turn open while a neighbour talks (A3).
  - Gap-tolerant runs make the anchor the same under both floors, but they give the neighbour more and longer turns after the order and let it anchor a fresh gate at -50 (A4).
- Under a floor, current src's broken runs keep the neighbour from anchoring a fresh gate: 0 of 24 at -50, against 10 of 24 in silence. That protection is an accident. (2) removes it, back to 8 of 24.
- Likely reason (2) gives the neighbour more turns: more chunks commit, so the anchor learns down over the order. Bench, Korean fixture at the review: -24.7 against -23.4 at -60. Not checked.
- Not rerun, since nothing passed: the detector's T1 and the barge-in bench. The bench-voice runs for the three new forms were stopped. They could not change the verdict, because A3 and A4 already fail on the fixtures.

FOR THE BLOG'S LIMITS PARAGRAPH: every Live run so far fed digital silence between words. Offline, with the customer
alone, a room floor of -60 dBFS split the Korean first line in 526 of 832 sessions (about 63%), against 11 of 832 in
silence. Both languages together: 540 of 1,664. The English first line split in 14 of 832 under the floor, against 19
of 832 in silence (a different line and mechanism: Leda's voice).
