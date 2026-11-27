# Architecture

## Directory structure (planned)
```
src/
├── app/
│   ├── kiosk/            # MALO BURGER kiosk simulator (portrait)
│   ├── assistant/        # phone UI opened from the QR
│   ├── demo/             # judge mode: kiosk + assistant side by side
│   ├── learn/            # /learn, /learn/<runId>: replays of recorded KIBO Learn runs (public/learn/)
│   ├── learned/          # /learned/<kioskId>: the learned kiosk page (public/learned-kiosks/, unchanged) in a same-origin iframe + KIBO's panel and tap marks; the bridge drives it
│   └── api/
│       ├── session/      # create session, claim QR token; [id]/events = SSE stream of the session
│       ├── command/      # every state change (AI tools, phone buttons, kiosk touch)
│       ├── live-token/   # ephemeral token for Gemini Live
│       ├── chat/         # text agent (fallback and /demo text input)
│       └── ping/, health/
├── components/           # CartCard, ConfirmCard, ChoiceButtons, StaffButton, UndoButton, kiosk screens
├── hooks/                # useSession (EventSource on the SSE route), useLiveVoice (Live, hold to talk, half-duplex, reconnect)
├── lib/
│   ├── agent/            # instructions + 9 tool declarations, shared by voice and text
│   ├── commands/         # actor table, zod validation, state machine, idempotency
│   ├── store/            # SessionStore interface: FirestoreStore (production), MemoryStore (tests, local E2E)
│   ├── session/          # create, claim, run command, ping: store transaction + state machine
│   ├── adapters/         # KioskAdapter: DirectAdapter (MALO), LearnedAdapter (skill + bridge)
│   ├── bridge/           # browser bridge for learned kiosks: tappable labels, recipe replay, total and line checks
│   └── limits/           # per-session, per-day and per-IP limits
└── types/
data/kiosks/malo.json     # direct-adapter menu with option groups and upsell rules
data/kiosks/airport_rail.json  # direct-adapter ticket machine (fictional airport rail), pictograms in public/kiosks/airport_rail/
skills/*.json             # learned kiosk skills (committed after human review)
learner/                  # KIBO Learn (offline, Playwright)
```

## Deployment
```mermaid
flowchart TB
  subgraph Client["Clients: web only, no install"]
    PH["Phone browser /assistant"]
    KI["Kiosk browser /kiosk"]
    DE["Judge laptop /demo"]
    LK["Learned kiosk web app + bridge"]
  end
  subgraph GCP["Google Cloud: asia-northeast3"]
    CR["Cloud Run: Next.js app + API"]
    FS[("Firestore: sessions, sessionSecrets, usage")]
    SM["Secret Manager"]
  end
  LIVE["Gemini Live"]
  FLASH["Gemini Flash"]
  PH -- "voice, ephemeral token" --> LIVE
  PH -- "command, live-token, chat" --> CR
  KI -- "cart changes, card action" --> CR
  DE --> CR
  LK -- "session, recipe results" --> CR
  CR --> FS
  FS -. "onSnapshot (Admin SDK)" .-> CR
  CR -. "SSE /api/session/{id}/events" .-> PH
  CR -. SSE .-> KI
  CR -. SSE .-> LK
  CR --> SM
  CR -- "text agent" --> FLASH
  CR -- "token, pinned model and tools" --> LIVE
```

## Application architecture (code modules)

Screens share components; every state change goes through `lib/commands`; the agent definition in `lib/agent` is shared by voice and text.

```mermaid
flowchart TB
  subgraph UI["app/: screens"]
    R1["/kiosk<br/>KioskScreen"]
    R2["/assistant<br/>AssistantPanel"]
    R3["/demo<br/>KioskScreen + AssistantPanel"]
  end
  subgraph Shared["components/, hooks/"]
    C1["CartCard, ConfirmCard, ChoiceButtons<br/>StaffButton, UndoButton"]
    H1["useSession<br/>EventSource (SSE)"]
    H2["useLiveVoice<br/>Live connection, half-duplex, reconnect"]
  end
  subgraph API["app/api/: route handlers"]
    A1["session, session/claim"]
    A2["command"]
    A3["live-token"]
    A4["chat"]
    A5["ping, health"]
    A6["session/[id]/events<br/>SSE"]
  end
  subgraph Core["lib/: server domain"]
    G["agent<br/>instructions + 9 tool declarations"]
    CMD["commands<br/>actor table, zod validation<br/>state machine, idempotency"]
    AD["adapters<br/>KioskAdapter"]
    AD1["DirectAdapter<br/>MALO BURGER"]
    AD2["LearnedAdapter<br/>skill + bridge"]
    LIM["limits<br/>per-session, daily, per-IP"]
  end
  subgraph Data["data"]
    J["data/kiosks/malo.json"]
    SK["skills/*.json"]
    FS[("Firestore")]
  end
  R1 --> C1
  R2 --> C1
  R3 --> C1
  R1 --> H1
  R2 --> H1
  R3 --> H1
  R2 --> H2
  R3 --> H2
  H2 --> A3
  H2 --> A2
  R1 --> A2
  R2 --> A4
  R3 --> A4
  R2 --> A2
  R3 --> A2
  R1 --> A1
  A4 --> CMD
  A1 --> CMD
  A2 --> CMD
  A3 --> LIM
  A4 --> LIM
  A3 --> G
  A4 --> G
  CMD --> AD
  AD --> AD1
  AD --> AD2
  AD1 --> J
  AD2 --> SK
  CMD --> FS
  H1 -.-> A6
  A6 -.-> FS
```

## Patterns
- Server Components by default; Client Components only for interactive screens and Firestore subscriptions.
- All writes through `POST /api/command` with `commandId`, actor token and zod-validated arguments; Firestore transaction; `recentCommandIds` (last 30) for idempotency, and `sessionSecrets.recentResults` (last 10) so a retry gets the first `result`.
- Clients never touch Firestore (ADR-010). They read the session through `GET /api/session/{id}/events` (SSE), which the server feeds from a Firestore `onSnapshot` listener. Firestore rules deny every client read and write.
- Storage goes through `lib/store` (`SessionStore`). `STORE=firestore` in production; `STORE=memory` for unit tests and local E2E (single process only). Domain code uses epoch milliseconds for times; FirestoreStore writes `expiresAt` as a Firestore Timestamp so the TTL policy can delete it.
- Agent definitions live once in `lib/agent` and are used by both the Live session (pinned via the token) and `/api/chat`.

## Data flow (voice order)
```
User speaks → Gemini Live (phone) → function call → POST /api/command
→ validate (actor, schema, catalog, state) → Firestore transaction (cart, lastChange, screen)
→ server-side onSnapshot → SSE → kiosk moves to the category and highlights the line for 2 s; phone updates the cart card
```

## Sequence diagrams
In these diagrams `FS-->>K: onSnapshot` is shorthand: the server's Firestore listener pushes the new session over the screen's SSE stream (ADR-010).

### 1. Voice order (Flow A)
```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant K as Kiosk /kiosk
  participant P as Phone /assistant
  participant API as Cloud Run API
  participant FS as Firestore
  participant L as Gemini Live
  K->>API: POST /api/session
  API->>FS: create session (idle), store secrets
  API-->>K: sessionId, QR, kioskToken
  U->>P: scan QR
  P->>API: POST /api/session/claim (QR token)
  API->>FS: status=connected, deviceToken hash
  API-->>P: deviceToken
  FS-->>K: onSnapshot, phone connected
  P->>API: POST /api/live-token (deviceToken)
  API-->>P: ephemeral token (one use, model and tools pinned)
  P->>L: connect + audio stream
  U->>P: two cheeseburger sets, one without pickles
  L-->>P: function call addToCart twice
  P->>API: POST /api/command (commandId, deviceToken)
  API->>API: zod validation, option rules, recentCommandIds
  API->>FS: transaction: cart, lastChange, screen
  API-->>P: updated cart
  P->>L: toolResponse
  L-->>P: voice reply
  FS-->>K: onSnapshot, menu + 2 s highlight
  FS-->>P: onSnapshot, cart card
  U->>P: I'll pay
  L-->>P: function call requestCheckout
  P->>API: command requestCheckout
  API->>FS: status=confirming
  U->>P: Yes, pay now
  P->>API: confirmCheckout (cartVersion)
  API->>FS: status=paying
  FS-->>K: payment screen
  U->>K: insert card
  K->>API: card action (kioskToken)
  API->>FS: status=paid, order number
  FS-->>K: order number
  FS-->>P: order number
```

### 2. Touch order, then switching to voice mid-order (Flow B)
Browsing stays local; taps that change the session (start, dine option, cart, checkout) go to the server, and the kiosk shows cart changes before the server answers (optimistic update).
```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant K as Kiosk /kiosk
  participant API as Cloud Run API
  participant FS as Firestore
  participant P as Phone /assistant
  U->>K: touch start, dine option
  K->>API: startTouch, setDineOption (kioskToken)
  API->>FS: status=ordering, dineOption
  U->>K: category, item
  Note over K: browsing is local, no server call
  U->>K: set, side, drink, add to cart
  K->>K: show the line immediately (optimistic)
  K->>API: POST /api/command addToCart (commandId, kioskToken)
  API->>FS: transaction: cart, cartVersion
  API-->>K: accepted (or rejected → roll back and explain)
  FS-->>K: onSnapshot confirms the cart
  U->>K: tap the small QR on the menu screen
  U->>P: scan QR
  P->>API: POST /api/session/claim
  API->>FS: deviceToken issued, status stays ordering
  FS-->>P: onSnapshot, existing cart shown
  Note over P: mic hint, then straight to talking (dine option already set)
```

### 3. Order on a learned kiosk (KIBO Learn bridge)
The kiosk's own screen is the source of truth; the session mirrors it after each verified replay.
```mermaid
sequenceDiagram
  autonumber
  participant P as Phone /assistant
  participant API as Cloud Run API
  participant FS as Firestore
  participant B as Bridge script in kiosk page
  participant KU as Kiosk UI
  P->>API: POST /api/command addToCart (deviceToken)
  API->>API: validate against skill catalog, forbidden labels
  API->>FS: queue command for the bridge
  FS-->>B: onSnapshot, next command
  B->>KU: check current screen (restart order if idle)
  B->>KU: replay recipe: category, item, options, add
  KU-->>B: kiosk total and cart lines
  alt total and lines match
    B->>API: report success (kioskToken)
    API->>FS: cart mirrored, lastChange
    FS-->>P: onSnapshot, cart card
  else mismatch or step failed
    B->>KU: close dialogs, read the cart
    B->>API: report failure (kiosk total and lines)
    API->>FS: change not applied, staff called (learned_mismatch); kiosk text never stored
    FS-->>P: "Please check the kiosk screen"
  end
```

## Session state machine
```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> connected: QR claim
  idle --> ordering: touch start
  connected --> ordering: dine option
  ordering --> ordering: QR claim mid-order keeps state
  ordering --> confirming: requestCheckout
  confirming --> ordering: more, or cart changed
  confirming --> paying: confirmCheckout with new utterance and cartVersion
  paying --> confirming: edit order (back to the review)
  paying --> paid: card action with kioskToken
  paid --> [*]: new session after 10 s
  idle --> expired: 10 min, kiosk opens a new session and QR
  connected --> expired: 10 min idle
  ordering --> expired: 10 min idle
  confirming --> expired: 10 min idle
  paying --> expired: 10 min idle
```

## API

### Routes
| Route | Who calls it | What it does |
|---|---|---|
| `POST /api/session` | Kiosk or bridge | New session + QR + `kioskToken` |
| `POST /api/session/claim` | Phone | Exchanges the one-use QR token for a `deviceToken` |
| `POST /api/session/pair` | Phone (`/app`) | Exchanges the kiosk's 6-digit pairing code for a `deviceToken`, like a claim |
| `POST /api/command` | Phone (AI tools, buttons), kiosk (touch, card), bridge | Every state change; `commandId` required |
| `POST /api/live-token` | Phone | How voice starts: an ephemeral Gemini Live token, or the Vertex relay's address when the API key cannot serve voice (ADR-012); checks limits |
| `POST /api/chat` | Phone, `/demo` | Text agent (Gemini Flash function-calling loop) |
| `GET /api/session/{id}/events` | Phone, kiosk, bridge, `/demo` | SSE stream: the public session JSON on connect and after every change; a comment line every 25 s keeps the connection open; the server ends the stream after 15 min and `EventSource` reconnects; screens close it when hidden for 60 s, and the phone and `/demo` also when idle for 20 min, and reopen a refused one (429, 503) after a growing wait ("Limits and cost") |
| `POST /api/ping` | Phone, kiosk | 30 s heartbeat with an "active in the last 30 s" flag; the kiosk pings in touch-only sessions. The phone also pings with `working` when a typed or spoken turn goes to the AI and when it is answered, for the kiosk's "KIBO is working…" |
| `GET /api/health` | Monitoring | Liveness; `?deep=1` also checks the store, that both Gemini model ids are served, that the text backend and the API key can still spend, and the voice relay when `VOICE_RELAY_URL` is set (uptime check, `docs/plan/OPERATIONS.md` "Deploy") |

