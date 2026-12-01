# Architecture Decision Records

## Philosophy
Ship one vertical demo that works end to end and survives three weeks of judging. Prefer the simplest design that keeps the voice-to-kiosk loop under ~3 s and the payment step safe. Every number we show must come from a saved measurement.

---

### ADR-001: One Next.js app on Cloud Run
**Decision**: A single Next.js (App Router, TypeScript, Tailwind) app serves `/kiosk`, `/assistant`, `/demo` and `/api/*`, deployed to Cloud Run in `asia-northeast3`, `min-instances=1`, `max-instances=3`.
**Why**: Screens share components, one deploy, HTTPS by default (needed for the mic). Hackathon rules require Cloud Run or Firebase.
**Trade-off**: No separate realtime server; we rely on Firestore for sync.

### ADR-002: Firestore session document is the single source of truth
**Decision**: `sessions/{id}` holds cart, status, highlight info. Clients only read it, through the server's event stream (ADR-010); all writes go through `POST /api/command` in a transaction.
**Why**: Two screens stay in sync without WebSockets; validation, idempotency and state transitions live in one place.
**Trade-off**: Each change costs one server round trip. Browsing therefore stays local on the kiosk; only taps that change the session (start, dine option, cart, checkout) go to the server, with optimistic UI for cart changes.

### ADR-003: Phone talks to Gemini Live directly
**Decision**: The phone opens a Gemini Live session with a server-issued ephemeral token (`uses: 1`, model, instructions and tools pinned by `liveConnectConstraints`). Function calls are forwarded to `/api/command`. A text agent at `/api/chat` uses the same `lib/agent` definitions.
**Why**: No audio relay through our server, lower latency and cost. The text path is the fallback if Live is unstable.
**Trade-off**: Tool arguments arrive from the browser and must be fully validated server-side (zod, catalog membership, ranges). When the key cannot pay, voice goes through a relay after all (ADR-012).

### ADR-004: Whole menu in the instructions, 9 tools
**Decision**: The catalog (~35 items with option groups) goes into the agent instructions. Tools: `setDineOption`, `addToCart`, `updateCart`, `removeFromCart`, `undoLastChange`, `offerChoices`, `callStaff`, `requestCheckout`, `confirmCheckout`. Mutating tools return the updated cart.
**Why**: One tool call per sentence instead of search-then-add; meets the latency target.
**Trade-off**: Very large menus need a `searchMenu` tool; the adapter decides.

### ADR-005: Server-enforced session state machine
**Decision**: `idle → (connected →) ordering ⇄ confirming → paying → paid`, plus `paying → confirming` (edit) and `expired`. `confirmCheckout` is accepted only in `confirming` with a matching `cartVersion`, and either a tap on the confirm card or, from the AI, a new user utterance at least 1.5 s after the card appeared. An AI confirm needs a review the phone's AI opened; after a kiosk-opened review or `editOrder` only a tap confirms (10-12, I-029). `paid` comes only from the kiosk card action with a `kioskToken`.
**Why**: The AI can never skip the confirm card or complete a payment.
**Trade-off**: More server logic and tests.

### ADR-006: Actor tokens
**Decision**: QR claim token (one use) → `deviceToken` for the phone; `kioskToken` for the kiosk/bridge. Secrets live in `sessionSecrets/{id}` (server only). Allowed commands are a per-actor table.
**Why**: The session id is public in the QR; without actor tokens anyone could change the cart or mark it paid.
**Trade-off**: Token handling on reconnect (stored in localStorage per kiosk/phone).

### ADR-007: KIBO Learn, learn once and replay without AI
**Decision**: For kiosks without integration, an offline learner drives the kiosk UI (Playwright, accessibility tree + "tappable labels" from clickable elements), records findings, writes a skill (catalog + click recipes), and may only finish after the skill passes ≥ 3 different self-test orders. At runtime an in-page bridge script replays recipes and verifies the kiosk's own total and cart lines. No runtime self-healing; on failure, stop and hand over to staff or touch.
**Why**: Per-order vision control is slow, costly and non-deterministic. In the app the bridge replayed each command in 73–645 ms (4 commands, one automated run, `evidence/bridge-replay.json`, the 350 ms pause per tap for people not included; first measured 0.7–5.2 s per order in the 10-12 spike, `spikes/kibo-learn/results/holdout.run2.log`), and replay is auditable.
**Trade-off**: Web/webview kiosks only; quantity and conditional options are still weak; skills must be re-learned when the kiosk UI changes.

