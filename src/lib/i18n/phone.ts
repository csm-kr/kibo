import type { Currency, KioskDomain, KioskLocale, Locale, LocalizedName } from "@/types/menu";
import { kt } from "./kiosk";

// Every phone string (docs/UX.md "Copy"): plain, polite, one idea per sentence; buttons are verbs.
// Words like session, token or agent never appear (heuristic 2).

export const PHONE_TEXT = {
  // Header
  langKo: { ko: "한국어", en: "한국어" },
  langEn: { ko: "English", en: "English" },
  // Language picker (14-final:4): Korean and English change the screens too; the others only what the AI speaks.
  langScreens: { ko: "화면과 AI", en: "Screens and AI" },
  langAiOnly: { ko: "AI만 이 언어로 말해요 · 화면은 영어", en: "The AI talks and writes in it · screens in English" },
  langAiNote: {
    ko: "글자 주문으로 확인했어요. 이 언어로 말하는 음성 주문은 아직 확인하지 않았어요.",
    en: "Checked by typing. Speaking these languages is not tested yet.",
  },
  callStaff: { ko: "직원 호출", en: "Call staff" },
  // Phone design app bar (docs/UI_GUIDE.md "Phone design"): short visible labels; the full name is the accessible one
  staffShort: { ko: "직원", en: "Staff" },
  connected: { ko: "연결됨", en: "Connected" },
  // Short enough for one line beside the brand at 360px; the banner keeps the full sentence.
  barReconnecting: { ko: "연결 중…", en: "Reconnecting…" },
  staffCalled: { ko: "직원을 불렀어요. 잠시만 기다려 주세요.", en: "Staff is on the way. Please wait a moment." },
  reconnecting: { ko: "다시 연결하고 있어요…", en: "Reconnecting…" },
  // Connecting
  connecting: { ko: "키오스크에 연결하고 있어요…", en: "Connecting to the kiosk…" },
  // The server refused the session stream (too many screens on one network); it reconnects by itself (I-033).
  streamRetrying: { ko: "지금은 붐벼요. 잠시 후 다시 연결할게요…", en: "Busy right now. Reconnecting…" },
  // The screen stopped reading the order after 20 min with nothing happening (12-phone-app:7).
  streamPaused: { ko: "일시정지됨 · 화면을 누르면 계속합니다", en: "Paused · Tap to continue" },
  // Start
  // The AI's first line, spoken when voice opens and the first bubble when typing (owner 10-17); AI-only languages in
  // languages.ts.
  greeting: { ko: "안녕하세요! 무엇을 드릴까요? 말씀만 하세요.", en: "Hi! What would you like? Just say it." },
  // While K2 and P2 ask eat here or take out, the greeting asks it too, in dineQuestion's words (owner 10-18, I-420).
  greetingDine: { ko: "안녕하세요! 드시고 가세요, 포장하세요?", en: "Hi! Eat here or take out?" },
  // Spoken after either greeting, never shown when typing: how to answer by voice (hold to talk, I-431).
  greetingHold: { ko: "마이크 버튼을 누른 채로 말씀해 주세요.", en: "Hold the mic button while you talk." },
  // Dine
  dineQuestion: { ko: "드시고 가세요, 포장하세요?", en: "Eat here or take out?" },
  dineOrTalk: { ko: "아니면 바로 주문을 말씀해 주세요.", en: "Or just tell me your order." },
  // Talk
  earlier: { ko: "이전 대화 보기", en: "Earlier messages" },
  you: { ko: "나", en: "You" },
  assistant: { ko: "KIBO", en: "KIBO" },
  working: { ko: "처리하고 있어요…", en: "Working…" },
  // The order the AI held for the dine question, sent again after the tap (15-judge-fixes:1).
  continuingOrder: { ko: "이어서 주문할게요…", en: "Continuing your order…" },
  cartTitle: { ko: "내 주문", en: "Your order" },
  cartEmpty: { ko: "아직 담은 것이 없어요.", en: "Nothing in your order yet." },
  total: { ko: "합계", en: "Total" },
  undo: { ko: "되돌리기", en: "Undo" },
  examples: { ko: "이렇게 말씀해 보세요", en: "Try saying" },
  inputLabel: { ko: "주문을 글자로 입력", en: "Type your order" },
  // Short enough for the field beside [Send]: English and Korean at 320px with larger text, and /demo at 1280px
  // (I-133, R-019, #1 8, #1 30; measured in e2e/qa/assistant.qa.spec.ts and demo.qa.spec.ts).
  inputPlaceholder: { ko: "예: 버거 세트", en: "e.g. Burger set" },
  learnedPlaceholder: { ko: "예: 페퍼로니", en: "e.g. Pepperoni" },
  // The bunsik shop, the second learned kiosk (I-413); no longer than the burger hint.
  snackPlaceholder: { ko: "예: 떡볶이", en: "e.g. Tteokbokki" },
  ticketPlaceholder: { ko: "예: 어른 2장", en: "e.g. 2 adults" },
  send: { ko: "보내기", en: "Send" },
  useButtons: {
    ko: "여기 버튼을 누르거나 키오스크 화면에서 주문할 수 있어요.",
    en: "You can still tap the buttons here, or order on the kiosk screen.",
  },
  // Confirm
  confirmTitle: { ko: "주문 내용을 확인해 주세요", en: "Please check your order" },
  payNow: { ko: "네, 결제할게요", en: "Yes, pay now" },
  pickMore: { ko: "더 고를게요", en: "Pick more" },
  sayYes: { ko: "\"네\"라고 말씀하셔도 돼요.", en: "You can also say yes." },
  // The review's mic in open mode while the phone listens: one line (QA Q7).
  sayYesNow: { ko: "\"네\"라고 말씀하세요", en: "Just say \"yes\"" },
  // After a spoken yes the server could not take as the customer's (CONFIRM_AGAIN, kibo-59 11-27): hold and say it.
  // Short, as sayYesNow fits two lines at 320 px with larger text; the note above it says the whole sentence.
  holdSayYes: { ko: "누른 채 \"네\"", en: "Hold, say \"yes\"" },
  confirmAgain: { ko: "한 번 더 확인할게요. 버튼을 누른 채 '네'라고 말씀해 주세요.", en: "Let's confirm once more. Hold the button and say yes." },
  typeButton: { ko: "글자 입력", en: "Type" },
  // It only hides the text field and the on-screen keyboard; the order stays (15-judge-fixes:2). The accessible name;
  // the short word is what shows under the keyboard icon, where a 320px dock has no room for two words.
  closeTyping: { ko: "키보드 닫기", en: "Hide keyboard" },
  closeTypingShort: { ko: "닫기", en: "Hide" },
  close: { ko: "닫기", en: "Close" },
  // Learned kiosk (KIBO Learn): the kiosk page is driven by the bridge, and the user pays on the kiosk itself
  bridgePending: { ko: "키오스크에 입력하고 있어요…", en: "The kiosk is entering it…" },
  bridgeSlow: { ko: "키오스크 화면을 확인해 주세요.", en: "Please check the kiosk screen." },
  bridgeMismatch: {
    ko: "키오스크에 반영되지 않았어요. 키오스크 화면을 확인해 주세요. 직원을 불렀어요.",
    en: "The kiosk did not take that change. Please check the kiosk screen. Staff is on the way.",
  },
  // Pay
  payTitle: { ko: "키오스크에 카드를 넣어 주세요", en: "Insert your card into the kiosk" },
  // Done
  orderNumber: { ko: "주문 번호", en: "Order number" },
  pickup: { ko: "카운터에서 번호를 부르면 받아 가세요.", en: "We'll call your number at the counter." },
  // A ticket machine (domain ticket) prints the tickets itself, as its K8 says (src/lib/i18n/kiosk.ts).
  referenceNumber: { ko: "참조 번호", en: "Reference number" },
  takeTickets: { ko: "키오스크에서 승차권을 받아 가세요.", en: "Please take your tickets from the machine." },
  done: { ko: "확인", en: "Done" },
  // Ended, taken
  endedTitle: { ko: "주문이 끝났어요.", en: "This order has ended." },
  endedNext: { ko: "다시 주문하려면 키오스크의 QR을 찍어 주세요.", en: "To order again, scan the QR on the kiosk." },
  takenTitle: { ko: "다른 분이 이 키오스크를 쓰고 있어요.", en: "Someone else is using this kiosk." },
  takenNext: { ko: "끝날 때까지 기다리거나 직원에게 물어보세요.", en: "Please wait until they finish, or ask staff." },
  // /demo only (docs/UX.md Flow C)
  demoLimit: { ko: "이번 주문의 데모 메시지를 다 썼어요.", en: "Demo limit reached for this order." },
  tryAgain: { ko: "다시 해 보기", en: "Try again" },
  twoDeviceHint: {
    ko: "실제처럼 해 보려면 이 화면에서 키오스크를 열고, 휴대폰으로 QR을 찍으세요.",
    en: "To try it for real, open the kiosk on this screen and scan its QR with your phone.",
  },
  twoDeviceOpen: { ko: "키오스크와 휴대폰으로 해 보기", en: "Open two-device mode" },
  backToIntro: { ko: "처음 안내로 돌아가기", en: "Back to the intro" },
  learnedDemoEnd: {
    ko: "실제 매장이라면 이제 키오스크에서 직접 결제해요. KIBO는 결제하지 않아요.",
    en: "In a real store, you would now pay on the kiosk itself. KIBO never pays for you.",
  },
  tryAnotherPlace: { ko: "다른 곳에서 해 보기", en: "Try another place" },
  howLearned: { ko: "KIBO가 이 키오스크를 배운 과정 보기", en: "How KIBO learned this kiosk" },
  // /demo scenario guide (src/components/demo/ScenarioGuide.tsx)
  scenarios: { ko: "시나리오", en: "Scenarios" },
  scenariosLead: {
    ko: "고르면 새 주문으로 시작해요. 결제는 대신하지 않아요.",
    en: "Each one starts a fresh order. Nothing is paid for you.",
  },
  scenariosLeadOwnPhone: {
    ko: "골라서 휴대폰에 그 문장을 말씀해 보세요. 결제는 대신하지 않아요.",
    en: "Pick one and say its sentences on your phone. Nothing is paid for you.",
  },
  allScenarios: { ko: "시나리오 목록", en: "All scenarios" },
  scenarioStarting: { ko: "새 주문을 시작하고 있어요…", en: "Starting a fresh order…" },
  scenarioStartFailed: { ko: "새 주문을 시작하지 못했어요. 다시 골라 주세요.", en: "Couldn't start a fresh order. Please choose again." },
  scenarioSayHint: { ko: "문장을 누르면 보내져요. 직접 말씀하시거나 입력하셔도 돼요.", en: "Tap a sentence to send it, or say or type it yourself." },
  scenarioOwnPhoneHint: { ko: "휴대폰에 이렇게 말씀하시거나 입력해 보세요.", en: "Say or type these on your phone." },
  scenarioDineFirst: { ko: "먼저 휴대폰에서 먹고 갈지, 포장할지 골라 주세요.", en: "First choose eat here or take out on the phone." },
  playForMe: { ko: "대신 해 보기", en: "Play it for me" },
  stopPlaying: { ko: "멈추기", en: "Stop" },
  playPaused: { ko: "다음 단계로 넘어가요…", en: "Next step in a moment…" },
  playStopped: { ko: "멈췄어요. 직접 이어서 해도 돼요.", en: "Stopped. You can carry on yourself." },
  playFailed: {
    ko: "이 단계가 예상대로 되지 않았어요. 직접 입력하거나 다시 해 보세요.",
    en: "This step didn't go as expected. You can type it yourself or try again.",
  },
  playLimit: {
    ko: "이번 주문의 데모 메시지를 다 썼어요. 휴대폰에서 [다시 해 보기]를 누르세요.",
    en: "Demo limit reached for this order. Tap Try again on the phone.",
  },
  stepDoneLabel: { ko: "완료", en: "Done" },
  yourTurnPre: { ko: "이제 직접 해 보세요: 휴대폰에서 ", en: "Your turn: tap " },
  yourTurnPost: { ko: "를 누르고, 키오스크에서 카드를 대세요.", en: " on the phone, then the card on the kiosk." },
  yourTurnLearned: { ko: "이제 키오스크에서 직접 주문을 마치고 결제해요.", en: "Your turn: finish and pay on the kiosk itself." },
  // From paying on, only the card is left (I-242).
  yourTurnCard: { ko: "이제 키오스크에서 카드를 넣으세요.", en: "Your turn: insert the card at the kiosk." },
  scenarioPaid: { ko: "결제를 마쳤어요. 다른 시나리오도 해 보세요.", en: "Paid. Choose another scenario to try more." },
  tagOrdering: { ko: "주문", en: "Ordering" },
  tagSafety: { ko: "안전", en: "Safety" },
  tagGrounding: { ko: "데이터로만 답해요", en: "Answers from data" },
  tagAccessibility: { ko: "접근성", en: "Accessibility" },
  tagLearned: { ko: "KIBO Learn", en: "KIBO Learn" },
  // /demo "What the AI did" strip (src/components/demo/ActionStrip.tsx)
  aiActions: { ko: "AI가 한 일", en: "What the AI did" },
  aiActionsLegend: {
    ko: "Gemini가 정하고, 키오스크가 움직이기 전에 KIBO 서버가 모든 동작을 키오스크 데이터와 규칙으로 확인해요.",
    en: "Gemini decides; the KIBO server checks every action against the kiosk's data and rules before the kiosk moves.",
  },
  aiActionsEmpty: { ko: "아직 없어요. 휴대폰에서 말씀하시거나 입력해 보세요.", en: "Nothing yet. Say or type an order on the phone." },
  aiActionsList: { ko: "AI 동작, 최근 것부터", en: "AI actions, newest first" },
  // P1 microphone hint, before the browser asks
  micHintTitle: { ko: "말로 주문하려면 마이크를 켜 주세요", en: "Turn on the microphone to talk" },
  // The intro screen's 3 steps, in two short sentences: the claim link lands here now (owner 10-17).
  micHintSteps: { ko: "말씀하시거나 글자로 주문하시면 키오스크가 저절로 채워져요. 결제는 키오스크에서 해요.", en: "Talk or type your order, and the kiosk fills itself in. You pay at the kiosk." },
  micHintPre: { ko: "다음 화면에서 ", en: "Tap " },
  micHintAllow: { ko: "허용", en: "Allow" },
  micHintPost: { ko: "을 눌러 주세요.", en: " on the next screen." },
  allowPicTitle: { ko: "마이크 사용", en: "Use your microphone" },
  allowPicBlock: { ko: "차단", en: "Block" },
  // Over the picture, so it does not read as the screen's own buttons (QA Q5).
  allowPicCaption: { ko: "다음에 이런 창이 떠요", en: "Next, you'll see this" },
  micTurnOn: { ko: "마이크 켜기", en: "Turn on the microphone" },
  typeInstead: { ko: "글자로 입력할게요", en: "Type instead" },
  // P1 in an in-app browser
  inAppTitle: { ko: "이 앱에서는 마이크가 잘 안 될 때가 많아요.", en: "Microphones often don't work in this app." },
  inAppOpen: { ko: "Safari나 Chrome에서 열어 주세요.", en: "Open in Safari or Chrome." },
  copyLink: { ko: "링크 복사", en: "Copy link" },
  linkCopied: { ko: "복사했어요. Safari나 Chrome 주소창에 붙여 넣어 주세요.", en: "Copied. Paste it into Safari or Chrome." },
  copyFailed: {
    ko: "복사하지 못했어요. 앱 메뉴에서 '다른 브라우저로 열기'를 눌러 주세요.",
    en: "Couldn't copy. Use this app's menu to open the page in your browser.",
  },
  stayHere: { ko: "여기서 글자로 주문하기", en: "Order here by typing" },
  inAppTyping: { ko: "글자로는 여기서도 주문할 수 있어요.", en: "Typing works here." },
  // Mic button: the label names the state, not only the color (docs/UI_QA.md "Color")
  micTap: { ko: "눌러서 시작", en: "Tap to start" },
  micWait: { ko: "잠시만요", en: "One moment" },
  micConnecting: { ko: "연결하고 있어요…", en: "Connecting…" },
  micListening: { ko: "듣고 있어요…", en: "Listening…" },
  // VOICE_INPUT=open: the loudness gate took what it heard as the customer's turn.
  micHeard: { ko: "말씀 듣고 있어요…", en: "I hear you…" },
  micThinking: { ko: "생각하고 있어요…", en: "Thinking…" },
  micSpeaking: { ko: "말하고 있어요…", en: "Speaking…" },
  // Under the mic: what the button does in that state. A tap starts voice; from then on the microphone is used only
  // while the button is held (hold to talk, I-431), also while voice still connects (I-439).
  micHold: { ko: "꾹 누르고 말하기", en: "Hold to talk" },
  micRelease: { ko: "손 떼면 보내요", en: "Release to send" },
  // VOICE_INPUT=open: under the connected mic, since nothing needs a press (owner 11-27, I-481).
  micJustTalk: { ko: "바로 말씀하세요", en: "Just talk" },
  // VOICE_INPUT=open while KIBO speaks and talking cuts it off (barge-in). One line (QA Q2): that a short answer can be
  // lost over KIBO is said by micOpenLost, when it happens.
  micCutIn: { ko: "말씀하시면 멈출게요", en: "Talk to interrupt" },
  // VOICE_INPUT=open while KIBO speaks and the phone cannot hear (barge-in off, or the order review's reply).
  micAfterKibo: { ko: "끝나면 말씀하세요", en: "Talk when I finish" },
  // In the dock after a tap on the connected mic.
  micHoldHint: { ko: "버튼을 누르고 있는 동안 말씀해 주세요.", en: "Keep holding the button while you talk." },
  // VOICE_INPUT=open: the same short tap, where no press is needed.
  micOpenTap: { ko: "누르지 않아도 돼요. 바로 말씀하세요.", en: "No need to press. Just talk." },
  // VOICE_INPUT=open: about 3 s of speech under the gate's bar (a quiet voice, or a neighbour), never while KIBO
  // speaks or thinks: closer, not a press, in the flow that needs none (I-480; a press still works there).
  micOpenQuiet: { ko: "잘 안 들려요. 휴대폰 가까이에서 말씀해 주세요.", en: "Can't hear you well. Talk closer to the phone." },
  micAgain: { ko: "방금 말씀을 못 들었어요. 다시 누르고 말씀해 주세요.", en: "I missed that. Hold the button and say it again." },
  micOpenAgain: { ko: "방금 말을 못 들었어요. 다시 말씀해 주세요.", en: "I missed that. Please say it again." },
  // VOICE_INPUT=open: something said while KIBO spoke neither cut in nor went up (I-485), shown about 0.5 s after it.
  micOpenLost: { ko: "방금 말을 못 들었어요. 제 말이 끝나면 다시 말씀해 주세요.", en: "I missed that. Say it again when I finish." },
  aiVoice: { ko: "AI 목소리", en: "AI voice" },
  voiceOn: { ko: "음성 켜짐", en: "Voice on" },
  voiceOff: { ko: "음성 꺼짐", en: "Voice off" },
  voiceNoise: { ko: "잘 안 들리면 글자로 입력하거나 버튼을 눌러 주세요.", en: "Having trouble? Try typing or tapping a button." },
  // Voice, when it gives way to text
  voiceBusy: { ko: "지금은 음성 주문이 붐벼요. 글자로 입력해 주세요.", en: "Voice is busy right now. Please type instead." },
  voiceFailed: { ko: "음성 연결이 안 돼요. 글자로 입력해 주세요.", en: "Voice isn't working right now. Please type instead." },
  voiceNoMic: { ko: "마이크를 쓸 수 없어요. 글자로 입력해 주세요.", en: "The microphone isn't available. Please type instead." },
  voiceOtherTab: { ko: "다른 탭에서 음성이 켜져 있어요.", en: "Voice is open in another tab." },
  voiceTimeUp: { ko: "이번 주문의 음성 시간이 끝났어요. 글자로 입력해 주세요.", en: "Voice time for this order is up. Please type." },
  // Idle
  idleQuestion: { ko: "계속 주문하시겠어요?", en: "Still ordering?" },
  idleContinue: { ko: "계속하기", en: "Continue" },
  // /app home (the installable phone app, P0)
  appTagline: { ko: "KIBO QR이 있는 키오스크라면 말로 주문할 수 있어요.", en: "Talk to any kiosk that shows the KIBO QR." },
  scanKiosk: { ko: "키오스크 QR 찍기", en: "Scan a kiosk" },
  continueOrder: { ko: "하던 주문 이어서 하기", en: "Continue my order" },
  howTitle: { ko: "이렇게 써요", en: "How it works" },
  // The video's QR and the bare short host land here; a judge on a laptop needs a way to /demo (mock judging 10-18).
  noKioskNearby: { ko: "근처에 KIBO 키오스크가 없나요?", en: "No KIBO kiosk nearby?" },
  openDemo: { ko: "라이브 데모 열기", en: "Open the live demo" },
  appStep1: { ko: "키오스크 화면의 번호를 넣거나 QR을 찍어요.", en: "Enter the code on the kiosk screen, or scan its QR." },
  appStep2: { ko: "휴대폰에 주문을 말씀하세요.", en: "Tell your phone what you want." },
  appStep3: { ko: "주문을 확인하고, 키오스크에서 결제해요.", en: "Check your order, then pay at the kiosk." },
  settings: { ko: "설정", en: "Settings" },
  language: { ko: "언어", en: "Language" },
  largeText: { ko: "큰 글씨", en: "Larger text" },
  // The app bar's sheet (15-judge-fixes:2): text size on every phone screen, not only at the bottom of /app.
  languageAndText: { ko: "언어와 글씨 크기", en: "Language and text size" },
  textSize: { ko: "글씨 크기", en: "Text size" },
  settingOn: { ko: "켜짐", en: "On" },
  settingOff: { ko: "꺼짐", en: "Off" },
  // /app pairing code (12-phone-app:3), the short way in: the kiosk shows "<host>/app" and 6 digits
  pairLabel: { ko: "키오스크 화면에 있는 6자리 번호를 넣으세요", en: "Enter the 6-digit code shown on the kiosk" },
  pairConnect: { ko: "연결하기", en: "Connect" },
  pairDigits: { ko: "6자리를 모두 넣어 주세요.", en: "Please enter all 6 digits." },
  // Words, not "000000", which looked like a code already typed in.
  pairPlaceholder: { ko: "숫자 6자리", en: "6 digits" },
  pairWrong: {
    ko: "번호가 맞는 키오스크가 없어요. 키오스크 화면의 번호를 확인해 주세요.",
    en: "That code doesn't match a kiosk. Check the number on the kiosk screen.",
  },
  pairOrScan: { ko: "또는 QR로 연결해요", en: "Or connect with the QR" },
  inAppCamera: { ko: "이 앱에서는 마이크와 카메라가 잘 안 될 때가 많아요.", en: "Microphones and cameras often don't work in this app." },
  // /app/scan, the in-app QR scanner
  scanTitle: { ko: "키오스크 QR 찍기", en: "Scan the kiosk QR" },
  camHintTitle: { ko: "카메라로 키오스크의 QR을 찍어요", en: "Use the camera to scan the kiosk QR" },
  camPicTitle: { ko: "카메라 사용", en: "Use your camera" },
  camTurnOn: { ko: "카메라 켜기", en: "Turn on the camera" },
  camStarting: { ko: "카메라를 켜고 있어요…", en: "Starting the camera…" },
  scanPoint: { ko: "키오스크의 QR을 네모 안에 맞춰 주세요", en: "Point at the QR on the kiosk" },
  scanFound: { ko: "찾았어요. 연결하고 있어요…", en: "Found it. Connecting…" },
  scanForeign: { ko: "KIBO 키오스크 QR이 아니에요.", en: "This QR is not a KIBO kiosk." },
  torchOn: { ko: "불 켜기", en: "Light on" },
  torchOff: { ko: "불 끄기", en: "Light off" },
  camUnavailable: { ko: "카메라를 쓸 수 없어요.", en: "The camera isn't available." },
  camOpenApp: {
    ko: "휴대폰 카메라 앱으로 키오스크의 QR을 찍어 주세요. 링크를 아래에 붙여 넣어도 돼요.",
    en: "Open your camera app and scan the QR there, or paste the link below.",
  },
  pasteLabel: { ko: "키오스크 링크", en: "Kiosk link" },
  pasteOpen: { ko: "열기", en: "Open" },
  backHome: { ko: "처음으로", en: "Back" },
} satisfies Record<string, Record<Locale, string>>;

