# Morning Paper

**A Chrome extension that reads three months of your feeds in a single SubQ Savant call, then writes you a daily newspaper: what is rising, what is new, what is going quiet, and where your sources disagree. Every claim links to the post it came from.**

![The front page of a Morning Paper edition](docs/images/front-page.png)

## Why it needs long context

A daily digest only needs today's posts. A trend needs every day: you can't see that a topic is rising or fading, or that two sources report different numbers for the same story, unless the whole archive is in view at once. That's not something you can search for, so retrieval can't fetch it. A short-context model has to chunk or summarise the archive first, and loses the detail that the comparison depends on.

Savant's window holds about 4 million tokens, so Morning Paper skips that step. It sends the archive verbatim, in one request.

## How it uses Savant

Each edition makes two calls to `subq-savant-1.4`. Here is the edition of 12 December 2026, from 92 feeds:

| Desk | What Savant reads in one request | Tokens in |
|---|---|---|
| **Front page** | Today's 3,033 posts plus the full text of 469 linked articles | 748,002 |
| **Trends desk** | The whole archive: 92 days, 12,694 posts and 840 articles, nothing dropped | 2,390,677 |

- The **front page** call wrote the front page and a page for each topic: 39,615 tokens out, in 13 minutes. At list prices it cost about $0.09.
- The **trends desk** call reports what is rising, new today and going quiet, the stories that kept developing, and where sources disagree. The trend lines are measured across the whole archive.
- **Ask your archive** works the same way: your question goes to Savant together with the whole archive, and the answer links to the posts.

Savant cites posts by id only, and the extension looks each id up in the archive. So every link in the paper is a real post from your feeds, and a citation that matches no post is dropped.

![The trends page: rising, new today and going quiet, each with a trend line and numbered sources](docs/images/trends.png)

## What you get

- A front page and topic pages laid out like a newspaper, with a numbered source on every claim
- **Trends:** what is rising, new today and going quiet, drawn from your own archive
- **The long view:** stories that kept developing, and what your feeds are missing
- **Where sources disagree:** numbers and verdicts your sources report differently
- **Ask your archive** anything, answered with links to the posts
- Read-aloud, with the text highlighted as it's spoken
- Light and dark themes

There is no Morning Paper server. Your archive, papers and API key stay in your browser, and the text of your feeds goes only to SubQ. See the [privacy policy](https://maralski.github.io/morning-paper/).

## Requirements

- Chrome 117 or later
- A SubQ API key. Each paper is billed to your SubQ account.

## Install

1. Download `morning-paper-<version>.zip` from the [latest release](https://github.com/maralski/morning-paper/releases/latest) and unzip it.
2. In Chrome, open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the unzipped folder. (From a clone of this repository, select the `extension` folder instead.)
5. Pin Morning Paper from the extensions menu (puzzle-piece icon) so its icon stays in the toolbar.

## Set up

1. Click the Morning Paper icon to open the paper.
2. Open **Settings**, paste your SubQ API key under **SubQ API key**, and click **Save key**.
3. Under **Feeds**, add RSS or Atom feeds or web pages, or switch on suggested feeds. X and LinkedIn start switched off; switching them on uses the sign-in you already have in Chrome.
4. Under **Delivery**, choose the time the paper arrives each day.
5. Click **Write today's paper**. Nothing runs until you do this the first time; after that a new paper arrives every day.

## Update

Download the new release and unzip it over the old folder (or pull), then click the reload icon on the Morning Paper card in `chrome://extensions`. Your archive and settings are kept.

## Uninstall

Click **Remove** on the Morning Paper card in `chrome://extensions`. This erases the archive, the papers and your API key.

## License

Copyright © 2026 Peter Marelas. All rights reserved. You may download, install and use the extension for your own personal use; see [LICENSE](LICENSE). The fonts in `extension/fonts/` are under the SIL Open Font License; see the `OFL-*.txt` files beside them.
