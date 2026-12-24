"""Grades finished trials again after a change to the checks, without writing a paper or using your plan:
python3 checks/regrade.py results/<job>. It prints what fails and changes no file."""
import json
import sys
from pathlib import Path

from grade import grade, rewards

TASKS = Path(__file__).resolve().parent.parent / "tasks"
for trial in sorted(Path(sys.argv[1]).glob("*__*")):
    paper = trial / "agent/paper/result.json"
    if not paper.exists():
        print(f"== {trial.name}: no paper")
        continue
    task = json.loads((trial / "config.json").read_text())["task"]["path"].rstrip("/").split("/")[-1]
    tools = paper.with_name("tools.json")
    rows = grade(json.loads(paper.read_text()), json.loads((TASKS / task / "tests/expected.json").read_text()), json.loads(tools.read_text()) if tools.exists() else None)
    print(f"== {task} {rewards(rows)}")
    for r in rows:
        if r["problem"]:
            print(f"  {'FAIL' if r['must'] else 'weak'} {r['name']}: {r['problem'][:500]}")
    judged = trial / "verifier/judge.json"
    for v in json.loads(judged.read_text()) if judged.exists() else []:
        if v["verdict"] != "supported":
            print(f"  judge, {v['verdict']}: {v['title'][:90]}: {v['why']}")