export type PhoneTextKey = keyof typeof PHONE_TEXT;

/** A ticket machine (domain ticket) sells tickets: these replace the order words, as the kiosk's TICKET_TEXT does. */
const PHONE_TICKET_TEXT: Partial<Record<PhoneTextKey, Record<Locale, string>>> = {
  cartTitle: { ko: "내 승차권", en: "Your tickets" },
  cartEmpty: { ko: "아직 고른 승차권이 없어요.", en: "No tickets chosen yet." },
  confirmTitle: { ko: "승차권을 확인해 주세요", en: "Please check your tickets" },
  idleQuestion: { ko: "계속 구매하시겠어요?", en: "Still buying?" },
  // The /demo scenario guide and the microphone hint (11-27: "starts a fresh order", "Ordering", "말로 주문하려면").
  scenariosLead: { ko: "고르면 처음부터 새로 시작해요. 결제는 대신하지 않아요.", en: "Each one starts from an empty cart. Nothing is paid for you." },
  scenarioStarting: { ko: "새로 시작하고 있어요…", en: "Starting again…" },
  scenarioStartFailed: { ko: "새로 시작하지 못했어요. 다시 골라 주세요.", en: "Couldn't start again. Please choose again." },
  tagOrdering: { ko: "구매", en: "Buying" },
  micHintTitle: { ko: "말로 구매하려면 마이크를 켜 주세요", en: "Turn on the microphone to talk" },
  micHintSteps: { ko: "말씀하시거나 글자로 승차권을 고르시면 발권기가 저절로 채워져요. 결제는 발권기에서 해요.", en: "Say or type the tickets you want, and the machine fills itself in. You pay at the machine." },
};

