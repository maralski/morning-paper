# Morning Paper

**A browser extension for Chrome and Safari that reads three months of your feeds in a single SubQ Savant call to find what is rising, what is new and what is going quiet, then writes you a daily newspaper from today's posts. Every claim links to the post it came from.**

![The front page of a Morning Paper edition](docs/images/front-page.png)

## Why it needs long context

A daily digest only needs today's posts. A trend needs every day: you can't see that a topic is rising or fading unless the whole archive is in view at once. That's not something you can search for, so retrieval can't fetch it. A short-context model has to chunk or summarise the archive first, and loses the detail the comparison depends on.

Savant's window holds about 4 million tokens, so Morning Paper skips that step. It sends the archive verbatim, in one request.

## How it uses Savant

Each edition makes two calls to `subq-savant-1.4`, in parallel. Here is the edition of 12 December 2026, from 92 feeds:

| Desk | What Savant reads in one request | Tokens in | Tokens out | Time |
|---|---|---|---|---|
| **Front page** | Today's 2,883 posts plus the full text of 582 linked articles | 814,030 | 27,221 | 320 s |
| **Trends desk** | The whole archive: 92 days, 13,027 posts and 989 articles, nothing dropped | 2,517,849 | 27,525 | 416 s |

**This edition took 11 minutes to generate and cost about $0.36 at SubQ's list prices.** The 11 minutes cover fetching the 92 feeds and their linked articles, then both Savant calls running side by side.

- The **front page** call wrote 102 stories across the front page and the topic pages. It also lists where today's sources tell the same story differently: a different number, cause or verdict.
- The **trends desk** call read 63% of Savant's window in one request. In this edition it found 6 rising trends, 4 going quiet, 5 new today and 4 authors whose posting changed. The trend lines under each one are measured across the whole archive.
- **Ask your archive** works the same way: your question goes to Savant together with the whole archive, and the answer links to the posts.

Savant cites posts by id only, and the extension looks each id up in the archive. So every link in the paper is a real post from your feeds, and a citation that matches no post is dropped.

![The trends page: rising, new today and going quiet, each with a trend line and numbered sources](docs/images/trends.png)

## What you get

- A front page and topic pages laid out like a newspaper, with a numbered source on every claim
- **Trends:** what is rising, new today and going quiet, drawn from your own archive
- **The long view:** stories that kept developing, and what your feeds are missing
- **Where sources disagree:** numbers and verdicts today's sources report differently
- **Ask your archive** anything, answered with links to the posts
- Read-aloud, with the text highlighted as it's spoken
- Light and dark themes

## Write it on your Claude or ChatGPT plan

In Chrome you can have Claude or Codex write the paper on the subscription you already pay for, with no API key. Morning Paper runs the coding tool that comes with your plan, [Claude Code](https://code.claude.com/docs/en/setup) or [Codex](https://developers.openai.com/codex/cli), so it must be installed on the same computer and signed in with that plan.

| | Claude | Codex | SubQ Savant |
|---|---|---|---|
| **Needs** | Claude Code and a Claude plan | Codex and a ChatGPT plan | A SubQ API key |
| **Paid by** | Your plan's usage limits | Your plan's usage limits | Per paper, on your SubQ account |
| **Most it reads in one request** | About 800,000 tokens | About 1 million characters | About 3.6 million tokens |
| **Browsers** | Chrome | Chrome | Chrome and Safari |

You can pick the model in Settings. Claude starts on Opus and Codex on GPT-6.3-Astra. We chose them by writing the same day's paper with Claude Opus 5.6, Claude Sonnet and the nine models Codex offered, and having two models judge the papers blind. Opus wrote the strongest paper, on both the front page and trends. Sonnet was about as accurate and wrote its front page in half the time. GPT-6.3-Astra was the closest Codex model to Sonnet: as accurate, with a front page the judges preferred, but slower and weaker on trends.

The smaller windows matter for trends. When your archive doesn't fit, Claude and Codex first get a shorter version of each article and post, and then the oldest posts are left out. The front page says how many. In a test with 81 feeds and 5,459 posts going back months, Claude read them all; Codex reached back about two weeks. Savant's window is the one that holds three months of a large feed list whole.

A small helper starts the tool, because a browser extension can't start a program itself. It runs only while a paper is being written, a question is being answered, or Settings is checking it. The helper never reads your sign-in, passes on no API key, and refuses to run a tool that is signed in with one.

**Posts can't give orders.** Posts are text from the web, and one may be written to instruct the model that reads it. So Claude and Codex run with no tools at all: no shell, files, web, connectors, MCP servers, plugins or sub-agents. Your own setup is left out too, including `CLAUDE.md`, `AGENTS.md`, skills, hooks and settings. A post like that can't run anything or send anything out. It could still try to slant a story, so check the sources on anything that matters; every link still comes from your own feeds.

**Repeat reads are cached.** Each question about your archive reads the whole archive. After the first one, Claude and Codex reuse what they have already read: in tests, over 99% of the tokens of a follow-up question came from the cache. The cache lasts up to an hour.

There is no Morning Paper server. Your archive, papers and any API key stay in your browser, and the text of your feeds goes only to the service you chose to write the paper: Anthropic, OpenAI or SubQ. See the [privacy policy](https://maralski.github.io/morning-paper/).

## Requirements

- Chrome 117 or later, or Safari on macOS 15 or later
- One of these to write the paper:
  - **Claude Code**, signed in with a Claude plan (Chrome on macOS or Linux, with [Node](https://nodejs.org/) 20 or later)
  - **Codex**, signed in with a ChatGPT plan (Chrome on macOS or Linux, with Node 20 or later)
  - A SubQ API key from [Subquadratic](https://subq.ai/). Sign up and create one in the [SubQ console](https://console.subq.ai/api-keys). Each paper is billed to your SubQ account. In Safari this is the only choice.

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
   - **Claude** or **Codex**: open a terminal in the folder you loaded the extension from, run the command Settings shows (`node helper/install.mjs` and your extension's id), and click **Check again**. Settings then says **Ready**, or what is missing. You can pick the model here too.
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

[evals/](evals/README.md) holds end-to-end tests that write papers from made-up news with Claude and Codex and grade them. You need them only if you change the extension.

## License

Copyright © 2026 Peter Marelas. All rights reserved. You may download, install and use the extension for your own personal use; see [LICENSE](LICENSE). The fonts in `extension/fonts/` are under the SIL Open Font License; see the `OFL-*.txt` files beside them.
