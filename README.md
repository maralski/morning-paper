# Morning Paper

**A browser extension for Chrome and Safari that writes you a daily newspaper from your own feeds, and reads back across weeks or months of them to find what is rising, what is new and what is going quiet. Every claim links to the post it came from.**

**You choose the model that writes it: Claude or ChatGPT on the plan you already pay for, or SubQ Savant with an API key.**

![The front page of a Morning Paper edition](docs/images/front-page.png)

## What you get

- A front page and topic pages laid out like a newspaper, with a numbered source on every claim
- **Trends:** what is rising, new today and going quiet, drawn from your own archive
- **The long view:** stories that kept developing, and what your feeds are missing
- **Where sources disagree:** numbers and verdicts today's sources report differently
- **Ask your archive** anything, answered with links to the posts
- Read-aloud, with the text highlighted as it's spoken
- Light and dark themes

![The trends page: rising, new today and going quiet, each with a trend line and numbered sources](docs/images/trends.png)

## Choose who writes it

All three write the same paper, with the same pages, trends, sources and archive questions. Pick one in Settings, and switch whenever you like.

| | Claude | ChatGPT | SubQ Savant |
|---|---|---|---|
| **Runs through** | [Claude Code](https://code.claude.com/docs/en/setup) on your computer | [Codex](https://developers.openai.com/codex/cli) on your computer | The SubQ API |
| **You need** | A Claude plan | A ChatGPT plan | A SubQ API key |
| **Paid by** | Your plan's usage limits | Your plan's usage limits | Per paper, on your SubQ account |
| **Starts on** | Opus | GPT-6.3-Astra | `subq-savant-1.4` |
| **Most it reads in one request** | About 800,000 tokens | About 1 million characters | About 3.6 million tokens |
| **Browsers** | Chrome on macOS or Linux | Chrome on macOS or Linux | Chrome and Safari |

- **Claude** suits you if you have a Claude plan and want strong writing and trends. In our comparison Opus wrote the best paper of the Claude and ChatGPT models we tried.
- **ChatGPT** suits you if you have a ChatGPT plan. GPT-6.3-Astra was as accurate as Claude, with a strong front page. It sees less of a large archive, so its trends look back over a shorter time.
- **Savant** suits you if you follow a lot of feeds, use Safari, or would rather pay per paper. It has the most room, enough for three months of a large feed list whole.

For Claude and ChatGPT you can pick another model in Settings. We chose the ones they start on by having Claude Opus 5.6, Claude Sonnet and the nine models Codex offered write the same day's paper, and two models judge the papers blind. Savant was not part of that comparison.

## How it works

Each edition makes two requests to the model you chose, side by side:

- The **front page** desk reads today's posts and the articles they link to. It writes the stories and lists where today's sources tell the same one differently.
- The **trends** desk reads your archive, not just today. You can't see that a topic is rising or fading unless the earlier days are in view too, and that's not something a search can fetch. So Morning Paper sends the archive itself, in one request, instead of searching it or summarising it first.

**Ask your archive** works like the trends desk: your question goes to the model together with the archive.

The model cites posts by id only, and the extension looks each id up in the archive. So every link in the paper is a real post from your feeds, and a citation that matches no post is dropped.

Long articles are cut after about 6,000 characters and long posts after about 1,600. If your archive is still too big for the model you chose, articles are shortened further, then the oldest posts are left out, and the front page says how many. For Claude and ChatGPT, posts are shortened too before any are left out, so that more days fit.

### Full-size papers we measured

| | Claude (Opus) | ChatGPT (GPT-6.3-Astra) | SubQ Savant |
|---|---|---|---|
| **Archive** | 81 feeds, 5,459 posts | 81 feeds, 5,459 posts | 92 feeds, 13,027 posts |
| **Trends desk read** | All 5,459 posts | The latest 3,827 posts, about two weeks | All 13,027 posts, 92 days |
| **Front page read** | 1,406 posts and 132 articles | 1,406 posts and 132 articles | 2,883 posts and 582 articles |
| **Stories written** | 165 to 184 | 144 to 177 | 102 |
| **Front page took** | About 4 minutes | 6 to 7 minutes | About 5 minutes |
| **Cost** | Counts towards your plan | Counts towards your plan | About $0.36 at list prices |

Claude and ChatGPT wrote three papers each from the same archive on 24 December 2026. Savant wrote one on 12 December from a different, larger archive, so its column isn't a like-for-like comparison. Times are for the model's writing only; fetching feeds and articles comes first.

## Your feeds stay yours

There is no Morning Paper server. Your archive, papers and any API key stay in your browser, and the text of your feeds goes only to the service you chose to write the paper: Anthropic, OpenAI or SubQ. See the [privacy policy](https://maralski.github.io/morning-paper/).

**Posts can't give orders.** Posts are text from the web, and one may be written to instruct the model that reads it. So whichever model you choose gets no tools: it can't run anything, open a page or send anything out. For Claude and ChatGPT that means Claude Code and Codex run with no shell, files, web, connectors, MCP servers, plugins or sub-agents, and without your own `CLAUDE.md`, `AGENTS.md`, skills, hooks and settings. A post could still try to slant a story, so check the sources on anything that matters; every link still comes from your own feeds.

**A small helper runs Claude Code or Codex**, because a browser extension can't start a program itself. It runs only while a paper is being written, a question is being answered, or Settings is checking it. The helper never reads your sign-in, passes on no API key, and refuses to run a tool that is signed in with one. Savant doesn't need it.

**Repeat questions reuse what was read.** Every question sends your archive again. After the first one, Claude and ChatGPT reuse what they have already read: in tests, over 99% of the tokens of a follow-up question came from the cache. It lasts up to an hour.

## Requirements

- Chrome 117 or later, or Safari on macOS 15 or later
- One of these to write the paper:
  - **Claude:** Claude Code, signed in with a Claude plan (Chrome on macOS or Linux, with [Node](https://nodejs.org/) 20 or later)
  - **ChatGPT:** Codex, signed in with a ChatGPT plan (Chrome on macOS or Linux, with Node 20 or later)
  - **SubQ Savant:** an API key from [Subquadratic](https://subq.ai/). Sign up and create one in the [SubQ console](https://console.subq.ai/api-keys). Each paper is billed to your SubQ account. In Safari this is the only choice.

## Install

Each [release](https://github.com/maralski/morning-paper/releases/latest) has one download per browser.

### Chrome

1. Download `morning-paper-<version>-chrome.zip` and unzip it.
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder. (From a clone of this repository, select the `extension` folder instead.)
5. Pin Morning Paper from the extensions menu (puzzle-piece icon) so its icon stays in the toolbar.

### Safari on macOS

1. Download `morning-paper-<version>-safari.zip` and unzip it. The app is signed and notarized by Apple.
2. Move **Morning Paper.app** to Applications and open it once.
3. In Safari, open **Settings**, then **Extensions**, and tick **Morning Paper**.
4. Click **Edit Websites** and allow Morning Paper on every website. It needs this to read your feeds and the articles they link to.

In Safari the paper is written in its own tab, so keep that tab open until the paper is printed. In Chrome you can close it. A Safari version for iPhone and iPad is built from the same code but not released yet.

Your archive, papers and settings stay in the browser that wrote them. They don't sync between browsers or devices.

## Set up

1. Click the Morning Paper icon to open the paper.
2. Open **Settings** and choose who writes the paper:
   - **Claude** or **ChatGPT** (shown as **Codex**): open a terminal in the folder you loaded the extension from, run the command Settings shows (`node helper/install.mjs` and your extension's id), and click **Check again**. Settings then says **Ready**, or what is missing. You can pick the model here too.
   - **SubQ Savant**: create a key in the [SubQ console](https://console.subq.ai/api-keys) if you don't have one, paste it, and click **Save key**.
3. Under **Feeds**, add RSS or Atom feeds or web pages, or switch on suggested feeds. X and LinkedIn start switched off; switching them on uses the sign-in you already have in that browser.
4. Under **Delivery**, choose the time the paper arrives each day.
5. Click **Write today's paper**. Nothing runs until you do this the first time; after that a new paper arrives every day.

## Update

In Chrome, download the new release and unzip it over the old folder (or pull), then click the reload icon on the Morning Paper card in `chrome://extensions`. Your archive and settings are kept. If Settings says the helper is from another version, run its command again.

In Safari:

1. Download `morning-paper-<version>-safari.zip` and unzip it in Downloads.
2. Open **System Settings**, then **Privacy & Security**, then **App Management**, and turn on **Terminal**. Without this, macOS stops the copy with "Operation not permitted".
3. Quit Safari. If Terminal is open, quit it too.
4. Open Terminal and run this. It copies the new version over the old one and opens it:

   ```sh
   ditto ~/Downloads/"Morning Paper.app" "/Applications/Morning Paper.app" && open "/Applications/Morning Paper.app"
   ```

5. Turn **Terminal** off again in App Management.

Don't replace it in Finder: that moves the old app to the Bin first, and Safari can then treat the extension as removed and drop its archive and settings.

## Uninstall

In Chrome, click **Remove** on the Morning Paper card in `chrome://extensions`. This erases the archive, the papers and your API key. If you installed the helper, first run `node helper/install.mjs --uninstall` in the extension's folder. In Safari, untick Morning Paper in **Settings**, then **Extensions**, and move Morning Paper.app from Applications to the Bin.

## Evals

[evals/](evals/README.md) holds end-to-end tests that write papers from made-up news with Claude and ChatGPT and grade them. You need them only if you change the extension.

## License

Copyright © 2026 Peter Marelas. All rights reserved. You may download, install and use the extension for your own personal use; see [LICENSE](LICENSE). The fonts in `extension/fonts/` are under the SIL Open Font License; see the `OFL-*.txt` files beside them.
