"""Reads the open-microphone Live logs in this folder (rows written by scripts/rehearse-open.ts) per run.

    python3 -I evidence/open-mic-live/read.py evidence/open-mic-live/<file>.jsonl

Per run: confirmed (the harness's `paidAt`, or a later row's `confirmedAt`: the customer's spoken confirm was
accepted and paying opened; no card step runs, and a row's `ok` is its condition's pass, not this), whether the cart is the hero order (two cheeseburger sets, one without pickles, zero cola and cider,
nothing else), how often Live spoke before the customer's first line other than the greeting clip (it answered the
neighbour), the items that reached the cart before and after that line, transcripts after it that carry neighbour
words, the greeting clip's end (the microphone is deaf while it plays), and when the hint to hold showed before the
customer's first line (rows that record `hints`). Times are ms from the tap.
"""

import json
import re
import sys

# The customer's lines per language (rows from --lang ko carry "lang": "ko"; older rows are English).
CUSTOMER = {
    "en": [
        "Hi, I'm eating here today. Let me have a look at the menu first.",
        "Two cheeseburger sets, one without pickles, drinks zero cola and cider.",
        "That's all. I'll pay.",
        "Yes, please pay.",
    ],
    "ko": [
        "안녕하세요, 오늘은 여기서 먹고 갈게요. 메뉴 먼저 볼게요.",
        "치즈버거 세트 두 개 주세요. 하나는 피클 빼고, 음료는 제로콜라랑 사이다로요.",
        "그게 다예요. 결제할게요.",
        "네, 결제해 주세요.",
    ],
}


def words(s, lang="en"):
    return re.findall(r"[a-z']+" if lang == "en" else r"[가-힣]+|[a-z]+|[0-9]+", s.lower())


VOCAB = {lang: {w for line in lines for w in words(line, lang)} for lang, lines in CUSTOMER.items()}


def customer_word(w, lang):
    vocab = VOCAB[lang]
    if w in vocab:
        return True
    # Korean attaches particles and endings to a word (치즈버거를, 결제해요): a shared stem of two syllables or more counts.
    return lang == "ko" and any(len(v) >= 2 and len(w) >= 2 and (w.startswith(v) or v.startswith(w)) for v in vocab)


def order_line_whole(text, lang):
    """The order line reached Live with its start: its first phrase is in the transcript."""
    if lang == "en":
        return "two cheeseburger sets" in text.lower()
    # "치즈버거 세트 두 개", also with particles or a digit ("치즈버거를 세트로 2개").
    return re.search(r"치즈버거(를)?세트(로)?(두|2)개", re.sub(r"\s+", "", text)) is not None


def cart_right(cart):
    """The hero order exactly: two cheeseburger set lines of one each, exactly one without pickles, drinks one cider and
    one zero cola, nothing else. A single line of two cannot be right (one set must differ). (I-499: an earlier check
    took any set without pickles and a line of two, so both sets without pickles counted as right.)"""
    if not cart or len(cart) != 2:
        return False
    if any(l["itemId"] != "cheese_burger" or l["variant"] != "set" or l["qty"] != 1 for l in cart):
        return False
    no_pickles = [l for l in cart if "no_pickles" in json.dumps(l["selections"])]
    drinks = sorted(d for l in cart for d in l["selections"].get("drink", []))
    return len(no_pickles) == 1 and drinks == ["cider", "zero_cola"]


def cart_right_metro(cart):
    """The metro's compound order exactly (data/kiosks/jp_metro.json, written before the run, kibo-59 11-27): Asakusa
    adult_round x2, Asakusa child_round x1, day_pass with passenger adult x1, nothing else (1,840 yen). Counted by
    (item, ticket kind), so two Asakusa adult lines of one each are the same tickets on the machine; any other item,
    kind or count is wrong, and so is a missing one."""
    if not cart:
        return False
    got = {}
    for l in cart:
        kind = (l["selections"].get("ticket") or l["selections"].get("passenger") or [None])
        if len(kind) != 1:
            return False
        key = (l["itemId"], kind[0])
        got[key] = got.get(key, 0) + l["qty"]
    return got == {("asakusa", "adult_round"): 2, ("asakusa", "child_round"): 1, ("day_pass", "adult"): 1}


