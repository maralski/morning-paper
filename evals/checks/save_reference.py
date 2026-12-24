"""Keeps a finished trial's paper as its task's reference, once you have read it and found it good:
python3 checks/save_reference.py results/<job>/<trial>. Only a paper that passes every must check is taken."""
import json
import sys
from pathlib import Path

from grade import grade, rewards

trial = Path(sys.argv[1])
task = Path(__file__).resolve().parent.parent / "tasks" / json.loads((trial / "config.json").read_text())["task"]["path"].rstrip("/").split("/")[-1]
paper = json.loads((trial / "agent/paper/result.json").read_text())
tools = json.loads((trial / "agent/paper/tools.json").read_text())
rows = grade(paper, json.loads((task / "tests/expected.json").read_text()), tools)
if not rewards(rows)["reward"]:
    sys.exit(f"Not saved, these failed: {[r['name'] for r in rows if r['must'] and r['problem']]}")
# What says something about your computer or plan has no place in the repository.
for k in ("helper", "steps"):
    paper.pop(k, None)
for name, data in (("result.json", paper), ("tools.json", tools)):
    (task / "solution" / name).write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
print(f"Saved {paper['edition']['front']['data']['headline']!r} as the reference for {task.name}")
