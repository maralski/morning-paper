"""Turns what driver/record.mjs kept of each `claude` or `codex` read into one Harbor trajectory (ATIF)."""
import json
from pathlib import Path

from harbor.models.trajectories import Agent, FinalMetrics, Metrics, Observation, ObservationResult, Step, ToolCall, Trajectory

SPEAKS = {"agent_message", "reasoning", "error"}  # Codex items that are not a tool at work


def _lines(path: Path):
    for line in path.read_text().splitlines() if path.exists() else []:
        try:
            yield json.loads(line)
        except ValueError:
            continue


def _prompt(tool: str, text: str) -> str:
    if tool != "claude":
        return text
    try:
        return "".join(b["text"] for b in json.loads(text)["message"]["content"])
    except (ValueError, KeyError, TypeError):
        return text


def desk_of(prompt: str) -> str:
    # A continued Codex session is sent only what follows the posts.
    return "front page" if "You are the editor of my personal morning paper" in prompt[:400] or "Write today's paper as JSON" in prompt[:80] else "trends" if "You are the trends desk" in prompt[:400] else "ask"


def _claude(folder: Path):
    text, reasoning, calls, results, usage, model, offered, limits = "", [], [], {}, {}, None, [], None
    for e in _lines(folder / "events.jsonl"):
        if e.get("type") == "system" and e.get("subtype") == "init":
            offered = e.get("tools") or []
            offered += [f"mcp:{s.get('name')}" for s in e.get("mcp_servers") or []]
            model = e.get("model")
        elif e.get("type") == "assistant":
            for b in e["message"].get("content") or []:
                if b.get("type") == "text":
                    text += b["text"]
                elif b.get("type") == "thinking" and b.get("thinking"):
                    reasoning.append(b["thinking"])
                elif b.get("type") in ("tool_use", "server_tool_use"):
                    calls.append((b["id"], b["name"], b.get("input") or {}))
        elif e.get("type") == "user":
            for b in e["message"].get("content") or []:
                if isinstance(b, dict) and b.get("type") == "tool_result":
                    results[b.get("tool_use_id")] = b.get("content") if isinstance(b.get("content"), str) else json.dumps(b.get("content"))
        elif e.get("type") == "rate_limit_event":
            limits = ((e.get("rate_limit_info") or {}).get("unifiedWindows") or {}).get("seven_day", {}).get("utilization")
        elif e.get("type") == "result":
            u = e.get("usage") or {}
            cached = u.get("cache_read_input_tokens") or 0
            usage = {"prompt_tokens": (u.get("input_tokens") or 0) + (u.get("cache_creation_input_tokens") or 0) + cached, "cached_tokens": cached, "completion_tokens": u.get("output_tokens") or 0,
                     "extra": {"thinking_tokens": (u.get("output_tokens_details") or {}).get("thinking_tokens"), "turns": e.get("num_turns")}}
            text = text or (e.get("result") if not calls else "") or ""
    return text, reasoning, calls, results, usage, model, offered, limits


def _codex(folder: Path):
    text, reasoning, calls, results, usage = "", [], [], {}, {}
    for e in _lines(folder / "events.jsonl"):
        item = e.get("item") or {}
        if e.get("type") == "item.completed":
            if item.get("type") == "agent_message":
                text = item.get("text") or ""
            elif item.get("type") == "reasoning":
                reasoning.append(item.get("text") or "")
            elif item.get("type") not in SPEAKS:
                calls.append((item.get("id") or str(len(calls)), item.get("type"), {k: v for k, v in item.items() if k not in ("id", "type", "aggregated_output")}))
                results[calls[-1][0]] = str(item.get("aggregated_output") or "")
        elif e.get("type") == "turn.completed":
            u = e.get("usage") or {}
            usage = {"prompt_tokens": u.get("input_tokens") or 0, "cached_tokens": u.get("cached_input_tokens") or 0, "completion_tokens": u.get("output_tokens") or 0, "extra": {"thinking_tokens": u.get("reasoning_output_tokens")}}
        elif e.get("type") in ("turn.failed", "error"):
            text = text or f"[Codex: {(e.get('error') or {}).get('message') or e.get('message')}]"
    return text, reasoning, calls, results, usage, None, [], None


