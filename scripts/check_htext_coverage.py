"""Compare the htext line corpus against the complete OSHB/WLC verse list.

Usage: python3 -I scripts/check_htext_coverage.py [repo_root]
Writes data/sources/htext-tanakh/coverage.json
"""
import collections, glob, gzip, json, os, re, sys

root = sys.argv[1] if len(sys.argv) > 1 else "."
src = os.path.join(root, "data/sources")

all_refs = []
for path in sorted(glob.glob(os.path.join(src, "oshb-wlc/wlc/*.xml"))):
    all_refs += re.findall(r'<verse osisID="([^"]+)"', open(path, encoding="utf8").read())
all_set = set(all_refs)

report = {"oshb_verses": len(all_refs)}
for subset in ("plain", "niqqud"):
    base = os.path.join(src, f"htext-tanakh/data/tanakh_lines_{subset}_v1")
    lines = open(base + ".txt", encoding="utf8").read().split("\n")
    if lines and lines[-1] == "":
        lines.pop()
    index = [json.loads(l) for l in gzip.open(base + ".index.jsonl.gz", "rt")]
    assert len(lines) == len(index)
    parts, expected = collections.defaultdict(set), {}
    for row in index:
        parts[row["ref"]].add(row["part"])
        expected[row["ref"]] = row["parts"]
    present = set(parts)
    missing = [r for r in all_refs if r not in present]
    partial = [r for r in all_refs if r in present and len(parts[r]) != expected[r]]
    report[subset] = {
        "lines": len(lines),
        "verses_present": len(present),
        "verses_complete": len(present) - len(partial),
        "verses_missing": len(missing),
        "verses_partial": len(partial),
        "unknown_refs": sorted(present - all_set),
        "missing": missing,
        "partial": partial,
    }
    print(subset, {k: v for k, v in report[subset].items() if not isinstance(v, list)})

out = os.path.join(src, "htext-tanakh/coverage.json")
json.dump(report, open(out, "w", encoding="utf8"), ensure_ascii=False, indent=1)
print("wrote", out)
