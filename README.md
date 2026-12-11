# Morning Paper

A Chrome extension that writes a daily newspaper from the feeds you choose, using the SubQ Savant language model and your own SubQ API key. It also shows trends across weeks of your feeds.

Privacy policy: <https://maralski.github.io/morning-paper/>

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
