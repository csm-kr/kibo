# Open microphone on Gemini Live (VOICE_INPUT=open), 11-27

Whole orders by voice with no press, against real Gemini Live, on a local `next start` with `VOICE_INPUT=open`
(`STORE=memory`, `GEMINI_TEXT_BACKEND=auto`), driven by `scripts/rehearse-open.ts`. One row per session. The spoken
confirm check of the same guard is measured on its own in `../confirm-check.json`.

Not a phone: headless Chromium, no echo cancellation, gain control or noise suppression, no speaker-to-microphone
path, synthetic voices (the clips in `e2e/fixtures/open/`). The customer's speech is scaled to -26 dBFS (RMS of the
samples over -80 dBFS); the neighbour's to -36 dBFS.

## Which file gives which number

| File | Build | Rows | Numbers |
|---|---|---|---|
| `field-build.jsonl` | the branch at `372b6c3` with that hour's working tree, before the anchor rise (first-turn anchor, `REACH_BACK` "run"); 02:25-03:14 KST | 23 | `alone` 6 of 6 paid by voice, last word to paying 1,581-1,743 ms (median 1,610 ms), confirm check 706-882 ms. `chat` and `menu` (neighbour from the tap, customer after the phone settles) 1 of 12 paid (menu, 3,415 ms). `review` (a neighbour as loud as the customer at the review) 3 of 3, 1,594 / 1,621 / 1,658 ms. `slowclip` (greeting clip 4 s late, customer speaks first) 2 of 2, 1,666 / 1,836 ms |
| `neighbour-first-rise-at-close.jsonl` | first version of the anchor rise (only when an uncapped turn closes), `REACH_BACK` "run"; 03:15-03:31 KST | 12 | `chat`, `menu`, customer's first line at a fixed 6 s: right cart 0 of 12; 2 paid on a wrong cart (the scripted customer says yes without reading); Live answered the neighbour before the customer's first line in 12 of 12; one Live refusal by the words check (`CONFLICT`, heard "share a large fries with me? Yes, please pay.") |
| `neighbour-first-rise-mid-turn.jsonl` | the rise as committed: mid-turn, capped turns too; `REACH_BACK` "near"; 04:37-04:56 KST | 12 | same conditions: paid 0 of 12 (all "no review"), right cart 1 of 12 (not paid); Live answered the neighbour before the customer's first line in 12 of 12; a neighbour item in the cart before that line in 1 of 12; the hero line lost its start in 11 of 12 (see I-474 in `docs/ISSUE.md`) |

`read.py` prints the per-run reading (paid, right cart, Live speaking before the customer, items before and after the
customer's first line, neighbour words after it, the greeting clip's end):

    python3 -I evidence/open-mic-live/read.py evidence/open-mic-live/<file>.jsonl

`field-build.jsonl` predates `customerFirstAt`. In 8 of its 12 `chat` and `menu` rows the harness gave up before
the customer's first line ("never ready for the first line"), so the customer said nothing; `read.py` counts
everything in those rows as before the customer. In 3 more the customer spoke and the harness then gave up ("status
ordering"); there `read.py` takes the first transcript of four or more words nearly all in the customer's lines as
the start, which is approximate. From this file: Live answered the neighbour before the customer in 6 of 6 `chat`
runs; a neighbour item reached the cart before the customer's order in 3 of 6 `menu` runs (runs 2 and 5 before the
customer said anything; run 4's lemonade at 31.8 s, after the customer's first line at 21.2 s and before the order
at 58.5 s). `field-build.jsonl` rows carry no item name in `commands`; the `cart` does.

## Fields

- `ok`: the session reached paying by voice. It does not say the cart was right; `read.py` checks the cart.
- `lastWordToPayingMs`: from the end of the last "Yes" clip to the session's `paying` status.
- `checks`: the server's "open-mic confirm check" log lines for the session.
- `commands`: what reached `/api/command`, with the result code and time (ms from the tap); `heard` on a spoken
  confirm (own, and Live's transcript of the turn).
- `transcripts`: Live's input transcripts, `ms:text`.
- `states`: the mic button's `data-voice-state`, `state@ms`. The first `speaking` (about 0.5-2.4 s) is the greeting
  clip; the microphone sends nothing while it plays.
- `customerFirstAt`, `spokeOver` (later rows): when the customer's first line started, and how many lines the
  customer said while the phone was not ready (over the neighbour or over KIBO's reply).
- `clipPlayed` is set only in the `slowclip` condition; `greetingAsked` is whether the phone asked Live to greet.
- `usd`: Live usage of the session from its usage messages, at the speaker-gate ledger's prices.

## The mixes

They are not written to disk: the page mixes them live. `rehearse-open.ts` replaces `getUserMedia` with a
`MediaStreamDestination` and plays clips into it: the neighbour loops `e2e/fixtures/open/{chat,menu}-{Charon,Puck,Fenrir}.wav`
in that order at -36 dBFS from the tap, with 1.5 s between clips; the customer says `enrol-en`, `hero-en`, `pay-en`
and `yes-en` at -26 dBFS, at the times the rows give (`customerFirstAt` for the first line; later lines once the mic
has shown `ready` for 1.2 s, or after 6 s regardless). The gate sees the stream through the app's own capture path.

No keys, tokens, addresses or account names are in the rows (checked before commit); the session addresses are from
198.51.100.0/24.