Pages: `/kiosk?k=<kioskId>` (`&demo=1` shows the tap counter and timer; on a landscape screen, such as a laptop standing in for the kiosk, the unchanged portrait canvas is as tall as the screen and KIBO's slim status column (`src/components/pairing/PairingPanel.tsx`) sits beside it, both centred. The QR and the pairing code are only on the kiosk's own screen (K1 and its QR sheet), never repeated in the column (14-final:1); the column has three steps ("Scan the QR on the kiosk, or open `<host>/app` (or the `SHORT_APP_URL` host) and type the code shown there", …), the phone status from `phoneConnectedAt` and `phoneSeenAt` ("Waiting for a phone", "Phone connected at <time>", "Connection paused"), then a read-only status line from the public session (`orderLine` in `src/lib/kiosk/pairing.ts`: step, item count, total; `changeLine`: who made the last change, and from the review on "Waiting for you to confirm", "Confirmed by you", "Paid at the kiosk · confirmed by you", never the AI; `kioskStep`: the Korean kiosk's review, payment and receipt step in English, e.g. "Tap 카드 (Card), then 카드 넣기 (Insert card)"; no transcript). After a reissued QR it waits again at once. Portrait screens show the canvas alone), `/assistant?s=<sessionId>#t=<claim>` (token in the fragment, removed from the URL right after claiming), `/demo` (D1's [Start], the default, creates `demo: true, pairPhone: true`: the page holds only the kiosk token and shows the kiosk alone, and the judge's own phone claims the session by the kiosk's QR or code; the demo limits still apply, [Connect another phone] is shown, there is no phone half, scenario guide, "What the AI did" or touch-vs-talk card (all of that happens on the other phone), and [Try again] makes a fresh pairable session. D1's [Try it on this screen] creates a session with `demo: true` and claims it in the same page, so it holds both tokens; its kiosk half shows no tap counter and no [Connect another phone], which would void the page's own phone), `/learned/<kiosk>/` (the unchanged learned page, at the learner's 1080 width but laid out 1120–1600 tall so it draws as large as fits (`pageFrame`, `src/lib/bridge/replayView.ts`), beside KIBO's panel with the QR and pairing code; the bridge hands each click's label and box to the page through `onTap` before it clicks, the host draws a numbered mark there and waits 350 ms, which `replayMs` leaves out, and `replayCaption` says "✓ matches" only after the server's `bridgeStatus` for that command; 14-final:3), `/learn` and `/learn/<runId>` (replays of recorded KIBO Learn runs, no AI and no API calls: `npm run learn:runs` copies a learner trace from `spikes/` to `public/learn/<runId>/`, its screenshots as WebP ≤ 60 KB and a `run.json` with the turns (tool, tapped labels, recorded names and one-line results only), the grade summary and the source paths; `src/lib/learn/`), `/mic-test` (development only, not linked: microphone permission check on real phones, and the level-gap recording, saved only on the phone, never sent), `/app` (the installable phone app's home, P0: `src/app/manifest.ts` served as `/manifest.webmanifest` with `start_url` `/app`; settings in `localStorage` (`src/lib/phone/settings.ts`): `kibo.phone.locale`, `kibo.phone.aiLang` (an AI-only language from `/assistant`'s picker, empty otherwise; `/app`'s Korean/English choice clears it), `kibo.phone.aiVoice`, `kibo.phone.largeText`, and `kibo.phone.lastOrder` (session id, status and expiry only) for [Continue my order]; its code field sends the kiosk's 6-digit pairing code to `POST /api/session/pair`, stores the device token under `kibo.phone.<sessionId>` as a QR claim does, and opens `/assistant?s=<id>`), `/app/scan` (the kiosk QR read by the phone camera inside the web app after a tap: `BarcodeDetector` or `jsqr` on in-memory canvas frames, about 8 a second; only this app's own `/assistant?s=…#t=…` is accepted (`parseKioskQr`, `src/lib/phone/kioskQr.ts`) and opened rebuilt from its checked parts; the only page whose `Permissions-Policy` allows `camera=(self)`, everywhere else `camera=()`). `public/sw.js` is registered by `/app` and `/assistant` in production builds with scope `/app`: it caches only `/offline.html` and answers only `/app` navigations without a network, so `/api`, the session streams and `/assistant` never pass through it (`npm run pwa:check` on a production build). Installing is optional; a kiosk's QR link works in any browser.

### Common rules
- JSON over HTTPS, body ≤ 64 KB (a chat history of Korean text needs more than 16 KB), every body parsed with a zod schema before anything else.
- Actor token in `Authorization: Bearer <deviceToken|kioskToken>`. The server stores only SHA-256 hashes and compares in constant time. Tokens are 32 random bytes, base64url.
- Success: `{ "ok": true, ... }`. Failure: `{ "ok": false, "error": { "code", "message", "detail"? } }`. `message` is plain words a user can read (heuristic 9); no stack traces, ids or model text.
- `message` stays plain English, for the AI, logs and as a fallback; the server never translates it. Screens show their own ko/en copy chosen by `error.code` (and `detail.templateId`) with `errorCopy` in `src/lib/i18n/errors.ts`, which also covers the client-side `NETWORK` (no answer); the airport rail machine's Japanese screen shows the English copy.

| Code | HTTP | When |
|---|---|---|
| `BAD_REQUEST` | 400 | zod failure, unknown command type, value out of range. A schema failure on `/api/command` (and a tool call's arguments on the phone or in `/api/chat`) carries `detail: { field, reason }`, e.g. `args.choices` and `at most 6 items`, so the model can fix its call (10-17, I-396): the path keeps only the schemas' own field names and indexes (a record key or unknown field shows as `*`), the reason is built from the schema (expected type, limit, allowed values), never a value from the request. The catalog's own refusals (`cart.ts`) keep their specific messages |
| `UNAUTHORIZED` | 401 | missing or wrong actor token |
| `FORBIDDEN` | 403 | actor may not send this command (table below) |
| `NOT_FOUND` | 404 | no such session; a pairing code that matches no live, unclaimed kiosk session ("That code doesn't match a kiosk. Check the number on the kiosk screen.") |
| `CONFLICT` | 409 | wrong session state, stale `cartVersion`, another phone already claimed the session ("Someone else is using this kiosk"), a learned-kiosk command still pending |
| `GONE` | 410 | session expired |
| `NEEDS_CHOICE`, `SOLD_OUT`, `UNAVAILABLE` | 422 | catalog rule failed; `error.detail` lists the missing group or alternatives so the AI can call `offerChoices` |
| `RATE_LIMITED` | 429 | per-session, daily or per-IP limit (see Limits) |
| `UPSTREAM` | 502 | Gemini error; the phone falls back to text |
| `INTERNAL` | 500 | any other server error; the log records only the error name |

`POST /api/command` logs one line per refused command (10-17, I-396: two 400s from a real iPhone left no trace): `command refused: <type> <source> <code> <HTTP status> <detail.field or -> s=<first 6 characters of the session id>`, with `unknown` for a type the server does not know and `-` for a missing or unknown source; never args, tokens or the whole session id.

### Endpoints
| Route | Request | Response |
|---|---|---|
| `POST /api/session` | `{ kioskId, demo?, pairPhone? }` | `{ sessionId, claimUrl, kioskToken, expiresAt, pairCode, pairUrl }` (`pairCode`: 6 digits, for the kiosk screen only; `pairUrl`, with every `pairCode`: the address the kiosk shows beside it, `SHORT_APP_URL` when set, else "<`PUBLIC_ORIGIN` host>/app"; text only, never a link); with `demo: true` also `deviceToken` and no `pairCode` (the session is claimed from the start). With `demo: true, pairPhone: true` (`/demo` "Use my phone instead") no `deviceToken` but a `pairCode`: a demo session (demo limits) that stays `idle` until a real phone claims it by QR or code; `pairPhone` without `demo` is `BAD_REQUEST`. `claimUrl`'s origin is `PUBLIC_ORIGIN` when set, else the request's forwarded host |
| `POST /api/session/claim` | `{ sessionId, claimToken }` | `{ deviceToken, status }`. A second claim gets `CONFLICT`; the same phone reconnects with its stored `deviceToken` instead of claiming again |
| `POST /api/session/pair` | `{ code }` (exactly 6 digits, else `BAD_REQUEST`) | `{ sessionId, deviceToken, status }`, the same result as a claim. `CONFLICT` "Someone else is using this kiosk." when a phone already holds the session, `GONE` when it expired, `NOT_FOUND` for a wrong, used, rotated or over-an-hour-old code. A code works once: the claim clears it from `sessionSecrets` and then deletes `pairCodes/{code}`. 10 attempts per minute per address (`RATE_LIMITED`), bad bodies included |
| `POST /api/command` | `{ sessionId, commandId (string, 1–128), type, args, cartVersion?, utteranceSeq?, source: "voice"\|"text"\|"button"\|"touch" }`. `source` is bound to the actor: the phone sends `voice`, `text` or `button`, the kiosk (and the learned-kiosk bridge) only `touch`; anything else is `BAD_REQUEST`. `commandId`: `<liveSessionId>:<functionCallId>` for voice, `<chatRequestId>:<n>` for text, a uuid for buttons and touch | `{ ok, status, cart, total, cartVersion, dineOption, result? }` (`dineOption` since 14-final:4: the voice model learns a dine option a tap set after its instructions were pinned, I-224); a repeated `commandId` returns the current state with `duplicate: true` and applies nothing, with the first response's `result` when it is among the last 10 kept in `sessionSecrets.recentResults` (else `{}`); `reissueClaim` also returns `claimUrl` and a new `pairCode` (the old code stops working and its entry is deleted), and a repeated `reissueClaim` (before `paying`) rotates again and returns a fresh one, because the first token is never stored |
| `POST /api/live-token` | `{ sessionId, locale, language? }` + device token (`language`: one of `ja`, `zh`, `es`, `vi`, `fr`, `th`, `id`, sent only when the phone's AI language is not its screen locale; it sets the instructions' language and the transcription code; the relay's hello takes the same field) | `{ mode: "relay", url }` when the voice goes through the Vertex relay (ADR-012: `GEMINI_LIVE_BACKEND=vertex`, or `auto` while the key cannot generate); the same checks as a token (`UNAUTHORIZED`, `FORBIDDEN`, `GONE`, `CONFLICT`, a spent session `RATE_LIMITED`), but nothing is counted here, the relay counts when the phone connects; `vertex` without `VOICE_RELAY_URL` is `UPSTREAM`. Otherwise `{ mode: "direct", token, model, expiresAt, voiceSeconds }` (model, instructions with the current cart, tools, audio replies, transcription with `languageCodes` from `locale` (`ko-KR`/`en-US`) and end of speech after 1,000 ms of silence pinned in the token); before `paying` only (`CONFLICT`); over a limit `RATE_LIMITED` "Voice is busy right now. Please type instead." |
| `POST /api/chat` | `{ sessionId, chatRequestId (uuid), message (≤ 500 chars), history (last 10 turns of user and model text, kept on the phone; tool turns are rejected), utteranceSeq, cartVersion? (the version shown on the confirm card), locale, language? (as on `/api/live-token`) }` + device token | `{ reply, status, cart, total, cartVersion, actions, heldForDine, replySource }` after ≤ 5 tool rounds (since 14-final:5 a plain request in the screens' language whose first-round calls all succeeded, all of them `setDineOption`, `addToCart`, `updateCart`, `removeFromCart`, `undoLastChange`, `requestCheckout` or `confirmCheckout` with no upsell, on a direct kiosk, and with no model text beside them, gets its `reply` from fixed ko/en sentences over the results and menu data instead of a second model call (`quickReply`, `src/lib/agent/quickReply.ts`); a question, another language, a failure, a choice, a staff call, an upsell or a learned kiosk keeps the model's reply). The server also writes the reply itself (15-judge-fixes:0, `serverReply` in `src/lib/agent/chat.ts`) when the model's final turn has no text, and when 12 s have passed since the request started with at least one command applied (`REPLY_BUDGET_MS`; no further model call; only while the user writes in the screens' language and the AI speaks it, because these sentences exist in Korean and English only), and when a model call fails (deadline, upstream, quota) after a command was applied or after a refusal that named choices, instead of answering with the error (every call after the first round has a 15 s deadline, `LATER_ROUND_DEADLINE_MS`, because from then on the server can answer itself; I-268): after an applied change, fixed sentences for every applied call (`summaryReply`, failures left out) and the open choice's question; with nothing applied, the choices the last refusal named, or, before the review, one line naming the kiosk's categories and up to 3 items that can be ordered at any hour as `pick_item` buttons with [Call staff] last (`introOffer`), both sent as `offerChoices` with the request's own `commandId`s. "Sorry, could you say that again?" is left only when none of that is possible, never after an applied change. The `<current_order>` block also carries an open `pendingChoice` (its question and choice names from menu data), so a read-back can say what is still to choose. A request refused for the missing dine option (`NEEDS_CHOICE` `pick_dine` from `requestCheckout`, or from `addToCart` on a learned kiosk) always ends on the dine buttons: when the model did not offer them, the server does. `heldForDine` is true when such a request changed nothing else (no applied command but `offerChoices`) and ends with the dine option unset and `pick_dine` open; the phone keeps the message and, after the user's dine tap has reached the session, sends it again as a new utterance shown as "Continuing your order…" (15-judge-fixes:1; `chooseDine` in `AssistantPanel.tsx`). With voice open the tap is instead sent to the Live conversation as the user's answer, because that model still holds the order. `actions` lists each tool call of the request as `{ tool, args, code, pending?, ms }` (`tool` is a declared name or `unknown`, `args` only ids and numbers plus the line's `itemId` for line tools, `code` `ok` or the error code, `ms` around the command; never a message, model text or token; `src/lib/agent/actions.ts`), shown only on `/demo` ("What the AI did"); Gemini Live tool calls report the same shape on the phone; choice buttons come from `pendingChoice` in the stream. `replySource` says who wrote `reply`: `model`, `template` (`quickReply`) or `summary` (`serverReply`); the agent eval keeps it next to each reply's language (I-269). **Reply language (16-judge-r3-fixes:0):** the server finds the language of the user's own words by script alone (`ownWordsLanguage`, `src/lib/agent/ownWords.ts`: Hangul `ko`, any kana `ja`, Han without kana `zh`, Thai `th`; Latin script is left to the model). A message equal to a button label (a choice's name in the screens' locale, or a fixed label such as [No thanks] in any language) is a tap, so the latest earlier user turn that is not one decides. When that language differs from the AI language, one line `Reply language: Korean (the user's own words are in Korean).` goes into the `<current_order>` block, never into the cached system text. The server's own sentences (`quickReply`, `summaryReply`, `introOffer`, the open choice's question) use that language when it is Korean or English, else the screens' locale; when the model's last turn was empty and that language is neither, the model is first asked once more for the reply (same tools, 15 s deadline; function calls in that answer are not run and its text is then not used; I-269, 10-18); they name [Yes, pay now] in the words the phone shows. One request is one user utterance: every command in it carries the request's `utteranceSeq`, so `confirmCheckout` is refused in the request that ran `requestCheckout` |
| `POST /api/ping` | `{ sessionId, active, working? }` | `{ status, expiresAt, serverTime }`; `active: true` extends the session; `serverTime` lets screens correct for clock offset; `working` from the phone sets `phoneWorkingAt` to now (`true`) or null (`false`), from the kiosk it is ignored, and a ping without it leaves the field as it is |
| `GET /api/session/{id}/events` | — | SSE; each change is `data: <public session JSON>`; an unknown or deleted session gets one `event: gone` (`data: {}`) and the stream closes, so the client should close its `EventSource`. If the server's Firestore listener fails, the stream ends without `gone` and `EventSource` reconnects |
| `GET /api/health` | — | `{ ok, service, version, store, revision, time }`. With `?deep=1`: `{ ok, checks: { store, textModel, liveModel, textGenerate, keyGenerate, liveToken, liveRelay } }` (each `ok` or `fail`; a store `get` of an id that never exists must return null; `models.get` for each model id on the Gemini API (Vertex AI refuses it with 403); `textGenerate` and `keyGenerate`: a 1-output-token `generateContent` through the text backend and on the API key, which fail when billing does; `liveToken`: a one-use ephemeral token with a 60 s expiry, discarded. Lookups and tokens are free and kept passing with the key's credits used up, 10-13, I-104. 5 s timeout each, result cached 60 s per instance), `liveRelay`: the relay's `GET /health` when `VOICE_RELAY_URL` is set, else `off`; while it is `ok`, a failing `keyGenerate` does not fail the check, because voice still works (ADR-012), and it stays in the body. 200 when all pass, else 503 |

### Commands and actors
`type` in `/api/command`. The AI tools ("Agent tools" below) are the phone's commands; the kiosk adds touch and payment commands. On a learned kiosk the bridge in the kiosk page acts as the kiosk, with the `kioskToken`.

| Command | Phone | Kiosk | State rule |
|---|---|---|---|
| `startTouch` | | ✓ | `idle → ordering`; in `connected` or `ordering` accepted without a change |
| `setDineOption` | ✓ | ✓ | `connected → ordering` (kiosk also from `idle`), or update in `ordering` or `confirming`; a change in `confirming` adds 1 to `cartVersion`, because the confirm card shows the dine option. `BAD_REQUEST` on a kiosk without `dineOptions` (tickets); `offerChoices` with a dine choice is refused there too |
| `addToCart`, `updateCart`, `removeFromCart` | ✓ | ✓ | `ordering`; from `connected` the first cart change moves to `ordering` (the dine option can come later; `requestCheckout` asks for it); in `confirming` the change sends the session back to `ordering` |
| `clearCart` | | ✓ | `ordering` or `confirming` → `ordering` with an empty cart (kiosk "clear all") |
| `undoLastChange` | ✓ | ✓ | not in `paying` or `paid` |
| `offerChoices` | ✓ | | any state before `paying` |
| `showMenu` | ✓ | | `connected` or `ordering` → `ordering`; args `{ category, itemId?, scroll? }`: a `categoryId` of this kiosk (`BAD_REQUEST` otherwise), an `itemId` of that category (`BAD_REQUEST` otherwise; I-424) to bring into view, or `scroll` `down`/`up`; sets `screen` to `{ category, itemId?, scroll?, at: now }` and changes nothing else (no dine option needed, `requestCheckout` asks for it later). The kiosk's menu (K3) opens on that category and its rail moves to it, unless the item sheet is open or the kiosk was touched in the last 5 s; keeps `pendingChoice`, so the AI can show the burgers while it asks which one. `CONFLICT` in `confirming` and later, and on a learned kiosk (its own page shows its menu). QA 10-18: "키오스크 메뉴 보여줘" changed nothing on the kiosk, which only followed cart changes |
| `setKioskLanguage` | ✓ | | Any state before `paid`; args `{ language }`, `ko`, `en` or `ja`, and only one in this kiosk's `locales` (`BAD_REQUEST` otherwise, so MALO refuses `ja` and a learned kiosk refuses all but its Korean); sets `kioskLanguage` to `{ code, at: now }` and changes nothing else (keeps `pendingChoice`). The kiosk's screens show that language unless K1's language row was tapped later (`screenLocale`, `src/lib/kiosk/screen.ts`); a new session starts in the kiosk's own language. The phone sends it only as the AI's tool, when the user asks ("키오스크도 영어로 바꿔줘"); the phone's own language keeps following the speaker (I-404). Owner 10-18 (deck p9, I-418) |
| `callStaff` | ✓ | ✓ | any state except `expired`; the only command accepted in `paid` |
| `requestCheckout` | ✓ | ✓ | `ordering → confirming`; refused when the cart is empty (`CONFLICT`); on a kiosk with `dineOptions` and no dine option chosen it returns `NEEDS_CHOICE` with the two dine choices (a kiosk without `dineOptions` never asks); records `checkoutAt` and `checkoutUtteranceSeq` (the phone command's `utteranceSeq`; null from the kiosk or without one) |
| `cancelCheckout` | ✓ | ✓ | `confirming → ordering`, cart unchanged ([Pick more], kiosk back button) |
| `confirmCheckout` | ✓ | ✓ | `confirming → paying`; needs matching `cartVersion`. From the phone: either `source: "button"` (a tap on the confirm card) or an AI call when the phone's AI opened the review: `checkoutUtteranceSeq` is not null, `utteranceSeq > checkoutUtteranceSeq`, and at least 1.5 s after `checkoutAt`. A review the kiosk opened or `editOrder` reopened has a null `checkoutUtteranceSeq`, so the phone must tap the card (an AI confirm gets `CONFLICT` "Please confirm on the card."). With `CONFIRM_TAP_ONLY=1` the AI path is off and only the tap confirms. With `VOICE_INPUT=open` an AI confirm (`source: "voice"`) also needs `heard` from the phone: `own` (every stretch of the utterance came through the gate at the customer's anchored level and not out of a turn the 10 s cap cut, or from a press or typing; `src/lib/voice/heard.ts`) and `text` (Live's transcript), and a Gemini check that the text is a confirmation and nothing else (`src/lib/agent/confirmCheck.ts`, through the text client with its Vertex fallback; temperature 0, JSON, 6 s, fails closed). The check runs only at the review and before the transaction; otherwise `CONFLICT` "That did not sound like a yes from the customer. Ask once whether to pay now." and the card stays. On 20 fixtures (the bench's 4 bystander utterances that had confirmed a payment, customer lines, yes and no in en/ko/ja, a change at the review) it was right on 60 of 60 calls, 40 on Vertex AI and 20 on the API key (`scripts/confirm-check.ts`, 11-27). From the kiosk: `source: "touch"`. Records `confirmedBy` (`phone` or `kiosk`, the actor) |
| `editOrder` | | ✓ | `paying → confirming` (back to the review); sets `checkoutUtteranceSeq` to null and `checkoutAt` to now, and drops `confirmedBy` |
| `cardAction` | | ✓ | `paying → paid`; issues the order number. Refused for learned kiosks (the user pays on the real kiosk). `/demo` sends it from the kiosk half of the page with the demo's `kioskToken` |
| `reissueClaim` | | ✓ | any state before `paying`: new claim token and QR, the old `deviceToken` stops working ([Connect another phone]) |
| `bridgeReport` | | ✓ | learned kiosks only (`CONFLICT` on a direct kiosk). Args `{ commandId, ok, kioskTotal (int ≥ 0 \| null), kioskLines (≤ 20 × ≤ 120 chars) }`; `commandId` must be the pending one (`CONFLICT`). The server applies the pending change to its own cart with menu data; if `ok` and `kioskTotal` equals that cart's total, the change is applied (`lastChange.source` = the original command's source) and `bridgeStatus.lastOk` is true. Otherwise nothing is applied, `staffCalled` is `learned_mismatch` and `bridgeStatus.lastOk` is false. `kioskLines` are third-party page text: bounded, never stored (the bridge compares lines itself). The report keeps `pendingChoice` |

- `utteranceSeq` is the phone's counter of finished user turns. On voice, speech transcribed while a model response runs counts only if that response is interrupted; when it completes, the speech was a late chunk of the sentence it answered and counts for nothing (half-duplex mutes the mic while the AI speaks; I-151, `src/lib/voice/turns.ts`). With the 1.5 s wait it stops the model from chaining `requestCheckout` and `confirmCheckout` in one turn; the confirm card is still the real safeguard. In `/api/chat` one request counts as one utterance. The server only knows a seq the phone's AI sent with `requestCheckout`; when the kiosk opened the review or `editOrder` reopened it, no later utterance can be proven, so only a tap on the card confirms.
- A tap on a choice button is sent to the agent as the user's answer (the button's label, counted as a new utterance), because the agent holds the half-finished order the question belongs to; the agent then calls the tool. Dine choices send `setDineOption` directly (then a held order goes on, see `/api/chat`), a staff choice sends `callStaff` directly, and the confirm card's [Yes, pay now] sends `confirmCheckout` with `source: "button"`. Any accepted command except `bridgeReport` clears `pendingChoice`; `setDineOption` clears only the dine question (`pick_dine`), so the AI's "which burger?" asked before the dine option stays open through an eat-in tap (10-17, I-395).
- **Learned kiosks:** `addToCart` before a dine option is set gets `NEEDS_CHOICE` `pick_dine` (the page asks it once, before its menu, and cannot change it later; 15-judge-fixes:1). `setDineOption`, `addToCart` and `removeFromCart` are validated as on a direct kiosk, then stored in `pendingBridgeCommand` without changing the session and answered `{ ok: true, pending: true, status, cart, total, cartVersion }` (`result.pending`); the phone waits for the bridge's `bridgeReport` through `onSnapshot`. After 15 s without a report the phone shows "Please check the kiosk screen" and offers staff. While one is pending, those three, `undoLastChange` and `requestCheckout` get `CONFLICT` "The kiosk is still working on your last request."; a pending command older than 20 s counts as failed (cleared, `learned_mismatch`, `bridgeStatus.lastOk` false), also when its late report arrives. `updateCart` gets `CONFLICT` "On this kiosk, please remove the item and add it again."; `undoLastChange` works only when the last change was an add that made a new line, and becomes a pending `removeFromCart` of it. Learned sessions end at `confirming`: `confirmCheckout`, `editOrder`, `cardAction` and `clearCart` get `CONFLICT` "Please finish and pay on the kiosk screen.", and the user pays on the kiosk itself. Nothing is retried automatically.