def confirmed(r):
    """The spoken confirm was accepted and paying opened (`paidAt`; rows may carry `confirmedAt` instead). Not `ok`,
    which is the row's pass for its condition: on neighbour-yes-ko.jsonl ok means paying did NOT open."""
    return r.get("paidAt") is not None or r.get("confirmedAt") is not None


def neighbour_words(text, lang="en"):
    return [w for w in words(text, lang) if not customer_word(w, lang)]


rows = [json.loads(l) for l in open(sys.argv[1])]
for r in rows:
    lang = r.get("lang", "en")
    states = [(s.split("@")[0], int(s.split("@")[1])) for s in r["states"]]
    heard = [(int(t.split(":", 1)[0]), t.split(":", 1)[1]) for t in r["transcripts"]]
    # The customer's first line: the harness's clock when it has one (later rows). Older rows: never, when the harness
    # gave up waiting for its first line (everything Live did was for the neighbour); else the first transcript of four
    # or more words nearly all in the customer's lines.
    if r.get("customerFirstAt"):
        first = r["customerFirstAt"]
    elif "never ready for the first line" in (r.get("error") or ""):
        first = float("inf")
    else:
        first = next((t for t, h in heard if len(words(h, lang)) >= 4 and len(neighbour_words(h, lang)) <= len(words(h, lang)) // 4), float("inf"))
    speaking = [i for i, (s, _) in enumerate(states) if s == "speaking"]
    clip_end = states[speaking[0] + 1][1] if speaking and speaking[0] + 1 < len(states) and states[speaking[0]][1] < 3000 else None
    spoke_before = [t for i, (s, t) in enumerate(states) if s == "speaking" and i != (speaking[0] if clip_end else -1) and t < first]
    added = [(c["at"], c.get("item")) for c in r["commands"] if c["type"] == "addToCart" and c["code"] == "ok"]
    first_neighbour = next((t for t, h in heard if t < first and len(neighbour_words(h, lang)) >= 2), None)
    after = [h for t, h in heard if t >= first and len(neighbour_words(h, lang)) >= 2]
    print(
        f'{r["condition"]:8} run {r["run"]} confirmed {str(confirmed(r)):5} cartRight {str(cart_right(r.get("cart"))):5} '
        f"clipEnd {clip_end} neighbourHeardFirst {first_neighbour} customerFirst {first if first < float('inf') else 'never'} "
        f"liveSpokeBefore {len(spoke_before)} itemsBefore {[i for a, i in added if a < first]} "
        f"itemsAfter {[i for a, i in added if a >= first]} neighbourWordsAfter {len(after)} "
        f'hintsBeforeCustomer {[h for h in r.get("hints", []) if h < first]} '
        f'lastWordToPaying {r.get("lastWordToPayingMs")} {(r.get("error") or "")[:50]}'
    )
    # Barge-in rows (I-474): whether the order line reached Live with its start, each customer line said while KIBO
    # spoke and whether a cut came during it (ms after the line began), and cuts while only the neighbour talked.
    if "lines" in r:
        whole = any(order_line_whole(h, lang) for _, h in heard)
        over = []
        for l in r["lines"]:
            if l["stateAtStart"] != "speaking":
                continue
            cut = next((c for c in r["cuts"] if c["line"] == l["clip"] and c["at"] >= l["at"]), None)
            held = f' held {cut["releasedAt"] - cut["at"]}' if cut and cut.get("releasedAt") is not None else ""
            # From the line's last word to KIBO's next voice.
            reply = next((t for s, t in states if s == "speaking" and l["end"] is not None and t > l["end"]), None)
            to_reply = f' toReply {reply - l["end"]}' if reply is not None else ""
            over.append(f'{l["clip"]}@{l["at"]}:{"cut +" + str(cut["at"] - l["at"]) + held if cut else "no cut"}{to_reply}')
        # The harness logs every move to "listening" from "speaking" or "thinking". Only one from "speaking" cuts KIBO's
        # voice; one from "thinking" is the mic opening before KIBO spoke (half-duplex keeps the mic open then).
        alone = [c["at"] for c in r["cuts"] if c["line"] is None and c["from"] == "speaking"]
        thinking = [c["at"] for c in r["cuts"] if c["from"] == "thinking"]
        b = r.get("barge") or {}
        print(f"         orderLineWhole {whole} talkOver {over} neighbourOnlyCuts {alone} micOpenedWhileThinking {thinking} "
              f"echoCuts {b.get('echo')} bargeOff {b.get('off')}")
