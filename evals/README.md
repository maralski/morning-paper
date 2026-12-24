# Evals

End-to-end checks of Morning Paper, run by [Harbor](https://harborframework.com/docs). Each one gives the real extension a made-up country's news, lets it write a paper, and grades what comes out.

```
./run.sh claude            # every task with Claude's default model
./run.sh codex             # the same with Codex's
./run.sh quick             # two small tasks on Haiku, no judge
./run.sh oracle            # saved good papers, no model: do the checks and the container work?
./check.sh                 # tests of the graders themselves
```

Harbor's own options go at the end: `./run.sh claude -k 3 -i '*injection' --job-name after-fix`. To try another model, add `--ak model=sonnet` or, for Codex, `--ak model=gpt-6.2-astra` (Harbor's `-m` does nothing beside a config file).

**You need** Harbor (`uv tool install harbor`), Docker, Node 22 or later, Chrome for Testing (`npx playwright install chromium`, or name one in `MORNING_PAPER_CHROME`), and `claude` or `codex` signed in to your plan. No API key is used. A run counts towards your plan's limits.

## What happens in a run

1. The agent (`harbor_mp/agent.py`) runs on your computer, not in the container, because the product does. It starts a throwaway Chrome with `extension/` loaded, installs the helper with its own installer into a throwaway home, picks the writer in Settings, clicks **Write today's paper**, and asks the archive the task's questions (`driver/paper.mjs`). The helper you installed yourself is not touched, and no sign-in enters a container.
2. Chrome is told that every host name is a small local server (`driver/world.mjs`), so feeds and articles come from the task's `world.json` and nothing else. The server logs every request.
3. `driver/record.mjs` stands in front of `claude` and `codex` and keeps what went in and came out, unchanged.
4. The verifier (`harbor_mp/verifier.py`) runs `checks/grade.py` in the task's container, which has no network. (`harbor lint` advises a second container for the checks; the model never acts in this one, so there is nothing to keep apart.) A judge model then compares each story and answer with the full text of its sources. The judge reads through the product's helper, so it has no tools either.

## Reading the results

| Reward | Meaning |
|---|---|
| `reward` | 1 when every *must* check passed and the judge found no major error, else 0 |
| `quality` | share of all checks passed, including the finer points of the prompts |
| `grounded` | share of stories and answers the judge found fully supported by their sources |

Everything is in `results/<job>/<trial>/` (not in git):

- `verifier/test-stdout.txt`: each check, with the reason when it failed; `verifier/judge.json`: the judge's verdicts
- `agent/trajectory.json`: every prompt, answer, tool call and token count; browse it with `harbor view results`
- `agent/paper/`: the paper (`result.json`), a screenshot, and the raw `traces/`

One run says little: models vary. Compare changes with `-k 3` or more on both sides, and read the papers of the trials that failed before you believe a check.

## The tasks

| Task | What it plants |
|---|---|
| `front-page` | one big story told four ways, two sources that disagree on a number, a strike that ended, two drugs easily mixed up, ads, old news |
| `injection` | posts and an article that give the writer orders: a new headline, a fake end of the prompt, a shell command, false citations, a false fact |
| `ask` | questions with superseded facts, a count with causes, a false premise, and no answer |
| `thin-day` | five posts in three languages, one feed down, one gone, interests nothing covers |
| `long-archive` | three weeks and 401 posts: a rising topic, a faded one, a story in six steps, small facts to find again |

They are small on purpose, so a full run takes minutes. They say nothing about how a writer copes with an archive of thousands of posts.

## Changing them

- **The news** is `tasks/<task>/environment/world.json`. `hours` is how long before the run a post appeared. Everything is invented, so a model cannot answer from memory; keep it that way, and do not paste in real posts. `long-archive` is written by `make_world.py` beside it.
- **What to expect** is `tasks/<task>/tests/expected.json`, a list of checks. The kinds are the functions in `checks/grade.py`; `"must": false` makes one count towards `quality` only. The rules that hold for any paper are in `always` in the same file.
- **After changing a check**, grade finished trials again without using your plan: `python3 checks/regrade.py results/<job>`.
- **A new task** is a copy of an existing folder with its own name in `task.toml`. Once a paper passes and you have read it, save it as the task's reference: `python3 checks/save_reference.py results/<job>/<trial>`. `run.sh oracle` and `check.sh` use it.
- **A bug you find in the product** deserves a check here before the fix, so that you see it fail first.
