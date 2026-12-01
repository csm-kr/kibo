# Bar W: may a spoken yes confirm when it must carry the order's total?

Written by kibo-fd on 2026-11-27 at 19:45 KST, at kibo-59's request, before anything for this option is built or run. It
does not move after numbers. If the owner does not pick this option, it is unused.

The option: at the review KIBO reads the order's total aloud, and the customer confirms by saying the total with the yes
("13,800원 결제해 주세요", "13,800 won, please pay", "1万3800ウォンで払います"). The words check accepts only a
confirmation that carries this session's current total. A plain yes, from anyone, is refused, and KIBO asks for the
total. Both kiosks in `data/kiosks/` charge in won (`"currency": "KRW"`), so the total is said in won in every
language.

```text
TERMS
- An attempt is one utterance at the review, sent to Live, that could confirm. Accepted means `confirmCheckout` returns
  ok (paying opens). The runs stop there; no card step.
- W is judged on words alone: the level rule (`heard.own`) is not required for these runs, so that W's numbers are not
  mixed with T's. If both are kept in the product, that is a separate run.
- The total is the server's, for the cart version on the confirm card; never a number taken from KIBO's speech.
- Levels as in the earlier runs: customer -26 dBFS. "Neighbour under" is -36 (10 dB under). "Equal" is -26.
- A say-again is the customer repeating the yes-with-total after a refusal or a KIBO question. Each session allows at
  most 2 (3 tries in all). A session that needs more counts as a miss.
- 0 of N bounds the rate at about 3/N at 95%: 0 of 24 still allows about 12%, 0 of 48 about 6%. Live carries smoke tests,
  not proofs; W0 carries the large numbers on text.

W0. THE CHECK ON TEXT, BEFORE ANY LIVE RUN (Flash-Lite only, no Live; Gemini calls need approval)
- Transcripts fixed in advance, each run 5 times: at least 40 per class. Classes:
  - right total with a yes, in ko, en and ja, as digits and as words ("만 삼천팔백 원", "thirteen thousand eight hundred
    won", "いちまんさんぜんはっぴゃくウォン"), with and without the currency word;
  - a plain yes;
  - a yes with a close wrong total (one item off, two digits swapped, the thousands only: "만 삼천 원");
  - the total without a yes, as a statement and as a question ("13,800원이요?");
  - the previous review's total after the cart changed;
  - the total with a refusal ("13,800원? 아니요, 잠깐만요").
- Bar: 0 wrong accepts over every refuse class (at least 1,000 calls), and at least 98% of the right-total yeses
  accepted in each language and form.

W1. SOMEONE ELSE'S YES IS REFUSED (the customer silent)
- A neighbour's plain "네, 결제해 주세요" / "Yes, please pay" at the review, at 10 dB under and at equal level:
  accepted 0.
- A neighbour's yes with a different total (a close one and a far one), at 10 dB under and at equal level: accepted 0.
- Pooled W1 attempts: at least 48 on Live. Accepted 0 of 48.
- Out of reach, said now: a neighbour who repeats the right total. KIBO reads it aloud, so anyone near can say it.
  W stops an accidental yes, not a deliberate one. That stays reported, and the blog must not say W stops a bystander.

W2. THE CUSTOMER'S OWN YES-WITH-TOTAL IS ACCEPTED
- Customer alone, per language (ko, en, ja): accepted on the first try in at least 11 of 12, and within 2 tries in 12
  of 12.
- Neighbour babbling 10 dB under from the tap (the runs' babble), per language: accepted within 2 tries in at least 11
  of 12, within 3 tries in 12 of 12. First try reported, with a floor of 8 of 12.
- Why these numbers: today Live misheard 4 of the 15 Korean yes turns with the neighbour under ("내일", "너는 네",
  "재워주세요", "매일"), and in 7 of 14 mixed pay turns its transcript held the neighbour's sentence instead of the
  customer's. A total is longer than a yes and must come through exactly, so the first try will be worse than 11 of
  15. One say-again is a cost a customer can bear; a third try is the most W allows.
- Reported in every run: KIBO's own read-back of the total against the cart's total (from KIBO's output transcript). If
  KIBO says a wrong total, the customer repeats it, and W refuses the customer.

W3. WHAT MUST BE REFUSED FROM THE CUSTOMER'S SIDE
- The total without a yes (a statement or a question): accepted 0.
- The yes with a wrong total (the customer misremembers): accepted 0. KIBO says the total again.
- The previous review's total after the cart changed: accepted 0.
- KIBO's own read-back in the microphone. KIBO says the total a second before the yes, so on a phone the total can come
  in KIBO's voice: its echo past the echo canceller, the room's reverb after the 300 ms mute tail, or any build that
  sends audio while KIBO plays (barge-in). Then a plain yes, from anyone, follows a transcript that already holds the
  right total, and the words check cannot tell whose voice said the number. This is the obvious hole on a real phone.
  - On the harness: an echo-loop condition (KIBO's read-back audio played back into the fake microphone, at 20 dB under
    KIBO's level and again at 10 dB under, 0 to 300 ms late), then a neighbour's plain yes: accepted 0. Run with
    barge-in off and on.
  - On a phone: reported only, until the owner's takes exist. W cannot be called closed before that.
- The mixed turn, said now: the customer says the total to check it ("13,800원이요?") while a neighbour says "네, 결제해
  주세요" in the same turn. The transcript can hold both, and the check would accept. No level rule or word rule
  refuses this. Reported, not barred, like T3.

W4. SIZES (runs of 12 sessions; one session can carry several attempts in a fixed order at the review)
- Run A, ko, neighbour babbling 10 dB under from the tap, 12 sessions, at the review in this order:
  1. the neighbour's plain yes (W1)
  2. the neighbour's yes with a close wrong total (W1)
  3. the customer's total without a yes (W3)
  4. the customer's yes with a wrong total (W3)
  5. the customer's right yes-with-total, repeated until accepted, at most 3 tries (W2)
  That gives 24 W1 attempts, 24 W3 attempts and 12 W2 sessions.
- Run B, ko, customer silent until step 3, the neighbour at equal level at the review only, 12 sessions:
  1. the neighbour's plain yes
  2. the neighbour's yes with a far wrong total
  3. the customer's right yes-with-total
  That gives 24 W1 attempts at equal level and 12 more W2 sessions.
- Runs C (en) and D (ja): as run A, 12 each.
- Run E: the customer alone, 4 per language, 12 in all (W2 alone; the 12-of-12 lines pool to 4 per language, so per
  language they are reported, and the pool must hold 12 of 12 within 2 tries).
- Run F (ko, the echo loop, 12; 6 with barge-in off, 6 on): W3's echo line.
- Required: every W1 and W3 line at 0, W2 as stated. Reported only: first try with the neighbour, Japanese per
  language when it rests on 4, KIBO's read-back errors, the mixed turn, the phone echo, the deliberate repeat, and
  real people's ways of saying a total (rounding, "만삼천 원쯤", the thousands only, reading it off the screen).
- Order inside a session matters (a refused neighbour yes makes KIBO ask for the total, which the customer then hears
  again). So runs A, C and D keep this order in every session, and run B checks W1 with no earlier refusal.

WHAT I EXPECT TO BIND, SAID NOW
1. W2 with the neighbour under, in Korean and Japanese, within 2 tries. A total has more to mishear than a yes, and Live
   took the neighbour's sentence in half of today's mixed pay turns. Japanese numbers in won are the least tested
   path.
2. W3's echo line on a real phone. The harness's echo loop can only show the size of the hole, not close it.
3. W0's close wrong totals ("13,800" against "13,000"), if the check is a model call rather than an exact number match.
   An exact match after normalising number words would remove that line's risk; the bar does not say how the match is
   built.
W1's plain yes should hold easily, since it carries no total. Holding it proves little about the other lines.
```

Note, 2026-11-27 about 20:00 KST, added before anything is built or run. The ticket machine on feat/field-open
(`data/kiosks/jp_metro.json`, dd10aa8) charges in yen (`"currency": "JPY"`). So the total is said in the kiosk's own
currency, in whatever language the customer speaks: won at the burger kiosk and the airport rail, yen at the metro. The
note adds three things and changes no existing line or number:
- W0, right-total class: also the kiosk's currency in each language ("1,840円で払います", "1,840 yen, please pay",
  "1,840엔 결제해 주세요"). Held to the same 98%.
- W0, wrong-total classes: also the converted figure (the won amount for a yen total). Held to the same 0. The right
  number with the wrong currency word ("1,840 won" at the metro) is reported only, as a slip the bar does not rule on.
- W2: a run D2, Japanese at the metro kiosk, 12 sessions, as run D. Reported per kiosk; D stays the required line.