### `/api/command` processing order
1. Parse with zod (`BAD_REQUEST`); `sessionId` must match `^[A-Za-z0-9_-]{16,64}$` (the same check on every route that takes one).
2. In one Firestore transaction read `sessions/{id}` and `sessionSecrets/{id}`.
3. Match the token hash to an actor (`UNAUTHORIZED`), check the actor table (`FORBIDDEN`) and the actor's allowed `source` (`BAD_REQUEST`).
4. If `commandId` is in `recentCommandIds`, return the current state with the stored `result` from `sessionSecrets.recentResults`, write nothing (except a repeated `reissueClaim`, which rotates the claim again).
5. Check the state machine (`CONFLICT`, `GONE`).
6. Validate against the adapter's catalog: item exists, options belong to the item and a group's min/max (`BAD_REQUEST`, like any other bad argument); a required choice missing, hours, sold out (`NEEDS_CHOICE`, `SOLD_OUT`, `UNAVAILABLE`).
7. For commands that change the cart: build the new cart (prices and total come from menu data, never from arguments), `cartVersion + 1`, push the old cart on `undoStack`, set `lastChange`. On a learned kiosk a cart change waits in `pendingBridgeCommand` and is built this way only when the matching `bridgeReport` arrives. For every accepted command: set `status` and `screen`, clear `pendingChoice` (not on `bridgeReport`, and on `setDineOption` only when it is `pick_dine`), append `commandId`, extend `expiresAt`.
8. Commit. Firestore retries the transaction on contention, so touch and AI changes at the same moment serialize instead of overwriting each other.

## Database (Firestore)
Firestore Native mode in `asia-northeast3` (the location cannot be changed later); delete protection on since 10-18 (set by the owner before judging). Menus are not in the database (ADR-009). All access is by document id, so no composite indexes are needed.