export function pt(key: PhoneTextKey, locale: Locale, domain?: KioskDomain): string {
  return (domain === "ticket" && PHONE_TICKET_TEXT[key]?.[locale]) || PHONE_TEXT[key][locale];
}

/** The scenario guide while it plays: "Step 2 of 3: watch the kiosk…" (step counts from 1). */
export function playStep(waiting: boolean, step: number, total: number, locale: Locale): string {
  return locale === "ko"
    ? `${total}단계 중 ${step}단계: ${waiting ? "키오스크를 지켜보세요…" : "AI에게 보내고 있어요…"}`
    : `Step ${step} of ${total}: ${waiting ? "watch the kiosk…" : "sending it to the AI…"}`;
}

/** "13,800원" or "13,800 won" (a yen kiosk: "520엔" or "520 yen"): the kiosk's currency in words the reader knows. */
export function phonePrice(n: number, locale: Locale, currency: Currency): string {
  const digits = n.toLocaleString("en-US");
  if (currency === "JPY") return locale === "ko" ? `${digits}엔` : `${digits} yen`;
  return locale === "ko" ? `${digits}원` : `${digits} won`;
}

/**
 * "2 items" after the cart title: the sum of quantities, so two of one line count as two. A ticket machine counts
 * tickets ("2 tickets", "2장"), not items (I-453).
 */
