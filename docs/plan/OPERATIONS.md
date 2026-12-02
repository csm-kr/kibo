# Operations during judging and the finale

Not injected into harness steps (lives under `docs/plan/`).

## Deploy
Run `sh scripts/deploy.sh` (needs `gcloud` logged in to `kibo-2026`). It runs `npm run build` locally first and stops if it fails, notes the revision `/api/health` reports, runs `gcloud run deploy kibo --source .` (Cloud Build builds the `Dockerfile`; `.gcloudignore` and `.dockerignore` keep `.env*`, docs, tests and videos out of the upload but keep `evidence/`, `data/`, `skills/` and `package.json`, which `src/` imports; `scripts/build-context.test.ts` checks this), then waits up to a minute for `/api/health` to report a **new** revision. Its last line is `DEPLOYED <revision>` or `DEPLOY FAILED: <reason>`. A failed Cloud Build leaves the old revision serving, so `/api/health` alone answering is not proof of a deploy (10-13); read the last line. `scripts/deploy.test.ts` runs the script with fake `gcloud`, `curl` and `npm`.

| Flag | Why |
|---|---|
| `--project kibo-2026 --region asia-northeast3` | Region is mandatory: the local gcloud default points elsewhere, and Firestore is in `asia-northeast3` |
| `--service-account kibo-runtime@…` | Runtime account with only `datastore.user`, access to `gemini-api-key` and `aiplatform.user` (the text agent's Vertex AI fallback) |
| `--allow-unauthenticated` | Judges and phones open the app without a Google login; the API's actor tokens and limits protect it |
| `--min-instances 1 --max-instances 3` | No cold start during judging; cost ceiling (the per-IP limit is per instance, so at most 3×) |
| `--concurrency 80` | Each open screen holds one SSE request (ADR-010) |
| `--timeout 900` | Above the events route's own 15 min cap, so the server, not Cloud Run, ends each SSE stream cleanly; `EventSource` reconnects on screens in use. Was 3600 until 12-phone-app:7 (see "Open streams and cost") |
| `--cpu 1 --memory 1Gi` | Enough for the Next.js server and the Firestore listeners |
| `--set-secrets GEMINI_API_KEY=gemini-api-key:latest` | The key comes from Secret Manager, never from a file or flag value; voice and the text agent use it |
| `--set-env-vars STORE=firestore,…` | Firestore store (the app refuses `STORE=memory` in production unless `ALLOW_MEMORY_STORE=1`), project, text backend `auto` (the key first, Vertex AI on 402, 429 or 5xx/network errors; I-104, I-105), model ids (ADR-011), text thinking `low`, and `PUBLIC_ORIGIN` = `https://kibo-<project number>.asia-northeast3.run.app` (the script reads the number with `gcloud projects describe`), so every QR link and the kiosk's "<host>/app" line use the deterministic service URL. With `SHORT_APP_URL` set in the deploying shell (e.g. `SHORT_APP_URL=kibo-2026.web.app sh scripts/deploy.sh`), it is added too, and the kiosk shows that host instead of "<host>/app"; QR links do not change. `--set-env-vars` replaces every variable, so a deploy without it removes it from the service |

**Public text (the owner, 11-27):** the public demo address (the Cloud Run host or the short address) is not posted in public text such as the blog or LinkedIn: cost and crowding.

**Short address (`kibo-2026.web.app`, 12-phone-app:6):** the kiosk's pairing line is a host people type on a phone, and the Cloud Run host is 45 characters (I-167). Firebase Hosting on `kibo-2026` serves only redirects, no files and no Firebase SDK in the app: `firebase.json` (public folder `hosting-public/`, empty) sends `/` to `<Cloud Run>/app` and every other path to the same path on Cloud Run (302; the first match wins; a `/:path**` glob did not match paths like `/app/scan`, so the second rule is a named-group regex). Live since 10-13 about 16:50 KST, deployed by the orchestrating session through the Hosting REST API; redeploy from `firebase.json` after a change (a person or the orchestrator, never a harness step). Then deploy the app with `SHORT_APP_URL=kibo-2026.web.app`; the app ignores a value that is not a bare lowercase host (one log line), and `scripts/deploy.sh` refuses one with characters other than `a-z0-9.-`. Check: K1 and the landscape pairing panel show `kibo-2026.web.app` on one line, and `https://kibo-2026.web.app` opens `/app`.

**Open streams and cost (12-phone-app:7):** a cost check of the GCP project on 10-13 (orchestrating session, billing console, no saved file) found Cloud Run billed as "active" almost all the time: each SSE stream stayed open up to the 3,600 s request timeout and `EventSource` reconnected at once, so one forgotten `/kiosk` or `/demo` tab kept an instance busy. Active time cost about KRW 4,350 per instance per day against about KRW 820 for an idle minimum instance, about KRW 110,000 until judging ends on 11-06 if nothing changed (own estimate from those rates). Now: (1) a hidden tab closes its stream after 60 s and reopens it when visible; (2) a phone or `/demo` screen with no session change and no pointer or key input for 20 min closes its stream and shows "Paused · Tap to continue" until tapped; **kiosk tabs (`/kiosk`, `/learned/*`, `/demo` "Use my phone instead") never pause while visible, by design** (12-phone-app:10, I-172: a kiosk waits on K1 with its QR, and a learned kiosk's bridge must replay as soon as a phone orders), so a visible kiosk tab keeps an instance active: **close kiosk tabs after a demo**; (3) the events route ends every stream after 15 min with a final comment, and `EventSource` reconnects on screens still in use; (4) `--timeout 900`, above that cap. Pings (one short request every 30 s per screen) are unchanged. After the next deploy, check in the Cloud Run metrics that billable instance time falls to the minimum instance when no one has a screen open (unverified until then).

**CI (`cloudbuild.yaml`, 15-judge-fixes:5; not wired yet):** a Cloud Build trigger on push to `main` runs, in order: `npm ci` and `sh scripts/ci-check.sh` (lint, unit tests, production build, `npm run check:attacks` against that build with the memory store, never a deployed URL, no AI), builds and pushes the image to `asia-northeast3-docker.pkg.dev/kibo-2026/cloud-run-source-deploy/kibo:<build id>`, deploys it with the same flags as `scripts/deploy.sh` but `--no-traffic --tag candidate`, polls `/api/health?deep=1` on the candidate's own tag URL for up to 2 min (200, and `/api/health` names that revision), and only then sends 100% of traffic to that revision (`update-traffic --to-revisions <rev>=100`: the same as `--to-latest` unless another build made a newer revision meanwhile). Any failed step leaves the serving revision untouched. `PUBLIC_ORIGIN` comes from Cloud Build's `$PROJECT_NUMBER`; `SHORT_APP_URL` and `VOICE_RELAY_URL` are trigger substitutions `_SHORT_APP_URL`, `_VOICE_RELAY_URL` (empty leaves them off, as in `deploy.sh`). Run the same checks locally with `sh scripts/ci-check.sh` (last line `CI PASSED` or `CI FAILED: <step>`; it rewrites `evidence/forged-commands.json`, I-099). `scripts/ops.test.ts` checks the script's order and the YAML's step order and flags. **A person creates the trigger** (connect the GitHub repo, branch `^main$`, config `cloudbuild.yaml`) and gives the Cloud Build service account `roles/run.admin`, `roles/artifactregistry.writer` and `roles/iam.serviceAccountUser` on `kibo-runtime`. The trigger clones the repo, so `.gcloudignore` (which drops `scripts/`) does not apply; a manual `gcloud builds submit --config cloudbuild.yaml` would upload without `scripts/` and fail at the checks. Unverified until the first triggered build: that `node:24` builds the Next.js app as the Dockerfile does, and that a tagged revision with `--min-instances 1` keeps its idle instance billed (the `candidate` tag moves to each new revision, so only one revision holds it). During the judging freeze, disable the trigger. `scripts/deploy.sh` stays the manual path.

**Setup once (`scripts/ops-setup.sh`, 15-judge-fixes:5; applied 10-15 by the orchestrator: Firestore TTL ACTIVE on all three collections; the uptime check `kibo-deep-health-dndeoHIaU58` and the policy "KIBO /api/health?deep=1 failing" (owner e-mail) already existed from a manual setup, and the run added a second channel and an empty policy "KIBO deep health failing", both harmless; delete them in the console if wanted, I-280):** prints by default, `sh scripts/ops-setup.sh --apply` runs it; safe to run again (each resource is looked up before it is created). It enables the Firestore TTL on `expiresAt` for `sessions`, `sessionSecrets` and `pairCodes`, creates the uptime check `kibo-deep-health` (HTTPS `/api/health?deep=1`, every 5 min, 3 regions, 200 expected), e-mail channels for `ALERT_EMAILS` (comma-separated, set in the shell; never written in the repo) and the alert policy "KIBO deep health failing" (the check reports failure for 10 min). Tested with a fake `gcloud` in `scripts/ops.test.ts`; the real gcloud flags were not run (unverified).

**Firestore TTL (once, by a person):** TTL policies delete expired documents on `expiresAt`: `sessions`, `sessionSecrets` and, since 12-phone-app:3, `pairCodes` (the kiosk's 6-digit pairing codes). Enable the new one with `gcloud firestore fields ttls update expiresAt --collection-group=pairCodes --enable-ttl --project kibo-2026` and check it with `gcloud firestore fields ttls list --project kibo-2026`. Without it, used-up codes stay in the collection (they no longer work, because a code must also be the session's current `sessionSecrets.pairCode`), and the 1,000,000 codes slowly fill up. TTL deletes up to about a day late, which the code reservation allows for.

**Which backend serves what:** voice uses the Gemini API key (ephemeral tokens exist only there) while the key can pay, and the `kibo-voice` relay on Vertex AI Live when it cannot (ADR-012, `GEMINI_LIVE_BACKEND=auto`, needs `VOICE_RELAY_URL`). The text agent uses the key while it works and falls back to Vertex AI, billed to the GCP account, per call; after 3 billing errors (402) within 5 minutes an instance skips the key for 10 minutes. Without `GEMINI_API_KEY`, or with its prepaid credits used up (HTTP 402, logged as `gemini billing error (402)` or `voice key probe: Error 402` for voice and `gemini text fallback api->vertex (402)` for text), voice goes through the relay (without a relay it fails and the phone falls back to text); the text agent on Vertex AI and touch ordering still work. Top up the credits in AI Studio (a person's task) to bring voice back to the faster direct path; an instance re-probes the key 10 min after it saw it fail. `GEMINI_TEXT_BACKEND` and `GEMINI_LIVE_BACKEND` = `api` or `vertex` pin one backend.

**Deploy order with the relay (12-phone-app:9):** (1) `sh scripts/deploy-voice.sh`, read the `kibo-voice` URL it prints; (2) `VOICE_RELAY_URL=wss://<kibo-voice host>/ws sh scripts/deploy.sh` (with `SHORT_APP_URL` as usual; the script refuses anything but `wss://<host>/ws`); (3) `curl <service URL>/api/health?deep=1` shows `liveRelay: "ok"`. `--set-env-vars` replaces every variable, so a later `deploy.sh` without `VOICE_RELAY_URL` turns the fallback off. Rolling back `kibo-voice` alone is safe: with the relay down, `auto` still uses the key while it works.

**Voice relay `kibo-voice` (12-phone-app:8; first deployed 10-13 by the orchestrator, revision `kibo-voice-00001-6kz`, current `kibo-voice-00009-xm9` since 10-18, `https://kibo-voice-407514467119.asia-northeast3.run.app`):** a second Cloud Run service from this repo (`voice-relay/`, `Dockerfile.voice`), so voice can run on Vertex AI Live (post-paid, `us-central1`, the only region that served `gemini-3.8-live` on 10-13) instead of the key's prepaid credits; the phone uses it since 12-phone-app:9 when `/api/live-token` says so. Deploy with `sh scripts/deploy-voice.sh` (a person or the orchestrator): it bundles locally (`npm run voice:build`), builds `Dockerfile.voice` with Cloud Build (`voice-relay/cloudbuild.yaml`, image in the `cloud-run-source-deploy` repository of `asia-northeast3`, assumed to exist from the kibo source deploys, unverified), deploys `kibo-voice` in `asia-northeast3` with the same runtime service account (its `aiplatform.user` covers Vertex Live), `--min-instances 1 --max-instances 2 --timeout 900 --session-affinity` (min 1 since 10-18: the relay is the fallback when the key fails, so it must not start cold during judging), no secret, and ends with `DEPLOYED <revision>` / `DEPLOY FAILED: <reason>` after `/health` reports a new revision (`scripts/deploy-voice.test.ts`). The browser's first WebSocket message carries the device token; the relay runs the token route's checks and budgets. `npm run voice:relay-check` drives one real text turn through a local relay. The health path was `/healthz` until 12-phone-app:10; Cloud Run answered it with Google's own 404, so the first deploy printed `DEPLOY FAILED: /healthz did not answer` although the WebSocket worked (I-174). Redeploy once so the service answers `/health`.

**Never end a Cloud Run URL path in `z`.** Cloud Run reserves such paths (its "reserved URL paths", e.g. `/healthz`, `/readyz`) and answers them itself, so the app never sees the request. Health paths here are `/api/health` and `/health`.

**Roll back:** list revisions with `gcloud run revisions list --service kibo --region asia-northeast3`, then `gcloud run services update-traffic kibo --to-revisions <rev>=100 --region asia-northeast3`. A later deploy sends traffic to the new revision again.

**Uptime check:** in Cloud Monitoring, an HTTPS uptime check on `<service URL>/api/health?deep=1` every 5 min from at least 3 regions, alerting both team members by email. The deep check reads the store (a session id that never exists must come back empty), asks the Gemini API for the text and live model ids, makes one 1-output-token generation through the text backend (`textGenerate`, the key with the Vertex AI fallback) and one on the API key (`keyGenerate`, the key voice uses), and creates and discards a one-use ephemeral token (`liveToken`), and with `VOICE_RELAY_URL` set asks the relay's `/health` (`liveRelay`, else `off`); 200 when all pass, 503 otherwise, body `{ ok, checks: { store, textModel, liveModel, textGenerate, keyGenerate, liveToken, liveRelay } }`. While `liveRelay` is `ok`, a failing `keyGenerate` alone keeps 200 (voice still works through the relay); read `keyGenerate` in the body to see whether the credits need a top-up. Only the two generations cost anything: two tiny requests per uptime check (every 5 min), negligible. Model lookups and token creation are free and kept passing on 10-13 while the key's credits were used up, which is why the generations were added (I-104). Results are cached for 60 s per instance, so the check makes at most six upstream calls a minute. Plain `/api/health` is the cheap liveness probe.

**Candidate for the finale (11-23, hold to talk, I-431):** revision `kibo-00044-hid` from branch `feat/hold-to-talk` (`e6a250a`: hold to talk, Next.js 16.4.6, the first-press fixes I-439 and I-441, the key probe off the tap path I-440, and a full address ending its oldest stream I-206) is deployed with `--no-traffic --tag hold` and serves 0% of traffic. Rehearsed on its address on 11-22/23 with `npm run rehearse` (Chromium with a touch screen and a synthetic voice, real Gemini Live, kiosk on a second browser): 22 of 22 first-try orders at four press moments in Korean and English (`spikes/crowd-voice/logs/rehearse-kibo-00044-hid-*.json`); `POST /api/live-token` median 562 ms over 22 calls in runs 30 to 40 s apart (was 2,382 ms over 11 on `kibo-00040-yig`, spaced differently), and 1,144 ms for one call after 4 idle minutes (request log). The test address starts cold (`--min-instances 0`); production does not. 45 event streams opened from one address on it all got 200, and 6 older ones were closed for newer ones (I-206 on Cloud Run). One address gets 24 voice starts a KST day per instance (I-442): the 11-23 rehearsal used 13 on one instance, so the owner's phone test runs on mobile data, not this Wi-Fi. Earlier candidates: `kibo-00040-yig` (hold to talk without the fixes; the owner's phone test found I-439), `kibo-00043-kub` (I-439 only; the rehearsal found I-441 and I-206). **Production since 11-22 21:00 KST is `kibo-00041-gow`**: the submitted code plus only the Next.js 16.4.6 security patch (`fix/next-16.4.6`, `ba5c001`), deployed with production's flags and `--no-traffic --tag patch`, checked on its tag address (deep health, pages, images, one spoken order on `/demo`), then given 100% with `update-traffic` on the owner's word (I-438). The submitted revision `kibo-00036-qfl` (Next.js 16.4.0) is the rollback only if the patch itself breaks something. The first candidate, `kibo-00039-lix` (`82bd3f3`, Next.js 16.4.0), lost the tag to it and has no address any more. Its address is `https://hold---kibo-407514467119.asia-northeast3.run.app` (also `https://hold---kibo-sm4ksacg7a-du.a.run.app`). Same flags as `scripts/deploy.sh` except `--min-instances 0` (no idle cost; the first request after a pause starts an instance, and the first `/api/health?deep=1` on a cold instance timed out on its two generation checks), `PUBLIC_ORIGIN` set to the tag address so the QR opens the candidate, and no `SHORT_APP_URL` (the short host redirects to production). It shares Firestore, the key and the `kibo-voice` relay with production. Since this deploy the service's traffic names the revision instead of "latest", so `scripts/deploy.sh` no longer moves traffic by itself and will end in DEPLOY FAILED: to go live, `gcloud run services update-traffic kibo --to-revisions <rev>=100 --region asia-northeast3` (or `--to-latest`), on the owner's word only. Remove the candidate with `gcloud run services update-traffic kibo --remove-tags hold --region asia-northeast3`.

## Judging period (2026-10-19 to 11-06)
- Cloud Run `min-instances=1` (no cold start) and `max-instances=3` (cost ceiling).
- Gemini per-minute quota checked and capped. **Early finding:** generating six images in parallel hit HTTP 429 right away on our project, so check Live and Flash quotas and request increases if needed; the app turns 429 into "try again" plus text mode.
- Budget alerts notify only; they never stop spending. Automatic billing shutdown is not used because it would take the demo down.
- Model ids in environment variables; the replacement for any preview model is chosen in advance.
- `/api/health` + Cloud Monitoring uptime check; alerts to both team members; `/learned/*` included.
- Judges use `/demo` on one laptop; [Try again] resets the state. The README explains use in one minute.
- Freeze deploys to `main` during judging.
- Check the payment card's expiry and limit.

## Two-device demo
A laptop stands in for the kiosk and a real phone orders (USER_JOURNEY J1, J2). Checked end to end by `e2e/two-device.spec.ts` (two browsers through the real API; the `@live` test speaks `hero-ko.wav` to Gemini Live).
1. **Laptop:** open `<service URL>/kiosk?k=malo` in Chrome, full screen (F11 or ⌃⌘F), landscape. KIBO's pairing panel beside the kiosk shows a large QR, `<host>/app` and a 6-digit code, and "Waiting for a phone".
2. **Phone:** scan the QR with the camera app and tap the link; or open `<host>/app` (installable from the browser menu) and tap [Scan a kiosk], or type the 6-digit code and tap [Connect].
3. **Allow** the camera (only for [Scan a kiosk]) and the microphone when the phone asks. The panel now says "Phone connected at <time>".
4. **Talk:** [Start], [Turn on the microphone], [Eat here], then say the order. The kiosk lights up the lines; say "I'll pay", tap [Yes, pay now] on the phone, then on the laptop tap 카드 and 카드 넣기. The order number shows on both.
5. **KakaoTalk, NAVER and other in-app browsers** often block the microphone and camera. The phone shows a note: open the link in Safari or Chrome (the in-app menu's "open in browser"), or copy it on the microphone screen before connecting. [Order here by typing] still works in the app.
6. **Stuck or a lost phone:** [다른 휴대폰 연결] on the kiosk issues a new QR and code and releases the old phone. Voice needs the Gemini API key's credits (`keyGenerate` ok in `/api/health?deep=1`) or the relay (`liveRelay` ok); without either the phone falls back to typing.

## Cost notes
- 10/1–10/11: about KRW 10k net on Gemini, almost all from KIBO Learn experiments that resent the whole conversation every turn.
- Fixes: memory tool, last 4 screens only, per-run token cap, finish gate. Experiments now run on OpenAI development credits; published numbers are re-measured with Gemini.

## Production state (12-02 18:19 KST)

- **Serving 100%: `kibo-00088-guf` (tag `cards`)**, image built from `96da870` (`feat/jp-transfer-ticket`): the build
  of 08:29 plus D1 as one row of three cards (the burger shop, the connecting-ticket machine, the KIBO Learn card with
  a "Watch only" tag) and the offered places cut to those two; the airport rail and the metro ticket machine open by
  their own links and stay on the landing page. No change under `src/lib`: instructions, tools, commands and the
  voice relay are as at 08:29, so the relay was not rebuilt. On the owner's word, 12-02 evening ("다 변경해 가지고
  운영판에 올려"), after the owner's order by voice on the test address.
- **How it got there:** `gcloud run deploy kibo --source . --no-traffic --tag cards3` with its own `PUBLIC_ORIGIN` and
  no `SHORT_APP_URL` gave `kibo-00087-hij` (the test address; differs from `kibo-00084-qix` by the image and those two
  variables). `kibo-00088-guf` is that image with production's two variables back (`--image … --no-traffic --tag
  cards`); diffed against `kibo-00084-qix`: the image only (resources, concurrency, timeout, service account, every
  variable, the secret and the scaling annotations equal).
- **Checked:** unit tests 1,756 passed, 1 skipped; `tsc`, lint and the production build clean; browser specs 96
  passed, 1 failed, 26 skipped (the failure is `e2e/learn.spec.ts:128`, I-569, a page this change does not touch); UI
  QA of the demo, the frame, the landing and the pairing panel 28 passed, D1 without findings at 1280×720, 1366×768,
  1440×900 and 1920×1080. On the test address at 18:14 the owner ordered connecting tickets by voice on a phone: paid
  by a spoken yes (1.1 s), two adult and two child round trips, 1,360 yen, no staff call, after four cart corrections
  and one `bookRailRoute` refused with CONFLICT. After the move: `/api/health` names the revision, 200 on `/demo`,
  `/demo?k=jp_transfer`, `/demo?k=malo`, `/demo?k=jp_metro`, `/demo?k=airport_rail`, `/assistant`, `/learn/bunsik`
  and `/`; the short link answers 302 to production's `/demo`; `/api/health?deep=1` ok with all seven checks.
  **Not checked on this revision:** a burger order by a person's voice (the order path is the image of 08:29's code;
  the owner's three orders of 17:00 to 17:16 ran on `kibo-00084-qix`), `qa:ui` as a whole, the agent eval.
- **The owner's phone orders on `kibo-00084-qix`, 17:00 to 17:16 (words not recorded; read from the session
  documents and the request log):** burger in Korean, quiet, paid at 16,600 won, two large spicy chicken sets as one
  line, take out; the owner had asked for one to eat here and one to go, which a kiosk order cannot hold (one dine
  option per order; the kiosk vendors' documents read that evening describe one choice per order on guest kiosks too;
  the owner, 12-02: leave it, order twice). Burger
  in English with a television on, paid at 7,900 won, no line from the television. The metro ticket machine in
  Korean, paid at 1,200 yen; the child line stood at 4 before it was 2. A staff call with `unknown_info` went out
  seconds into two of the three sessions; what was said is not known. One `updateCart` was refused as BAD_REQUEST
  and sent again 8 s later. None of this was changed.
- **Deck:** v6 (`~/Downloads/kibo-finale/KIBO-team-malo-finale-deck.pdf`): page 07 shows the three kiosks behind
  D1's cards, captured from this revision; v5 is in `old/` there.
- **Step back:** `gcloud run services update-traffic kibo --to-revisions kibo-00084-qix=100 --project kibo-2026
  --region asia-northeast3` (the old first screen), then `kibo-00077-dac`, `kibo-00069-jev`, `kibo-00067-mat`,
  `kibo-00041-gow`. The service template carries production's variables.
- **At 0%:** `kibo-00087-hij` (tag `cards3`, the test address of this image, minimum 1 instance: remove the tag
  after the finale), `kibo-00083-yan` (tag `transfer`).

## Production state (12-02 08:29 KST)

- **Serving 100%: `kibo-00084-qix` (tag `vfirst`)** = `feat/jp-transfer-ticket` at `a9d6603` (image
  `kibo@sha256:1987e93e…`) with production's variables and `GEMINI_TEXT_BACKEND=vertex-first`. Against
  `kibo-00077-dac` (below), diffed before traffic moved: the image and that variable. The image adds two things:
  `/demo?k=jp_transfer` shows four place cards, not five under a three-place heading (I-568), and the text agent's
  new backend order, Vertex AI first and the API key once per call on 429, 5xx or network errors (the owner, 12-02:
  "예비 경로를 그럼 API로 만들어 주면 되는 거 아니야??", after hearing that pinning `vertex` leaves no fall-over).
  The owner's words for the move: "올려" for the build, then the Vertex direction with the key behind it; the D1 fix
  reached this session through kibo-0b ("지금 고쳐서 같이 올려 줘"). The relay is unchanged
  (`kibo-voice-00017-tew`): its bundle holds neither changed file.
- **Before the move, on the same image with its own tag as origin (`kibo-00083-yan`, tag `transfer`,
  `vertex-first`):** unit 1,755 passed, tsc and lint clean, E2E 96 passed (0 failed, 27 skipped) on `a9d6603`;
  `rehearse-open` alone 3 of 3 paid by voice at the first yes (connecting tickets ko, burger ko, burger en; 1.9 to
  2.1 s), the confirm check answered on Vertex in about 1.0 s each (logs); `/demo` four cards with the KIBO Learn
  card, `/demo?k=jp_transfer` four place cards. The fall-over itself is covered by unit tests only: the errors that
  can be forced on the real Vertex (a wrong project 403, a wrong location 404) are ones that by design do not fall
  over, as on the key. `qa:ui` was not run again (191 passed on `17477c7`; since then one D1 QA case was added and
  passes, and no other screen changed). The agent eval was not run again (the backend order changes no prompt, and
  every eval of the night before ran on Vertex).
- **Checked on the public address after the move (08:29 to 08:37):** `/api/health` reports `kibo-00084-qix`; deep
  health all ok (the key's probe answers again); `/`, `/demo`, `/demo?k=jp_transfer`, `/demo?k=bunsik`,
  `/assistant`, `/learn/bunsik`, `/kiosk`, `/kiosk?k=jp_transfer` 200; the short address redirects; `/api/trace` 404
  on POST; `rehearse-open` alone 3 of 3 paid by voice at the first yes (1.8 to 2.2 s); `npm run rehearse` 8 of 8;
  three typed burger orders 12.0, 5.5 and 22.9 s, the cart filled after 8.1, 1.9 and 22.8 s (one slow first call on
  Vertex, under the 40 s deadline, so no fall-over; no fall-over line in the logs). Typed orders are still uneven
  on either backend this morning; voice is not. Not checked: a person's voice on a phone.
- **The uptime alert is slow Gemini text, not an outage (read 12-02 08:55, I-570):** the owner's inbox holds 12
  "Uptime check failed" threads from 12-01 18:31 to 12-02 08:28. The deep check failed on every serving revision
  since 12-01 afternoon (worst 06:00 to 06:59 KST, 63 of 72 requests; on `kibo-00084-qix` 6 of 41 in its first half
  hour), each time because the one-token `textGenerate` or `keyGenerate` probe passed its 5 s limit, on Vertex AI
  and on the key alike. By hand at 08:55: ok 3 of 3. Nothing was changed (the owner, 12-02). At the table: a failing
  mail of this kind does not mean the demo is down; open `/api/health?deep=1` and read which check failed. If
  `store`, `liveToken` or both `keyGenerate` and `liveRelay` fail, that is a real fault.
- **Mail and deck, read 12-02 about 08:50:** the organiser's mails of 12-01 (22:05 "Two things before Singapore",
  22:38 travel checklist, 21:07 the check-in QR): everything in the agenda is due by Wednesday 12-02 on the
  submission page; each travelling member needs their own check-in QR, saved on the phone with a screenshot; the
  owner's QR mail names the team as "Solo" (to ask the organiser or check the second member's mail); a Sentosa
  entry QR is attached for those who travel to the hotel on their own; no shuttle timetable yet. The agenda document
  is unchanged from the 11-27 copy, and the template it links today has the same 14 slot titles as the deck. Not
  read: the spam folder (it did not load) and the submission page (the agent's browser is not signed in there).
  The deck for submission is v5 (pages 08 and 09 say "Vertex AI: text agent, relay, KIBO Learn"; nothing else
  changed), `~/Downloads/kibo-finale/KIBO-team-malo-finale-deck.pdf`; the video stays (its caption at 02:36 still
  says "with Vertex AI as backup": say at the table that the order was turned round this week). The billing budget
  mailed "100% of budget expected to be reached" for December (₩100,000; it only sends mail, see Spend watch).
- **Step back:** `gcloud run services update-traffic kibo --to-revisions kibo-00077-dac=100 --project kibo-2026
  --region asia-northeast3` (the build of 07:32, key first), then `kibo-00069-jev`, `kibo-00067-mat`,
  `kibo-00041-gow`. The service template carries production's variables with `vertex-first`.
- **At 0%:** `kibo-00083-yan` (tag `transfer`, the same image, its own address as origin: the address for trying
  things without touching production). The two candidates of 08:10 (`kibo-00081-qup`, `kibo-00082-fem`) lost their
  tags; `kibo-00080-piq` lost the `transfer` tag to `kibo-00083-yan`.
- **Where a typed turn's time goes (deployed, from the tool lines in the logs):** on the key (`kibo-00077-dac`,
  08:05) the cart filled 18.7, 13.8 and 3.7 s after the request began and the reply followed at once (one call, the
  server's sentence); on Vertex (`kibo-00083-yan`, 08:26) the cart filled after 9.0, 2.9 and 4.9 s, but the reply
  came at 14.0, 21.7 and 13.3 s, because Vertex goes on to ask the dine question and write its own sentence (the
  12 s reply budget ended two of them; one later call hung to its 15 s deadline). So Vertex fills the cart sooner
  and answers no sooner on this order.

## Production state (12-02 07:32 KST)

- **Served 100% from 07:32 to 08:29: `kibo-00077-dac` (tag `cand`)**, on the owner's word ("올려", 12-02) = the image measured overnight
  on the `transfer` tag (`kibo@sha256:216eda92…`, `feat/jp-transfer-ticket` `cd0d163`, not rebuilt) with production's
  variables. It adds to `kibo-00069-jev`: the connecting-ticket machine `jp_transfer` (direct link
  `/demo?k=jp_transfer` only), the burger and the ticket machines answering more from their data (I-551, I-558,
  I-567), the output limit (I-472), the reply after a booked route (I-562), the recommendation order (I-563), the
  review's sign tile (I-566). Diffed against `kibo-00069-jev` before traffic moved: the image and `VOICE_RELAY_URL`
  (`wss://transfer---kibo-voice-407514467119.asia-northeast3.run.app/ws` = `kibo-voice-00017-tew`, built from the same
  commit; the relay's `final` tag still points at `kibo-voice-00014-p9h`).
- **Checked on the public address after the move (07:33 to 07:38):** `/api/health` reports `kibo-00077-dac`; `/`,
  `/demo`, `/demo?k=jp_transfer`, `/demo?k=bunsik`, `/assistant`, `/learn/bunsik`, `/kiosk` 200; the short address
  redirects to it; `/api/trace` 404 on POST. `rehearse-open` alone, paid by voice with the right cart, 3 of 3
  (connecting tickets ko 2,440 yen, burger ko, burger en; 1.5 to 1.7 s from the last word to the card prompt; the
  Korean burger's first yes was heard as "내일 결제해 주세요." and refused, the second went through, I-565);
  `npm run rehearse` 8 of 8. Deep health is not ok: `textGenerate` and `keyGenerate` time out at 5 s (the API key's
  generation is slow, below). Not checked: a person's voice on a phone.
- **Step back:** `gcloud run services update-traffic kibo --to-revisions kibo-00069-jev=100 --project kibo-2026
  --region asia-northeast3` (its relay is the `final` tag, untouched), then `kibo-00067-mat`, then `kibo-00041-gow`.
- **Text model latency this morning (12-02).** Cloud Monitoring, GenerateContent on the API key, p50/p95 per half
  hour (kibo-0b): 7.9/30.8 s to 06:19 KST, 14.8/61.7 s to 06:49, 5.0/16.1 s to 07:19 (11-30: about 2/4 s); the key's
  request count stayed flat and there were no 429. Whole typed turns of the real agent (`runChat`, full instructions
  and tools, `gemini-3.8-flash`, thinking low), the two backends interleaved, 5 turns each, median: at 07:41 the
  burger hero order 17.5 s on the key and 10.0 s on Vertex AI, the Narita route request 16.8 s and 4.0 s; at 08:07
  21.2 and 9.0 s, 14.3 and 4.2 s. One model call: about 11 to 15 s on the key, 2 to 3 s on Vertex. The key answers
  the burger order in one call and the server writes the reply; Vertex takes three calls (two adds, the dine
  question, its own sentence) and is still faster. Three typed orders on the deployed revisions at 08:05, too few
  to rank: 13.7 to 22.1 s on Vertex (`kibo-00080-piq`, just deployed), 10.2 to 19.1 s on production. The spoken-yes
  check (`gemini-3.5-flash-lite`): 0.5 s on the key, 0.8 s on Vertex (kibo-0b, 2 calls each). **Voice does not use
  this backend:** orders by voice took 1.5 to 2.2 s from the last word to the card prompt all morning. Both paths
  stall at times: the two 40 s no-answer cases at 01:35 (above) were on Vertex.
- **Prepared at 0% from `d89d298` (the D1 fix I-568, image `kibo@sha256:135a7061…`), before the owner asked for the key as the safety net (neither served; see the section above):**
  `kibo-00081-qup` (tag `fixvertex`, `GEMINI_TEXT_BACKEND=vertex`; against `kibo-00077-dac`: the image and that
  variable) and `kibo-00082-fem` (tag `fixauto`; the image only). With `vertex` pinned there is no fall-over (only
  `auto` falls from the key to Vertex), the spoken-yes check moves to Vertex too, and typed orders bill to the
  project, not the prepaid key. The same image with its own tag as origin, `kibo-00080-piq` (tag `transfer`,
  `vertex`): `/demo` four cards with the KIBO Learn card, `/demo?k=jp_transfer` and `/demo?k=bunsik` four place
  cards and "Pick a place…"; `rehearse-open` alone 3 of 3 paid by voice at the first yes (so the confirm check
  answered on Vertex), 1.9 to 2.2 s. The relay stays `kibo-voice-00017-tew`: since `cd0d163` only
  `src/components/demo/DemoIntro.tsx` changed among the files an image is built from. The service template ends on
  `kibo-00082-fem`'s values (production's, `auto`).

## Production state (12-01 22:18 KST)

- **Served 100% until 12-02 07:32: `kibo-00069-jev` (tag `learncard`)** = `kibo-00067-mat`'s configuration with a new image from
  `feat/field-open` `4fd9914`: D1 shows a fourth card, KIBO Learn, that opens the recorded bunsik run `/learn/bunsik`
  (I-556, I-557), on the owner's word ("리뷰해 주고, 그다음에 업데이트를 해 보자", 12-01). Deployed with
  `gcloud run deploy kibo --source . --no-traffic --tag learncard` and no env flags, so the service template's
  variables stayed; diffed against `kibo-00067-mat` before traffic moved: image only (service account, scaling 1 to
  3, concurrency 80, timeout 900, 1 CPU, 1 GiB, every variable and the secret equal). Not `scripts/deploy.sh`: its
  `--set-env-vars` list has no `VOICE_INPUT`, `VOICE_BARGE_IN` or `VOICE_DAILY_PER_ADDRESS`, and it moves traffic at
  once. Checked on the public address after the move: `/api/health` reports `kibo-00069-jev`; D1 at 1366×768 and
  1440×900 shows the four cards whole, the card opens `/learn/bunsik` and Back returns; `/demo?k=bunsik` keeps four
  places and the old heading; `/kiosk` (malo, jp_metro), `/assistant`, `/learn/bunsik` 200; the short address
  redirects. No order was placed on it. One step back: `--to-revisions kibo-00067-mat=100`.
- **At 0%: `kibo-00075-hec` (tag `transfer`, 12-02 02:03 KST; `kibo-00071-tuw` to `kibo-00074-xef` held the tag
  before it during the night)** = `feat/jp-transfer-ticket` at `cd0d163` (the serving build's `4fd9914` by merge,
  plus the connecting-ticket machine `jp_transfer`, shown only by the direct link `/demo?k=jp_transfer`; 220 stations
  with real district names; the ticket machines and the burger answer more questions from their data, I-551, I-558,
  I-567; the text agent's output limit 2,048, I-472; the server's own reply after a booked route, I-562;
  recommendations start with places that need no transfer, I-563; the review's sign tile, I-566). Address:
  `https://transfer---kibo-407514467119.asia-northeast3.run.app`. Diffed against `kibo-00069-jev`: the image,
  `PUBLIC_ORIGIN` (the tag's address, so a scanned QR stays on the tag) and no `SHORT_APP_URL`; everything else
  equal. **The service template now carries those two values:** a production revision passes
  `--update-env-vars PUBLIC_ORIGIN=https://kibo-407514467119.asia-northeast3.run.app,SHORT_APP_URL=kibo-2026.web.app`
  and is diffed before traffic moves. Its relay is still the `final` tag's (`kibo-voice`, built before this branch):
  rebuild the relay from the same commit before this build takes traffic, or voice that falls over to Vertex gets
  the old instructions and no `planRailTrip`. Checked on `kibo-00075-hec`: `/api/health` reports the revision;
  `/demo`, `/demo?k=jp_transfer`, `/kiosk` (burger, `jp_metro`, `jp_transfer`), `/assistant`, `/learn/bunsik` 200.
  The saved KIBO Learn recipe replayed against `kibo-00071-tuw` with 0 model calls and the artifact's three fares.
  On `cd0d163`: unit 1,750 passed, E2E 96 passed; `qa:ui` 191 passed on `17477c7` (the two commits after it change
  one instruction sentence). Full eval alone: 97 of 98 on `85e7872` (the best on record; 96 of 98 on 10-18) and 96
  of 98 on `cd0d163`, where both failures were the model not answering in 40 s (`UPSTREAM`; both passed 3 of 3
  alone right after). **That stall is the table's risk too:** Gemini's text model went silent for about 80 s at
  01:35 KST, as it did the evening before.
- **Voice on the tag (12-01 night, `rehearse-open`, synthetic voice, nobody else talking; I-565):** burger, both
  sets right 10 of 10 (4 Korean, 6 English) and connecting tickets (Korean only) right cart and review 10 of 10;
  `npm run rehearse` 8 of 8; about 2 s from the last word to the card prompt. The first spoken yes was refused 2 times
  in 20 (once a stale turn on a loaded laptop, once "네" transcribed as "내일"); the second yes went through. The
  burger on production the same night: 3 of 3. The new burger sentences are in the voice instructions too but were
  measured as questions only on the text model. **Before this build takes traffic it still needs a person's voice
  on a phone, the relay rebuild and the owner's word.** The burger rules (`56f8ce1`, `85e7872`, `cd0d163`) and the
  output limit (`3bcc373`) do not depend on the connecting-ticket machine and can go out without it.
- **Candidate for production (12-02 07:26 KST; it took traffic at 07:32, see the section above):**
  `kibo-00077-dac` (tag `cand`) = `kibo-00075-hec`'s image (`kibo@sha256:216eda92…`, `cd0d163`, not rebuilt) with
  production's variables. Diffed against `kibo-00069-jev`: the image and `VOICE_RELAY_URL` only
  (`wss://transfer---kibo-voice-407514467119.asia-northeast3.run.app/ws`). That relay is `kibo-voice-00017-tew` (tag
  `transfer`, 0%), built from `cd0d163` with the build step of `scripts/deploy-voice.sh` alone and deployed with
  `--image … --no-traffic --tag transfer` and no env flags; diffed against `kibo-voice-00014-p9h`: the image only.
  The relay's `final` tag was not moved (`kibo-00069-jev` reads it live), so a step back to `kibo-00069-jev` gets its
  own relay. **Relay path proved** on `kibo-00076-nov` (same image, `GEMINI_LIVE_BACKEND=vertex`, its own tag as
  `PUBLIC_ORIGIN`; the tag `relaycheck` was removed after): `rehearse-open` alone 3 of 3 paid by voice with the right
  cart (connecting tickets ko 2,440 yen; burger ko; burger en), 1.6 to 1.8 s from the last word to the card prompt,
  and the relay's request log shows the three `/ws` sessions on `kibo-voice-00017-tew`, none on the other two
  revisions. `cand` answers `/api/health` with its revision and 200 on `/demo`, `/demo?k=jp_transfer`, `/assistant`,
  `/learn/bunsik`; its QR leads to the public address, so orders cannot be rehearsed on it before it serves.
  **To promote (owner's word only):** `gcloud run services update-traffic kibo --to-revisions kibo-00077-dac=100
  --project kibo-2026 --region asia-northeast3`; one step back: `--to-revisions kibo-00069-jev=100`. The service
  template now carries production's `PUBLIC_ORIGIN` and `SHORT_APP_URL` again, and the new relay's address: a later
  `--tag` deploy for a test address must set its own `PUBLIC_ORIGIN` and remove `SHORT_APP_URL` as before. Still
  missing: a person's voice on a phone. Peer note (kibo-0b, Cloud Monitoring): GenerateContent on the API key was slow
  this morning (p50 14.8 s, p95 61.7 s in the half hour to 06:49 KST; 5.0 and 16.1 s at 07:19); the three orders
  above ran 07:27 to 07:30.
- **Deep health fails on both revisions (not from this change):** `textGenerate` and `keyGenerate` time out at 5 s
  (`src/lib/health.ts`), on `kibo-00067-mat` too; Cloud Logging counts per hour (UTC) rose from 1 to 3 (02 to 08) to
  13 to 18 (11 to 12). Store, model lookups, live token and relay answer. Cause read from Cloud Monitoring
  (`serviceruntime.googleapis.com/api/request_latencies`, generativelanguage, per hour): GenerateContent on the key
  slowed all day, median 1.65 to 2.2 s on 11-30, 3.18 s at 09 UTC, 4.07 s at 12, 5.54 s at 13 (p95 about 4 s on
  11-30, 23.97 s at 12, 26.0 s at 13), while the key's request count stayed flat (about 180 an hour, nearly all the
  uptime check's own calls, all 2xx, no 429) and GetModel (0.05 s) and CreateToken (0.25 s) did not move: slower
  answers upstream, not our load. Not a neighbouring session: the `jp-transfer-ticket` agent eval (22:13 KST,
  `GEMINI_TEXT_BACKEND=vertex`) went to Vertex AI (602 calls in 13 UTC), a different path, and began hours after the
  slowdown; it does share the project's Vertex quota with the voice relay. Not measured: whether it is the model or
  the probe's default thinking (the probe sets no thinking level; the agent uses `low`), and what a typed order or a
  spoken-yes check takes now.

## Production state (12-01 14:52 KST)

- **Serving 100%: `kibo-00067-mat` (tag `cap120`)** = `kibo-00065-sap` (below) plus `VOICE_DAILY_PER_ADDRESS=120`, on
  the owner's word ("120으로 올려줘", 12-01; I-442). Diffed against `kibo-00065-sap` before traffic moved: that
  variable only. The relay got the same variable (`kibo-voice-00014-p9h`, same image as `kibo-voice-00013-leh`); the
  relay's `final` tag, which `VOICE_RELAY_URL` names, now points at it. Checked on the public address after the move:
  deep health all ok; `/demo`, `/kiosk` (three kiosks), `/assistant`, `/learn` 200; the Firebase short address lands on
  it; `/api/trace` 404 on POST; `npm run rehearse` 8 of 8 (ko, en). The cap itself is covered by the unit test, not by
  a production run. One step back: `--to-revisions kibo-00065-sap=100` (24 a day again; its relay tag is the new
  revision, which only differs by the cap).

## Production state before the cap (12-01 12:56 KST)

- **Served 100% until 14:52: `kibo-00065-sap` (tag `finale`)**, the finale build: `feat/field-open` at `53e2202` (image
  `kibo@sha256:1dcf47ed…`), promoted on the owner's word ("운영으로 올려줘", 12-01). Its configuration differs from
  `kibo-00041-gow` in four things only (diffed before traffic moved): the image, `VOICE_INPUT=open`,
  `VOICE_BARGE_IN=on`, and `VOICE_RELAY_URL` = the relay's `final` tag
  (`wss://final---kibo-voice-407514467119.asia-northeast3.run.app/ws`, revision `kibo-voice-00013-leh`, built from the
  same commit with `VOICE_INPUT=open`, one warm instance). No `VOICE_TRACE` (`/api/trace` answers 404). Minimum 1
  instance. `VOICE_DAILY_PER_ADDRESS` is not set (24 a day per address; the finale value is the owner's, I-442).
- **Checked on the public address after the move:** deep health all ok; `/demo`, `/kiosk` (burger, `airport_rail`,
  `jp_metro`), `/assistant`, `/learn` 200; the Firebase short address lands on it; `npm run rehearse` 2 of 2 (ko, en);
  `rehearse-open` alone 1 of 1, paid by voice. Before the move, on the same image at 0%: rehearse 8 of 8, 2 of 2
  through the Vertex relay, `rehearse-open` alone and chat 1 of 1 each; unit 1,719 passed; `npm run qa:ui` 186 passed.
  Not checked: a real phone in a loud room (the owner's test).
- **Rollback:** `gcloud run services update-traffic kibo --to-revisions kibo-00041-gow=100 --project kibo-2026
  --region asia-northeast3` (the round-1 build, tag `patch`; it uses the old relay `kibo-voice-00011-q8t`, which still
  serves the relay service's own address).
- Other revisions at 0%: `kibo-00063-yik` (`final`, the test address of the same image), `kibo-00064-dec`
  (`finalrelay`, voice forced through the relay), `kibo-00062-col` (`barge`, logs what the phone hears: never
  production), `hold`, `holdmic`, `open`.

## Production state before the finale build (11-27 01:40 KST)

- **Serving 100%: `kibo-00041-gow` (tag `patch`)**, the open microphone as submitted, with the original confirm
  rule (a spoken confirmation on a fresh utterance confirms; the customer only puts the card in).
- **What happened on 11-27:** at 01:25 traffic moved to `kibo-00045-xuw` (= 00041's image and settings plus
  `CONFIRM_TAP_ONLY=1`) on the owner's choice after I-455; at 01:40 the owner reversed it ("let 'yes, please pay'
  work by voice; the person only puts the card in; that is the point") and traffic moved back. Both moves were
  checked on the public address with one typed order and the deep health check. `kibo-00045-xuw` stays as a
  revision at 0% with no tag (no idle instance).
- **Trap for the next change:** the service's latest template is not production's (it was the hold candidate's:
  another image, another `PUBLIC_ORIGIN`, no minimum instance). A new production revision needs `--image <the
  serving revision's image>`, `--min-instances 1` and the serving revision's `PUBLIC_ORIGIN` and `SHORT_APP_URL`,
  `--no-traffic --tag <name>`, then a diff of its configuration against the serving revision before traffic moves.
- `kibo-00044-hid` (tag `hold`): the hold-to-talk candidate, 0%, no minimum.

## Spend watch (owner 11-26: "there is no budget; it could get blocked; watch it")

- **What was read 11-26 22:50 (consoles, no saved file):** billing account "My Billing Account", Nov 1 to 26: ₩82.7K
  after savings (Cloud Run ₩46,181, Gemini API ₩31,289, Artifact Registry ₩3,486, Vertex AI ₩1,614); forecast ₩146K
  for November; the budget "KIBO monthly 50k KRW" (₩100,000) only sends mail. AI Studio: Tier 2, no monthly spend cap
  set, "GCP credit ₩0".
- **Prepaid Gemini credit, read 11-27 00:40 KST (Cloud console, Billing, Payment overview; no saved file):**
  ₩177,188 left ("Prepaid - AI Studio"; last top-up ₩150,000 on 10-18), **automatic top-up off**. Gemini API use is
  paid from this credit, so at ₩0 the key answers 402 until someone tops up by hand. The same page shows ₩41,685
  owed on the post-paid side (Cloud Run and the rest), billed to the card. The page lags, like the spend page.
- **Cap for the 11-26 listening experiment: ₩100,000 on the ledger** (owner 11-27 about 03:30: "set the limit to
  ₩100,000 and keep going"; before that ₩50,000, set 00:55). The ledger stood at about ₩45,600 when it was raised
  (first cut 18,249; Live flow sessions and word-layer scoring since). Shares of the rest: the bench's 20-run
  confirmation and ablations ₩30,000, the phone candidate's own Live checks ₩6,000, the ticket machine ₩2,000,
  the remainder unassigned. The owner is told when the ledger reaches the cap (panes report at ₩90,000); nothing
  is spent past it without a new number. Scoring on text is cheap but not free: about ₩900 to ₩1,200 for one
  candidate over the 960 word trials; a multi-turn Live session costs about ₩145 to ₩162.
- **Cap raised to ₩150,000 on the ledger** (owner 11-27 about 09:20 KST: "raise it to ₩150,000, and make KIBO
  understand me when I talk while it is speaking"). The ledger stood at ₩94,818, so ₩55,182 was left. Prepaid
  credit read at the same time: ₩107,761, automatic top-up still off; with the whole cap spent about ₩52,500
  remains for production and the finale (about 400 orders at about ₩130). The owner is told at ₩150,000 (panes
  report at ₩140,000). The owner's own phone orders on the test addresses count in the ledger
  (`owner-phone-test` in `logs/spend-other.json`).
- **Cap raised to ₩170,000 on the ledger** (owner 11-29, added ₩20,000 to the ₩150,000 cap). The Japanese rail noise test runs under this ledger with a separate batch limit within the ₩20,000 increment.
- **Why it matters:** experiments use production's API key. Used-up credit answers 402 and a reached cap 429; then
  production voice falls back to the relay (above). An experiment must never be what empties the finale's budget.
- **Rules:** (1) no Gemini Live session for an experiment without a number from the owner; text-only scoring first.
  (2) One ledger for every stream: `spikes/speaker-gate/bench/logs/spend.json` (Live sessions with usage tokens,
  transcriber and text calls, and the sessions other branches report), totals in tokens and an estimate in won with
  the assumed rate marked unverified. (3) The bench stops at the first 402 or 429 and refuses to run without `--cap-won` or past it.
  (4) At every checkpoint read production `/api/health?deep=1` (11-27 00:10 KST: all seven checks ok) and, because
  the spend page lags by hours, read aistudio.google.com/spend only to confirm the ledger.
- **Idle cost, read 11-27 00:10:** production `kibo-00041-gow` keeps one instance (min 1); the candidate
  `kibo-00044-hid` (tag `hold`) has no minimum, so it costs nothing while nobody opens it. Cloud Run is the largest
  line of the bill; the minimum instance is what keeps the first request fast and was not changed.

## Finale (top 50 announced 11/07; Singapore 12/04)
- Mentorship weeks (11/10–12/01): apply first-round feedback.
- Live demo: the touch vs voice comparison on stage, with an offline backup video and a hotspot; do not rely on venue Wi-Fi.
- Consider extending KIBO Learn to native kiosk apps via OS accessibility APIs.
- Check entry requirements for Singapore after the result.

## Gemini quotas (read 10-13 from the Service Usage API for project `kibo-2026`, "paid tier" buckets)
| Model | Requests | Input tokens |
|---|---|---|
| `gemini-3.8-flash` (text agent) | 1,000 per minute; 10,000 per day | 2,000,000 per minute |
| `gemini-3.8-live` (voice) | no per-minute request cap listed (-1) | 150,000 per minute |
One text order is about 2–3 `generateContent` rounds of about 9k input tokens each (manual check 10-13, no saved log), so the app's own caps (3,000 chat messages per day, 200 voice sessions per day) stay under these limits. Re-read the limits before judging starts; the higher tier buckets apply only if the project is upgraded.

**Spend caps and the shared billing account (read 10-18, I-403).** The Gemini API key's billing account also pays for four other projects, and its tier's monthly spend cap and prepaid credits are account-wide (Tier 1: $250 a month; Tier 2 after $100 paid and 3 days: $2,000; https://ai.google.dev/gemini-api/docs/rate-limits). Credits used up answer 402; a reached cap or daily quota answers 429 until it resets. Both now send voice to the Vertex relay and text to Vertex (post-paid, slower). The deep health check alone makes about 1,770 `generateContent` calls a day (about 18% of Flash's 10,000 a day). Before judging the owner checks by hand: the AI Studio credit balance and auto-reload (aistudio.google.com/billing), the tier (aistudio.google.com/projects) and October's spend against its cap (aistudio.google.com/spend). If the key fails anyway: `gcloud run services update kibo --update-env-vars GEMINI_LIVE_BACKEND=vertex,GEMINI_TEXT_BACKEND=vertex --region asia-northeast3 --project kibo-2026` (`--update-env-vars`, never `--set-env-vars`, which drops the other variables).
