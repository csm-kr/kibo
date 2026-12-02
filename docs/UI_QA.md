# UI QA

Judges meet KIBO through its screens: the video, `/demo` and the deck screenshots. There is also a Best UI/UX special award (`docs/plan/STRATEGY.md`). So a screen is done only after a QA pass, and every pass looks from several angles, because one angle misses what another catches.

**When:** after every UI change or polish, and as the `qa` step that ends every harness phase (`scripts/execute.py` enforces it).

**Sources of truth:** look, colors and components in `docs/UI_GUIDE.md`; flows, exceptions, screen map (screen ids K1–K8, KX, P1–P7, PX, D1–D3) and Nielsen rules in `docs/UX.md`; journeys in `docs/USER_JOURNEY.md`; rules from repeated issues in `docs/RULE.md`. Findings go to `docs/ISSUE.md`. The reference prototype is `design/prototype/Main.dc.html`; `Main.dc.before-polish.html` is the state before the 10-12 polish pass, for comparison.

## Viewports
Measure in CSS px at these sizes. Phone numbers apply as written; kiosk numbers apply to the 1080×1920 kiosk canvas (UI_GUIDE "Canvas").

| Screen | Viewports |
|---|---|
| Phone `/assistant` | 390×844 (main), 360×800 (small Android), 430×932 (large), 320 wide (reflow) |
| Kiosk `/kiosk` | 1080×1920 portrait, and the scaled size used in `/demo` |
| `/demo` | 1440×900 (judge laptop), 1280×720, 1920×1080 |

## The QA pass
1. **Scope.** List the screens the change touched by screen-map id, plus every state they can show (empty, loading, long name, 20 cart lines, sold out, error, AI highlight).
2. **Automated checks.** Run them first; a red command stops the pass.
   ```bash
   npm run lint && npm run build && npm run test
   python3 design/prototype/e2e_check.py      # while the prototype is the reference
   npm run qa:ui                              # Playwright H checks, once it exists (see "Automating")
   ```
3. **Screenshots.** Capture each scoped screen and state at each viewport (`npm run qa:ui`; Aside by hand for interactive passes) into `phases/<phase>/qa/` (harness) or the session scratchpad (interactive). Look at the images, not only the code.
4. **Angles.** Go through each angle below on the screenshots and the code. Each finding names the screen id, the angle, the severity (P0/P1/P2, see "Visual heuristics") and the evidence (file:line, measured value, screenshot).
5. **Fix or log.** Fix what is in scope; log everything else in `docs/ISSUE.md` (a repeated class adds to `Seen`; the 3rd time adds a rule in `docs/RULE.md`). Re-run step 2 after fixes.
6. **Fresh eyes.** Where possible, a reviewer that did not write the change (a harness `qa` session or a separate agent) does steps 3–4 again from the screenshots and this file.

## Angles
| # | Angle | What to check | Where the rules are |
|---|---|---|---|
| A | Numbers | Sizes, spacing, type, contrast, targets match the tables below | "KIBO numbers", "Visual standard" |
| B | Visual heuristics | Hierarchy, alignment, grouping, consistency, density | "Visual heuristics" |
| C | Flows | Flow A, B, C and every exception row run end to end on the real screens | `docs/UX.md` |
| D | Journeys | Every "What must work" cell holds for J1–J3 | `docs/USER_JOURNEY.md` |
| E | Nielsen 10 | Each heuristic's KIBO rule holds on the scoped screens | `docs/UX.md` |
| F | Accessibility | Labels, roles, focus, `aria-live`, system font size, color not alone | `docs/UI_GUIDE.md`, "Visual standard" |
| G | Content | Names, prices and options only from menu data; no real brands; plain words; kiosk copy in Korean | `CLAUDE.md`, `docs/UX.md` Copy |
| H | First 20 seconds | A cold judge on `/demo` knows what to do and sees the kiosk move | J3 in `docs/USER_JOURNEY.md` |
| I | Rules | Nothing in `docs/RULE.md` is broken | `docs/RULE.md` |