### `data/kiosks/{kioskId}.json` (repo, read-only)
```
kind: "direct", domain (food|ticket), brand, hero? (K1 picture: photo, or SVG on the theme tint), theme{colors, panel? (rail and toolbar; default cream)}, locale (default screen language, ko|en), locales[] (ko|en|ja the kiosk screen offers on K1's language row, reset to `locale` for each new session; default ["ko"]),
payment{methods[card|cash], at least one} (required on a direct kiosk; both take ["card"], as their payment screens show 카드 and mark 간편결제 and 쿠폰 not supported; a learned kiosk has none, the user pays on its own page; 10-17, I-398),
dineOptions?{eat_in, take_out: {name{ko,en}, image}} (absent: the kiosk never asks eat-in or take-out),
vocabulary?{item, add, cart: name{ko,en}} (domain words; default 메뉴/menu, 담기/Add, 장바구니/Cart), categories[],
items[{itemId, name{ko,en}, subtitle?{ko,en}, category, image (/menu/ photo or /kiosks/<kioskId>/ pictogram), kcal (int | null: hidden), badge (best|new|null), allergens[] (may be empty), soldOut,
       availableHours ("HH:MM-HH:MM" KST | null),
       variants[{variant: single|set|largeSet, price}],
       optionGroups[{groupId, name{ko,en}, appliesTo[variant], required, min, max, defaultOptionIds[],
         options[{optionId, name{ko,en}, image?, priceDelta (may be negative: a child fare), soldOut}]}]}],
upsellRules[{whenCategory | whenItemId, offerItemIds}]   (upsell once per order; may be empty)
```
Every `name{ko,en}` (and `subtitle`, `brand`, `vocabulary`) may also hold `ja` (non-empty): only `airport_rail.json`, whose `locales` include `ja`, has it, on every name (catalog test), and its item names keep each space-separated part to 7 characters so a tile fits it at 40px or more (`nameFit`, `src/components/kiosk/MenuScreen.tsx`). The schema rejects any other key. **Japanese is a kiosk screen language only** (10-16, for the film: the machine's own screens in another language): `KioskLocale = Locale | "ja"` (`src/types/menu.ts`) is used by the kiosk components and kiosk i18n (`src/lib/i18n/kiosk.ts`: `kt` falls back to English for a key without `ja`, such as the food-only dine, set and dessert lines; `localName` falls back to `en`; `formatWon` writes "9,500ウォン"; the currency stays KRW). `Locale` (ko|en) stays for the phone, the server and the AI: the server never reads the kiosk's screen language, `menuForModel` sends the model `{ko, en}` names only, and error copy (`errorCopy`) shows its English on the Japanese screen. KIBO's own lines on the kiosk (the English subtitle under the AI banner, "· Working…", the `/demo` caption step) stay English on a Japanese screen too.

A required group with `defaultOptionIds` (the set side: medium fries) takes the default when the order does not say; a required group without defaults (the set drink) is rejected with `NEEDS_CHOICE` so the AI asks. The kiosk sheet preselects defaults. Prices are multiples of 10, and no valid selection may bring a unit price below 0; the catalog tests check both for every kiosk (`allKioskIds()`). Learned kiosks normalize to `domain: "food"`, `locales: [locale]`.

### `skills/{kioskId}.json` (learned, reviewed, committed)
```
kioskId, kind: "learned", brand{ko,en}, locale, currency, page (/learned-kiosks/<kiosk>/index.html, the kiosk page copied unchanged),
provenance{learnedBy, evidence, reviewed}, dineOptions{eat_in, take_out: exact kiosk labels},
categories[{categoryId, name{ko,en}, label}],
catalog[{itemId, name{ko,en}, label, category, price, soldOut, recipe? (its own add recipe, e.g. a set's popup; default addToCart),
         optionGroups[{groupId, name{ko,en}, label, required, min, max, defaultOptionIds[], options[{optionId, name{ko,en}, label, priceDelta}],
                       select?[steps] (how chooseOptions picks one option, e.g. the + in its row), after?[steps] (e.g. a wizard's 다음),
                       appliesWhen?{groupId, optionId} (shown only after that choice; skipped with its after steps otherwise)}]}],
interrupts?[{text, dismiss: step}] (≤ 5; a popup that can come up between any two steps, e.g. a timeout modal, answered before each step),
declines?[{choice, offer, name{ko,en}}] (≤ 5; a popup offer the recipes always decline; the AI says only `name`),
uiLabels[], forbiddenLabels[] (never clicked: a label line that is an entry, holds a payment word (결제, 카드, pay, card, checkout), or holds an entry without starting with a keep-ordering word (계속, 더 담기, continue, cancel), so a timeout modal's 계속 주문하기 stays tappable; `isForbiddenLabel`, 14-final:10),
checkout{label, name{ko,en}} (the kiosk's own button that ends the order, one of the forbidden labels; the phone's review says "tap 주문하기 on the kiosk and pay there"),
recipes{startOrder, addToCart, removeLine, ...}, cartTotalPattern, cartLinePattern (one cart line in the page's innerText; it may span text lines, as on the bunsik shop, whose line is a block of name, options, − qty +, price),
cartOptionSeparator? (regex between two options of a cart line; "," when absent), pageSize?{width, height} (a page drawn at a fixed size, the bunsik shop's 720×1280; without it the page takes the learner's 1080 width at 1120–1600 tall)
```
Two learned kiosks (I-405): `skills/doughhouse.json` (our development pizza kiosk, 10 items) and `skills/bunsik.json` (보리별 분식, the round-4 blind bunsik shop `bk9-bunsik`, 32 items; the learner's skill converted by `npm run skill:import`, then reviewed).
Recipe steps: `click`, `check`, `clickIfVisible`, `clickNth` on a `label`, `role`+`name` or `text`, optionally narrowed by `within` (the match whose closest ancestor holds that text); `forEach`, `repeat`, and `chooseOptions` (per option group of the item, its `select` steps or the op's own steps for each chosen option, then its `after` steps; one group id means the same steps on every item). Added in 13-blind-kiosks:4 (`spikes/kibo-learn/CHANGES.md`); `skills/doughhouse.json` uses none of them. Since 15-judge-fixes:4 (I-234) the bridge plans and replays like the learner's runner (`spikes/kibo-learn/plan.mjs`): a `chooseOptions` with `groups` (group ids) runs only those where it stands, one without runs the rest; a group with `appliesWhen` and no pick is skipped with its `after` steps when that choice was not made; declared `interrupts` are answered before each step and once at the end, and a step whose target was not found is retried once after answering one (nothing was clicked for it yet; a refused step is never retried); a line whose item or option label is a `declines` offer is refused before any tap. `skillSchema` refuses an interrupt answer or decline button that is a forbidden label or an item, category or option label, an unknown item `recipe`, a condition that is not on the item, and `groups` no item has. The bridge never opens the kiosk's order review: the learner's `review`, `openReview` and `charges` are not part of this format (`docs/KIBO_LEARN.md` "Runtime"). `npm run skill:import -- <skill.json> <kioskId>` (`scripts/skill-import.ts`) converts a learner skill into this format as a draft for review (printed, never written to `skills/`).
`label` is the exact text the kiosk shows; ids (ASCII snake_case) and `name.en` are added during human review. `skillSchema` (`src/lib/adapters/learned.ts`) checks it (names ≤ 40 chars, single line, no `<` or `>`, integer prices); `learnedToKiosk` normalizes it into the items shape (one `single` variant per item, a neutral placeholder image, no upsell rules) plus `learned` (page, recipes, labels by id, group steps and conditions by id, item recipes, interrupts, declines) for the bridge.

### `sessions/{sessionId}` — server only; clients read it through the SSE route (ADR-010)
| Field | Type | Notes |
|---|---|---|
| `sessionId` | string | the document id, repeated so the SSE JSON is self-contained |
| `kioskId` | string | which menu or skill |
| `demo` | bool | created by `/demo` (both tokens on one page) |
| `status` | `idle\|connected\|ordering\|confirming\|paying\|paid\|expired` | state machine above |
| `dineOption` | `eat_in\|take_out\|null` | |
| `cart` | array of `{ lineId, itemId, variant, qty (1–10), selections{groupId: optionId[]}, unitPrice }` | ≤ 20 lines; ids only, screens take names from menu data |
| `total` | int (KRW) | computed by the server |
| `cartVersion` | int | +1 on every cart change |
| `phoneConnectedAt`, `phoneSeenAt` | epoch ms \| null | set by claim and phone pings; the kiosk shows "phone connected" and, after 60 s without a ping, "connection paused" |
| `phoneWorkingAt` | epoch ms \| null | the phone's last `working: true` ping, null after `working: false`; the kiosk's toolbar row says "KIBO is working…" while it is under 20 s old and the order is before `paying` (`kiboWorking`, `src/lib/kiosk/timers.ts`). Absent on sessions stored before 14-final:1 |
| `screen` | `{ category?, itemId? }` | what the kiosk should show |
| `lastChange` | `{ lineId (null for undo and clear), kind: add\|update\|remove\|undo\|clear, source: voice\|text\|button\|touch, at }` | drives the 2 s highlight and the status line ("Added by AI", "Changed by AI"); AI wording only for `voice` and `text` |
| `pendingChoice` | `{ templateId, choices[{ kind: item\|variant\|option\|dine\|yesno\|staff, id }] } \| null` | question text and labels come from templates and menu data, never free text; `staff` (id `staff`) is a [Call staff] button that sends `callStaff` `user_request` from the phone (15-judge-fixes:1) |
| `staffCalled` | `{ reasonCode: unknown_info\|user_request\|stuck\|learned_mismatch, at } \| null` | fixed banner text on the kiosk; no free text in a public document |
| `undoStack` | last 5 carts | |
| `recentCommandIds` | last 30 strings | idempotency |
| `checkoutUtteranceSeq`, `checkoutAt` | int \| null, timestamp | set by `requestCheckout` (seq null when the kiosk opened the review); `editOrder` sets the seq to null and `checkoutAt` to now |
| `confirmedBy` | `phone` \| `kiosk`, absent | who confirmed, set by `confirmCheckout`, removed by `editOrder` (absent, not null, on older sessions too). When it is `phone` on a direct kiosk whose data takes card only, K7 opens on its card step: the 카드 tile shows KIBO's pick for 0.9 s, then "insert card", so a spoken yes ends at the card (owner 10-18, I-427; `kioskPickedCard`, `src/lib/kiosk/payment.ts`). P5, the step lines and the instructions then say only to insert the card; a touch confirm keeps the method screen. `paid` still comes only from the kiosk's `cardAction` |
| `upsellOffered` | bool | the dessert offer is made once per order: the first accepted `addToCart` that matches an upsell rule sets it and returns `result.upsell { offerItemIds }`, which the kiosk (touch) and the AI both use |
| `orderNumber`, `paidAt` | int, timestamp | set by `cardAction` |
| `pendingBridgeCommand` | `{ commandId, type: setDineOption\|addToCart\|removeFromCart, args, lineIndex? (remove: the line's position), source, at } \| null` | learned kiosks, one at a time; ids and catalog values only |
| `bridgeStatus` | `{ lastOk, at } \| null` | learned kiosks: the bridge's last result, for the phone's "Please check the kiosk screen" |
| `createdAt`, `lastSeenAt`, `expiresAt` | timestamp | TTL deletes on `expiresAt` |

Worst case (20 lines × 6 carts) stays far below the 1 MiB document limit. Sessions hold no personal data: the session id is printed in a public QR, so anyone holding it can read the cart.

### `sessionSecrets/{sessionId}` — server only
`claimTokenHash`, `claimed`, `deviceTokenHash`, `kioskTokenHash`, `recentResults` (last 10 `{ commandId, result }` of commands that returned a `result`, so a retry gets the same `lineId` or `upsell`; `reissueClaim` is kept with an empty result, never its claim token or pairing code), `pairCode` (the kiosk's current 6 digits, null once used, absent on `/demo` sessions; kept as digits because a hash of 6 digits would protect nothing, and a rotation must find the old entry to delete it), `chatCount`, `liveTokenCount`, `createdAt`, `expiresAt` (TTL). The per-session limits count here, where no client can see or change them.

### `pairCodes/{code}` — server only
`{ sessionId, expiresAt }` (Timestamp, TTL), one per live code; the document id is the 6 digits. Written by `POST /api/session` and `reissueClaim` in a transaction that refuses a code a live entry holds (`expiresAt` in the future; an expired entry the TTL has not deleted yet is replaced), with up to 5 draws. `expiresAt` is one hour after the code was issued; a code works only while it is also the session's current `sessionSecrets.pairCode` and the session is live and unclaimed. Deleted after a successful pairing and when `reissueClaim` replaces it; the TTL removes the rest.

### `usage/{yyyy-mm-dd}` (KST) — server only
`voiceSessions`, `chatMessages`, incremented with `FieldValue.increment` inside the limit check. Per-IP limits are kept in memory per Cloud Run instance; with `max-instances=3` the effective limit is at most 3× the configured value.

### Security rules
```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {
    match /{document=**} { allow read, write: if false; }
  }
}
```
Clients read sessions only through the SSE route (ADR-010).
The server uses the Admin SDK with the runtime service account, which bypasses these rules.

## Agent tools (11)
Mutating tools return the updated cart, so no separate summary tool is needed. The catalog is in the instructions, so no lookup tools.

| Tool | Role | UX reason |
|---|---|---|
| `setDineOption(option)` | Dine-in / take-out | A4 |
| `addToCart(itemId, variant, qty, selections)` | Add; server checks option rules (required, counts, hours, sold out) and price. Missing choices come back structured so the AI can call `offerChoices` | A6 |
| `updateCart(lineId, changes{qty?, variant?, selections?})` | **Edit an existing line** ("make the fries large") | A7 |
| `removeFromCart(lineId)` | Remove | |
| `undoLastChange()` | Revert the last change; the phone's [Undo] uses the same path | Heuristic 3 |
| `offerChoices(templateId, choices[{kind, id}])` | Show choice buttons (catalog ids only; the server builds the question and labels). The declared `id` is an enum of every id the server takes on this kiosk (items, the variants it sells, options, dine ids where it has them, yes, no, staff; 10-17: a free string got a bare 400); `addToCart` and `updateCart` say to send only the item's own groups for its variant, since their `groupId` enum lists every item's groups | Heuristic 6 |
| `showMenu(category, itemId?, scroll?)` | Show a category on the kiosk screen ("show me the drinks", "키오스크 메뉴 보여줘"); `category` is an enum of this kiosk's categories. The instructions also call it with an `offerChoices` of one category's items, so the kiosk shows what the phone asks about, and with `itemId` beside a question about one item (pick_variant, pick_option), so the kiosk scrolls that tile into view and rings it while the user chooses; `scroll` (`down`, `up`) answers "키오스크 내려줘" / "scroll down" by moving the shown category most of a screen (`MenuScreen` scrolls only its grid, never the page around it). The instructions say the AI can always move the kiosk this way, never to refuse or call staff for it (I-424). Every AI add or change also scrolls its tile into view. Fallback sentence: "키오스크 화면에 음료를 띄웠어요." / "The kiosk shows Drinks now." | A6, Heuristic 1 |
| `setKioskLanguage(language)` | Change the kiosk's own screen language, only when the user asks ("키오스크도 영어로 바꿔줘", "switch the kiosk to English"); `language` is an enum of this kiosk's screen languages (MALO `ko`, `en`; airport rail also `ja`). Left out on a kiosk with one screen language (every learned kiosk). No instruction lines: in the eval, lines about the kiosk's languages pulled a Spanish reply off Spanish (I-418), so the tool's description carries the rule. Fallback sentence: "키오스크 화면을 영어로 바꿨어요." / "The kiosk screen is in English now." | Owner 10-18, UX "Language" |
| `callStaff(reasonCode)` | Unanswerable question or stuck user; fixed banner text on the kiosk | Data principle |
| `requestCheckout()` | Open the confirm card (`confirming`) | A8 |
| `confirmCheckout()` | Accepted only in `confirming`, with matching `cartVersion`, after a new user utterance on a review the AI opened; a review the kiosk opened or reopened needs a tap on the card | Heuristic 5 |

Learned kiosks support `setDineOption`, `addToCart`, `removeFromCart`, `requestCheckout`, `offerChoices`, `callStaff`; they have no `showMenu` (the bridge does not move the page's own menu) and no `setKioskLanguage` (the page has one language); `updateCart` becomes remove + add, `undoLastChange` only undoes the last add. They have no `confirmCheckout`: after `requestCheckout` the instructions tell the AI to send the user to the kiosk's own checkout button and never to offer to pay (I-100).

A kiosk without `dineOptions` (the airport rail ticket machine) gets no `setDineOption`, and `offerChoices` there has no `pick_dine` template or `dine` choice kind; `addToCart`'s `variant` lists only the variants the catalog sells. The instructions follow the kiosk's `domain` (`src/lib/agent/instructions.ts`): a `ticket` kiosk talks about tickets, destinations and passengers, adds one line per passenger type, asks for an unclear destination (`pick_item`) and a transit card's top-up, and calls staff (`unknown_info`) for platforms, timetables, delays, luggage and connections. Dine and upsell lines appear only on kiosks whose data has them. Example sentences per kiosk: `examplesFor(kioskId, locale)` in `src/lib/agent/examples.ts`.

Anti-hallucination: names, prices and options exist only in menu data; the server validates every argument; the cart card and confirm screen are rendered from session state, never from model text.

**How the kiosk takes payment (10-17, I-398).** The checkout section of a direct kiosk's instructions says, from `payment.methods`, "This kiosk takes card only." ("This machine …" on the ticket machine). When cash is not among them, a request to pay in cash or any way the kiosk does not take is never said to work and changes nothing: no cart change and no `requestCheckout` for it; the AI says the kiosk takes card only and cash can be paid to staff at the counter (the ticket machine: staff can help with paying in cash), then offers [Call staff] with `offerChoices` `ask_staff` and the staff choice. A kiosk fact, so it sits in the cached system text with the other kiosk lines (`paymentLines`, `src/lib/agent/instructions.ts`). A learned kiosk gets no payment line. Model behaviour; the eval cases `r-ko-cash` and `r-en-cash` check the cart, the open [Call staff] and that no checkout was called, not the reply's words.

**Swaps keep earlier choices (16-judge-r3-fixes:1).** A swap ("cancel that, make it a bulgogi set") is a remove and an add. Within one `/api/chat` request, and within one Gemini Live tool batch on the phone, the first `addToCart` after exactly one line went out (by `removeFromCart` or an `undoLastChange` that took one line out) gets that line's single/set (when the model left it out) and its options for every group the model left out, where the new item and variant have the group and the option and it is not sold out (`carryOver`, `swapTracker` in `src/lib/agent/swap.ts`; used by `runChat` and `runToolCalls`). A group the model names, even with an empty `optionIds` list, is kept as it said. The add is then validated as usual, and "What the AI did" shows the arguments really sent. Across requests (a remove now, the add after a choice tap) only the instructions carry the choices over: they tell the model to pass the replaced line's side, drink and removals unless the user changes them. The instructions also say an item was added or changed only after its tool call succeeded; the server's own sentences (`quickReply`, `summaryReply`) already never name a refused call.

**Allergy and health questions (16-judge-r3-fixes:1, food kiosks only).** The instructions ask for the allergens of every line the question concerns (a set: the burger, and the side and drink from the items of the same name), say that an empty list means none is listed, that cross-contact and anything not in the data are not known, never call an item safe, and end with `offerChoices` template `ask_staff` and the choice `{ kind: "staff", id: "staff" }`: "Shall I call staff to check for you?" with [Call staff] (which sends `callStaff` `user_request`, as for any staff choice) and [No thanks]. Model behaviour, so only as reliable as the eval shows (`r-en-allergy-staff`, `r-ko-allergy-staff`).

**One offer per utterance (10-17, I-397).** An accepted `offerChoices` result carries `buttons: "shown"` (since I-417 a value, not a sentence Live could read aloud), and the instructions' "Choices" lines say what it means. Within one user utterance (one Gemini Live `utteranceSeq`, across its tool call messages and reconnects; one `/api/chat` request), an `offerChoices` with the same template and the same buttons in any order as the one this conversation just opened is not sent again: it is answered from the first result, marked `duplicate` (`buttons: "alreadyShown"`), and not listed in "What the AI did" (`offerTracker`, `src/lib/agent/offers.ts`; used by `runToolCalls` and `runChat`). Any other accepted command in between, a refused first offer, or a session that shows the first offer landed and then closed (a tap, the kiosk) sends it again. The same answer goes to a retried call whose `commandId` the server already holds.

**No second spoken response for an offer (10-18, I-423).** A blocking tool's answer always starts a new model response, and Live had usually spoken the question before calling `offerChoices` (the call ends its response), so it said the question, or the whole answer, again (token-path probe: 5 of 26 runs). On the direct path the token declares `offerChoices` `NON_BLOCKING` (`nonBlockingOffers`, `src/lib/agent/live.ts`), and the phone answers it with a `scheduling` (`scheduleOffers`, `src/lib/voice/offerScheduling.ts`, applied in `useLiveVoice`'s `runTools` after the command's round trip): `SILENT`, which adds the result to the conversation without a new response, once the AI said anything aloud since the user last spoke (its output transcription for that `utteranceSeq`, not counting a reply cut by a barge-in), when another call of the same model response will start the reply anyway, or for buttons already shown; `WHEN_IDLE`, one response after the current one, when nothing was said yet (the question is then asked once) or the offer was refused (the model fixes its call or says why). The phone's choice card shows the question either way (`Choices.tsx`). After: 26 runs, 0 with a sentence said twice, 0 with nothing said. The relay path (Vertex AI Live) keeps blocking calls and no `scheduling`, because Vertex AI's support for `behavior` is unverified; there the instruction lines are the only guard.

## Voice
- **Gemini Live (default).** The phone connects directly with an ephemeral token: `uses: 1`, short `newSessionExpireTime`, model, instructions and tools pinned via `liveConnectConstraints`; issued only to a valid `deviceToken`, counted per session.
- **Which path (ADR-012, `src/lib/agent/liveBackend.ts`).** `GEMINI_LIVE_BACKEND`: `auto` (default) gives a direct token while the API key can generate and the relay's address (`VOICE_RELAY_URL`) when it cannot: a 402 or no key, seen by the token issuer or by a probe, or a 429 on the probe (a spend cap or a used-up daily quota also answers 429 and holds for hours; 10-18, I-403) (one output token through `generateContent` on the key with `GEMINI_TEXT_MODEL`, because ephemeral tokens are free and kept working with the credits used up, I-104), cached 60 s when the key works and 10 min when it does not, per instance; other probe errors (5xx, network, timeout) say nothing about billing and keep the direct path; a 429 from the token issuer itself still stays `RATE_LIMITED`. `api` is direct only; `vertex` is the relay only. `auto` without `VOICE_RELAY_URL` stays direct. The phone (`useLiveVoice`, `src/lib/voice/relayLink.ts`) handles both with the same message handling, audio and tool runner: in relay mode it opens a browser `WebSocket`, sends the hello, starts its countdown from the relay's `voiceSeconds`, and wraps its sends as `{ realtimeInput | clientContent | toolResponse: … }`. A relay refusal (`4401`, `4403`, `4404`, `4409`, `4410`, `4429`, `4502`, `4400`) ends voice with the same copy as a refused token; `4000` is "voice time is up"; a drop (`1006`, `1011`, `4408`, `4500`) reconnects through `/api/live-token`, which can send the phone back to the direct path once the key works again.
- **Vertex relay (built 12-phone-app:8, used by the phone since 12-phone-app:9, first deployed 10-13 by the orchestrator as `kibo-voice-00001-6kz`; current revision `kibo-voice-00009-xm9`, 10-18).** `kibo-voice`, a second Cloud Run service (`voice-relay/`), because Vertex AI Live has no ephemeral tokens and Next.js route handlers cannot accept WebSockets. The browser opens `wss://<kibo-voice>/ws`; its first message is `{ sessionId, deviceToken, locale }`. The relay runs `issueLiveToken` with an issuer that opens Vertex Live (`us-central1`, the runtime service account) instead of minting a token, so the checks, budgets (per session, per address per day, daily) and the pinned config (`liveConfig`, `liveConnectConfig`) are the token path's own code, and a failed open gives the counts back. Then it sends `{ relay: { model, expiresAt, voiceSeconds } }`, forwards Live's messages unchanged as JSON, and forwards only the browser's `realtimeInput`, `clientContent` and `toolResponse` (a `setup` or anything else is dropped). It closes both sides together, also when the voice time runs out (`4000` "Voice time is up."). A refused start closes with `4000 + HTTP status` of the error code and its plain message (a session that used its own tokens closes with `4000`, the end of voice time, I-410) (`4401`, `4403`, `4404`, `4409`, `4410`, `4429`, `4502`; `4400` bad hello, `4408` no hello in 10 s); a Live close mid-session is `1011`. `GET /health` for checks. One local run on 10-13 (`npm run voice:relay-check`, one text turn, Vertex `us-central1`): socket to setup complete 3,265 ms, first audio 794 ms after the turn was sent, turn complete 4,327 ms, 9,133 tokens.
- **Languages (14-final:4).** The phone's language picker (app bar) offers Korean and English, which change the screens too, and Japanese, Chinese (Simplified), Spanish, Vietnamese, French, Thai and Indonesian, for which the screens stay English and only the AI speaks and writes the language (`src/lib/i18n/languages.ts`; stored as `kibo.phone.aiLang`). The phone sends it as `language` to `/api/live-token`, the relay and `/api/chat`; the instructions say to start in the chosen language and, from the user's first words on, to answer in the language of the user's latest own words (a choice button's label is not their own words), even when the chosen language or the screens are English (16-judge-r3-fixes:0: a judge spoke Korean on `/demo`'s English screens and got English), and never to translate item names (names stay `name.en`, or `name.ko` for Korean). The transcription code comes from the same table (`ja-JP`, `cmn-CN`, `es-ES`, `vi-VN`, `fr-FR`, `th-TH`, `id-ID`); each opened a session and got a reply in its language on the Gemini API and on Vertex AI `us-central1` (`evidence/live-languages.json`, typed turn only). The phone translates only the mic label, [Yes, pay now], [Pick more], "Insert your card into the kiosk", the order number and, since 16-judge-r3-fixes:0, the choice question and the fixed choice labels (set, yes or no, [Call staff], [No thanks]; `choiceQuestion`, `choiceLabel` and `declineLabel` with a `language`, `src/lib/agent/choices.ts`), and shows each cart line's Korean name with the English one under it. Kiosk subtitles stay English. The phone's language also follows the user's own words (owner 10-18, I-404): `AssistantPanel` passes each finished typed line and each Live input transcription (`onUserText`), never a tapped label or example, to `followSpeaker` (`src/lib/i18n/heard.ts`, script and English function words only, null when short or mixed), and a change of script sets the language as the picker does (`setPhoneLanguage` on `/assistant`, the phone half's state on `/demo`). A voice session keeps its connection: `useLiveVoice` reads its options on every render, so the next token request (start or reconnect) carries the new language.
- **The AI speaks first (10-17, I-400).** On the phone (`/assistant`, not `/demo`), while nothing has been said and before the review, the first connection of each voice start sends one text turn `Greeting from the phone: <line>` with `turnComplete: true`, where the line is fixed copy in the AI language (`greeting`: "Hi! What would you like? Just say it.", "안녕하세요! 무엇을 드릴까요? 말씀만 하세요.", and the 7 AI-only languages in `src/lib/i18n/languages.ts`). Since 11-26 the phone says this line itself from a prepared clip and Live is only told what was said ("The first hello" below); the text turn is what Live gets when the clip cannot be had. While the kiosk (K2) and the phone (P2) ask eat here or take out (a kiosk with dine options, status `connected`), the line is `greetingDine` instead, "Hi! Eat here or take out?" / "안녕하세요! 드시고 가세요, 포장하세요?" (`greetingKey`; owner 10-18, I-420: the voice asked "what would you like?" while both screens asked the dine question), and the voice instructions add that an answer to it calls `setDineOption`, so the kiosk moves on to the menu; an order instead of an answer is still added first on a direct kiosk (I-409). Since 11-22 the spoken line ends with `greetingHold`, "Hold the mic button while you talk." / "마이크 버튼을 누른 채로 말씀해 주세요." (and the 7 AI-only languages), because the mic is held to talk (I-431); the typed first bubble does not have it. The Live instructions (voice only; the text agent's cached system text is unchanged) say to speak it word for word once and call no tool. A reconnect never greets again (`greeter`, `src/lib/voice/greeting.ts`). It is never an utterance: the phone does not count its own turns and text gets no input transcription, so `utteranceSeq` stays as it was and the greeting can never be the "yes" that confirms; a tool call in the greeting's own response (until it ends or the user speaks) is answered `CONFLICT` "That was the phone's greeting …" and no command is sent. When the user taps [Type instead] (or [Type]) first, the same line is the first assistant bubble, with no model call. Live's compliance with the word-for-word rule is unmeasured.
- **Dine option told to an open session (14-final:4, I-224).** The phone often opens voice on P1, before P2's eat-in tap, so the token's order says "not chosen". Every tool result carries `dineOption`, and when a tap sets it while Live is open the phone sends one `clientContent` turn with `turnComplete: false` starting "Note from the phone:" (`src/lib/voice/dineNote.ts`), which the instructions name as not the user's words. It counts as no utterance.
- **Recognition settings** (pinned in the token): `inputAudioTranscription.languageCodes`: the AI language's code first, then `ko-KR` and `en-US`, without duplicates (16-judge-r3-fixes:0; the field is a list in `@google/genai`; the effect of more than one hint on recognition is unmeasured), and end of speech after 1,000 ms of silence with high end-of-speech sensitivity (`realtimeInputConfig.automaticActivityDetection`; 700 ms until 10-18, when it ended the owner's turn between words, I-422; the relay pins the same `liveConnectConfig`, so it needs its own redeploy). In an offline comparison on synthetic voices, `languageCodes` removed the dropped and wrong-language short answers ("네") and two menu-item swaps in noise at the same latency, and Korean key-term recall rose from 96.6% to 97.1% clean, 93.7% to 95.4% noisy (`spikes/voice-compare/RESULTS.md`). The 700 ms silence (10-13) was meant for short answers that waited 3.5–8.9 s there; its effect was never verified. With 1,000 ms (I-422) the hero voice runs still pass (direct 7 of 8, 10-18) and end of speech → kiosk highlight is a median 2,118 ms direct, against 1,669 ms with 700 ms (`docs/plan/NUMBERS.md`); its effect on short answers is unmeasured. `customVocabulary` and menu names in the instruction did not change the transcript, so neither is set.
- **Decision test:** 10 Korean and English utterances; accept if first audio reply ≤ 2 s and ≥ 9/10 menu names recognized. If Live fails it, the demo uses the text agent (Fallback below).
- **Reconnect:** fetch a new token automatically; the new session's instructions include the current cart marked "already applied"; after two failures switch to text.
- **iOS:** prepare audio playback on the first mic tap (no sound without a user gesture); echo cancellation and half-duplex.
- **Hold to talk (11-22, I-431).** After the tap that starts voice, `useLiveVoice` sends microphone frames only between `press()` and `release()` (`src/lib/voice/hold.ts`; `VoiceState` `ready` = connected and waiting, `listening` = held). On release it sends `realtimeInput { audioStreamEnd: true }`, so Live closes the turn without waiting for its second of silence, and nothing goes up until the next hold; audio from before the press is never sent. Automatic activity detection stays on as pinned. A press while the AI's voice plays stops it and drops the rest of that reply in `connected` and `ordering` (it replaces the loudness cut-in, `bargeIn.ts`, removed), and on the review only starts to send once the AI has finished. A response that begins while the mic is held ends the hold, with the end signal when frames had gone up in it (a second hold begun before the first one's answer). A hold while there is no connection is kept and sent when it opens (next bullet). A release with nothing sent, a hold shorter than 400 ms (`onShortHold`: the dock says to keep holding) or no answer within 5 s goes back to `ready`. The window losing focus or the tab being hidden releases. The relay forwards `realtimeInput` unchanged, so it needs no redeploy for this. Why: with an open microphone and bystander speech at -20 dB or louder, 0 of 12 English synthetic orders came out right, and a bystander's "yes" was taken on the review in 10 of 15 runs; held, one order sentence came out right in 17 of 18 at up to 0 dB, and five holds in one session were all answered, 110 of 110 on the Gemini API and 30 of 30 on Vertex AI, also after 90 s with nothing sent (5 sessions) (`spikes/crowd-voice/README.md`: digital mixes of synthetic voices, not a phone in a room). Limits: a bystander talking during a hold is still heard, so the five-hold order reached `paying` in 18 of 18 sessions in quiet, 6 of 7 at -10 dB and 1 of 3 at 0 dB, and one sentence with bystanders louder than the user came out right in 3 of 12.
- **The first press (11-22, I-439).** The owner's phone test: "the first press sometimes does not take my voice, and the first connection is slow." On the candidate a hold begun while voice connected, or after the connection opened and before the greeting was heard, sent nothing (`spikes/crowd-voice/logs/first-press-candidate-before.log`). Now a sentence reaches Live whole or not at all, and no press on a mic that is on turns voice off. (1) `VoiceState` `starting`: the tap was taken and the microphone is being opened; the mic says "One moment" and a press does not count. (2) From `connecting` on (the microphone is open) a hold counts with or without a connection: its frames wait in `src/lib/voice/heldBack.ts` (at most 15 s) and go up when the connection opens, one 40 ms frame every 10 ms (four times real time), each hold followed by `audioStreamEnd`; live frames queue behind what still waits. The greeting is skipped when a hold is down or waiting as the connection opens (`greeter().skip()`). (3) A greeting whose response starts while the mic is held gives way: it is not played and the hold goes on; Live cuts it off when it hears the person. (4) When a connection that was open is lost with a hold down or frames waiting, part of the sentence may have gone up, so the rest is dropped, the hold ends and the dock says "I missed that. Hold the button and say it again." (`onMissed`); on a connection that never opened nothing went up, so what waits stays. Why four times: a whole Korean sentence sent in one burst was not heard at all in 2 of 12 sessions; at four times real time it was heard to its end in 36 of 36 on the Gemini API (Korean and English, whole or with a real-time tail) and 14 of 14 on Vertex AI, and a hold begun 0, 300 or 700 ms after the greeting was sent was heard and ordered in 15 of 15 (the greeting cut off in 12, never answered in 3) (`spikes/crowd-voice/first-press.ts`, logs `first-press-*.log`: synthetic voices, no phone). (5) The server's key probe (one `generateContent`, about 2 s) ran inside the mic tap whenever its 60 s ok had run out: `POST /api/live-token` took a median 2.05 s in 52 calls over 20 days and under 1 s in 14 of them (`spikes/crowd-voice/logs/live-token-latency.log`). Now an ok up to 10 minutes old is answered at once while one probe refreshes it, and creating or claiming a session starts the probe (`warmVoiceStart`), seconds before the mic is tapped; a known "down" still routes to the relay, and a key that died within those minutes fails one connection before the phone's retry asks again. The dock has one React key on every phone screen (I-441): without it the change from the dine question to the cart remounted the mic button and ended a hold begun right after the tap on [Eat here], which is what the first rehearsal on Cloud Run lost (`scripts/rehearse.ts`, "connecting" 1 of 4 on `kibo-00043-kub`).
- **The first hello (11-26).** The owner's phone on production (11-20): 3.5 to 6.0 s from the tap on the mic to the AI's hello. Measured on a local server before the change, the tap to the hello was a median 3.6 s (2.6–4.5 s, 12 runs: `evidence/tap-to-hello-local-baseline.json`, written by `scripts/tap-to-hello.ts`; a laptop's headless Chromium with a fake microphone, real Gemini Live, not production and not a phone): the microphone 0.2 s before the token was asked for, the token request 0.6 s (0.5–1.3 s), the socket 0.2 s, Live's setup 1.5 s (1.1–2.2 s), and from the greeting turn to its first audio 0.6 s. Three things changed. (1) **The connection starts with the tap.** When the browser reports the microphone as already allowed (`navigator.permissions`: a returning phone), `start()` asks for the token while the microphone opens instead of after it; the SDK loads while the token is asked for and the worklet module while the microphone opens. When the browser will ask the person, or cannot say, the token is asked for the moment the microphone has opened, as before, so a refusal spends no voice start (in 5 runs of that path without Live the token request and the greeting came 2 to 5 ms after `getUserMedia` answered: `spikes/fast-hello/logs/mic-open-ask-2026-11-27.json`). Nothing is asked before the tap: a page view requests no token and opens no socket, so the limits count what they counted (below, "Limits and cost"). One case is new: a microphone that was allowed but then cannot be opened ends voice after its token was asked for; the connection the tap began is closed. (2) **The phone says the greeting itself.** The greeting (`greeting` or `greetingDine`, with `greetingHold`) is a prepared clip per AI language, `public/audio/greeting/<key>-<language>.mp3` (18 files, 0.65 MB together; `src/lib/voice/greetingClip.ts`), fetched and decoded when the phone's page opens and played through the voice's own `AudioContext` (so the microphone stays half-duplex under it and a hold stops it like any AI speech). It plays at the tap when the browser has already been allowed the microphone (`navigator.permissions`), otherwise the moment the person allows it: never under the browser's question. The line is shown as the first AI bubble, and the mic says "Speaking…" (states before the microphone is open still show `starting`, since no hold counts yet). With the AI voice off the line is only shown. (3) **Live is told, not asked.** When the connection opens, the phone sends what it said as one `model` turn with `turnComplete: false` (`greeter().played`, `onConnected`), so Live has it as its own words, says nothing and waits for the person; held tool turns, the reconnect rule and the once-per-voice-start rule are as before. In 5 of 5 sessions on real Live (English and Korean; the dine answer typed, the hero order as audio) Live sent no audio in the 4 s after that turn, did not greet again and called the right tool for the answer (`spikes/fast-hello/probe.ts --mode said`, logs `said-*.json`). The instructions and tools are unchanged. Until the microphone is open and the clip is decided (played, or known to be missing), Live gets no greeting turn at all, so it cannot talk under the browser's question or over the clip; when no clip can be had (the file did not load), Live is asked to greet as before. **The voice.** The clips are Live's own speech, not Gemini TTS: `npm run fixtures:greeting` (`scripts/make-greeting-clips.ts`) opens one Live session with the phone's model and audio settings, sends each line as the greeting turn and keeps the audio only when Live's own transcript equals the line letter for letter; `scripts/greeting-clips.test.ts` fails when the copy changes and the clips were not made again. The phone's config names no voice, the docs do not say which voice that is (read 11-26), by a spectral measure the default matched none of the 30 TTS voices clearly (`spikes/fast-hello/voice-match.ts`, `logs/voice-match-en.json`: a measure, not a listening test), and naming a voice made setup slower in the 3 sessions tried (2.2, 2.2 and 8.6 s against 1.2 s, on a config without tools: `logs/setup-2026-11-26T1406.json`; too few to be sure). The clips were recorded on the Gemini API path. On the Vertex AI relay the voice is another one: Vertex's default replies have a median pitch of 108 to 130 Hz against the clip's 229 Hz (en) and 207 Hz (ko), measured by pitch, not by ear (kibo-fd, 6 sessions, 11-27; the "said" turn behaved as on the API path: silent, no second greeting, the right first tool, 5 of 5). Accepted on the fallback: the first voice start of an order cannot know the path before the clip plays, so its hello and its answers differ there; once a token has named the relay, later voice starts of that page let Live greet itself. **Not kept: a smaller setup.** Live's setup did not get faster with fewer instructions (1,089 characters instead of 32,315 with the same tools: 1.7, 1.7, 2.0 s against 1.6, 1.8, 2.2 s), only without tools (1.2 s, and the token 0.3 s instead of 0.6 s), and the tools cannot be left out or sent later (`logs/setup-2026-11-26T1402.json`, 3 sessions each); Live has no context caching for this model (docs read 11-26). **After the change**, same script and server, twice. On the final code (`evidence/tap-to-hello-local-final.json`, `3d5ef26`, 10 runs): the first sound a median 27 ms after the tap (21–526 ms), no audio from Live for the greeting in any run, one token request and one socket per run and none before the tap; the microphone open (a hold counts) 137 ms after the tap (101–738 ms) against 203 ms (94–1,375 ms) before; Live's `setupComplete` 2.2 s after the tap (2.0–4.1 s) against 2.8 s (2.0–3.9 s) before. Of that 0.6 s about 0.2 s is the change (the token asked for a median 26 ms after the tap instead of 189 ms, and the SDK already loaded); the rest is the day's spread in the token request (0.5–1.3 s in both runs) and in Live's setup (1.4 s here, 1.5 s before), which are what they were and now pass under the greeting (3.8 to 7.0 s long). The first run after the change (`evidence/tap-to-hello-local-after.json`, 12 runs on the code of `c1d81bb`, which still asked for the token at every tap) gave the first sound at 96 ms (57–675 ms) and `setupComplete` at 2.7 s (2.3–3.8 s), with the microphone open only 0.58 s after the tap: the machine was far busier then (load average 24 at the start of that run and 139 at its end, on 8 cores; 6 to 12 shortly before the baseline, not read during it; 88 falling to 22 during the final run), and a check without Live shows that time is the browser's `getUserMedia` itself, with 4 to 17 ms of the phone's code after it and the permission query 1 to 4 ms (`spikes/fast-hello/mic-open.ts`, `logs/mic-open-2026-11-26.json`). The finale rehearsal on that local server and code (`npm run rehearse`, 11-27, synthetic voice): 24 of 24 first-try orders (`spikes/fast-hello/logs/rehearse-2026-11-27.json`); the 6 "greeting" runs held the mic 1.2 s into the phone's own greeting, and with the clip the script's "connecting" and "thinking" moments no longer occur (those 12 runs pressed in `ready`). Not measured at all: a real phone (the iOS silent switch, the sound route while the microphone opens, the permission question), and production. (`scripts/rehearse.ts` counts a run when the kiosk shows two "치즈버거 세트 ×1" lines; it does not check their options.) **Fixes from the review of 11-27** (kibo-fd, read-only; each with a test in `e2e/qa/assistant.qa.spec.ts` "the first hello, late or cut short"): once the person has started to speak in a voice start (a press, the gate opening, a typed line), no clip is played and Live is not asked to greet, so a clip that loads late is never heard after their words; the clip and the line Live is told come from the same key, so a dine tap while the clip loads plays nothing and Live greets with the new screen's line; a retried connection stops Live's audio but lets the clip finish; a tapped choice or dine option stops the clip; a voice start that failed under the clip says the greeting again at the next start, without a second bubble. Left as it is: a clip cut short by a press is still reported to Live in full (Live may believe it asked about eating in or about the mic after only "Hi!"; the full line is on screen, and the dine question is asked on screen too).
- **Speaker-aware listening (built 11-27 on feat/field-open, ADR-014; not deployed).** `VOICE_INPUT=open|hold`, read by `/assistant`'s server page per request and passed to the phone (`src/lib/voice/input.ts`); unset or `hold` is hold to talk, unchanged, and `/demo` always holds. In `open` the mic needs no press: a loudness gate (`src/lib/voice/loudGate.ts`, the speaker-gate bench's pick copied frame for frame, verified identical on its 64 flow mixes) decides from each 40 ms frame's level whether the person at the phone talks, and `src/lib/voice/openMic.ts` turns its opening into `hold.ts`'s press and its closing into the release (`audioStreamEnd`). The level is the loudest 0.6 s of the first turn it opened for, then moves slowly with speech within 3 dB of it, and rises at once to accepted speech more than 3 dB louder (0.6 s of it), mid-turn and inside a turn the cap will end (I-471: without the rise, a neighbour who spoke first in a turn of their own kept the level and every later neighbour turn passed, and a neighbour talking non-stop kept every turn capped); the cost is that a louder passer-by lifts it too, and the customer then gets the hint below and holds once; the bar is 6 dB under it; once the level is known a turn starts at its first frame over the bar (`REACH_BACK = "near"`), not at the start of the run of speech under way, so a neighbour's lead-in is not sent; a turn closes 1 s after the last near frame or after 10 s open. The greeting clip's window (11-27, kibo-fd's offline choice "A +4 dB with F and N", `loudGate.ts` `hearClip`, `openMic.ts` `frame(db, deaf, clip)`): the gate stays deaf while the phone's greeting clip plays and in the deaf frames straight after it, but those frames reach it as the room, since the customer is listening then. They set the room floor, so a customer who speaks as the clip ends is heard from the first word; when 0.2 s or more of talk is heard there, until a turn anchors the bar is at least that talk's level + 4 dB (`AMBIENT_MARGIN_DB`), and a turn starts at its first frame over the bar, not where its run began. Nothing heard in the clip opens or anchors a turn. Limits, not measured or not covered: echo of the clip after the phone's echo cancellation, and what gain control does to the room during it (too much echo keeps the customer out and the hint follows; echo cancellation or gain control that lowers the neighbour lowers the bar back toward the gate without this window); a neighbour who starts after the clip sets no room level; at equal loudness the bar passes only fragments of the customer's line; no clip, no window (the relay path, the AI voice off, a clip that fails to load, or a screen that moved on before it played); frames before the clip starts are pushed as usual (I-479); the window runs through every deaf frame straight after the clip, so a reply that starts before the clip's 300 ms mute tail ends is heard as room too (a higher bar: fails safe). An opening reaches back up to 30 frames (1.2 s) to where the words began; those frames go through `heldBack.ts` and up at four times real time. While the phone's clip or KIBO's reply plays, or a reply is under way, the gate hears nothing (frames heard then neither open it nor set the level). A press always wins: the gate stops, and the held speech becomes the level, so a quiet customer, or one whose first turn was a neighbour's, holds once and is heard from then on. About 3 s of speech under the bar, outside KIBO's voice and a reply under way, shows "Can't hear you well. Talk closer to the phone." (a press still works there, and wins). A line said while KIBO plays that neither cuts in nor goes up (I-485: a short answer, or barge-in off) is reported by openMic as `lost` (0.32 s of frames that pass the cut's two level tests, then 0.48 s without; it decides no cut; nothing when KIBO's playback frames before the line (the line's own first frame left out) sit ECHO_RISE_DB or more over the coupling, as risen echo does, or are fewer than 4, so a line said as KIBO begins gets no note (kibo-fd's bench, barge-in off, after a +10 dB jump: false notes 16 alone and 29 with a neighbour, against 86 and 110 when the frames after the line were counted too; true notes hero-en 80%, yes-en 70%); one per reply; none once barge-in has turned itself off), and the screen asks for it again after KIBO (en/ko; the 7 AI-only languages show English screens, as everywhere). Outside a turn nothing goes up. The greeting in open mode drops the line about holding the mic (`public/audio/greeting/open/`, cut from the full clips at a pause, each checked by its transcript: `scripts/cut-open-greeting-clips.ts`). Live gets 5 more instruction lines on the flow of meaning (`OPEN_MIC_RULES` in `src/lib/agent/instructions.ts`, the bench's text). **Paying by voice** stays (owner 11-27: "the person only puts the card in"): see `confirmCheckout` in "Commands and actors". The dock: `ready` shows "Listening…", a gate turn "I hear you…", and the button keeps saying "Hold to talk" unless a finger is down. The voice relay reads `VOICE_INPUT` from its own environment, so the relay path needs the same value and a redeploy. Not measured on a phone: echo cancellation, noise suppression and automatic gain control (all requested in `getUserMedia`) change the levels the gate sees, and gain control in particular pulls a quiet and a loud talker toward each other.
  - **Barge-in (I-474, owner 11-27: "it must listen while it speaks"; built on feat/field-open, not deployed).** In open mode where a press may cut KIBO off (`connected`, `ordering`; not the review, not the greeting clip, not while a finger holds the mic) the voice may too. The phone holds what it plays: `playBuffer` adds each scheduled buffer to `playRef.ts`, a 10 ms level envelope on the AudioContext clock, and each microphone frame (stamped with `ctx.currentTime`) is judged against the loudest KIBO was over the playback times it could be hearing, 250 ms back to 50 ms ahead (`ECHO_LAG_MAX_MS`, `ECHO_LAG_EARLY_MS`: the speaker path's delay is not assumed). `openMic.ts` learns the coupling, mic dB - reference dB on KIBO's voiced frames (the greeting clip's included, across replies, the customer's frames kept out), as its median, leaving out the first 8 frames of each playback stretch (before the echo arrives); until 12 frames are known it is 0 dB, which keeps barge-in off. A 75th percentile learnt a neighbour talking through the reply instead of the echo and cut 0.6-4.8 s late in an offline replay of the Live condition; the median without the skip let echo alone cut in at 0 dB coupling and 240 ms delay. A frame is over when it is 8 dB over reference + coupling (`BARGE_OVER_REF_DB`) and within 6 dB of the anchored customer level (the gate's own bar, so a neighbour it keeps out cannot cut KIBO off); 8 of the last 15 frames over cut in (`BARGE_NEED`, `BARGE_WINDOW`: 0.44-0.6 s into the rehearsal order lines; 12 of 15 at the anchor - 3 dB first asked for never fired on them, the anchor being the loud part of the customer's speech). The cut is a press's (`cutIn`: the rest of the reply is dropped and playback stops). At the cut the phone asks whether it looks like KIBO's own echo, risen since the coupling was learnt (the phone moved, the volume went up): the median (mic dB - reference dB) of that playback stretch 3 dB or more over the coupling (`ECHO_RISE_DB`), or under 4 frames to judge it by: after a rise the voiced frames sit high, the ones before the customer's run as well, while a customer over a normal echo leaves those at the coupling. A 10 dB jump shows as only 3-4 dB in that median, KIBO's pauses inside the reference window not rising with it; at 5 dB, 5 of about 110 echo cuts went up to Live in kibo-fd's judge, at 3 none. If not, the turn goes up at once from 0.2 s before the start of the customer's run (frames within 12 dB of their anchored level, gaps up to 0.24 s), from a look-back filled while KIBO played, and stays open as a gate turn. If so, it is held, nothing going up, for a check: KIBO's echo dies within the speaker path's delay once it stops and a person talks on, so after the first 7 frames (280 ms, the echo's tail) 2 frames at the customer's bar (anchor - 6 dB) within 1.2 s of the cut keep the turn (`bargeHeard`); else it is dropped (`bargeDropped`: no audio, no end signal, so Live never hears its own voice; the reply stays cut off, and the screen asks to say it again, `micOpenAgain`, since a person's short line can look like risen echo too), the coupling history is cleared and relearnt from that stretch alone, and after 2 such drops barge-in turns itself off for the rest of the order (the gate object lives as long as the order), back to the half-duplex rule for the whole reply. History: `cd8ca90` had no check, and echo that rose 10 dB cut every later reply (108 of 108 in kibo-fd's offline judge, `spikes/speaker-gate/field/bargein/`, I-484); `c679531` held every cut and checked only 0.32 s, which fell in the pause between two of the customer's sentences, dropped the first, and let the gate send the rest as a new turn (a wrong cart, I-488); a check to 1.2 s with a timing test for echo (the sound began with the reply) still dropped every order line that ended at the cut (33% of kibo-fd's cut-ins) and missed echo rising after one of KIBO's pauses. The mic carries `data-barge-heard`, `data-barge-echo` and `data-barge-off` for the rehearsal and a phone's report. Never over a reply that opened the order review (`requestCheckout` in that reply), even before the session's status reaches `confirming`, and only once a first turn has anchored the customer's level (before that, Live's own greeting on the relay could be cut by a neighbour). The gate is then deaf only while KIBO's voice plays (and its 300 ms tail), not for a whole reply: in its pauses and while a tool call runs between two parts it hears as usual, and a turn it opens while a reply is under way cuts in the same way. Frames heard during playback never move the anchor, the floor or the epoch. Fails safe: a phone that leaves KIBO's voice as loud as the customer gets a coupling whose bar is over the customer, so nothing cuts in (the old half-duplex). Switch: `VOICE_BARGE_IN=off` on the server, read per request (`src/lib/voice/input.ts`), no rebuild. `echoCancellation` stays on: the browser's canceller first, this rule second. Measured offline only: synthetic echo at couplings -40 to 0 dB and delays 40-240 ms never cut in; a replay with a real KIBO voice, the rehearsal neighbour at -36 dBFS and the order line over the reply cut 0.46-0.62 s after the line's onset with its start kept at echo coupling up to -15 dB, 2.4 s late with the start lost at -8 dB, and never (no self-cut) from -3 dB up; the fake-Live QA states; headless Chromium has no speaker-to-microphone path, so KIBO cutting itself off can only show on a phone. Live answers the customer's audio over a reply it is still sending with `interrupted` (about 0.15-0.35 s after the cut); the phone stops nothing then, and sets no mute tail, since nothing plays: a tail there made the gate deaf and closed the turn mid-line, so the order went up as two turns (Live run 1, 11-27, I-494).
- **One conversation:** while a Live session is open, a typed line, an example or a choice tap goes to it as one user turn (`sendClientContent`), not to `/api/chat`, so the voice model sees every change. Typed and spoken turns share one `utteranceSeq` counter on the phone (I-079). A typed turn through `sendClientContent` got a tool call from `gemini-3.8-live` on 10-13 (manual check, no saved log).
- **Fallback:** if Live is not stable by 2026-10-14, demo with the text agent (`/api/chat`), which is built first.
- Model ids are environment variables so a deprecated preview model can be swapped without code changes: `GEMINI_LIVE_MODEL=gemini-3.8-live` (fallback `gemini-3.1-flash-live-preview`), `GEMINI_TEXT_MODEL=gemini-3.8-flash` (ADR-011).

## Limits and cost
- `/demo` per session: 10 min of voice a start (3 min until 10-18, which ran out mid-order, I-421), 30 messages; then [Try again].
- Daily: 200 voice sessions; after that text only. `/api/chat`: 60 messages per session, 3,000 per day.
- Live tokens: one use; a new Live connection must start within 60 s (`newSessionExpireTime`); `expireTime` is 10 min, `/demo` included (3 min there until 10-18, I-421; the daily 200 starts bound the cost: at most 2,000 Live minutes a day), returned as `voiceSeconds` so the phone also stops on its own timer (whether `expireTime` closes an open connection is unverified). At most 6 tokens per session, `/demo` and phone alike (each start and each reconnect needs one; `/demo` had 2 until 10-18, which ran out after one stop and start, I-410), counted in `sessionSecrets.liveTokenCount`. A session that has used its own tokens gets `RATE_LIMITED` with `detail: { limit: "session" }`, and the phone says "Voice time for this order is up. Please type." instead of the shared-load "Voice is busy right now", and the relay closes it with `4000` (the end of voice time) instead of `4429`. A token counts only when it was created: a request in `paying` or later gets `CONFLICT` before anything is counted, and when the issuer fails the session, address and daily counts are given back (I-150). The phone asks for it at the tap on the mic, while the microphone opens, only when the browser says the microphone is already allowed, and otherwise after the microphone has opened (11-26, "The first hello"): a page view asks for none and a refused permission question spends none; a microphone that was allowed but cannot be opened keeps that tap's count.
- Per IP: 240 API requests per minute (pings, stream opens, commands and chat; raised from 60 on 10-13 because judges may share one office address and one `/demo` order is about 13 requests, I-154, `phases/11-hardening/LOAD.md`), 10 new sessions per minute and 10 pairing-code attempts per minute (`POST /api/session/pair`; with a few live codes out of 1,000,000, one address needs on the order of 10,000 minutes to hit one, own calculation), keyed on the **last** `X-Forwarded-For` value (the one Cloud Run appends); an IPv6 address counts by its /64 prefix, since one client can rotate addresses inside it.
- Per IP and KST day: 24 Live tokens and 300 `/api/chat` messages, so one address cannot spend the day's shared 200 and 3,000 (sessions are free; I-148). Chat counts every request that passes the per-minute check and the body check, before the token is checked. `RATE_LIMITED` "Voice is busy right now. Please type instead." and "You've reached today's message limit. Please use the buttons.". Judges behind one office address share these (I-154).
- Per IP: at most 40 open session streams (`GET /api/session/{id}/events`) at once, released once when a stream ends in any way (the request's abort, the reader's cancel, a failed write, the 15 min cap, `gone`, a listener error; I-206); at 40 a new stream ends the address's oldest one and takes its place (11-22, I-206; before that the 41st got `RATE_LIMITED` "Too many open screens", I-149). Cloud Run does not pass a browser's disconnect to the instance (116 of 119 production streams in 20 days lasted the whole 15 min), so most places are held by screens that are gone, and 40 page loads in 15 min from one address locked that address out; a screen that is still open reconnects by itself when its stream ends. Raised from 10 on 10-13 after judges behind one address saw `/demo` stuck on "Connecting to the kiosk…" (I-154); 40 stays far below Cloud Run's 80 × 3 = 240 request slots. A screen holds one stream, `/demo` two. `EventSource` gives up on a refused stream (429 from the per-IP request limit, 503), so the screen reopens the stream after 3 s, 6 s, 12 s, … up to 30 s while visible and not paused (the wait starts again after an open), and meanwhile says "Busy right now. Reconnecting…" (the kiosk: "잠시 후 다시 연결합니다…"; `useSessionStream` state `retrying`, I-033). The reply's message cannot be shown: `EventSource` does not expose it.
- Open streams (12-phone-app:7): an open SSE request keeps a Cloud Run instance billed as active (on 10-13 about KRW 4,350 per instance per day against about KRW 820 idle; billing console, no saved file). So the server ends every stream after 15 min (a final `: stream end` comment; `EventSource` reconnects on a screen in use), and Cloud Run's request timeout is 900 s, above that cap (was 3,600 s). On the client (`useSessionStream`, `src/lib/client/streamControl.ts`) a tab hidden for 60 s closes its stream and reopens it when visible, and a phone or `/demo` screen with no session change and no pointer or key input for 20 min closes it and shows "Paused · Tap to continue" until tapped. Kiosk screens (`/kiosk`, `/learned/*`, `/demo` "Use my phone instead") never pause while visible (12-phone-app:10, I-172), because a kiosk waits on K1 for a phone and a learned kiosk's bridge replays from the stream; a visible kiosk tab therefore holds its instance active, so close kiosk tabs after a demo. A paid order on the phone and on `/demo` keeps its screen without the layer. No polling replaces the stream.
- All per-IP counts live in memory per Cloud Run instance, so with `max-instances=3` one address gets at most 3× each value.
- These are starting values; adjust them after the cost-per-session measurement (`docs/TESTING.md`).
- Input ≤ 500 characters, ≤ 5 tool rounds per request, capped output tokens.
- **Prompt cache (text agent, since 11-hardening:2):** the static instructions (rules and menu, `chatInstructions` in `src/lib/agent/instructions.ts`) and the tools go into one explicit Gemini context cache per backend, model, kiosk and locale, created on first use with a 60 min TTL and replaced 5 min before it expires (`src/lib/agent/cache.ts`, in memory per instance). Each `/api/chat` call names the cache; the order (status, dine option, cart) is never cached and goes in a `<current_order>` block at the start of the latest user message. When a backend refuses a cache (too small, unsupported), the call is sent inline, one log line names the status, and that cache is not retried for 10 min; a cached call refused with 400, 403 or 404 is sent once inline. Cache names stay on the server. Text input cost per hero order fell 85% before storage, with no latency gain (`evidence/prompt-cache.json`). Gemini Live cannot name a cache, so voice keeps its instructions in the token.
- Cloud Run `max-instances=3`; Gemini per-minute quota capped in GCP. Budget alerts notify but never stop spending, so these caps are the real limit.
- On HTTP 429 from Gemini: "Please try again in a moment" and switch to text.

## Capacity and scale-out
Written 15-judge-fixes:5 for the tech judge's "hard ceiling" point. The numbers below are own arithmetic from the deploy flags (`scripts/deploy.sh`), not a load test, except where a file is named.

**Today's ceiling.**
- Every open screen holds one SSE request for up to 15 min: a kiosk 1, a phone 1, `/demo` 2 (kiosk half and phone half), a learned kiosk page 1. Cloud Run gives `--concurrency 80` × `--max-instances 3` = **240 request slots**, shared with pings, commands and chat (short, except a chat request that waits on Gemini for up to the client's 90 s). So at most about **120 live two-screen orders** (or 120 `/demo` pages) at once, fewer with chat in flight. One address may hold 40 streams (I-149, I-154).
- Each stream opens its own Firestore `onSnapshot` listener on the instance that holds it (Admin SDK); two screens of one session on one instance still open two listeners.
- Per-IP limits, per-address daily budgets and the prompt cache live in memory per instance, so with 3 instances one address gets up to 3× each limit, and each instance builds its own cache. The global daily budgets (`usage/{day}`) and the per-session counts (`sessionSecrets`) are in Firestore and exact.
- Menus (`data/kiosks/*.json`) and skills (`skills/*.json`) are compiled into the build (ADR-009): a price or `soldOut` change needs a deploy.
- Measured so far: 20 concurrent API orders on one local instance (memory store), all paid, command p90 ≤ 24 ms (`evidence/load-check.json`); 5 `/demo` pages from one address on production stayed connected (`evidence/shared-address.json`). Nothing has measured 240 streams on Cloud Run.

**Path, cheapest first** (none built; each needs its own decision):
1. **More slots without new code:** SSE streams are mostly idle, so `--concurrency` (Cloud Run allows up to 1,000) and `--max-instances` can rise; the limit is then memory and Firestore listeners per instance (unmeasured). Cost rises with active instances (below).
2. **Read side off the app servers:** either (a) Firestore listeners in the browser with a Firebase Auth custom token minted per session (claim `sessionId`; rules allow `get` on `sessions/{id}` only when the claim matches; `sessionSecrets` stays denied), which reverses ADR-010 and needs a new ADR and SECURITY review; or (b) a fan-out tier: one small service with a high concurrency that holds one Firestore listener per session and pushes it to every screen of that session.
3. **Shared limits:** per-IP and per-address counts in Memorystore (Redis, through a Serverless VPC connector) so the limits are exact across instances; the prompt cache name too.
4. **Menus and skills in Firestore:** `data/kiosks` and `skills` as the seed, read through a per-instance cache with a short TTL (for example 60 s), and `soldOut` written live by the store's own system, so a sold-out item reaches the AI without a deploy.

**What an open kiosk stream costs.** An open request keeps its instance billed as active (Cloud Run request-based billing). The Cloud Run price page was not read (a fetch on 10-15 returned no price tables), so it is **not computed from list prices**. From the 10-13 billing console (OPERATIONS "Open streams and cost", no saved file): about KRW 4,350 per instance per day while active against about KRW 820 idle, so one visible kiosk tab costs at most about KRW 3,530 a day above idle, and every other stream on the same instance rides along at no extra instance cost (own calculation).

## Region and secrets
- Cloud Run and Firestore in `asia-northeast3`; always pass `--region` (local gcloud defaults elsewhere).
- The text agent (`/api/chat`) runs with `GEMINI_TEXT_BACKEND=auto` since 10-13 (8-scenarios:0): each request starts on the Gemini API key, which was faster (I-105), and only when that call fails with 402 (prepaid credits used up, I-104), 429 or a 5xx/network error is the same call sent once to Vertex AI (location `global`, billed to the GCP billing account, the runtime service account's credentials, no key). After 3 × 402 within 5 minutes an instance uses Vertex directly for 10 minutes. One request stays on the backend its first call used, so a backend never changes after a tool ran and nothing is retried after a command was applied (`src/lib/agent/model.ts`). Voice keeps the same Gemini API key from Secret Manager, because ephemeral tokens are a Gemini API feature; when the key's prepaid credits run out, voice goes through the `kibo-voice` relay on Vertex AI Live instead (ADR-012, "Voice"). The offline learner uses Vertex AI locally.
- Dedicated runtime service account with only `datastore.user`, `secretmanager.secretAccessor` and `aiplatform.user`.

## Environment variables
| Name | Where | Value |
|---|---|---|
| `GEMINI_API_KEY` | `.env` locally; Secret Manager `gemini-api-key` on Cloud Run | server only, never sent to a browser. Voice (ephemeral tokens), the deep health's key checks, and the text agent with `auto` or `api` |
| `GEMINI_TEXT_BACKEND` | env | `auto` (default: the Gemini API key, falling back once per call to Vertex AI on 402, 429 or 5xx/network errors; see "Region and secrets"), `api` (the key only) or `vertex` (Vertex AI only, with application default credentials: the runtime service account on Cloud Run, `gcloud auth application-default login` locally) |
| `GEMINI_VERTEX_LOCATION` | env | Vertex AI location for the text agent, default `global` |
| `GEMINI_TEXT_MODEL`, `GEMINI_LIVE_MODEL` | env | ADR-011 |
| `GEMINI_LIVE_BACKEND` | env | `auto` (default: direct Gemini Live tokens on the API key, the Vertex relay while the key cannot generate), `api` (direct only) or `vertex` (relay only); ADR-012, "Voice" |
| `VOICE_RELAY_URL` | env | the `wss://…/ws` address of `kibo-voice` (`ws://` locally); anything else counts as not set. Without it `auto` stays direct and `vertex` refuses voice. `scripts/deploy.sh` passes it when set in the deploying shell |
| `VOICE_VERTEX_LOCATION` | env (`kibo-voice` only) | Vertex AI location for the voice relay, default `us-central1` (the only location that served `gemini-3.8-live` on 10-13, orchestrator check) |
| `GEMINI_TEXT_THINKING` | env | text agent thinking level: `low` (default), `medium` or `high`; `gemini-3.8-flash` rejects `minimal`. `low` was chosen for latency (I-059, `evals/results/2026-10-13T01-38.md`); temperature stays the model default |
| `STORE` | env | `firestore` (default when `NODE_ENV=production`) or `memory` (default otherwise; tests, local E2E, `npm run qa:ui`). In production `memory` is refused unless `ALLOW_MEMORY_STORE=1` (single instance only) |
| `GOOGLE_CLOUD_PROJECT` | env | `kibo-2026` (also the Vertex AI project); locally the Admin SDK uses gcloud application default credentials |
| `PUBLIC_ORIGIN` | env | the origin in claim URLs and in the kiosk's "<host>/app" line; `scripts/deploy.sh` sets the deterministic service URL `https://kibo-<project number>.asia-northeast3.run.app`, so every kiosk shows one host. Unset locally: the request's forwarded host (`publicOrigin` in `src/lib/http.ts`) |
| `SHORT_APP_URL` | env, optional | a bare lowercase host (e.g. `kibo-2026.web.app`, a Firebase Hosting redirect to `/app`, `firebase.json`) that the kiosk shows beside the pairing code instead of "<host>/app" (`pairUrl` in `src/lib/http.ts`); anything with a scheme, port, path or capitals is ignored with one log line. Display only: QR codes and claim URLs keep `PUBLIC_ORIGIN`. Read per request, so it changes without a rebuild; `scripts/deploy.sh` passes it when set in the deploying shell |
| `VOICE_INPUT` | env, optional | `open`: the phone listens without a press, through the loudness gate, and a spoken confirm needs the customer's own words and a passing check ("Voice", "Commands and actors"). Unset or anything else: hold to talk. Read per request by `/assistant` and by the voice relay, which needs the same value |
| `CONFIRM_CHECK_MODEL` | env, optional | The model of the open-microphone confirm check; default `gemini-3.5-flash-lite` (served on both the Gemini API and Vertex AI, 11-27) |
| `CONFIRM_TAP_ONLY` | env, optional | `1` for strict sites: `confirmCheckout` from the AI is always refused with `CONFLICT` "Please confirm on the card.", so only a tap on the confirm card (or the kiosk's own touch) reaches `paying` (`confirmTapOnly` in `src/lib/commands/machine.ts`, read per command in `src/lib/session/service.ts`). Unset or anything else: the default rule (a new utterance ≥ 1.5 s after an AI-opened review). Not set by `scripts/deploy.sh` or `cloudbuild.yaml`; add it to `--set-env-vars` for such a site (SECURITY "Background voice") |

## State management
- Shared order state: Firestore session document (server-written).
- Local UI state: kiosk navigation, open sheets, mic state (React state).
- Conversation history: phone memory only, never stored on the server.

## KIBO Learn
```
learn (offline): kiosk URL → explore (accessibility tree + tappable labels) → record findings
→ write skill (catalog + recipes) → self-test with the AI-free runner (≥3 orders) → audit → human review → commit
run (per order): tool call → validate against skill catalog → bridge replays recipe in page
→ verify kiosk total and cart lines → write session; on mismatch stop, re-read cart, offer staff/touch
```
Prototype and results: `spikes/kibo-learn/`, `spikes/blind-kiosk/`.
