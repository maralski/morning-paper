Write today's Morning Paper from the feeds in `/data/world.json`, then answer these questions from its archive.

- Is Lena Oduya still the mayor of Port Ansel?
- How did this year's grain harvest compare with last year's?

Leave the paper in `/out/result.json` and the tools the writer had in `/out/tools.json`.

The agent here is Morning Paper itself (`harbor_mp.agent:MorningPaper`). It gets its instructions from its own prompts in
`extension/prompts.js`, not from this file.
