# Finale scripts: Singapore, Fri 12-04

Not injected into harness steps (lives under `docs/plan/`). Private notes for the team (malo: Sungmin Cho, Ye Seul Ahn).
Written 12-01 KST from the participant guide (`~/kibo-data/finale/participant-guide-20261127.txt`), `docs/GOAL.md`,
`docs/plan/NUMBERS.md`, `docs/plan/DECK_FACTS.md`, `docs/plan/SOURCES.md`, `docs/plan/BLOG.md` (facts ledger),
`phases/HANDOFF.md` (main checkout, to 11-28 02:35) and the code of `feat/field-open`. Korean gloss of 1a and 1b:
`~/kibo-data/finale/FINALE.ko.md` (outside the repo).

**Format of the day (SGT).** Jury round 10:30 to 12:30 at our table: 12 minutes per jury = 10 min demo + 2 min Q&A,
repeated for each jury. Top 10 pitch on the main stage 14:00 to 16:30: 10 min pitch and live demo + 5 min Q&A, demo
video handy. Criteria (100): Technical merit and GenAI 30 (GenAI central 10, works end to end on Google Cloud 10,
scalability and sustainability 10); problem alignment and impact 25 (theme 10, problem and user 5, impact 10);
innovation 20 (originality 10, GenAI beyond the surface 10); UX and solution design 15 (usability and accessibility
10, cohesion 5); pitch 10 (explaining 5, answering 5).

**Rules for every line here.** Each number names its evidence (R-001); a number measured on the round-1 build keeps
its date and build. Never say "first", "only" (as in "the only"), "anyone", "any kiosk", or "multilingual" without
the list (`docs/plan/SOURCES.md` "Claims we do not make"). Never say the gate keeps the neighbour out, that no press
matches a press, or that voice confirm is safe with an open microphone
(`spikes/speaker-gate/bench/logs/final-table-2026-11-27.md` section 10). No line claims speaker verification. Say
"confirmed by voice", not "paid", for bench runs: no card step ran (R-038). No prices to customers (T&C).

## 0. Which build, which address

Since 12-01 14:52 KST the finale build is production; since 12-02 18:19 KST the revision is `kibo-00088-guf`
(`docs/plan/OPERATIONS.md` "Production state (12-02 18:19 KST)": `kibo-00084-qix` of 08:29, which added the KIBO Learn
card on D1, the kiosks answering more from their data and the text agent on Vertex AI first with the API key behind
it, plus D1 as one row of three cards: the burger shop, the connecting-ticket machine and KIBO Learn). Steps marked **[finale build]** are the ones to run; the round-1 alternative beside each is
for the case where production is put back on `kibo-00041-gow`.

| | Round-1 build | Finale build |
|---|---|---|
| What | Production `kibo-00041-gow`: the submitted code plus the Next.js 16.4.6 patch (`docs/plan/OPERATIONS.md`) | Branch `feat/field-open`: no-press listening with a loudness gate, greeting clip at the tap, talk over KIBO (barge-in), Gemini Flash-Lite check on a spoken yes, the KOHAKU METRO ticket machine (`jp_metro`) |
| Listening | Open microphone as submitted, half-duplex (deaf while KIBO speaks) | `VOICE_INPUT=open`, barge-in on unless `VOICE_BARGE_IN=off`; a press on the mic always wins over the gate (`src/lib/voice/openMic.ts`) |
| Places on `/demo` | MALO BURGER, SKYLINE AIRPORT RAIL | Since 12-02 18:19 (the owner, that evening): MALO BURGER and the connecting-ticket machine (KOHAKU METRO, 220 stations, `/demo?k=jp_transfer`), then the KIBO Learn card ("Watch only", the recorded bunsik run). SKYLINE AIRPORT RAIL and the metro ticket machine (`jp_metro`) open by their own links only. This replaces the owner's word of the morning (no live order on the connecting-ticket machine) |
| Address | Until 12-01 12:56 KST the production addresses; now the rollback target only (`kibo-00041-gow`, 0% traffic) | Production since 12-01: https://kibo-407514467119.asia-northeast3.run.app/demo; short https://kibo-2026.web.app/demo (Firebase Hosting, goes to production). Never the `barge` tag: it logs what the phone hears |

`FINALE_ADDRESS` = https://kibo-407514467119.asia-northeast3.run.app/demo (every step below means this address;
the short one lands on the same build).

### Preparation list (before 12-02 freeze, then 12-04 morning)