## KIBO numbers (from UI_GUIDE and UX)
| Item | Rule |
|---|---|
| Touch targets | ≥ 56×56px; primary buttons full width on the phone |
| Phone text | body ≥ 20px; secondary lines ≥ 16px |
| Kiosk text | every text ≥ 40px on the 1080×1920 canvas |
| Totals, order numbers | Space Grotesk 700, ≥ 32px; order number 100–140px |
| Contrast | all text ≥ 4.5:1; never color alone |
| Colors | Kiosk: MALO palette. Phone: KIBO blue `#3446D4` for primary buttons, mic, selection, order number. Shared: cream, ink, warning |
| Radius | phone: tiles 18px, sheets 26px; kiosk canvas: tiles 32px, sheets 48px; pills full |
| Product tile (kiosk canvas) | photo 272px high and never blank, name 48px bold, price 56px in the kiosk colour, kcal 40px, badge top-left, soft card shadow (no outline) |
| Kiosk mark | the drawn speech-bubble mark (`BrandMark.tsx`); no capital letter on a coloured tile, nothing that recalls a real chain |
| Set sheet | step label with steps left, 3-column photo options, selected = 6px teal border + tint ring (kiosk canvas) |
| AI change | 6–8px teal ring (kiosk canvas) for 2 s on the kiosk tile and cart chip + "Added by AI: …" status; on a Korean kiosk also KIBO's English subtitle row for 6 s |
| Motion | state feedback only: 2 s highlight fade, 0.5 s card-insert slide, listening pulse |
| Phone screen | one task per screen; only the last two messages large; staff button always in the header; cart and total readable on the phone alone |
| Anti-patterns | no glass blur, gradient text, neon glow, "Powered by AI", emoji icons, same radius everywhere |

## Visual standard
General rules from public standards, researched 2026-10-12. **H** = hard gate (WCAG 2.2 A/AA, Korean kiosk rule, or UI_GUIDE): on a screen the phase changed, the `qa` step fixes it; if the fix is out of scope or needs a decision, it logs the issue and sets the step `blocked` with the issue id. **T** = KIBO target (AAA or guidance chosen for older users): a miss is logged in `docs/ISSUE.md`, nothing more. Where this table and `docs/UI_GUIDE.md` differ, UI_GUIDE wins until it is changed; the kiosk canvas and text size were aligned on 10-12 (I-004, I-011).

Unit conversions (own calculation): kiosk 1080×1920 on a 27" panel → 1 px ≈ 0.311 mm (32" → 0.369 mm); phone 390×844 → 1 CSS px ≈ 0.166 mm.