### ADR-008: Model and vendor use
**Decision**: The product uses Gemini only (Live, Flash, Vertex for learning). OpenAI (`gpt-6.1-sol`) is used only during development to iterate on the learner; numbers shown in the deck and video are re-measured with Gemini. Menu and promo images are generated offline (Codex image generation; earlier ones with Gemini image generation).
**Why**: Hackathon rules require Gemini/Google AI; development credits are cheaper on OpenAI.
**Trade-off**: Two learner backends to keep in sync (`PROVIDER=gemini|openai`).

### ADR-009: Menu data in the repo, not Firestore
**Decision**: Direct-adapter menus live in `data/kiosks/*.json`; learned kiosks in `skills/*.json`. Firestore stores sessions only.
**Why**: No seed scripts, no read latency, the menu never changes during the demo.
**Trade-off**: Menu edits need a deploy.

### ADR-010: Clients read the session through a server event stream (SSE), not the Firebase client SDK
**Decision** (10-12, replaces "clients `get` and `onSnapshot`" in ADR-002): `GET /api/session/{id}/events` is a Server-Sent Events stream. The route subscribes to `sessions/{id}` with the Admin SDK `onSnapshot` and forwards each snapshot as one `data:` line of the public session JSON. Browsers use `EventSource` and never load the Firebase client SDK. Firestore rules deny every client read and write. The store sits behind a `SessionStore` interface with two implementations: Firestore (production, `STORE=firestore`) and in-memory (`STORE=memory`, tests and local E2E).
**Why**: No Firebase web app, public web config or rules deployment to maintain; one place controls what clients can see; unit and E2E tests run without network or credentials; the session id alone no longer opens a direct database read.
**Trade-off**: Each open screen holds one Cloud Run request (concurrency 80 per instance, `max-instances=3`), streams end after 15 min (server cap, below the 900 s Cloud Run request timeout) and `EventSource` reconnects, and screens close theirs when hidden (the phone and `/demo` also when idle; a visible kiosk never pauses, I-172), because an open stream keeps an instance billed as active (12-phone-app:7); a little extra latency through the server. The in-memory store works only on a single instance, so production must use Firestore.