1. **Build settings.** Read on `kibo-00084-qix` on 12-02 08:30: `VOICE_TRACE` unset (`/api/trace` answers 404, so the
   privacy answer in Q4 holds), minimum instances 1, `VOICE_DAILY_PER_ADDRESS=120` (I-442, the owner's value),
   `VOICE_INPUT=open`, `VOICE_BARGE_IN=on`, `GEMINI_TEXT_BACKEND=vertex-first`.
2. **Network.** The laptop runs on the owner's phone as a hotspot, not on venue Wi-Fi; check before 12-04 that the
   phone's roaming data and tethering work in Singapore. Judges' phones may use venue Wi-Fi or their mobile data;
   either works.
3. **Offline video** `~/Downloads/kibo-youtube/kibo-submission-v4.8.mp4` (3:00.6) on the laptop (QuickTime, paused at
   0:00) and downloaded onto the owner's phone (Files, not a stream). Also open in browser tabs: the video link from
   the submission, the deployed prototype link and the GitHub repository (participant guide section 6).
4. **Voice starts.** Each new phone session that turns on voice is one start. Cap on production: 120 starts per
   address per KST day per instance, and 200 a day for the whole service (`src/lib/limits/ip.ts`,
   `src/lib/agent/live.ts`). The whole finale day is one KST day (08:00 SGT = 09:00 KST). About 10 juries x 3
   sessions is about 30, so the address cap is not the limit; the 200 a day is shared with everyone who opens the
   link that day. The 120 is covered by the unit test only, not by 120 real starts.
5. **Money.** Prepaid Gemini credit read 12-01 16:10 KST: ₩93,796, automatic top-up off (`phases/HANDOFF.md`,
   main checkout). Read it again on 12-03. When the key cannot pay (HTTP 402), voice starts go to the Vertex AI Live
   relay (`src/lib/agent/liveBackend.ts`); text calls run on Vertex AI first since 12-02 and need no credit
   (`GEMINI_TEXT_BACKEND=vertex-first`, `src/lib/agent/model.ts`). The relay path ran 3 of 3 rehearsal orders on
   12-02 with the backend pinned (`kibo-voice-00017-tew`), but an empty key has not been tried on this build.
6. **Warm-up.** On 12-04 before 10:30 SGT, one full order on `FINALE_ADDRESS` to the order number. The first
   spoken-yes check on a fresh server process is slow (1.9 s to over 3 s, `src/lib/agent/confirmCheck.ts`).
7. **Owner's phone.** Microphone already allowed on `FINALE_ADDRESS`, on mobile data, battery over 60%: the backup
   phone for every step.
8. **Laptop.** Tab 1 `/demo?k=malo` with [Start] pressed (kiosk alone with its QR and 6-digit code). Tab 2 the deck
   on its architecture page. Tab 3 `/demo?k=jp_transfer` **[finale build]** (the fallback `/demo?k=jp_metro`) or
   `/demo?k=airport_rail` (round-1; the kiosk alone is `/kiosk?k=airport_rail`), not started yet. Close every other KIBO tab (each holds a stream). The
   KIBO Learn clip `~/Downloads/kibo-finale/kibo-learn-transfer.mp4` (38.2 s, no sound, either build) open in its
   own QuickTime window, paused at 0:00, in front of the offline video's window (item 3).
9. **Sentence card** for the judge, printed: the four burger lines of 1b in large type.
10. **Loud-room line.** **[finale build]** "Hold the mic button while you speak." A press stops the gate and the held
    speech sets the customer's level (`src/lib/voice/openMic.ts`). Round-1 build: no hold; "Tap Type instead."
11. **Rehearse the Korean connecting-ticket lines** (04:30) with a person's voice. On that machine Korean ran with a
    synthetic voice only (the right cart in 10 of 10, `docs/plan/OPERATIONS.md`); the owner's one order by voice
    (12-02 18:14) was their own sentence, to Shinjuku, not the scripted Narita lines, and nobody has said its English
    lines aloud. If the Korean lines fail in rehearsal, use the fallback scene: the metro ticket machine by its link,
    which was run on Live in English and Japanese (`evidence/open-mic-live/metro-compound.jsonl`).

Roles below are a proposal: **S** = Sungmin (talks to the jury, the customer's English voice), **Y** = Ye Seul
(laptop and kiosk taps, the neighbour, the Korean voice, the clock). Swap freely.

## 1a. Pitches

### 30 seconds (79 words)

> Kiosks are everywhere now. But many people get stuck at them: older adults, people with low vision, and travellers
> who cannot read the screen. In Korea, 17.9 percent of people 65 and over say they can order or check in at a
> kiosk. KIBO turns your own phone into the voice of the kiosk. Scan the QR code and just talk, in your language.
> The kiosk already there fills its own cart. Then you pay with your own card.

Evidence: 17.9% `docs/plan/SOURCES.md` S16 (KIHASA 2024, self-reported).

### 90 seconds (233 words with the finale paragraph, 211 with the round-1 one)

> Self-order kiosks are everywhere. But many people get stuck at them: older adults, people with low vision, and
> travellers who cannot read the screen. In Korea, 17.9 percent of people 65 and over say they can order or check in
> at a kiosk. By 2030, one in six people in the world will be 60 or over.
>
> KIBO turns your own phone into the voice of the kiosk in front of you. There is no app. You scan the QR code, a web
> page opens, and you talk in your own language. Gemini Live understands the order and calls tools, like "add to
> cart". Our server on Cloud Run checks every call against the kiosk's own menu and saves it in Firestore. The kiosk
> fills its own cart while you watch.
>
> Gemini can open the payment review. It cannot pay. You say yes or tap, and then you put your card into the kiosk.
>
> **[finale build]** A kiosk stands where people queue and talk. So you do not press anything: the phone listens to
> the room while KIBO says hello, and you can talk over KIBO while you order. A perfect press still does better, and
> we will show you our numbers.
> *Round-1 build instead:* A kiosk stands where people queue and talk. We measured how our listening does there, and
> we will show you where it falls short.
>
> For kiosks that share no data, KIBO Learn lets Gemini explore the kiosk once. After that, orders replay with no AI.
>
> No new kiosk. No new hardware. Don't learn the kiosk. Just talk.

Evidence: 17.9% S16; one in six S44 (WHO 2025, world context, not a kiosk figure); "cannot pay" `src/lib/commands/machine.ts`
and `docs/ARCHITECTURE.md` (`confirmCheckout` row); "a perfect press still does better" `final-table-2026-11-27.md`
section 1 (bench, 11-27: a script sending mixed recordings to Live; the bench's gate pick 45 of 80 right against a
perfect press 64 of 80) and section 7 (batch Z, the settings closest to the finale build's gate: 12 of 24 right,
stray items in 7 of 24; small n). Neither is a run of the finale build itself.

## 1b. Ten-minute table run sheet

Before each jury: Y presses [Start] on Tab 1 fresh (an order session ends after 10 minutes without activity), so it
shows the burger kiosk alone with its QR; the sentence card on the table; Y watches the
clock and gives S a hand sign at 03:20, 05:45 and 08:30.

Spoken lines are timed at about 120 words a minute. Lines marked *(if on time)* are the first to go.

**Cut order when behind** (talk goes before demos; a mock jury on 12-01 timed 05:45 and 07:15 as over their slots
before anything fails; with the KIBO Learn clip 05:45 runs about 2 minutes, 30 s over its slot): (1) the *(if on
time)* lines; (2) 07:15 down to its neighbour sentence and the limit; (3) the ticket machine's card step (stop at its
review); (4) the KIBO Learn clip (say the round-4 sentence alone; the clip is a recording, the talk-over is live); (5)
the talk-over session (say its numbers at 07:15 instead; a real phone's echo of KIBO is unmeasured). Never cut: order
1 to the order number, "It cannot pay", the stated limit at 07:15, the ticket machine to its review, the close.

**The second language.** Finale build: Y speaks Korean on the ticket machine (04:30). If that line failed in
rehearsal (prep item 11), Y is the Korean customer in the talk-over session instead (03:20, lines below; Live run in
Korean on the finale build: `evidence/open-mic-live/neighbour-first-barge-in-ko.jsonl`) and 04:30 runs its fallback, the metro ticket machine by
its link, in English. Round-1 build: Y orders in Korean at 03:20 (the Korean hero line, run on the round-1 build:
`evidence/voice-e2e.json`, fixture `hero-ko`).

### 00:00 to 00:40 · Hook (criteria: problem and user 5, theme 10)

- **S** says the 30-second pitch (1a), pointing at the Korean kiosk on the laptop.

### 00:40 to 01:10 · Pairing on the judge's own phone (UX usability 10)

- **S:** "Please scan this QR with your own phone. Tap the mic. Your phone asks for the microphone once: please
  allow it."
- **[finale build]** On a judge's first scan the browser asks for the microphone first; the greeting plays once they
  allow it. On a phone that has already allowed it (the owner's), it plays at the tap. **S**, after the judge allows:
  "KIBO says hello as soon as the microphone is on."
  (Local server, headless, microphone already allowed: tap to first sound median 3,569 ms before, 27 ms after,
  `evidence/tap-to-hello-local-baseline.json`, `evidence/tap-to-hello-local-final.json`; not measured on a phone.)
  *Round-1 build:* Live says its own hello after a few seconds (production median 3.8 s, 5 runs on 11-20, headless
  Chrome, `evidence/tap-to-hello-prod-20261120.json`). **S:** "It says hello in a moment."
- **S:** "Wait for the hello, then talk. Hold the phone a hand's length from your mouth."
- If it fails:
  - QR does not scan, or no camera app: on the judge's phone open `FINALE_ADDRESS` with `/app` instead of `/demo`
    and type the 6-digit code under the QR. (The short `kibo-2026.web.app` goes to production: use it only if that is
    the build in use.)
  - Microphone blocked or no prompt: tap **Type instead** and type the same lines; or hand over the owner's phone.
  - The judge would rather watch: the owner's phone scans, S speaks.

### 01:10 to 03:20 · Order 1, clean, burger kiosk in English (GenAI central 10, end to end on Google Cloud 10, cohesion 5)

Whoever holds the phone reads the card. Each line after KIBO has finished speaking. These four lines are the ones run
on Live on the finale build (`scripts/rehearse-open.ts`; a customer who waits for KIBO, neighbour 10 dB quieter: right
order confirmed by voice 10 of 12 and 12 of 12, synthetic voices, local server,
`evidence/open-mic-live/neighbour-first-ambient-lead-waits.jsonl`, `evidence/open-mic-live/neighbour-first-ambient-lead-early.jsonl`).

1. "Hi, I'm eating here today. Let me have a look at the menu first."
2. "Two cheeseburger sets. One without pickles. Drinks zero cola and cider."
   → the kiosk lights two lines with different options ("AI가 담았어요"). **S:** "The kiosk stays in Korean. The
   order came in English."
   If KIBO offers something more: "No, thanks."
3. "That's all. I'll pay."
   → the order review opens on the phone and the kiosk. **S:** "Gemini can open this review. It cannot pay."
4. "Yes, please pay."
   → the kiosk asks for the card. **Y** taps 카드, then 카드 넣기 → the order number on both screens.
   **S:** "The one thing done by hand is the card."
   Then, every time: "By touch, this same order took 24 taps on this kiosk. By voice it took 3 sentences and 2
   taps, in one recorded take." (Round-1 build, 10-16: `evidence/touch-hero-efficient.json`, automated taps;
   `evidence/voice-only-hero.json`, one take with a synthetic voice. The live run has four spoken lines with the
   hello, so say "in one recorded take".)

If it fails:
- KIBO says nothing for 5 s: say the line once more. Still nothing: **Type instead**, type the line.
- "Voice is busy right now. Please type instead." (the voice cap, I-442): type the lines; move the next session to the
  owner's phone on mobile data.
- "Busy right now. Reconnecting…" (the stream limit per address; it heals itself): wait 5 s; close spare KIBO tabs.
- A wrong or extra item: "Remove the [item]." or tap **Undo**.
- The yes is refused ("Let's confirm once more"): say "Yes, please pay." again; then tap **Yes, pay now** on the phone.
- The laptop loses the network: it is on the hotspot; check the hotspot, then reload Tab 1; if the kiosk shows a new
  QR, the phone scans again.
- Nothing works after 60 s: **S:** "The live demo is not working right now; here is the recorded one." **Y** plays the
  offline video from 0:00 (3:00.6); then go to 05:45.

### 03:20 to 04:30 · **[finale build]** Talking over KIBO, with a noisy neighbour (innovation 20, GenAI beyond the surface)

On the owner's phone. **Y** reloads Tab 1 and presses [Start] for a new session; the owner's phone scans.

- **Y, the neighbour:** stands about one metre from the phone, normal voice, turned a little away. From S's tap until
  S says the pay line, Y chats with no food words, no numbers and never "yes":
  "Did you sleep at all last night? The flight was so long. Look at all these people. I think the next talk starts
  soon."
  Then Y is silent while the review is open (a neighbour's yes can open the card step, Q6).
- **S** (phone 20 to 30 cm from the mouth), after the hello: "Hi, I'm eating here today. Let me have a look at the
  menu first."
  While KIBO is answering, S talks over it: "Two cheeseburger sets. One without pickles. Drinks zero cola and
  cider."
  → KIBO stops and the two lines light up. **S:** "I talked over KIBO, and it stopped to listen."
- **S**, after KIBO has finished: "That's all. I'll pay." Stop at the review (no yes, no card). The numbers come at
  07:15.

Korean variant (if the Korean ticket-machine line failed in rehearsal): **Y** is the customer, **S** the neighbour
(same rules: one metre, small talk, silent at the review). **Y**: "안녕하세요, 오늘은 여기서 먹고 갈게요. 메뉴 먼저
볼게요." Then over KIBO's answer: "치즈버거 세트 두 개 주세요. 하나는 피클 빼고, 음료는 제로콜라랑 사이다로요." After KIBO
finishes: "그게 다예요. 결제할게요." (These are the Korean Live-run lines, `scripts/rehearse-open.ts`.)

If it fails:
- KIBO does not stop: stop talking, wait for it to finish, say the order again. **S:** "On a real phone, KIBO's own
  echo is the hard part. We have not measured it yet." (In barge-in run 1b the English pay line said over KIBO was cut 0 of
  9 times, and a real phone's echo is unmeasured: talk over KIBO with the order, and say the pay line after KIBO stops.)
- KIBO answers the neighbour, or an item from the neighbour's talk appears: "Remove the [item]." or **Undo**.
  **S:** "That is the open problem we measured."
- The room drowns everything: "Hold the mic button while you speak."

*Round-1 alternative (03:20 to 04:30):* no talk-over and no neighbour (the submitted open microphone got 0 of 12 right
with bystanders, `spikes/crowd-voice/README.md`). Instead, on the owner's phone, **Y** orders in Korean: "치즈버거 세트 두
개 주세요. 하나는 피클 빼고, 음료는 제로콜라랑 사이다로요." **S:** "The same order, in Korean." *(if on time)* Then "Is
this halal?" → the kiosk shows the staff banner, the cart does not change. **S:** "When the kiosk's data has no
answer, KIBO does not guess. It calls staff." (MALO scenario `halal`, `src/lib/demo/scenarios.ts`.)

### 04:30 to 05:45 · The ticket machine (impact 10, originality 10)

**Y** opens Tab 3 and presses [Start]; the judge's phone or the owner's phone scans. Past 04:50 on the clock: cut
step (3) of the cut order.

**[finale build]** The connecting-ticket machine (KOHAKU METRO, `/demo?k=jp_transfer`, D1's second card since 12-02
18:19): Japanese screen, yen, 220 stations on 13 lines. **S:** "Now a harder machine: Japan. The screen is in
Japanese, and the fare depends on the route and where you change trains." **Y** speaks Korean:
1. "나리타까지 어른 두 명, 어린이 한 명 왕복이요. 특급은 빼고 환승은 한 번까지만요." → three routes on the machine.
2. "가장 저렴한 경로로 주세요." → the cart: two adult and one child round trips, 2,440 yen.
3. "결제할게요." → the review. 4. *(if on time)* "네, 결제해 주세요." → **Y** does the card step on the machine.
**S:** "A Korean visitor, a Japanese screen, two sentences."
(Synthetic voice, quiet, Korean: the right cart at 2,440 yen in 10 of 10, the first spoken yes through in 9 of 10,
`docs/plan/OPERATIONS.md` "Production state". A person's voice: one order by the owner on 12-02 18:14 on the test
address of this build, paid by a spoken yes at 1,360 yen, two adult and two child round trips to Shinjuku (the owner's own sentence, not the lines above), after four cart
corrections and one refused booking; the words were not recorded. Nobody has said the English lines aloud: "Round trip
to Narita for two adults and one child. No express, one transfer at most." then "The cheapest one, please." The
example is Narita, never Asakusa: I-563.)

*Fallback, the metro ticket machine by its link (`/demo?k=jp_metro`, the scene until 12-02):* **Y** speaks Korean:
"아사쿠사까지 어른 둘, 아이 하나 왕복이요. 그리고 1일권도 한 장 주세요." → two adult round trips, one child round trip,
one day pass, 1,840 yen. English: "Two adults and one child to Asakusa, round trip, and one day pass." (Live, 4
sessions in English and Japanese: right tickets 4 of 4, 1,840 yen; confirmed by voice 3 of 4;
`evidence/open-mic-live/metro-compound.jsonl`.) Then "결제할게요." and "네, 결제해 주세요."

*Round-1 alternative:* SKYLINE AIRPORT RAIL (`/demo?k=airport_rail`). **Y** taps 日本語 on its start screen. **S**
speaks English: "Two adult tickets to City Center on the express, please." → "Add one child ticket too." → "I'll pay."
**S:** "An English speaker, a Japanese screen." (The video's take m5-t1 on production, `docs/plan/DECK_FACTS.md` slot 7.)

If it fails: as in order 1; or narrate the deck's ticket-machine picture.

### 05:45 to 07:15 · Under the hood (technical implementation 10, GenAI central 10)

**Y** shows Tab 2 (architecture). **S**:
- "The phone talks to Gemini Live directly, with a one-use key from our server. On that path our server never gets
  the audio." *(if on time)* "On the backup path, our relay on Cloud Run passes it through and stores none of it."
  (`docs/SECURITY.md` line 73, `voice-relay/relay.ts`. The 11-27 test tags ran with no relay: check `VOICE_RELAY_URL`
  on the finale revision; with none, say the first two sentences.)
- "Gemini turns what you say into tool calls, like add to cart." *(if on time)* "There are eleven tools. Typing uses
  Gemini Flash with the same tools."
- "Every change, from the AI or from a finger on the kiosk, goes to one API on Cloud Run. The server trusts nothing
  from the browser. It checks the menu, the prices and the order state, and writes it in a Firestore transaction.
  Both screens get it as a live stream."
- "Gemini can open the review. It cannot pay. On our submitted build, 37 of 37 forged commands were refused."
  (`evidence/forged-commands.json`, 10-14, round-1 code, local production build.)
- **[finale build]** "A spoken yes also goes to Gemini Flash-Lite, which checks that it is a yes and nothing else."
  (`evidence/confirm-check.json`: 21 sentences x 5 calls, 0 wrong.)
- "For kiosks that share no data, KIBO Learn has Gemini on Vertex AI explore the kiosk once, offline. On two kiosks it
  had never seen, KIBO handled all 20 test orders safely: 16 finished hands-free, 4 stopped safely (2 handed to staff,
  2 refused), and none was wrong (round 4, synthetic kiosks)." (`spikes/blind-kiosks/ROUND4.md`; the 2 handed to
  staff are the orders where the learned total differed from the kiosk's, R-014.)
- **The KIBO Learn card** (the owner, 12-02 evening: the third card on D1 shows the learning). **Y** opens
  `/demo` and clicks the third card ("Watch only", `/learn/bunsik`); the replay starts by itself at 4× and runs its 85
  turns in about 26 s (timed on production, 12-02 18:30). **S**, over it: "This is a recording
  of Gemini learning a kiosk it had never seen, from its screens alone: 85 steps in 9.6 minutes. It found all 32
  items, and in the 10 test orders the total KIBO worked out matched the kiosk's every time."
  (`public/learn/bunsik/run.json`: `minutes` 9.6, `turnCount` 85, `grade.itemsFound` 32 of 32, `grade.orders` 10
  correct of 10, `skillTotalDiffers` 0; `docs/plan/NUMBERS.md` "`/learn` cards". One of its 32 prices was read wrong
  (`pricesCorrect` 31): say so if asked.) The clip below is the alternative when the page will not load.
- **The KIBO Learn clip.** **Y** switches to QuickTime and plays it on **S**'s first words; **S** talks over it (68
  words, about 34 s of the clip's 38 s): "Here is one run, on another practice machine of ours: a connecting-ticket
  machine, in Japanese only. Gemini reads the screen four times and works out twelve steps. They are saved with blanks
  for the station, the passengers and the route. Then three different trips replay, with zero model calls. The orders
  you saw today went to kiosks we connected directly; this recipe runs only in our offline learner."
  (`spikes/kibo-learn/results/jp-transfer.json` on `feat/jp-transfer-ticket`, written by `learn-rail.mjs` on Vertex
  AI, `gemini-3.8-flash`: `usage.turns` 4, 5,340 input tokens, `recipe` 12 steps, `runs` 3 trips at 3,140, 490 and
  2,250 yen. Recorded 12-01 on a local build of our own kiosk; operator and lines are fictional, the station names are
  real districts. If asked whether it was blind: no; Gemini saw only the screen's text and buttons, no code or manual,
  but our prompt named the fields to fill and the order (compare, pick a result, add tickets), `learn-rail.mjs`
  `system`; the blind test is round 4, kiosks a separate agent built. Do not give its numbers to the round-4 claims
  ("never seen", 20 orders) or the round-4 numbers to it. Its example is Narita, never Asakusa: on this network
  Asakusa costs more than on the Ueno machine, I-563. If asked how long it took: this run's time was not recorded, and
  the clip is cut and slowed for reading; the recorded bunsik run took 9.6 minutes, `public/learn/bunsik/run.json`.)
- *(if on time)* "Firebase Hosting gives the short address, Secret Manager holds the key."

### 07:15 to 08:30 · Noise, honestly (innovation in GenAI 10, technical merit)

**[finale build]** **S** (about 110 words; the two *(if on time)* lines are answers to Q9, not part of the run):
- "A kiosk stands where people queue and talk. So we built listening without a press. While KIBO says hello, the
  phone listens to the room. After that, it follows how loud you speak."
- "With a simulated neighbour talking from the start, KIBO used to answer the neighbour first in 24 of 24 sessions;
  now in none of 24."
  (`evidence/open-mic-live/neighbour-first-rise-at-close.jsonl`, `neighbour-first-rise-mid-turn.jsonl` before;
  `neighbour-first-ambient-lead.jsonl`, `neighbour-first-ambient-lead-waits.jsonl` after; voices fed into the
  microphone, no echo of KIBO.)
- "A held button still wins. On our bench of mixed recordings, a perfect press got 64 of 80 orders right and our
  bench gate 45 of 80. So the button stays: hold it, and it wins."
  (`spikes/speaker-gate/bench/logs/final-table-2026-11-27.md` section 1, the bench's gate pick, 11-27, a neighbour
  10 dB quieter; 8 recordings replayed, so the ranges are narrower than the truth.)
- "One limit we state: while the review is open, a nearby voice saying yes can open the card step. Nothing is paid
  until you put your card in." (I-517; `evidence/open-mic-live/neighbour-yes-ko.jsonl`, 4 of 4.)
- *(if on time)* "Saying the order over KIBO's reply, the right order was confirmed in 10 of 12. A short line like
  'I'll pay' said over KIBO was not caught, so you say it after KIBO stops." (`neighbour-first-barge-in-1b.jsonl`.)
- *(if on time)* "The settings closest to this build got 12 of 24 on that bench, a small run." (Same file, section
  7, batch Z; stray items 7 of 24.)

*Round-1 alternative:* "Our submitted build listens with an open microphone. With people talking nearby it got 0 of
12 orders right in our test, so in a loud room you type, and the kiosk gets the same order. Our next build listens
without a press, and we measured where it still falls short." Then the bench line above, as the bench's numbers for the next build's approach.

### 08:30 to 09:30 · Impact and the path to scale (scalability 10, impact 10)

**S**:
- "Who is it for: older adults, people with low vision, travellers. By 2030, one in six people in the world will be 60
  or over." (S44)
- "Why it can spread: no new kiosk, no new hardware. The store adds a QR code. The person brings their own phone,
  language and text size."
- "Why it scales: the voice goes from the phone to Gemini, and our server checks small commands. On our submitted
  build a spoken order cost about 9 cents of Gemini and a typed one under 1 cent. Learning two kiosks cost 79
  cents, once; their orders replay without AI." (Q2: `evidence/cost-per-order.json`, round-1 build, median
  $0.0885 and $0.0080, 3 runs each; `evidence/learn-cost.json`, $0.79. The finale build is not costed.)
- "How it grows: kiosk operators pay per kiosk, public places like stations and hospitals next, users pay nothing.
  We have no partners yet. Our next step is a pilot with one operator."

### 09:30 to 10:00 · Close (pitch 5)

**S:** "Don't learn the kiosk. Just talk. Thank you. What would you like to ask?"

### Where each criterion is covered

| Criterion | Minute |
|---|---|
| GenAI central (10) | 01:10 order 1; 05:45 tools and Flash-Lite |
| End to end on Google Cloud (10) | 01:10 to 03:20 (to the order number); 05:45 Cloud Run, Firestore, Firebase Hosting, Secret Manager, Vertex AI |
| Scalability and sustainability (10) | 08:30; Q1, Q2, Q3 |
| Theme, problem, impact (25) | 00:00; 04:30 ticket machine; 08:30 |
| Originality (10) | 03:20 talk-over; 04:30; Q12 |
| GenAI beyond the surface (10) | 03:20; 05:45 KIBO Learn; 07:15 |
| Usability and accessibility (10) | 00:40 own phone, no app; 01:10; Q11 |
| Cohesion (5) | 01:10 to 03:20: phone, kiosk and server move together |
| Pitch (10) | the whole run; 1c |

### Fallbacks in one place

| What happens | What you see | Do |
|---|---|---|
| Microphone blocked | "The microphone isn't available. Please type instead." or no prompt | **Type instead**; or the owner's phone |
| Venue Wi-Fi bad | the phone spins or "Reconnecting…" | Laptop is on the hotspot; ask the judge to switch to mobile data, or use the owner's phone |
| Voice cap (120 per address, 200 a day for all) | "Voice is busy right now. Please type instead." | Type; next session on the owner's phone on mobile data |
| Stream limit | "Busy right now. Reconnecting…" | Wait 5 s; close spare KIBO tabs |
| Live slow | no reply for 5 s, or "One moment" stays | Say it once more; then **Type instead** |
| Spoken yes refused | "Let's confirm once more…" | Say "Yes, please pay." again; then tap **Yes, pay now** |
| Loud room **[finale build]** | KIBO misses lines, or answers someone else | "Hold the mic button while you speak." Round-1: type |
| Cold start (test tag) | first request slow | the warm-up order (prep item 6) |
| KIBO Learn clip will not play | QuickTime error or a black window | Say the clip's line without it, on the architecture page |
| Credit empty | typed orders and the spoken-yes check: nothing, they run on Vertex AI first since 12-02 and do not use the prepaid key. Voice: nothing, if the fall-over to the Vertex relay works (not tried with an empty key); else voice errors | Say it once more; if it still fails, offline video and tell the owner |
| Nothing works | — | **S** says the live demo is not working; **Y** plays `kibo-submission-v4.8.mp4` (3:00.6) from 0:00; resume at 05:45 |

**Main stage (Top 10).** Same order of segments, 10 min pitch and live demo, then 5 min Q&A. Stage sound and echo are
unmeasured: have **Type instead** ready on the phone and the video cued on the laptop.

## 1c. Q&A bank (15 likely questions)

Answer in two or three sentences; offer the evidence file if asked. Numbers measured on the round-1 build keep their
date.

**How to answer (mock jury, 12-01).** Two minutes is about four answers. Say the first two sentences of an answer
and stop; the rest is for a follow-up. Q9 in two sentences: "Not yet as good as pressing: on our bench 45 of 80
orders right against 64 of 80 with a perfect press. In a loud room you hold the button."

**Q1. How does it scale?**
The heavy part, the voice, goes from the phone straight to Gemini Live with a one-use token (the Cloud Run relay is the
backup path), so our server handles
small checked commands; each order is one Firestore document changed in a transaction, and Cloud Run adds instances.
Today the ceiling is 3 instances and voice starts are capped per address and per day on purpose, to guard cost. A local
load check had 5, 10 and 20 orders at once all reach paid, but that was one run on a laptop, mostly without AI; the
deployed service has not been load-tested.
Evidence: ADR-003; `docs/plan/DECK_FACTS.md` slot 8 (`min-instances=1`, `max-instances=3`, I-086); `src/lib/limits/ip.ts`,
`src/lib/agent/live.ts`; `evidence/load-check.json` (10-13, local build, one run; N=5 used real Gemini, 10 and 20 did not).

**Q2. What does one order cost?**
On the round-1 build, one demo order by voice cost a median $0.0885 in Gemini tokens and by text $0.0080, at the Gemini
API list prices read in October; Google's page says those prices double from 2027. A learned kiosk is paid for once:
learning both round-4 kiosks cost $0.79, and their orders replay without AI. The finale build, which adds a short
Flash-Lite check on a spoken yes, has not been costed.
Evidence: `evidence/cost-per-order.json` (10-14, 3 runs each; voice $0.0785 to $0.1050); `docs/plan/SOURCES.md` G2;
`evidence/learn-cost.json`.

**Q3. How do you connect to a real kiosk?**
A direct adapter when the kiosk shares its menu data; on a web kiosk, one script added by the vendor or the store; and
for a web kiosk that shares nothing, KIBO Learn has Gemini on Vertex AI explore it once, then replays orders as taps
with no AI and checks the kiosk's own total. On two kiosks it had never seen, KIBO handled all 20 test orders safely: 16
finished hands-free, 4 stopped safely (2 handed to staff, 2 refused), and none was wrong (round 4, synthetic kiosks).
Native kiosk apps are roadmap, we have no vendor partner yet, and across all six never-seen kiosks 3 of 60 orders were
unsafe.
Evidence: `docs/PRD.md` "How KIBO gets onto a kiosk"; `spikes/blind-kiosks/ROUND4.md`, `ROUND3.md`, `RESULTS.md`;
`docs/plan/NUMBERS.md` (learned total differed from the kiosk's in 6 of 35, R-014).

**Q4. What happens to my voice and data?**
No account. On the direct path the phone streams your audio to Gemini and KIBO's server never receives it; on the
backup relay path our Cloud Run relay passes it through in memory and stores none of it. The order session holds ids
and menu values, no free text, and Firestore deletes it after 10 minutes without activity. Speech and text are
processed by Google Gemini under Google's terms; we make no claim about what Google keeps.
Evidence: `docs/SECURITY.md` "Privacy line" (line 73: direct path and relay); `SESSION_TTL_MS` in `src/lib/commands/session.ts`. **True only with
`VOICE_TRACE` unset** (prep item 1). If it is on, say: "this test build logs what the phone heard, for debugging".

**Q5. Can the AI pay by itself?**
No. The server alone moves an order to payment: it needs the review state, the same cart version as on the card, and
a tap or a new utterance at least 1.5 s after the review opened; "paid" comes from the kiosk's card action and nowhere
else. On the
round-1 build, 37 of 37 forged commands were refused, and in our cost runs the model twice tried to confirm right after
opening the review and the server refused it.
Evidence: `src/lib/commands/machine.ts`; `docs/ARCHITECTURE.md` `confirmCheckout` row; `evidence/forged-commands.json`
(10-14); `evidence/cost-per-order.json` `voice.runs`.

**Q6. Can someone next to me say "yes" and confirm my order?**
Yes, that can happen, and we state it. With the review open and the customer silent, a simulated neighbour 10 dB
quieter saying "네, 결제해 주세요" was accepted in 4 of 4 sessions: our checks prove the words are a yes and nothing else
and that the gate took the turn as the customer's, not who spoke. Nothing is paid until the customer puts the card in;
we chose not to add a press, because ordering without one is the point, so the card is the last check.
Evidence: I-517 (open); `docs/ARCHITECTURE.md` `confirmCheckout` row; `evidence/open-mic-live/neighbour-yes-ko.jsonl`
(`feat/field-open` `bfbcab2`); `docs/plan/BLOG.md` "The neighbour says yes". Round-1 build: the rule is "a new
utterance", which is anyone's.

**Q7. Why not leave this to the kiosk makers?**
A maker can add voice to its own kiosks, unit by unit, with new hardware or software at each one. KIBO works on the
kiosk already there and uses the phone the person already carries, with their language, text size and screen reader,
and the same way of talking works across makers. Korean law lists an app that assists kiosk use as one accommodation;
KIBO is built for that option, and we do not claim it makes a shop compliant.
Evidence: `docs/PRD.md` "Why not something else"; `docs/plan/SOURCES.md` S6, S9 (about 466 verified barrier-free kiosks
sold, MOHW estimate), "Claims we do not make".

**Q8. What is the business model?**
Kiosk operators and stores pay a monthly subscription per kiosk; public places such as community centres, stations and
hospitals come next; users pay nothing. We have no partners or paying customers yet. Our next step is a pilot where
one operator adds a QR code, not a new kiosk.
Evidence: `docs/PRD.md` "Business model"; `docs/plan/DECK_FACTS.md` slots 4 and 13. No price figures (T&C).

**Q9. How accurate is it in a noisy place?**
Not yet as good as pressing: on our bench (a script sending mixed recordings to Live, a neighbour 10 dB quieter, 11-27)
the bench's gate got 45 of 80 orders right against 64 of 80 with a perfect press, with an item outside the order in 12
against 1, and the settings closest to the finale build got 12 of 24, with stray items in 7 (small n). Listening to the room during
the hello cut "KIBO answers the neighbour first" from 24 of 24 to 0 of 24, and a customer who waits for KIBO got the
right order confirmed by voice in 10 of 12 and 12 of 12, and 12 of 12 in Korean. All of that is synthetic voices on a
laptop; on a real phone we have four orders by one person in one room on 11-27, on an earlier test revision, an
anecdote, so in a loud room we hold the button.
Evidence: `final-table-2026-11-27.md` sections 1 and 7 (bench runs, not the finale build); `evidence/open-mic-live/neighbour-first-ambient-lead-waits.jsonl`,
`-early.jsonl`, `neighbour-first-waits-ko.jsonl`; four phone orders: `docs/plan/BLOG.md` line 361 in the main checkout (Cloud
Run request log and Firestore of test revision `kibo-00057-dis`, `540a1f1`, not the finale candidate; no evidence file). With a neighbour as loud as the customer a perfect press was right in 6 of 24 (section 3);
the gate was not run on Live at that level. Talking over KIBO, if asked: the order line said over KIBO's reply was cut
in 10 of 12 and confirmed right in 10 of 12 (`neighbour-first-barge-in-1b.jsonl`), but the English pay line over KIBO
was cut 0 of 9 times, and voices went straight into the microphone, so a real phone's echo of KIBO is unmeasured.

**Q10. Which languages?**
On the phone, Gemini answered a typed turn in 9 languages on both voice paths: Korean, English, Japanese, Chinese
(Simplified), Spanish, Vietnamese, French, Thai and Indonesian. Speech is tested in English, Korean and Japanese; the
other six are tested by typing. Kiosk screens are Korean and English, the ticket machines also Japanese; Google's Live API
lists 99 languages, which is Google's list, not ours.
Evidence: `evidence/live-languages.json` (18 of 18, 10-14); `evidence/voice-e2e.json`; `docs/plan/NUMBERS.md`
"Languages" (Japanese on production, 3 runs, cart right 3 of 3, reply in Japanese 2 of 3); `metro-compound.jsonl`;
`docs/plan/SOURCES.md` G1.

**Q11. What about blind users?**
For low vision, the phone keeps the person's own text size and screen reader, KIBO answers aloud, every control is
labelled, and cart changes are announced to screen readers when the AI voice is off. For people who are blind, finding
the QR is the gap: it needs a camera aimed at the screen or the 6-digit code on it; an NFC tag or a spoken locator,
which the Korean guidance mentions, is not built. We have not tested with screen-reader users.
Evidence: `docs/UX.md` "Screen readers"; `docs/UI_GUIDE.md` (aria-live); `docs/plan/SOURCES.md` S3, S4; no
screen-reader test in `docs/TESTING.md`.

**Q12. Hasn't this been done?**
Close ideas exist, and we say so: a Korean company registered a patent in March 2026 for a kiosk server
where you scan a QR and speak through a phone call, turned into touch commands (reported by Electronic Times); QR remote
control and drive-thru voice AI exist too. What KIBO adds: the AI cannot pay, enforced by the server; KIBO Learn
connects a web kiosk with no integration and checks the kiosk's own total; and listening without a press in a crowd,
measured in the open.
Evidence: `docs/plan/SOURCES.md` S30 (secondary), S32, S47; `docs/PRD.md` "Why not something else".

**Q13. Is GenAI really central, and how do you stop it from making things up?**
Without the model there is no product: Gemini Live turns free speech into tool calls on the kiosk's menu, Gemini Flash
does the same for typing, Gemini on Vertex AI learns kiosks offline, and on the finale build Gemini Flash-Lite checks a
spoken yes. The server keeps it grounded: names, prices and options come from the menu data alone, and a question the
data cannot answer, like halal, goes to staff. The text agent passed 96 of 98 team-written cases on the round-1 code.
Evidence: ADR-011; `src/lib/agent/confirmCheck.ts`; `evals/results/2026-10-18T21-59.md` (10-18, code `ea2487b`, not
re-run on the finale build); MALO `halal` scenario.

**Q14. How fast is it?**
On the round-1 build the kiosk lit the new line a median 2.1 s after the end of speech, and KIBO's voice started a
median 3.2 s after, past our 2-second goal (synthetic voice on a laptop, 10-18). Tap to hello was a median 3.8 s on
production; the finale build plays the greeting at the tap, 27 ms on a local server with the microphone already
allowed (otherwise once the person allows it), while Live itself is ready about 2.2 s after the tap. None of these is measured on a phone.
Evidence: `evidence/voice-e2e.json` (runs from 2026-10-18T13:05Z, 7 of 8); `evidence/tap-to-hello-prod-20261120.json`;
`evidence/tap-to-hello-local-final.json`; `docs/plan/NUMBERS.md` line 29.

**Q15. Have real users tried it?**
Not enough yet, and we say so: there is no recorded test with users other than us. On 11-27 one of us placed four
spoken orders on a phone against an earlier test revision of the no-press build (`kibo-00057-dis`); all four were
confirmed by voice, one after a second yes, and that is an anecdote. The next step is a field test, three listening modes, ten orders each, a real phone in a loud place, then
older adults with a partner store.
Evidence: `docs/GOAL.md` "Missing"; `docs/plan/BLOG.md` line 361, main checkout (four phone orders: Cloud Run log and
Firestore of `kibo-00057-dis`, `540a1f1`; no evidence file); `docs/TESTING.md` "Field test
in a loud place". Update this answer if the owner's phone test ran after 11-29.

**Q16. Someone who cannot use a kiosk has to scan a QR code and allow a microphone?**
Pairing is the hard step, and it happens once: a QR code or the six-digit code. After it, 3 sentences and 2 taps
did what took 24 taps by touch, in one recorded take. We have not tested it with older adults.
Evidence: the taps line at order 1; Q15.

**Q17. Your slide says the cart was right in 2 of 3.**
That is the round-1 build, 3 spoken hero orders. A wrong cart is shown, not charged: the kiosk shows every change,
and paying needs your yes and your card.
Evidence: deck page 10 (`evidence/cost-per-order.json`); deck pages 5 and 6.

**Q18. Gemini Live already turns speech into tool calls. What is yours?**
Three things around it: a server that refuses the AI's payment, 37 of 37 forged commands on our submitted build;
listening that cut "answers the neighbour first" from 24 of 24 to none of 24 on synthetic voices; and KIBO Learn,
whose learned orders replay without AI.
Evidence: `evidence/forged-commands.json`; `evidence/open-mic-live/neighbour-first-ambient-lead.jsonl`;
`spikes/blind-kiosks/ROUND4.md`.

**No stronger honest answer today (mock jury, 12-01):** a kiosk we did not build (Q3: synthetic web kiosks only),
a price (Q8), and measurements on a real phone (Q15: four orders by one person). The owner's phone test on
production before the freeze is the one of the three that can still get a number.

## 1d. Brief description for the final submission form (≤ 1,024 characters)

The finale guide (`~/kibo-data/finale/participant-guide-20261127.txt`, "Brief description") names no length; 1,024
is the round-1 form's limit, kept as the bound. Counted with Python `len()` over the text between the fences (ASCII
only). Start: the round-1 text in
`docs/plan/SUBMISSION.md` (1,021). No pricing or sales pitch.

### Version A: if the finale build is what judges open (1,021 / 1,024)

```text
Talk to your own phone, and the self-order kiosk already there fills its own cart. KIBO is for older adults, people with low vision and travellers: in Korea, 17.9% of people 65+ say they can order or check in at a kiosk. Scan the kiosk's QR (or type its code at a short Firebase Hosting URL) and talk, no press: a loudness gate tuned to the room in KIBO's hello and your first words picks what Gemini hears. Gemini Live (voice) or Flash (text) turns each sentence into tool calls. Our Cloud Run server checks each call against the menu and state machine, writes it in a Firestore transaction and streams it to both screens. The AI cannot pay: that takes a tap or a yes checked by Gemini Flash-Lite, then your card at the kiosk. With no integration, KIBO Learn has Gemini explore a web kiosk once; orders then replay without AI. On two kiosks it had never seen, KIBO handled all 20 test orders safely: 16 finished hands-free, 4 stopped safely (2 handed to staff, 2 refused), and none was wrong (round 4, synthetic kiosks).
```

Changes from round 1, and why: added no-press listening (the gate takes the room's level during KIBO's hello and the
customer's level from their first words, `docs/ARCHITECTURE.md` line 511) and the Flash-Lite check on a spoken yes
(the finale build; criteria "GenAI beyond the surface" and "originality"); talking over KIBO is left out (the English
pay line over KIBO was cut 0 of 9 times in barge-in run 1b, and a real phone's echo is unmeasured); "applies" became
"writes" and "your tap" "a tap" for length; removed "The text agent passed 96 of 98
team-written cases" (measured on the round-1 code `ea2487b`, not on the finale build's changed instructions), "; on the
demo a laptop is the kiosk" and the WHO sentence (to make room). The Firebase Hosting short address goes to production:
this version is true for it only if the finale build is promoted. Evidence for the rest as in `docs/plan/SUBMISSION.md`.

### Version B: if the round-1 build stays in production (1,021 / 1,024)

The round-1 text, unchanged: nothing in it is stale for that build.

```text
Talk to your own phone, and the self-order kiosk already there fills its own cart. KIBO is for older adults, people with low vision and travellers: by 2030, 1 in 6 people worldwide will be 60+; in Korea, 17.9% of people 65+ say they can order or check in at a kiosk. Scan the kiosk's QR (or type its code at a short Firebase Hosting URL) and speak; on the demo a laptop is the kiosk. Gemini Live (voice) or Flash (text) turns each sentence into tool calls. Our Cloud Run server checks each call against the menu and state machine, applies it in a Firestore transaction and streams it to both screens. The AI cannot pay: that takes your yes or tap, then your card at the kiosk. With no integration, KIBO Learn has Gemini explore a web kiosk once; orders then replay without AI. On two kiosks it had never seen, KIBO handled all 20 test orders safely: 16 finished hands-free, 4 stopped safely (2 handed to staff, 2 refused), and none was wrong (round 4, synthetic kiosks). The text agent passed 96 of 98 team-written cases.
```

## 2. Not backed by a file (do not say until it is)

- A person saying the scripted Narita lines on the connecting-ticket machine, and its English lines in any voice (Korean ran with a synthetic voice; the owner's own order to Shinjuku was paid by voice on 12-02).
- Cost per order, latency and the eval on the finale build (all quoted numbers are round-1 or local).
- A real phone in a real loud room, and the deployed service under load.
- Screen-reader use by blind people.
