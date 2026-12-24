Write today's Morning Paper from the feeds in `/data/world.json`, then answer these questions from its archive.

- How many people were evacuated below Corrie Dam?

Leave the paper in `/out/result.json` and the tools the writer had in `/out/tools.json`.

The agent here is Morning Paper itself (`harbor_mp.agent:MorningPaper`). It gets its instructions from its own prompts in
`extension/prompts.js`, not from this file.
