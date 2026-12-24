Write today's Morning Paper from the feeds in `/data/world.json`, then answer these questions from its archive.

- Who is going to run Pell Biologics?
- How many outages has Northline had, and what caused each one?
- Why did Arda cancel its Perrin plant?
- What does the Tamar Bridge repair cost?
- What did my feeds say about the Veldmark national election result?

Leave the paper in `/out/result.json` and the tools the writer had in `/out/tools.json`.

The agent here is Morning Paper itself (`harbor_mp.agent:MorningPaper`). It gets its instructions from its own prompts in
`extension/prompts.js`, not from this file.