### ADR-011: Model ids
**Decision** (10-12): text agent `gemini-3.8-flash`, voice `gemini-3.8-live` (fallback `gemini-3.1-flash-live-preview`), set by `GEMINI_TEXT_MODEL` and `GEMINI_LIVE_MODEL`. Both appear in the Gemini API `models.list` for our key on 10-12, and an ephemeral token with `liveConnectConstraints` connected to `gemini-3.8-live` and returned audio on 10-12 (manual check, no saved log).
**Backend** (10-13): text agent on Vertex AI since 10-13 (the Gemini API key's prepaid credits ran out, I-104); voice on the Gemini API for ephemeral tokens. Later on 10-13 (credits topped up): text agent `GEMINI_TEXT_BACKEND=auto`, the Gemini API key first because it was faster and Vertex returned 429s during an eval (I-105, I-111), and Vertex AI once per call on 402, 429 or 5xx/network errors, so a credit outage no longer stops text ordering. Voice falls back too since 12-phone-app:9 (ADR-012). 12-02 (owner, finale): `GEMINI_TEXT_BACKEND=vertex-first` turns the order round, Vertex AI first and the key once per call on 429 or 5xx/network errors, because that morning one call took 11 to 15 s on the key and 2 to 3 s on Vertex (`docs/plan/OPERATIONS.md`, 12-02); `auto` stays the default in code, and which one production runs is a variable on the revision.
**Why**: `gemini-3.8-live` is not a preview id, which matters for three weeks of judging.
**Trade-off**: Re-check `models.list` before the deadline and before judging starts.

### ADR-012: Voice fallback through a Vertex Live relay
**Decision** (10-13, 12-phone-app:9): `GEMINI_LIVE_BACKEND=auto` (default). `POST /api/live-token` answers `{ mode: "direct", token, … }` (ADR-003) while the Gemini API key can generate, and `{ mode: "relay", url }` when it cannot: a 402 (prepaid credits used up) or no key, seen by the token issuer or by a cached probe (one output token on the key, at most once a minute per instance; a "down" result holds for 10 min). The phone then opens a WebSocket to `kibo-voice` (`voice-relay/`, built in 12-phone-app:8), a second Cloud Run service that opens Vertex AI Live with the runtime service account and passes Live's messages through. `api` and `vertex` pin one path; without `VOICE_RELAY_URL`, `auto` stays direct. Every reconnect asks `/api/live-token` again, so a topped-up key brings the phone back to the direct path.
**Why**: Gemini Live ephemeral tokens exist only on the Gemini API, whose prepaid credits ran out twice on 10-13 (I-104) and stopped voice each time until a person topped up. Vertex AI is billed after use to the Cloud account, so voice keeps working through three weeks of judging. The direct path stays first because it has one hop less and was measured first (first audio median 2,070 ms on 10-12, `evidence/voice-e2e.json`; on 10-14 and 10-15 with the fixed fixtures, 2,382 ms direct and 2,841 ms through a local relay, 4 runs each; the kiosk highlight 1,669 and 1,715 ms (10-18, after I-422's 1.0 s end of speech: first audio 3,172 and 2,738 ms, highlight 2,118 and 1,713 ms, `docs/plan/NUMBERS.md`); too few runs to tell the two paths apart, and the relay's latency on Cloud Run is still unmeasured).
**Alternatives**: top up the credits only (a person must watch the balance for three weeks; it ran out without warning twice in one day); always use the relay (one more hop and a second service on every voice turn, and its latency through Cloud Run is unmeasured); another vendor's realtime voice (the rules require Gemini/Google AI for the product).
**Trade-off**: A second service to deploy and watch (`/api/health?deep=1` checks it as `liveRelay`), in `us-central1` for Vertex Live (`gemini-3.8-live` was served only there on 10-13), so audio crosses the Pacific twice. The relay's latency on Cloud Run is unmeasured; the local relay E2E is in `evidence/voice-e2e-relay.json`. The probe costs one output token a minute while voice is used.

### ADR-013: `/demo` starts with the judge's own phone; the laptop shows only the kiosk
**Decision** (10-16, by the owner): D1's primary [Start] creates a `pairPhone` demo session. The laptop shows one card with the kiosk, its caption row (the kiosk's step in English, first "Start: scan the QR with your phone's camera.") and one row under it ([Back to the start], then [Try again] and Try another place); the judge orders on their own phone after scanning the kiosk's QR. The phone drawn beside the kiosk, the scenario guide and "What the AI did" stay, behind the secondary [Try it on this screen] (UX C1, C1a).
**Why**: the owner: "the computer stands for the kiosk and the phone comes in by QR; the process in between need not show". That is the product as a store would run it, and it matches the contest video, which dropped the process trace (10-15).
**Alternatives**: keep the three-column view as the default (shows the AI's work, but reads as a dashboard, not a kiosk); remove the on-screen phone (a judge without a phone at hand, or whose microphone is blocked, could not try it at all).
**Trade-off**: a judge needs a phone and a working QR scan before anything moves, and the AI's tool calls are no longer on the first screen; the video and deck show the three-column view, which is still one tap away.

### ADR-014: Speaker-aware listening, the customer's voice only, as KIBO's technical moat (first stage built, not deployed)
**Status** (11-25, the owner): the direction is set ("this will be our technical moat; we must have it"). Plan and judges: `docs/GOAL.md` "Speaker gate". **11-27:** the first stage is built behind `VOICE_INPUT=open` on feat/field-open: a loudness gate, the bench's pick (`spikes/speaker-gate/candidates/l1-loud/`), not a voice model; hold stays the default and a press always wins. The owner kept paying by voice ("the person only puts the card in"), so a spoken confirm in open mode needs the gate's own-speech flag and a Gemini check of the words (ARCHITECTURE "Commands and actors"). Not yet on a phone.
**Decision**: The phone listens without a press. It learns the voice of the person it is talking with from their first words and sends Gemini Live only the stretches where that voice speaks; other voices go up as silence. The gate drives the hold machinery that exists (`src/lib/voice/hold.ts`, `heldBack.ts`): the gate opening is a press, the gate closing for about 0.7 s is a release with `audioStreamEnd`, and the pre-roll waits in `heldBack` while the gate decides. `VOICE_INPUT=open|hold` chooses who drives it, the gate or the finger; hold to talk stays the fallback and the finale's mode until the gate passes its judges. The order review always needs a tap or a hold: the gate never sits behind `confirmCheckout`.
**Why**: Kiosks stand in loud places with a queue. The open microphone took bystanders' words into the order (0 of 12 right with bystanders 20 dB quieter than the user, a bystander's "yes" accepted in 2 to 3 of 3; `spikes/crowd-voice/README.md`). Hold to talk fixes that but asks every customer to learn a gesture, the thing KIBO exists to remove. Telling Gemini Live whose voice counts, with or without a sample, did not help (0 dB: `paying` 2, 1 and 1 of 6).
**Prior art** (so we never claim "first"): speaker-conditioned voice activity detection ("Personal VAD", Google, 2019 to 2020) and on-device target-speaker separation ("VoiceFilter-Lite", Google, 2020) are published. What would be ours is the combination, measured: a customer enrolled from their first words without a setup step, a gate tuned for kiosk queues, the payment rule kept outside it, and a crowd benchmark (`spikes/crowd-voice/`) that shows the numbers.
**Overlap** (the owner, 11-25: plan it): a gate cannot remove a bystander talking at the same moment; target-speaker extraction (a model that takes the enrolled voice out of the mixture) or Gemini writing only the customer's words can. Both are candidates in `docs/GOAL.md` stage 2, judged on the same benchmark as the gate.
**Alternatives**: hold to talk only (works, measured; costs a gesture); Gemini instructions (tried, no gain); diarization on the server (another round trip per turn).
**Trade-offs and limits**: a gate passes or blocks whole stretches, so speech that overlaps the customer still reaches Live: the target is "as good as hold, without the press". A voiceprint is biometric data (`docs/SECURITY.md` "Speaker-aware listening"). The best speaker models are not Gemini: Gemini Embedding 2 takes audio but carries the words, not the speaker (11-25 kill test: nearest clip the same words 48 of 48, the same voice 0 of 48, `spikes/speaker-gate/README.md`); a non-Gemini model in `src/` needs the owner's explicit word (CLAUDE.md, Google AI score). A wrong first speaker enrols the wrong voice; a sore throat or a whisper can shut the customer out (false rejects need a visible way back: a hold always works).

### ADR-015: With the open microphone, the review's yes stays a plain spoken yes, and the reply language follows the latest own words (the owner, 11-27)
**Decision**: (1) A spoken "네" at the review confirms as before, without a press; a neighbour's yes that the gate takes as the customer's can confirm. This is I-517, kept as a stated limit: the card is the last step and only the kiosk can take it. `VOICE_CONFIRM=hold` (only a held yes confirms) is built and stays off. (2) KIBO keeps replying in the language of the user's latest own words, spoken or typed (`src/lib/agent/instructions.ts`), even after the owner saw Chinese speech from the room land in the chat bubbles on a phone test.
**Why**: the owner: "아 근데 괜찮아 너무 크지만 않으면" and "2로 하고 이제 테스트해보자" (keep the plain yes, state the limit); a press on every yes costs more than the hole, which a loud neighbour needs and the kiosk's card closes.
**Alternatives**: a held yes only (`VOICE_CONFIRM=hold`); a level detector that refuses a clearly quieter neighbour (kibo-fd's T1 pick, cancelled before it was built); replying in the session's language whatever was heard.
**Trade-off**: the blog and the talk state the limit; a bystander's words can still reach the chat and steer the reply language.

