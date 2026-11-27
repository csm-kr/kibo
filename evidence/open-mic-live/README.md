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
| `neighbour-first-ambient-lead.jsonl` | `676aafa`: the greeting clip's window as the room (A +4 dB, F, N); same conditions, the customer's first line at a fixed 6.4 s and later lines over KIBO's reply after 6 s; 06:38-06:52 KST | 12 | Live answered the neighbour before the customer's first line 0 of 12 (12 of 12 before). The enrol line was heard whole as the customer's in 12 of 12. **With the customer speaking over KIBO's reply, the order line lost its start in 12 of 12** ("...pickles, drinks zero cola and cider"; open mode has no barge-in, the phone is deaf while KIBO answers, I-474): right cart paid by voice 1 of 12; 5 paid on a wrong cart (mostly the drinks alone); 6 no review. One words-check refusal of the customer's own yes, misheard as "Yes, please bear." (paid on the next). `spokeOver` 1 to 3 in every session. Under-bar hint in 9 of 12, never before the customer's first line (I-480). $0.9959 |
| `neighbour-first-ambient-lead-waits.jsonl` | `676aafa`, the same conditions, with the customer waiting for KIBO (`rehearse-open.ts --wait`: each later line 0.5 s after the mic leaves "speaking", 20 s at most, else "timed out waiting"; the first line still at 6.4 s); 07:31-07:42 KST | 12 | **The waiting customer: right cart paid by voice 10 of 12**; Live answered the neighbour first 0 of 12; the order line heard whole 12 of 12; wrong carts paid 0; neighbour items in the cart 0; words-check refusals 0; last word to paying 1,496-2,907 ms (median 1,839 ms). The 2 others (right cart, no review) are the harness's rule: KIBO's answer to the order had a second part after a tool call ("thinking" between), the pay line was said in that gap while the phone was deaf, and KIBO then waited in silence (`spokeOver` counts only lines said during "speaking", so it reads 0). Under-bar hint in 3 of 12, at "ready" after KIBO's reply. $1.0086 |
| `neighbour-first-ambient-lead-early.jsonl` | `676aafa`, as `-waits` but the customer's first line 0.3 s after the greeting clip's audio ends (`--wait --first-after-clip`; measured 302-355 ms after the mic leaves "speaking", 2.6-3.5 s after the tap); 07:45-07:54 KST | 12 | **Right cart paid by voice 12 of 12.** Live answered the neighbour first 0 of 12 (with 0.3 s between the clip and the customer this says little). The first line heard whole, one transcript, 12 of 12 (the offline replay predicted 10). First reply (KIBO's first audio after the first line's end, the line's end taken as its start plus the clip's 4.05 s): 1,210-1,697 ms, median 1,356 ms. Wrong carts paid 0; neighbour items in the cart 0. One words-check refusal of the customer's own yes, misheard as "Yes, please burger." (paid on the next). In chat run 4 Live transcribed the turn of the pay line as the neighbour's "to a new apartment next month." and still opened the review. Last word to paying 1,506-3,364 ms (median 1,723 ms). Under-bar hint in 1 of 12 (45.3 s, after the customer). $1.1200 |
| `neighbour-first-waits-ko.jsonl` | half-duplex, barge code off: the build at `168b9ff` served with `VOICE_INPUT=open VOICE_BARGE_IN=off` (page carries `bargeIn:false`), harness at `ff07c1f` (`--wait --lang ko`: Korean customer and neighbour, each later line 0.5 s after KIBO stops, 20 s at most; the first line at 6.4 s); checked first with one `--fake-live` session on the same build ($0): no `data-barge-*` attribute on the mic; 11:06-11:17 KST | 12 | **Right cart paid by voice 12 of 12** (chat 6, menu 6); Live answered the neighbour before the customer's first line 0 of 12; wrong carts paid 0; neighbour items in a cart 0; words-check refusals 0; no `data-barge-*` attribute and no cut from "speaking" in any row. Last word to paying 1,624-3,943 ms (median 2,165 ms), confirm check 767-1,299 ms; KIBO's first reply 762-1,645 ms after the customer's first line ends (median 1,356 ms). Korean lines Live wrote down wrongly: "네, 결제해 주세요" as "또는 매 결제해 주세요" (menu run 0) and "매 결제해 주세요" (menu run 5), both still passed the words check; "메뉴 먼저 볼게요" as "메뉴 먼저 보고" (menu run 4) or cut to "메뉴" (chat run 1); the hero order lost its last syllable once (chat run 4) and stayed whole in all 12 carts. Menu run 1 lost the first "pay" line: KIBO's reply paused for a tool call (speaking to thinking at 25.3 s, `offerChoices`), `--wait` took that for the reply's end and played the line at 25.9 s while KIBO was thinking, and Live wrote nothing of it; the say-again hint showed at 37.4 s, the neighbour's "너는 뭐 먹을 거야?" at about 51 s got a reply from KIBO (52.3-57.7 s, no item), and the line said again at 58.3 s paid. The neighbour's words reached Live after the customer's first line in 2 rows (menu runs 1 and 4, no item from them in a cart; read.py's third, menu run 0, is the misheard "또는 매"). Run numbers are the rows' `run` field, from 0, as read.py prints them; the harness's console counts from 1. $1.137 of Live (₩1,592) |
| `neighbour-first-barge-in.jsonl` | **kibo-59's override, a probe, not a go** (bar R still prints R2, R3, R4 FAIL on `5035e5a`): head `0fdb140` (built at `1406072`; `loudGate.ts`, `openMic.ts`, `playRef.ts` identical to `5035e5a`), served with `VOICE_INPUT=open VOICE_BARGE_IN=on` (page carries `bargeIn:true`); English, `chat` and `menu`, no `--wait`: the first line at about 6.4 s, later lines over KIBO's reply after 6 s; 11:26-11:42 KST | 12 | **KIBO's reply cut on the hero talk-over line 12 of 12**, 412-724 ms into the line (one held 520 ms, menu run 2); cuts with only the neighbour talking 0; echo-class cuts 0; turned itself off 0. **Hero order line whole 1 of 12; hero cart right at the review 7 of 12**: Live heard the line's start ("two cheeseburgers" at the cut) but in 10 of 12 the mic went to "ready" 154-354 ms after the cut and the turn closed 251-358 ms after it, so the line reached Live as two turns ("sets" often lost between them, "one without pickles" lost in 2); the one held cut kept the line whole. The second talk-over line ("pay", about 28 s, over KIBO's reply or while it thought) was not cut and was lost in 11 of 12, the say-again hint showed and it was said again about 32 s later. Paid by voice with the right cart 7 of 12; **wrong carts paid 2** (chat run 0: no pickles lost; menu run 3: singles and loose drinks; the scripted customer says yes without reading); 3 stopped with no review (menu runs 0, 1, 4). Words-check refusals 2, both right ("Yes, please pick." and the neighbour's "The second half was unbelievable."). Last word to paying 1,656-2,306 ms. Run numbers are the rows' `run` field, from 0. Scored with read.py's helpers ((b): the review reached, no cart command after it, the cart right). $1.264 of Live (₩1,769) |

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
  customer said while the phone was not ready (over the neighbour or over KIBO's reply); with `--wait`, only lines said while the mic showed "speaking".
- `clipPlayed` is set only in the `slowclip` condition; `greetingAsked` is whether the phone asked Live to greet.
- `usd`: Live usage of the session from its usage messages, at the speaker-gate ledger's prices.

## The mixes

They are not written to disk: the page mixes them live. `rehearse-open.ts` replaces `getUserMedia` with a
`MediaStreamDestination` and plays clips into it: the neighbour loops `e2e/fixtures/open/{chat,menu}-{Charon,Puck,Fenrir}.wav`
in that order at -36 dBFS from the tap, with 1.5 s between clips; the customer says `enrol-en`, `hero-en`, `pay-en`
and `yes-en` at -26 dBFS, at the times the rows give (`customerFirstAt` for the first line; later lines once the mic
has shown `ready` for 1.2 s, or after 6 s regardless; with `--wait`, 0.5 s after KIBO's reply leaves "speaking", at most 20 s; with `--first-after-clip`, the first line 0.3 s after the greeting clip). The gate sees the stream through the app's own capture path.

No keys, tokens, addresses or account names are in the rows (checked before commit); the session addresses are from
198.51.100.0/24.