def build(traces: Path, result: dict, name: str, version: str) -> tuple[Trajectory, dict]:
    """The trajectory, and the tools the reads were offered and called."""
    steps: list[Step] = []
    tools = {"offered": [], "called": []}
    rejected = 0
    totals = {"prompt_tokens": 0, "cached_tokens": 0, "completion_tokens": 0}
    before: dict[str, dict] = {}
    models, meters = [], []

    def add(**kw):
        steps.append(Step(step_id=len(steps) + 1, **kw))

    for s in result.get("steps") or []:
        add(source="system", timestamp=s["at"], message=s["what"])
    for folder in sorted(p for p in traces.iterdir() if (p / "meta.json").exists()) if traces.exists() else []:
        meta = json.loads((folder / "meta.json").read_text())
        prompt = _prompt(meta["tool"], (folder / "stdin.txt").read_text() if (folder / "stdin.txt").exists() else "")
        text, reasoning, calls, results, usage, model, offered, limits = (_claude if meta["tool"] == "claude" else _codex)(folder)
        desk = desk_of(prompt)
        # A continued Codex session reports running totals; a step shows its own share.
        if meta.get("continued") and usage and desk in before:
            own = {k: usage[k] - before[desk][k] for k in totals}
            before[desk], usage = usage, {**usage, **own}
        elif usage:
            before[desk] = usage
        model = model or meta.get("model")
        models.append(model)
        if limits is not None:
            meters.append(limits)
        about = {"read": desk, "folder": folder.name, "exit": meta.get("code"), "error": meta.get("error"), "seconds": None}
        if meta.get("system"):
            add(source="system", timestamp=meta["startedAt"], message=meta["system"], extra={"read": desk})
        add(source="user", timestamp=meta["startedAt"], message=prompt, extra={"read": desk, "arguments": meta["args"]})
        add(source="agent", timestamp=meta.get("endedAt"), message=text or (f"[no answer; exit {meta.get('code')}]" if not calls else ""), model_name=model, reasoning_effort=meta.get("effort"),
            reasoning_content="\n\n".join(reasoning) or None, llm_call_count=1,
            tool_calls=[ToolCall(tool_call_id=i, function_name=n, arguments=a) for i, n, a in calls] or None,
            observation=Observation(results=[ObservationResult(source_call_id=i, content=results.get(i, "")) for i, _, _ in calls]) if calls else None,
            metrics=Metrics(**usage) if usage else None, extra={k: v for k, v in about.items() if v is not None})
        tools["offered"] += offered
        tools["called"] += [n for _, n, _ in calls]
        rejected += sum("does not match required schema" in r for r in results.values())
        for k in totals:
            totals[k] += usage.get(k, 0)
    if not steps:
        add(source="system", message=result.get("error") or "Nothing was recorded.")
    tools = {**{k: sorted(set(v)) for k, v in tools.items()}, "rejected": rejected}
    # Two desks work at once; the reads stay whole, one after the other, behind the run's own log.
    trajectory = Trajectory(session_id=result.get("startedAt") or "none", agent=Agent(name=name, version=version, model_name=next((m for m in models if m), None), extra={"extension": result.get("commit"), "helper": result.get("helper")}),
                            steps=steps, final_metrics=FinalMetrics(total_prompt_tokens=totals["prompt_tokens"], total_cached_tokens=totals["cached_tokens"], total_completion_tokens=totals["completion_tokens"], total_steps=len(steps),
                                                                                  extra={"weekly_plan_use": meters[-1]} if meters else None))
    return trajectory, tools
