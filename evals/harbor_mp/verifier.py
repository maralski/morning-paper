"""Runs a task's own checks in its container, with no network, then asks a model whether each story and answer says only
what its sources say. The judge reads through Morning Paper's helper: your plan, no API key, no tools."""
import asyncio
import json
from pathlib import Path
from typing import override

from harbor.models.verifier.result import VerifierResult
from harbor.verifier.verifier import Verifier

EVALS = Path(__file__).resolve().parent.parent


class PaperVerifier(Verifier):
    def __init__(self, *args, judge: str | None = "claude/opus", **kwargs):
        super().__init__(*args, **kwargs)
        self.judge = judge

    @override
    async def verify(self) -> VerifierResult:
        await self.environment.exec("mkdir -p /checks", user="root")
        await self.environment.upload_file(EVALS / "checks/grade.py", "/checks/grade.py")
        rewards = (await super().verify()).rewards or {}
        if not self.judge:
            return VerifierResult(rewards=rewards)
        out = self.trial_paths.verifier_dir
        result = out / "judged-paper.json"
        await self.environment.download_file("/out/result.json", result)
        world = self.task.paths.environment_dir / "world.json"
        with (out / "judge.log").open("wb") as log:
            p = await asyncio.create_subprocess_exec("node", str(EVALS / "driver/judge.mjs"), str(result), str(world), str(out / "judge.json"), *self.judge.split("/", 1), stdout=log, stderr=log)
            await p.wait()
        result.unlink()
        if p.returncode:
            raise RuntimeError(f"The judge failed: {(out / 'judge.log').read_text()[-600:]}")
        verdicts = json.loads((out / "judge.json").read_text())
        # An invented or wrong main claim fails the task, like any other must check. Smaller slips lower the share.
        rewards["grounded"] = round(sum(v["verdict"] == "supported" for v in verdicts) / len(verdicts), 3) if verdicts else 0
        if any(v["verdict"] == "major error" for v in verdicts):
            rewards["reward"] = 0
        (out / "reward.json").write_text(json.dumps(rewards))
        return VerifierResult(rewards=rewards)
