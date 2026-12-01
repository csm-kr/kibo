# Scratch (kibo-fd): split counts and anchors per voice, per gate variant and floor. Run with python3 -I.
import json, sys, os, statistics as st, collections
D = sys.argv[1]
def voice(r): return r['clip'].split(':')[1].split('-')[0] if r['cell'] in ('ne', 'yes') else 'fixture'
rows = {}
for v, files in (("cur", {"digital": "split-digital", "-60": "split-n60", "-50": "cur-n50"}),
                 ("gap", {"digital": "gap-digital", "-60": "gap-n60", "-50": "gap-n50"}),
                 ("both", {"digital": "both-n60.WRONG-digital", "-60": "both-n60", "-50": "both-n50"}),
                 ("keep", {"digital": "keep-n60.WRONG-digital", "-60": "keep-n60"})):
    for fl, f in files.items():
        p = os.path.join(D if not f.startswith("split") else D.replace("/split", "/own"), f + ".jsonl")
        if f.startswith("split"): p = os.path.join(D.rsplit("/split", 1)[0], "own", f + ".jsonl")
        if not os.path.exists(p): continue
        R = [json.loads(l) for l in open(p)]
        R = [r for r in R if not r['babble']]
        splits = [sum(r['orderTurns'][k] > 1 for r in R) for k in range(3)]
        A = collections.defaultdict(list); B = collections.defaultdict(list)
        for r in R:
            if r['anchorFirst'] is not None: A[(r['lang'], voice(r))].append(r['anchorFirst'])
            if r['anchorReview'] is not None: B[(r['lang'], voice(r))].append(r['anchorReview'])
        rows[(v, fl)] = (len(R), splits, {k: st.median(x) for k, x in A.items()}, {k: st.median(x) for k, x in B.items()})
print("order lines split (customer alone), enrol / hero / pay, of n sessions each:")
for (v, fl), (n, s, _, _) in rows.items(): print(f"  {v:5} {fl:8} {s[0]:4} / {s[1]:4} / {s[2]:4}  of {n}")
keys = sorted(next(iter(rows.values()))[2])
for which, idx in (("first anchor", 2), ("anchor at review", 3)):
    print(f"\n{which}, median dB per voice; spread = max - min over the floors shown:")
    for v in ("cur", "gap", "both", "keep"):
        fls = [fl for (vv, fl) in rows if vv == v]
        if not fls: continue
        print(f"  {v}: " + ", ".join(fls))
        for k in keys:
            vals = [rows[(v, fl)][idx].get(k) for fl in fls]
            real = [x for fl, x in zip(fls, vals) if x is not None and fl != "digital"]
            sp = f"{max(real) - min(real):.1f}" if len(real) > 1 else "-"
            print(f"    {k[0]} {k[1]:8} " + "  ".join(f"{x:6.1f}" if x is not None else "     -" for x in vals) + f"   spread over real floors {sp}")
