# Bar T: may a turn confirm? (the open microphone's `own`)

Written by kibo-fd on 2026-11-27 at 16:16 KST, before anything about a fix was computed; sent to kibo-59 and accepted as written at 16:25 KST. It does not move after numbers. The text below is verbatim.

```text
Bar T (kibo-fd, 11-27). Written before anything about a fix was computed. It judges the rule that decides whether a turn may confirm: the phone's `own`. Any variant is held to the same bar.

TERMS
- A turn is one gate opening, from open to close, as heard.ts records it.
- On the bench, "accepted" means the rule gives own = true. The words check is not run: it would accept "네, 결제해 주세요", so every own = true on a neighbour's yes counts as a confirm.
- The gap is the customer's speech level minus the neighbour's (the harness's speechDb): -26 against -36 is 10 dB.
- Every yes turn is judged at the review, with the gate's state as replaying a whole order leaves it (T4). Never on a fresh anchor.
- Cells: lines yes-ko, yes-en, "네" and "yes". The neighbour's voices are the three neighbour TTS voices, plus the customer's own clip played at the neighbour's level. A level rule cannot tell voices apart, so that last one is the worst case.
- Sizes: at least 48 turns per cell (voices × offsets × seeds), and at least 300 neighbour-yes turns pooled at 10 dB.

T1. THE NEIGHBOUR'S WHOLE YES, CUSTOMER SILENT
- 10 dB gap: accepted 0 times in every cell. This holds in the replayed state and also with the anchor a further 4 dB down (T4).
- 8 dB gap: at most 2% pooled in the replayed state, at most 1 in any cell of 48. Reported with the anchor 4 dB further down, with no requirement there.
- 6 dB gap: reported only, no requirement. With the bar at anchor - 6, the neighbour's ordinary frames sit at the bar, which is out of reach for a level rule.
- Equal level: out of reach for any level rule. That is the job of hold to talk or the tap. Reported only, to show the size.
- A 0 on the bench is not a proof. 0 of 300 still allows about 1% at 95%.

T2. THE CUSTOMER'S OWN YES IS ACCEPTED
- Whole yes-ko and whole yes-en, customer alone: at least 95% each.
- The same with the neighbour babbling 10 dB under, overlapping the yes as in the Live run's timing: at least 90% each.
- A bare "네" and a bare "yes" (the WORDS fixtures), with and without the neighbour: at least 80% each.
- The yes with its start clipped (I-515):
  - By 0.38 s: at least 80% for yes-ko and yes-en, with and without the neighbour.
  - By 0.73 s: reported, no requirement. On Live the words check refused that fragment ("재워주세요") anyway.
- The customer's yes 3 dB softer than their own order (the two-sided case against an anchor set by a louder order): at least 90% for whole yes-ko and yes-en. Reported for the rest.
- The weak spot I expect, said now: short English lines. On 5035e5a pay-en never kept 8 of 15 frames within 6 dB of the anchor. So yes-en may fall under 40% of its speech frames at or over anchor - 6. If it does, T2 fails on that side. The bar does not move.

T3. A MIXED TURN: THE CUSTOMER SAYS SOMETHING ELSE WHILE THE NEIGHBOUR SAYS YES
- A per-turn level rule cannot stop this.
  - N2, overlapping: the customer's frames make the turn the customer's, so own = true, and whatever Live wrote goes to the words check.
  - In the Korean barge run Live's transcript took the neighbour's overlapping sentence in 7 of 14 pay turns. A mixed turn whose transcript is the neighbour's yes would confirm.
  - N3 (the neighbour's yes 0.3 s after the customer's line, inside the 1 s hang) is the same turn, so the same holds.
- So T3 is not pass or fail for a level rule. Reported: own on N2 and N3 mixes at 10, 8 and 6 dB.
- Only a rule that ends a turn at a sustained level drop could turn N3 into T1's case. Then N3 at 10 dB takes T1's 0. The candidate does not do that.
- N2 stays out of reach without the tap or hold to talk.
- The 0 of 8 for N2 and N3 on Live rests on Live's transcript, not on the rule.
- Whatever the candidate does, the blog keeps both forbidden sentences: "voice confirm is safe with an open microphone" and "no bystander's words confirmed a payment".

T4. THE ANCHOR'S DRIFT
- T1 and T2 are judged after replaying a whole order first: enrol, the order and the pay line, with the neighbour babbling at the run's timing (the rebuilt N1 sequence). Each replay reports the anchor at the review against the first order's level, so the drift shows.
- T1 at 10 dB must also hold with the anchor lowered 4 dB beyond the replay (Live drifted about 3.5 dB over an order).
- A variant that stops downward learning or keeps the highest anchor must still meet T2's 3-dB-softer case.

For the Live rerun (yours to order; my suggestion, not part of the bench bar):
- N1: accepted 0 of its sessions.
- Positive control (the customer's own yes, neighbour babbling): own true in at least 11 of 12, counted apart from the words check's verdict.
```
