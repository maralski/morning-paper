"""The agent under test is Morning Paper itself, on this computer: the extension in Chrome, its helper, and the `claude`
or `codex` you are signed in to. Only the world goes in from the task's container and only the finished paper goes
back, so no sign-in ever enters a container and no API key is used."""
import asyncio
import json
import os
import shutil
import signal
from pathlib import Path
from typing import override

from harbor.agents.base import BaseAgent
from harbor.agents.capabilities import AgentCapabilities
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

from harbor_mp.trace import build

EVALS = Path(__file__).resolve().parent.parent


class MorningPaper(BaseAgent):
    capabilities = AgentCapabilities(atif=True)

    def __init__(self, *args, writer: str = "claude", model: str | None = None, minutes: float = 25, **kwargs):
        # `--ak model=sonnet` on the command line: Harbor ignores its own -m when the agent comes from a config file.
        if model:
            kwargs["model_name"] = f"{writer}/{model}"
        super().__init__(*args, **kwargs)
        self.writer, self.minutes = writer, minutes

    @staticmethod
    @override
    def name() -> str:
        return "morning-paper"

    @override
    def version(self) -> str:
        return json.loads((EVALS.parent / "extension/manifest.json").read_text())["version"]

    @override
    async def setup(self, environment: BaseEnvironment) -> None:
        for tool in ("node", self.writer):
            if not shutil.which(tool):
                raise RuntimeError(f"`{tool}` is not on your PATH. The evals run it on this computer, signed in to your plan.")

    @override
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        out = self.logs_dir.resolve() / "paper"
        out.mkdir(parents=True, exist_ok=True)
        await environment.download_file("/data/world.json", out / "world.json")
        # A model named as "claude/opus" or plain "opus"; without one the paper is written by the writer's default.
        model = (self.model_name or "").split("/")[-1]
        with (self.logs_dir / "driver.log").open("wb") as log:
            # Its own process group, so a trial that is cut short takes Chrome and the tool down with it.
            p = await asyncio.create_subprocess_exec("node", str(EVALS / "driver/paper.mjs"), "--world", str(out / "world.json"), "--out", str(out), "--writer", self.writer, "--model", model, "--minutes", str(self.minutes),
                                                     stdout=log, stderr=log, start_new_session=True)
            try:
                await p.wait()
            finally:
                if p.returncode is None:
                    os.killpg(p.pid, signal.SIGTERM)
                    await p.wait()
        result_file = out / "result.json"
        result = json.loads(result_file.read_text()) if result_file.exists() else {"error": f"The driver wrote nothing: {(self.logs_dir / 'driver.log').read_text()[-800:]}"}
        trajectory, tools = build(out / "traces", result, self.name(), self.version())
        (self.logs_dir / "trajectory.json").write_text(json.dumps(trajectory.model_dump(mode="json", exclude_none=True), indent=1, ensure_ascii=False))
        (out / "tools.json").write_text(json.dumps(tools))
        m = trajectory.final_metrics
        context.n_input_tokens, context.n_cache_tokens, context.n_output_tokens = m.total_prompt_tokens, m.total_cached_tokens, m.total_completion_tokens
        context.metadata = {"writer": self.writer, "model": trajectory.agent.model_name, "extension": result.get("commit"), "error": result.get("error")}
        result_file.write_text(json.dumps(result, indent=1, ensure_ascii=False))
        await environment.exec("mkdir -p /out", user="root")
        for f in ("result.json", "tools.json"):
            await environment.upload_file(out / f, f"/out/{f}")
