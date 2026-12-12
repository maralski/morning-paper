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

There is no Morning Paper server. Your archive, papers and API key stay in your browser, and the text of your feeds goes only to SubQ. See the [privacy policy](https://maralski.github.io/morning-paper/).

## Requirements

- Chrome 117 or later, or Safari on macOS 15 or later
- A SubQ API key from [Subquadratic](https://subq.ai/). Sign up and create one in the [SubQ console](https://console.subq.ai/api-keys). Each paper is billed to your SubQ account.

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

Your archive, papers and key stay in the browser that wrote them. They don't sync between browsers or devices.

## Set up

1. Click the Morning Paper icon to open the paper.
2. Create a key in the [SubQ console](https://console.subq.ai/api-keys) if you don't have one. Open **Settings**, paste the key under **SubQ API key**, and click **Save key**.
3. Under **Feeds**, add RSS or Atom feeds or web pages, or switch on suggested feeds. X and LinkedIn start switched off; switching them on uses the sign-in you already have in that browser.
4. Under **Delivery**, choose the time the paper arrives each day.
5. Click **Write today's paper**. Nothing runs until you do this the first time; after that a new paper arrives every day.

## Update

In Chrome, download the new release and unzip it over the old folder (or pull), then click the reload icon on the Morning Paper card in `chrome://extensions`. In Safari, replace Morning Paper.app in Applications with the new one and open it once. Your archive and settings are kept.

## Uninstall

In Chrome, click **Remove** on the Morning Paper card in `chrome://extensions`. This erases the archive, the papers and your API key. In Safari, untick Morning Paper in **Settings**, then **Extensions**, and move Morning Paper.app from Applications to the Bin.

## License

Copyright © 2026 Peter Marelas. All rights reserved. You may download, install and use the extension for your own personal use; see [LICENSE](LICENSE). The fonts in `extension/fonts/` are under the SIL Open Font License; see the `OFL-*.txt` files beside them.
