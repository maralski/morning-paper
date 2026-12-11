# Morning Paper

A Chrome extension that writes a daily newspaper from the feeds you choose, using the SubQ Savant language model and your own SubQ API key. It also shows trends across weeks of your feeds.

Privacy policy: <https://maralski.github.io/morning-paper/>

## How it uses Savant

Morning Paper is built on Subquadratic's SubQ Savant model (`subq-savant-1.4`), whose context window holds about 4 million tokens: millions of words in one read. Each paper takes two Savant calls:

- **Front page:** today's posts plus the full text of the articles they link to, up to about 900,000 tokens. Savant writes the front page and topic pages and cites the post behind every claim.
- **Trends desk:** your whole archive, weeks or months of posts and articles, up to about 3.6 million tokens in a single call. Savant reports what is rising, new or going quiet, the stories that kept developing, and where your sources disagree.

**Ask your archive** works the same way: your question goes to Savant together with the whole archive.

The benefit is the long context. A model with a smaller window has to sample, chunk or summarise your feeds first, so it can lose the detail that a trend or a disagreement depends on. Savant reads everything verbatim in one pass. That's why the paper can compare today with last month and link every claim to the post it came from.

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
