import json, sys, hashlib
MIX = sys.argv[1]
P = json.load(open(f"{MIX}/probs.json")); CL = P["classes"]; meta = json.load(open(f"{MIX}/multi.json"))
GROUPS = [{"orange", "grapefruit_pomelo"}, {"bread", "sandwich", "hamburger"}]
def canon(lbl):
    for g in GROUPS:
        if lbl in g: return min(g)
    return lbl
def named(probs, k, floor):
    ranked = sorted(((p, CL[i]) for i, p in enumerate(probs) if CL[i] != "not_food"), reverse=True)
    return [l for p, l in ranked[:k] if p >= floor]
def strat(name, rec, k, floor):
    if name == "centre": return named(rec["centre"], k, floor)
    # crops: best score per food over the centre square and its 5 crops
    best = [max(rec[c][i] for c in rec) for i in range(len(CL))]
    return named(best, k, floor)
half = lambda key: int(hashlib.md5(key.encode()).hexdigest(), 16) % 2
def score(keys, name, k, floor):
    n = found = tot = allf = wrong = shown = two = 0; rice = [0, 0]
    for key in keys:
        truth = {canon(x) for x in meta[key]["pos"]}; neg = {canon(x) for x in meta[key]["neg"]} - truth
        if len(truth) < 2: continue
        got = {canon(x) for x in strat(name, P["probs"][key], k, floor)}
        n += 1; hit = len(truth & got); found += hit; tot += len(truth); allf += hit == len(truth); two += hit >= 2
        shown += len(got); wrong += len(got & neg)
        if "rice" in truth: rice[0] += "rice" in got; rice[1] += 1
    return {"photos": n, "foodsFound": round(found / tot, 3), "allFound": round(allf / n, 3), "twoFound": round(two / n, 3), "namesPerPhoto": round(shown / n, 2), "knownWrongPerPhoto": round(wrong / n, 3), "rice": f"{rice[0]}/{rice[1]}"}
keys = list(meta); A = [k for k in keys if half(k) == 0]; B = [k for k in keys if half(k) == 1]
res = {}
for name in ["centre", "crops"]:
    for k in [3, 5]:
        for floor in [0, 0.05, 0.1, 0.2, 0.3]:
            res[f"{name} top{k} floor{floor}"] = {"A": score(A, name, k, floor), "B": score(B, name, k, floor), "all": score(keys, name, k, floor)}
for kk, v in res.items(): print(kk.ljust(24), "A", v["A"], "\n", " " * 23, "B", v["B"])
json.dump(res, open(f"{MIX}/mixed-results.json", "w"), indent=1)