export function itemCount(n: number, locale: Locale, domain?: KioskDomain): string {
  if (domain === "ticket") return locale === "ko" ? `${n}장` : `${n} ${n === 1 ? "ticket" : "tickets"}`;
  return locale === "ko" ? `${n}개` : `${n} ${n === 1 ? "item" : "items"}`;
}

/** The count right after the cart title. A ticket machine's English title already says it ("Your tickets · 4"). */
export function countAfterTitle(n: number, locale: Locale, domain?: KioskDomain): string {
  return domain === "ticket" && locale === "en" ? String(n) : itemCount(n, locale, domain);
}

/** "× 2" next to a cart line. */
export function qtyText(qty: number, locale: Locale, domain?: KioskDomain): string {
  return locale === "ko" ? `${qty}${domain === "ticket" ? "장" : "개"}` : `× ${qty}`;
}

/** For screen readers when the cart changes: "Your order: 2 items, 13,800 won". */
export function cartAnnouncement(count: number, total: number, locale: Locale, currency: Currency, domain?: KioskDomain): string {
  const title = domain === "ticket" ? pt("cartTitle", locale, domain) : locale === "ko" ? "내 주문" : "Your order";
  return locale === "ko"
    ? `${title}: ${countAfterTitle(count, locale, domain)}, 합계 ${phonePrice(total, locale, currency)}`
    : `${title}: ${countAfterTitle(count, locale, domain)}, total ${phonePrice(total, locale, currency)}`;
}