| Area | Rule | Level | Source |
|---|---|---|---|
| Contrast | Text ≥ 4.5:1 (no rounding up); large text (≥ 24px, or ≥ 18.5px bold) ≥ 3:1 | H | [WCAG 1.4.3](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) |
| Contrast | Body text ≥ 7:1 for older eyes | T | WCAG 1.4.6; [WAI older users](https://www.w3.org/WAI/older-users/developing/) |
| Contrast | Control edges, states, meaningful icons, focus rings ≥ 3:1 against neighbors | H | WCAG 1.4.11 |
| Contrast | Kiosk text and controls ≥ 4.5:1 (NIA allows 3:1 for text over 12 mm; KIBO keeps 4.5:1 everywhere); no red on green, no yellow on blue | H | [NIA kiosk UI guide](https://designdb.com/usr/upload/board/zboardphotogallery176/20250102020609692_8437.0.pdf) p.36 |
| Color | Never the only signal: selection also gets a border or shape and a label | H | WCAG 1.4.1; NIA p.38 |
| Kiosk text | Every character ≥ 12 mm tall ≈ **40px** on the 1080×1920 canvas (27"). Automated check: `font-size` ≥ 40px (a lower bound only); once per pass, measure the rendered Hangul glyph on a screenshot | H | NIA p.35; MSIT notice; UI_GUIDE |
| Phone text | Body ≥ 20px, secondary ≥ 16px, nothing under 16px (UI_GUIDE; KRDS body minimum 16, default 17; NN/g ≥ 16 for seniors) | H | UI_GUIDE; [KRDS](https://www.krds.go.kr/html/site/style/style_03.html); [NN/g seniors](https://www.nngroup.com/articles/usability-seniors-improvements/) |
| Type | ≤ 4 text sizes per screen, e.g. 16 / 20 / 24 / 32 (the order-number display does not count); no thin weights at small sizes; sans-serif | T | [NN/g visual design](https://www.nngroup.com/articles/principles-visual-design/) (2–3 sizes); HIG |
| Line height | Korean body 1.5; headings 1.2–1.3 | T | KRDS; WCAG 1.4.8 |
| Line length | ≤ 40 Korean characters, ≤ 80 Latin; no justified text | T | WCAG 1.4.8 |
| Text resize | 200% text size loses no content or function | H | WCAG 1.4.4 |
| Text spacing | With line height 1.5×, paragraph 2×, letter 0.12×, word 0.16× injected, nothing is clipped or overlaps | H | [WCAG 1.4.12](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html) |
| Reflow | No two-direction scrolling at 320 CSS px wide | H | [WCAG 1.4.10](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) |
| Phone targets | Every target ≥ 56×56px (UI_GUIDE; WCAG AA is 24, AAA 44, Android 48) | H | UI_GUIDE; [WCAG 2.5.8](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) |
| Phone targets | Primary and frequent actions ≥ 60px tall; mic and "Yes, pay now" ≥ 88px (≈ 14.6 mm, above the 14 mm that older users hit > 97% of the time) | T | [Leitão & Silva, ages 65–95](https://mural.maynoothuniversity.ie/6045/1/PS-Target-Spacing.pdf) |
| Kiosk targets | Shortest side ≥ 12 mm and area ≥ 150 mm² (≈ 40px at 27") | H | NIA p.35 |
| Kiosk targets | Primary actions ≥ 64px; frequent actions low on the screen | T | NIA pp.35, 43–44 |
| Target gaps | ≥ 8px between targets (kiosk: ≥ 2.5 mm ≈ 8px) | H | NIA p.35; [web.dev](https://web.dev/articles/accessible-tap-targets) |
| Spacing | Every margin, padding and gap is on the 4/8 scale: 4, 8, 12, 16, 24, 32, 48, 64 | T | [8-pt grid](https://spec.fm/specifics/8-pt-grid); Material |
| Layout | Phone side margin ≥ 16px; label-to-field 8px; between cards 16–24px | T | [KRDS layout](https://www.krds.go.kr/html/site/style/style_05.html) |
| Icons | 24px base (16/20/24/32/40), 1.5–2px stroke, always with a text label | T | [KRDS icons](https://www.krds.go.kr/html/site/style/style_06.html); NIA p.37 |
| Buttons | 1–2 prominent buttons per view; preferred option set apart by style, not size; every button has pressed, disabled and focus states | T | [HIG buttons](https://developer.apple.com/design/human-interface-guidelines/buttons) |
| Focus | Always visible; never fully hidden by sticky content; ≥ 2px solid outline with ≥ 3:1 change | H (2.4.7, 2.4.11) / T (2.4.13) | [WCAG 2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html), [2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html) |
| Motion | Most transitions 100–400ms, none over 500ms except UI_GUIDE's 2 s highlight fade; ease-out; `prefers-reduced-motion` turns movement into fades | T | [NN/g animation](https://www.nngroup.com/articles/animation-duration/) (100–500ms); WCAG 2.3.3 |
| Motion | Nothing moves on its own for > 5 s without pause; nothing flashes > 3 times per second. Exception: a status indicator that runs only while its state lasts (listening pulse, card-insert animation while waiting for the card) is status, not decoration; it stops when the state ends and is static with reduced motion | H | WCAG 2.2.2, 2.3.1; NIA p.40 |
| Time limits | Warn before expiry and allow extending with one action, ≥ 20 s to respond, at least 10 times. KIBO: 1 min warning with [Continue]; after payment the kiosk shows a visible 10 s countdown before returning to K1 | H | [WCAG 2.2.1](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html); NIA p.40 |
| Response | Busy state after 1 s; progress after 10 s | T | [NN/g response times](https://www.nngroup.com/articles/response-times-3-important-limits/) |

Not verified: the full KS X 9211 text (revised 2025-12-23) and whether the 2025 MSIT draft that relaxes text to 7.25 mm for screens ≤ 28 cm became final. Treat 12 mm as the rule.

## Visual heuristics
Ten-second checks on each screenshot, like Nielsen's ten but for the look. Sources: [NN/g visual design](https://www.nngroup.com/articles/principles-visual-design/), [Gestalt proximity](https://www.nngroup.com/articles/gestalt-proximity/), [Fitts's law](https://www.nngroup.com/articles/fitts-law/), NIA kiosk guide, Seoul Digital Foundation [kiosk guide](https://www.khan.co.kr/kh_storytelling/2022/kiosk_quiz/data/kiosk_guide.pdf).

| # | Heuristic | Check |
|---|---|---|
| V1 | One focal point | Squint: exactly one element wins; ≤ 4 text sizes; ≤ 2 prominent buttons |
| V2 | Proximity | Space inside a group is smaller than space between groups; a label sits closer to its own field than to the one above |
| V3 | Alignment | Every left edge lines up with a shared margin or column; spacing values come from the 4/8 scale |
| V4 | Consistency | The same component looks the same and sits in the same place on every screen (header, staff button, cart bar, primary button) |
| V5 | Legibility | Contrast passes; no thin weights at small sizes; no text over busy photos |
| V6 | Affordance and state | Buttons look pressable; pressed, selected, disabled and focus states exist; selection not by color alone |
| V7 | Fitts | Primary and frequent targets are large and near the last action; destructive actions are not next to primary ones |
| V8 | Restraint | One task per screen; no decoration competing with content; no promotion in the middle of a task (the dessert upsell is once per order) |
| V9 | Icon plus label | Standard shapes, always with text |
| V10 | Calm motion | Each animation has a purpose; nothing autoplays; reduced motion honored |
| V11 | Complete states | Empty, loading, error (what happened + what to do) and success all designed |
| V12 | Wayfinding | Step indicator with numbers and words, showing steps left ("Step 2 of 4 · set") |

Rate each finding: **P0** broken or unsafe, **P1** rule violation, **P2** polish. There is no standard pixel tolerance for build vs design; KIBO treats a difference of ≤ 2px as P2 and > 2px on a size, gap or alignment as P1.

## Automating (Playwright)
Automated UI checks run in headless Chromium with Playwright, the same tool as the E2E tests. Decided 10-12 (Claude, with decisions delegated by the user): harness `qa` steps run unattended for hours, and Playwright sets exact viewports, emulates `prefers-reduced-motion`, injects axe with `addScriptTag` and never touches a browser that holds personal logins. Aside (`aside repl`) stays available for interactive passes and for capturing video footage (`.claude/skills/motion-demo-video/references/aside-capture.md`); its 1.26 gaps are in `docs/ISSUE.md` I-016.

**Setup (once).** The first phase that builds a real screen gets a step before its `qa` step that adds:
- `e2e/ui-qa.spec.ts` (run by its own config `playwright.qa.config.ts`, so `npm run test:e2e` stays fast): for each route and state in a list, at each viewport, run the checks below, save screenshots, and write one JSON line per route and viewport `{ route, state, viewport, h: [failures], t: [misses], shots }` to the output folder.
- `"qa:ui": "playwright test -c playwright.qa.config.ts"`: the config starts the app with `STORE=memory` on its own port, writes screenshots and the JSON report to `phases/$PHASE/qa/` (or `qa-output/` outside the harness, git-ignored), and the run fails if any `h` list is not empty. `QA_ALL=1` also fails on `t`.
- States are reached through the real UI and the API (claim with the QR's `data-claim-url`, send commands with the tokens), never by mocking components.
- It opens only `http://localhost` URLs. axe-core comes from the `axe-core` npm package, not a CDN.

Until then the `qa` step checks the angles from code and the prototype and says so in its report.

**In place (10-13, 2-kiosk:5):** `playwright.qa.config.ts` (port 3200), checks in `e2e/qa/checks.ts`, kiosk states in `e2e/qa/kiosk.qa.spec.ts` (K1, K2, K3 with a sold-out tile and with an AI highlight, K4 variant / empty drink / ingredients, K5, K6, K7 card insert, K8 receipt and order number, KX staff banner and idle warning, plus one K1 screenshot at the 600×1067 `/demo` size; since 10-16 also the airport rail in 日本語: K1 with its three-button language row checked by box and with [Large text], K3, K4, the AI highlight, KX, K6 to K8). Output goes to `phases/<phase>/qa/` on a `feat-<phase>` branch, else `qa-output/`. The phone thresholds (`PHONE` profile, 320px reflow) are ready for `/assistant`.

**Phone (10-13, 3-assistant:3):** `e2e/qa/assistant.qa.spec.ts` checks P-start (P1 since 10-17, when the intro screen went, I-400), P2, P3 (empty, two lines, choice buttons, error), P4, P5, P6, P7 taken at 390×844, 360×800, 430×932 and 320×700 (each with the reflow check), and PX idle warning at 390×844. English only so far (I-065). Voice (4-voice): P1 mic hint and in-app browser, P2 mic connecting and in-app banner, P3 listening, voice fallback, noise hint, voice reconnecting and voice failed (fake Live socket, no network), and PX "Reconnecting…" after the session stream drops; D2 voice fallback in the demo spec.

**Demo (10-13, 3-assistant:4):** `e2e/qa/demo.qa.spec.ts` checks D1, D2 (empty, AI highlight, confirm card, payment) and D3 at 1440×900, 1280×720 and 1920×1080, plus no page scroll. Profile `DEMO` measures the intro and the phone column (`[data-demo-check]`); the scaled kiosk half is judged on the screenshots, its sizes are checked at full size by the kiosk spec. The root page `/` has its own spec since 5-ship:1: `e2e/qa/landing.qa.spec.ts` (profile `HOME`) at 1440×900, 1280×720, 390×844 and 320×700 with reflow, one check and screenshot per section (`data-landing-section`), because the target checks only measure what is on screen. Its pictures are real captures from `npm run shots:landing` (`scripts/landing-shots.ts`, in-memory store, no model calls) in `public/landing/`. Since 7-environments:5, D1 has place cards (three offered since 11-26: burger shop, airport rail, Japan metro; since 12-01 a fourth card, KIBO Learn, that opens `/learn/bunsik`, I-556; since 12-02 by the owner one row of three cards: burger shop, Japan rail connections and KIBO Learn, each with a tag, the airport rail and the Japan metro by their own links) (pictures `public/landing/place-*.webp`, also on the landing section "One phone, many kiosks", `places`), and the demo spec adds D1, D2 (empty, ticket added with highlight, confirm, payment) and D3 for `/demo?k=airport_rail` at the three judge sizes. Since 8-scenarios:2 the demo spec adds D2 with the scenario guide open (`D2-scenarios-list`) and a scenario half done (`D2-scenario-half`) at the three judge sizes; profile `DEMO_GUIDE` measures the guide column (`[data-scenario-guide]`), because `DEMO` scans only the first `[data-demo-check]`. Since 8-scenarios:3 it adds D2 with "What the AI did" open after scenario step 1 at 1440×900 (`D2-actions-open`) and collapsed at 1280×720 (`D2-actions-collapsed`); below 1440px the strip sits inside `[data-demo-check]` (from 1440px, since 9-polish:2, in the guide column, measured by `DEMO_GUIDE`), and the test answers `/api/chat` itself with recorded `actions` (`e2e/recordedActions.ts`, no model). Since 8-scenarios:4 it adds a finished scenario at the confirm card (`D2-scenario-finished`, three sizes, with [Yes, pay now] in view), the player's sending, stopped and failed states (`D2-play-*-guide`, `/api/chat` held or answered by the test), the airport rail guide half done with the strip and finished (`D2-rail-scenario-*`), and the learned pizza guide before the dine option and finished at the review (`D2-learned-scenario-*`). Since 7-environments:6 the kiosk spec walks the airport rail ticket machine (K1, K3, K4 passenger, K6, K7, K8 receipt and reference number) and MALO in English (K1 to K8).

**Metro ticket machine (11-26, rebuilt 11-27, `jp_metro`):** the kiosk spec adds K1 (also with [Large text]), K3 on each of the five fare bands at the top and scrolled to the last row (`K3-metro-fare-<lowest fare>`, `-end`) and the pass, K4 with the four ticket kinds, the AI highlight (all six tabs whole under the AI's two rows, no rail fade), three cart chips (the compound order, all three whole, no fade), KX staff and K6 to K8 in Japanese, its default (`K*-metro-*`); K3 and K4 with larger text (`-large`, and the AI highlight there: six two-line tabs whole under the AI's rows); the compound order's three chips in English and, with larger text, in English, Korean and Japanese (`K3-metro-three-chips-en`, `-en-large`, `-ko-large`, `-ja-large`: every chip whole, no fade, six tabs whole on the place's fare band, the buy label on one line) and K8's number screen with larger text in the three languages (`K8-metro-reference-number-*-large`: the receipt's list does not scroll); and K1, K3 on every fare band, K4 and K6 in English and in Korean (`-en`, `-ko`), one test per language its screen offers (R-033). The phone spec adds P3 (empty, the mixed cart of the compound order, place choices), P4, P5 and P6 in English at the four phone sizes, and in Korean and in English with larger text at 360×800 and 320×700 (`P*-metro-*`, `-ko-large`, `-en-large`; R-019), asserting yen and no won, that a name breaks only between words and that the number stays on one line (I-448); the demo spec adds D1 to D3 for `/demo?k=jp_metro` at the three judge sizes (`D*-metro-*`) and the summary pill at 1280×720 (`D2-metro-summary`: "4 tickets · ¥1,840", the noun once), and the layout spec's "one size and place" check runs for it at the four judge sizes (R-030). Read each screenshot for won (원, ₩, ウォン), food words (R-007), a cut sign or reading, a category tab under the rail's fade, and any real operator, line, pass or card name: the machine shows none.

**Polish (10-13, 9-polish:2):** the kiosk spec adds K3 with the [처음으로] question (`K3-start-over-ask`); P4 asserts the whole [Yes, pay now] and the total in view at all four phone sizes (`toBeInViewport({ ratio: 1 })`, I-134) and adds `P4-confirm-typing`; the `/demo` confirm states assert the whole button at the three judge sizes. Screenshots wait for on-screen images, and the focus check blurs its last control (I-138, I-121); since 9-polish:6 it also restores every container's scroll position (R-010). Since 11-hardening:5 the demo spec pays a finished scenario and captures the guide's paid line (`D3-scenario-paid-guide`), and the finished-guide states scroll their "Your turn" line into view first (I-160).

**Mic test (10-13, 9-polish:5):** `e2e/qa/mic-test.qa.spec.ts` checks `/mic-test` before and after the microphone and speaker tests at the four phone sizes with the reflow check, by the phone numbers; since 11-27 also the level-gap recording while it records (after the greeting clip) and after it, at 320, 360 and 390 wide, with the saved WAV's header and the marks' clip span checked. The page has no larger-text setting, so there is no larger-text state.

**Phone design preview (10-13, 12-phone-app:0):** `e2e/qa/design.qa.spec.ts` checks every frame of `/design/phone` (app bar, conversation, cart card, suggestions, dock states, dock with the text field, P4, P5, P6) at 390×844 and 360×800 with the reflow check, the app bar, the open text field and P4 in Korean at 360×800, and that the dock is ≤ 150px tall. Profile `root: "main"`, the phone numbers. Since 12-phone-app:1 the phone screens use these components; the phone path closes the text field opened on P1 before `P4-confirm` and reopens it for `P4-confirm-typing`, and screenshots wait for a rising phone sheet (I-163).

**Phone app home (10-13, 12-phone-app:2):** `e2e/qa/app.qa.spec.ts` checks `/app` (P0) at the four phone sizes with the reflow check, top and settings card separately: first visit in English (`P0-home`), then Korean with larger text and an open order to continue (`P0-home-continue-ko-large`, a real session claimed by the phone). Profile `root: "main"`, the phone numbers. Larger text scales rem spacing by 1.15, so that state shows off-scale spacing T misses by design (I-166).

**Pairing (10-13, 12-phone-app:3):** `app.qa.spec.ts` adds the wrong-code error (`P0-home-pair-error`). `e2e/qa/scan.qa.spec.ts` checks `/app/scan` at the four phone sizes with the reflow check: the camera hint (`P0-scan-hint`), scanning with the QA browser's fake camera (`P0-scan-scanning`), a QR from another site from a stand-in `BarcodeDetector` (`P0-scan-foreign`), and no camera from a refused `getUserMedia` (`P0-scan-unavailable`, `-foreign`). The kiosk spec adds the QR sheet with the pairing code (`KX-qr-sheet`); K1 shows the code line in `K1-attract`. `e2e/app-pair.spec.ts` (not QA) walks both paths end to end, the scanner with a generated QR video as Chromium's fake camera (`e2e/qrVideo.ts`).

**Paused screens (10-13, 12-phone-app:7):** `e2e/qa/stream-idle.qa.spec.ts` checks the "Paused · Tap to continue" layer (root `[data-stream-paused]`) over the phone's P3 at 390×844 and `/demo` D2 at 1440×900. The idle time is 3 s there, set through the E2E-only `window.__kiboStreamIdleMs`. `e2e/stream-idle.spec.ts` (not QA) checks that a phone resumes with the cart, that a paid phone never shows the layer, and since 12-phone-app:10 (I-172) that a visible `/kiosk` and `/demo` "Use my phone instead" never pause and still mirror a change after the idle time.

**Server busy (10-13 hotfix, I-033):** `e2e/qa/stream-retry.qa.spec.ts` answers the events route with the server's 429 in the browser and checks the busy line: the kiosk strip "잠시 후 다시 연결합니다…" on K1 at 1080×1920 (`KX-retrying`; a `div`, not a `p`, so K1 still fits with WCAG 1.4.12 paragraph spacing), `/demo` D2 before the session arrives at 1440×900 (`D2-retrying`) and the phone's pill above the dock with the order kept at 390×844 (`PX-retrying`: one real snapshot, then refusals). `e2e/stream-retry.spec.ts` (not QA) checks that `/demo`, `/kiosk` and `/assistant` reconnect by themselves once the route is let through.

**Laptop as the kiosk (10-13, 12-phone-app:4):** `e2e/qa/pairing.qa.spec.ts` checks KIBO's pairing panel (profile `PAIRING`, `[data-pairing-panel]`, text ≥ 18px, targets ≥ 56px) on `/kiosk` at 1440×900 and 1920×1080 (`kiosk-pairing-waiting`, `kiosk-pairing-connected`, claimed through the API) and `/demo` [Start] (the judge's own phone, the kiosk alone) at 1280×720 and 1440×900 (`demo-D2-own-phone-waiting`, `-connected`, `demo-D3-own-phone-done`, profile `DEMO` on the row under the kiosk) and on the learned pizza kiosk at 1280×720 (`demo-D2-own-phone-learned-waiting`, `-connected`, profile `LEARNED`); the scaled canvas beside it is judged on the screenshots. Since 12-phone-app:6 the QA server sets `SHORT_APP_URL=kibo-2026.web.app` (`playwright.qa.config.ts`), so K1, the QR sheet and the panel show the short production host; the kiosk and pairing specs assert it fits on one line and that the QR still points at the QA server (`npm run test:e2e` leaves it unset and covers "<host>/app"). `e2e/kiosk-pairing.spec.ts` (not QA) checks that the claim token is never in the panel's text or markup, that a reissued QR replaces the old QR and code at once, that portrait `/kiosk` has no panel, and the own-phone demo ([Start]) from claim to payment and [Try again], with only the kiosk on the page. Since 14-final:1 the panel is a slim status column beside a full-height canvas, and the specs assert one QR and one code on the page, both on the kiosk.

**Flow polish (10-14, 14-final:1):** the kiosk spec adds K3 with KIBO's "Working…" row (`K3-kibo-working`, a phone ping with `working`); the phone spec adds the dessert offer with prices and [No thanks] (`P3-upsell`, four sizes) and, in Korean with larger text at 360×800 and 320×700, the dock while typing (`P3-typing-ko-large`, the field keeps focus for the screenshot) and the cart summary with six choices above the card (`P3-cart-summary-ko-large`); the demo spec adds D1 at 390×844 with the laptop note first (`D1-intro-phone`). `e2e/flow-polish.spec.ts` (not QA) checks "Working…" within 300 ms of a send and on the kiosk, [Yes, pay now] enabled while the reply is pending, [No thanks], the summary and the 56px mic, the placeholder fitting beside [Send], D1 on a phone and the `/app` hint; `e2e/demo-compare.spec.ts` checks [Try again] and Try another place in view on D3.

**Open microphone (11-27, `VOICE_INPUT=open`):** `e2e/qa/open-mic.qa.spec.ts` runs on the QA config's second dev server (port 3201, `VOICE_INPUT=open`) and shoots `P2-open-listening-ko-large` (ready: "듣고 있어요…"), `P2-open-heard-ko-large` (a gate turn: "말씀 듣고 있어요…", the ringed mic, "꾹 누르고 말하기" under it), `P3-open-quiet-hint-ko-large` (the hint to hold) and `P4-open-confirm-ko-large`, each at 360×800 and 320×700 in Korean with larger text.

**Languages (10-14, 14-final:4):** `qaState` runs `splitWords` (H) on every kiosk-canvas state: no Latin word may break across two lines (a break after a hyphen is allowed); the kiosk canvas keeps `lang="ko"`, whose break-anywhere rule English inherits, so long English tile names are sized to fit (I-225). The kiosk spec adds the airport rail in English (`K3-rail-menu-en`, `K3-rail-cards-en`). The phone spec adds the language picker (`P-lang-picker`, four sizes) and the AI in Japanese (`P3-ja`, `P4-confirm-ja` with [はい、支払います] fully in view, at 390 and 320 wide; `P5-pay-ja`). `e2e/any-language.spec.ts` (not QA) checks that `language` reaches `/api/live-token` and `/api/chat` and survives a reload.

**Judge fixes (10-15, 15-judge-fixes:2):** the phone spec adds the judge's order at 360×800 with larger text, the AI's reply and its dessert choices with [No thanks] fully in view above the dock and no cart summary over them (`P3-reply-choices-large`); `P3-cart-summary-ko-large` now reaches the summary with a long cart scrolled to the top, because choices hide it; `P-lang-picker` shows the "Language and text size" sheet. The demo spec asserts on `D2-payment` that the card stand-in is under the kiosk half (`[data-card-reader]`, fully in view) and that the phone half has no card button, and adds the phone half with larger text (`D2-large-text`, 1440×900). `textSpacing` skips screen-reader-only boxes by their computed 1px size too, because the zoomed `/demo` phone draws them 1.15px wide. `e2e/demo.spec.ts` and `e2e/app.spec.ts` (not QA) check the phone's pay screen has no pay button, and the `/app` switch beside the logo.

**Demo frame (10-15, GitHub #1 batch E):** `/demo` has a top bar over D1, D2 and D3 and three white column cards (UI_GUIDE "/demo frame"). `e2e/qa/demo-frame.qa.spec.ts` checks the top bar (`D1-topbar` at 1440×900, 1280×720, 1366×768 and 1920×1080, `D2-topbar`), the question a place tab asks while the order has lines (`D2-leave-ask`, root `dialog[open]`), the kiosk column's caption row with the step in English (`D2-kiosk-caption-dine`, `-payment`) and the card stand-in (`D2-card-reader`), all by the phone numbers. `e2e/demo-frame.spec.ts` (E2E) asserts the column tops and bottoms and the caption centres on one line (≤ 1px, R-022), no page scroll, the tabs by keyboard, the once-per-order switch to "What the AI did", the summary or total and the first AI row both in view after the hero order at the four sizes, and D1 (descriptions on one line, the pizza note in a box, no dark outlines, a balanced headline, nothing below the fold). `e2e/qa/kiosk-layout.qa.spec.ts` asserts the kiosk's top, height and scale within 0.5px from D2 to D3 and above batch A's scale at each size. The phone column stays under `DEMO` and the third column (tabs and both panels) under `DEMO_GUIDE`.

**Learn replays (10-14, 13-blind-kiosks:9):** `e2e/qa/learn.qa.spec.ts` (profile `LEARN`, root `main`, the phone numbers) checks `/learn` (L1, top and the run cards) and `/learn/<runId>` (L2: the first turn, a stopped tap, a refused payment tap, the finish and the learned skill with or without [Order on this kiosk]) at 1440×900, 1280×720 and 390×844 (with the reflow check). The kiosk screenshots inside are recorded third-party screens and are judged on the screenshots only. `e2e/learn.spec.ts` (not QA) steps, plays at 16×, jumps to the finish and follows the order button. Since 14-final:3 the index adds the third card and "How KIBO gets onto a real kiosk" (`index-cards-third`, `index-real-kiosks`) and the replay [Larger picture] (`replay-larger-picture`); `learn.spec.ts` checks that the action and [Play] are fully in view at 390×844 and that the picture grows.

**Learned kiosk (10-13, 6-learn:2):** `e2e/qa/learned.qa.spec.ts` checks `/learned/doughhouse` (QR, then an item the bridge entered) at 1440×900, 1280×720 and 1920×1080. Profile `LEARNED` measures only KIBO's widget (`[data-learned-widget]`); the learned kiosk page in the iframe (our development kiosk, learned by KIBO Learn) is not KIBO's UI and is shown unchanged, so it is judged on the screenshots. Since 14-final:3 the widget is KIBO's panel beside the page; the spec asserts the page draws ≥ 0.8× at 1440×900 (`data-page-scale`), captures a numbered tap mark mid-replay at 1440×900 and 1280×720 (`widget-tapping`, screenshot only; the E2E-only `window.__kiboTapPauseMs` holds each tap 2.5 s), and asserts "✓ matches" and no mark left after the replay. Since 6-learn:3, `e2e/qa/learned-phone.qa.spec.ts` checks the phone on a learned kiosk at the four phone sizes (P2 and P3 "The kiosk is entering it…" at 390 and 320 wide, P3 "Please check the kiosk screen" after 15 s, P3 mismatch, P4 without a pay button; the test sends the bridge's reports itself), and `e2e/qa/demo.qa.spec.ts` checks D1, D2 and D3 with `/demo?k=doughhouse` at 1440×900. Since 10-18 (I-405) the same specs cover the second learned kiosk, the bunsik shop `bunsik` (a fixed 720×1280 page): `learned.qa.spec.ts` (`bunsik-widget-qr`, `-tapping`, `-added`), `learned-phone.qa.spec.ts` (`P3-bunsik-lines`, `P4-bunsik-confirm`), `demo.qa.spec.ts` (`D1-intro-bunsik`, `D2-bunsik-start`, `-added`, `-set`, `D3-bunsik-confirm`), `pairing.qa.spec.ts` (`demo-D2-own-phone-bunsik-waiting`, `-connected`, `demo-D3-own-phone-bunsik-done`), `learn.qa.spec.ts` (`replay-bunsik-start` with "Try ordering on this kiosk", `replay-bunsik-order`) and "one size and place" in `kiosk-layout.qa.spec.ts`, which reports its scale instead of asserting it (I-352).

**What the script checks:**
- **axe-core** (H) with the WCAG 2.0/2.1/2.2 A and AA tags, with `target-size` turned on explicitly (off by default). Contrast results marked "incomplete" (text over images) go to human review.
- **Computed styles:** minimum font size per route and every interactive element's box ≥ the route's target size and ≥ 8px from its neighbor (H); body line-height ≥ 1.5, margins, paddings and gaps on the 4/8 scale, radius, font family and weight from the tokens, ≤ 4 font sizes per screen, transitions ≤ 500ms unless allowlisted (T).
- **Robustness** (H): no horizontal overflow at 320px wide; no clipped text after injecting the WCAG 1.4.12 spacing CSS or at 200% root font size. The spacing check also compares each drawn text with the nearest box that hides overflow (11-27, I-452): a word too wide for a size-contained box (`container-type: inline-size`, the kiosk tiles) widens no ancestor's `scrollWidth`, so the first test alone never saw a name cut at its tile's edge.
- **Focus** (H): `focus()` each control in order; the outline is ≥ 2px and `elementFromPoint` at its center returns it.
- **Screenshots:** every scoped screen and state per viewport. There is no pixel-diff baseline; steps 3–4 compare them by eye with the prototype and the previous pass.

Captures: phone at 390×844, 360×800, 430×932 and 320 wide; kiosk at its 1080×1920 design canvas (sizes are checked there, not in the scaled `/demo` preview); every state (default, loading, empty, error, success, focus visible). Angles B–I still need human or agent eyes, and once a pass on real hardware: the phone at arm's length, the kiosk at real panel size with a ruler on the text.

## Phase-end QA step
The last step of every harness phase is `qa`. Its step file:

````markdown
# Step {N}: qa

## Read first
- `CLAUDE.md` and `docs/*.md` are already in your prompt; do not re-read them.
- What this phase changed: `git diff --stat main...HEAD`, then the changed files.

## Task
Run the QA pass in docs/UI_QA.md on the screens this phase changed: {screen ids}.
Save screenshots in phases/{phase}/qa/. Fix H failures on these screens.
Log everything else in docs/ISSUE.md following its "How to use".
If an H failure is out of scope or needs a decision: log it and set this step "blocked" with the issue id.
Write phases/{phase}/qa/REPORT.md: one line per angle A–I with pass/fail and issue ids.

## Acceptance criteria
```bash
npm run lint && npm run build && npm run test
python3 design/prototype/e2e_check.py
npm run qa:ui        # once the UI QA spec exists
```

## Do not
- Change features or scope while fixing; only fix what breaks a written rule.
- Mark the step completed while an H rule fails on a changed screen.
````
