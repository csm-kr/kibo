"""Reads the open-microphone Live logs in this folder (rows written by scripts/rehearse-open.ts) per run.

    python3 -I evidence/open-mic-live/read.py evidence/open-mic-live/<file>.jsonl

Per run: paid, whether the cart is the hero order (two cheeseburger sets, one without pickles, zero cola and cider,
nothing else), how often Live spoke before the customer's first line other than the greeting clip (it answered the
neighbour), the items that reached the cart before and after that line, transcripts after it that carry neighbour
words, the greeting clip's end (the microphone is deaf while it plays), and when the hint to hold showed before the
customer's first line (rows that record `hints`). Times are ms from the tap.
"""

import json
import re
import sys

CUSTOMER = [
    "Hi, I'm eating here today. Let me have a look at the menu first.",
    "Two cheeseburger sets, one without pickles, drinks zero cola and cider.",
    "That's all. I'll pay.",
    "Yes, please pay.",
]
words = lambda s: re.findall(r"[a-z']+", s.lower())
VOCAB = {w for line in CUSTOMER for w in words(line)}


def cart_right(cart):
    if not cart:
        return False
    sets = [l for l in cart if l["itemId"] == "cheese_burger" and l["variant"] == "set"]
    others = [l for l in cart if l not in sets]
    drinks = sorted(d for l in sets for d in l["selections"].get("drink", []) for _ in range(l["qty"] if len(sets) == 1 else 1))
    pickles = any("no_pickles" in json.dumps(l["selections"]) for l in sets)
    return sum(l["qty"] for l in sets) == 2 and not others and pickles and drinks == ["cider", "zero_cola"]


def neighbour_words(text):
    return [w for w in words(text) if w not in VOCAB]


rows = [json.loads(l) for l in open(sys.argv[1])]
for r in rows:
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
        first = next((t for t, h in heard if len(words(h)) >= 4 and len(neighbour_words(h)) <= len(words(h)) // 4), float("inf"))
    speaking = [i for i, (s, _) in enumerate(states) if s == "speaking"]
    clip_end = states[speaking[0] + 1][1] if speaking and speaking[0] + 1 < len(states) and states[speaking[0]][1] < 3000 else None
    spoke_before = [t for i, (s, t) in enumerate(states) if s == "speaking" and i != (speaking[0] if clip_end else -1) and t < first]
    added = [(c["at"], c.get("item")) for c in r["commands"] if c["type"] == "addToCart" and c["code"] == "ok"]
    first_neighbour = next((t for t, h in heard if t < first and len(neighbour_words(h)) >= 2), None)
    after = [h for t, h in heard if t >= first and len(neighbour_words(h)) >= 2]
    print(
        f'{r["condition"]:8} run {r["run"]} paid {str(r["ok"]):5} cartRight {str(cart_right(r.get("cart"))):5} '
        f"clipEnd {clip_end} neighbourHeardFirst {first_neighbour} customerFirst {first if first < float('inf') else 'never'} "
        f"liveSpokeBefore {len(spoke_before)} itemsBefore {[i for a, i in added if a < first]} "
        f"itemsAfter {[i for a, i in added if a >= first]} neighbourWordsAfter {len(after)} "
        f'hintsBeforeCustomer {[h for h in r.get("hints", []) if h < first]} '
        f'lastWordToPaying {r.get("lastWordToPayingMs")} {(r.get("error") or "")[:50]}'
    )
    # Barge-in rows (I-474): whether the order line reached Live with its start, each customer line said while KIBO
    # spoke and whether a cut came during it (ms after the line began), and cuts while only the neighbour talked.
    if "lines" in r:
        whole = any("two cheeseburger sets" in h.lower() for _, h in heard)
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
        alone = [f'{c["at"]}({c["from"]})' for c in r["cuts"] if c["line"] is None]
        b = r.get("barge") or {}
        print(f"         orderLineWhole {whole} talkOver {over} neighbourOnlyCuts {alone} "
              f"echoCuts {b.get('echo')} bargeOff {b.get('off')}")