/** "45초 남았어요" */
export function phoneSecondsLeft(seconds: number, locale: Locale): string {
  return locale === "ko" ? `${seconds}초 남았어요` : `${seconds} s left`;
}

/** "음성 45초 남았어요": voice time left on a /demo order. */
export function voiceSecondsLeft(seconds: number, locale: Locale): string {
  return locale === "ko" ? `음성 ${seconds}초 남았어요` : `Voice: ${seconds} s left`;
}

/**
 * P5: the kiosk first asks for the payment method in its own language (`kioskLocale`, the kiosk's default screen
 * language: Korean, or Japanese on the metro ticket machine), so name its own button, with its meaning in the phone's
 * language where that differs (J2 Pay, I-118). The label is the kiosk's K7 button (src/lib/i18n/kiosk.ts `payCard`).
 */
export function payMethodHint(
  locale: Locale,
  kioskLocale: KioskLocale,
  picked = false,
): { pre: string; label: string; gloss: string; post: string } {
  const label = kt("payCard", kioskLocale);
  const meaning = kt("payCard", locale);
  const gloss = meaning === label ? "" : ` (${meaning})`;
  // `picked`: KIBO already chose 카드 on the kiosk after the phone's yes (src/lib/kiosk/payment.ts), so only the card is left.
  if (picked)
    return locale === "ko"
      ? { pre: "키오스크에서 '", label, gloss, post: "'를 골라 두었어요. 카드를 넣어 주세요." }
      : { pre: "KIBO picked ", label, gloss, post: " on the kiosk. Insert your card there." };
  return locale === "ko"
    ? { pre: "키오스크에서 '", label, gloss, post: "'를 누르고 카드를 넣어 주세요." }
    : { pre: "On the kiosk, tap ", label, gloss, post: ", then insert your card." };
}

/** P4 on a learned kiosk: the kiosk's own checkout label, quoted as the kiosk shows it, with its meaning in English. */
export function learnedPayHint(
  checkout: { label: string; name: LocalizedName },
  locale: Locale,
): { pre: string; label: string; gloss: string; post: string } {
  return locale === "ko"
    ? { pre: "주문이 키오스크에 담겼어요. 키오스크에서 '", label: checkout.label, gloss: "", post: "' 버튼을 누르고 결제해 주세요." }
    : { pre: "Your order is on the kiosk. Tap ", label: checkout.label, gloss: ` (${checkout.name.en})`, post: " on the kiosk and pay there." };
}
