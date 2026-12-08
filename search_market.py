import json, glob, sys, re

results = []
for f in glob.glob("/tmp/closed_*.json"):
    with open(f) as fh:
        results.extend(json.load(fh))

print(f"Total closed positions loaded: {len(results)}")

# Buscar por "August 3" y "7:25"
for p in results:
    title = p.get("title", "")
    if "August 3" in title or "7:25" in title or "7:30" in title:
        print(f"\n--- Found: {title} ---")
        print(json.dumps(p, indent=2))

# Tambien buscar cualquier mercado de agosto
print("\n\n=== ALL AUGUST MARKETS ===")
for p in results:
    title = p.get("title", "")
    if "August" in title:
        cid = p.get("conditionId", "")
        print(f"  {title} | realizedPnl={p.get('realizedPnl')} | curPrice={p.get('curPrice')} | totalBought={p.get('totalBought')} | avgPrice={p.get('avgPrice')} | conditionId={cid[:20]}...")
