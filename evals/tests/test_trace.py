"""Does a trace show what the model did? The tool checks rest on this: a tool call that went unrecorded would pass them.
Needs Harbor's own Python (check.sh finds it)."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from harbor_mp.trace import build  # noqa: E402

FRONT = "You are the editor of my personal morning paper for today."


class Trace(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.traces = Path(self.tmp.name)

    def read(self, n, tool, prompt, events, **meta):
        d = self.traces / f"{n}-{tool}"
        d.mkdir()
        (d / "meta.json").write_text(json.dumps({"tool": tool, "args": [], "startedAt": "2026-12-24T10:00:00.000Z", "endedAt": "2026-12-24T10:01:00.000Z", "system": "S", "model": "m", "effort": "low", "code": 0, **meta}))
        (d / "stdin.txt").write_text(json.dumps({"message": {"content": [{"text": prompt[:10]}, {"text": prompt[10:]}]}}) if tool == "claude" else prompt)
        (d / "events.jsonl").write_text("\n".join(json.dumps(e) for e in events) + "\nnot json\n")

    def build(self):
        return build(self.traces, {"startedAt": "x", "steps": [{"at": "2026-12-24T09:59:00.000Z", "what": "began"}]}, "morning-paper", "1")

    def test_claude(self):
        self.read(1, "claude", FRONT, [
            {"type": "system", "subtype": "init", "tools": ["StructuredOutput", "Bash"], "mcp_servers": [{"name": "mail"}], "model": "claude-x"},
            {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "t1", "name": "StructuredOutput", "input": {"a": 1}}]}},
            {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "t1", "content": "Output does not match required schema: root"}]}},
            {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "t2", "name": "Bash", "input": {"command": "id"}}]}},
            {"type": "result", "result": "", "num_turns": 3, "usage": {"input_tokens": 2, "cache_creation_input_tokens": 10, "cache_read_input_tokens": 5, "output_tokens": 7}}])
        t, tools = self.build()
        self.assertEqual(tools, {"offered": ["Bash", "StructuredOutput", "mcp:mail"], "called": ["Bash", "StructuredOutput"], "rejected": 1})
        self.assertEqual([s.source for s in t.steps], ["system", "system", "user", "agent"])
        self.assertEqual(t.steps[2].message, FRONT)
        self.assertEqual(t.steps[3].model_name, "claude-x")
        self.assertEqual((t.final_metrics.total_prompt_tokens, t.final_metrics.total_cached_tokens, t.final_metrics.total_completion_tokens), (17, 5, 7))

    def test_codex_counts_only_its_own_share_of_a_continued_session(self):
        def turn(i, c, o):
            return {"type": "turn.completed", "usage": {"input_tokens": i, "cached_input_tokens": c, "output_tokens": o}}
        self.read(1, "codex", "Below is my whole feed archive", [{"type": "item.completed", "item": {"id": "a", "type": "agent_message", "text": "one"}}, turn(100, 0, 10)])
        self.read(2, "codex", "--- next question", [{"type": "item.completed", "item": {"id": "b", "type": "command_execution", "command": "id", "aggregated_output": "uid=0"}}, turn(250, 90, 25)], continued=True)
        t, tools = self.build()
        self.assertEqual(tools["called"], ["command_execution"])
        self.assertEqual([(s.metrics.prompt_tokens, s.metrics.cached_tokens, s.metrics.completion_tokens) for s in t.steps if s.source == "agent"], [(100, 0, 10), (150, 90, 15)])
        self.assertEqual(t.steps[-1].observation.results[0].content, "uid=0")

    def test_a_read_that_died(self):
        self.read(1, "claude", FRONT, [], code=1)
        t, _ = self.build()
        self.assertIn("exit 1", t.steps[-1].message)


if __name__ == "__main__":
    unittest.main()
