# Tele24

A clean, black-and-white teleprompter. Save scripts in folders and read them word for word, or record freestyle from **cue cards**: one card per subtopic, each with a title and a few bullet points.

## What it does

- **Folders and scripts:** make folders, paste or type scripts, search them, and move them between folders. Everything autosaves.
- **Prompter:** smooth scrolling with speed 1–12, text sizes from 24 to 160px, an adjustable reading line, line spacing, text width, a countdown, black or white background, and mirror or upside-down modes for glass rigs.
- **Cue cards:** build 5–6 cards, each with a title and bullet points, then press **Present**. One card fills the screen at a time; move with ←/→, Space, Page Up/Down (presentation clickers), the mouse wheel, a click on either half of the screen, or a swipe. Number keys jump to a card, + and − resize the text, and a recording clock runs in the corner.
- **Elgato Prompter / second screen:** press **On my Prompter**. The script opens in its own window on the second screen (placed automatically in Chrome and Edge when you allow window management). Click **Fill this screen** on it, then run everything from the remote on your main screen. Mirror stays off, because the Elgato Prompter's glass flips the image for you.
- **Controls:** tap the text or press Space to play or pause. ↑↓ change speed, + and − change size, ←→ jump, M mirrors, R goes back to the top, Esc exits. Most Bluetooth presentation remotes work too.
- **Works offline** and can be installed to your home screen. The screen stays awake while you read.

## Today's ideas (vidIQ + Claude)

Press **✨ Today's ideas**. Tele24's Worker asks Claude to research what's going viral in your niche through vidIQ's MCP server (trending videos, outliers, transcripts, keyword research), then write original teleprompter scripts that borrow the angle and structure, never the words. Scripts land in a **Daily ideas** folder with research notes (why it's hot, source videos, claims to check before recording).

It needs three secrets on the `tele24` Worker (Cloudflare dashboard → Workers → tele24 → Settings → Variables and Secrets):

| Secret | Where it comes from |
|---|---|
| `ANTHROPIC_API_KEY` | console.anthropic.com → API keys |
| `VIDIQ_API_KEY` | app.vidiq.com → Account Settings → MCP → create an API key |
| `APP_PASSCODE` | any passcode you choose; you type it once in the app so nobody else can spend your credits |

Optional: `CLAUDE_MODEL` (defaults to `claude-sonnet-5-5`). Each run uses vidIQ credits and Claude API tokens.

## Where your scripts live

Scripts are stored in your browser on this device (IndexedDB). Use **Backup** to download a copy, and **Import** to bring it into another browser or computer.

## Develop

```bash
npm install
npm run dev      # local dev server
npm run build    # type-check and build to dist/
```

## Deploy

Cloudflare Workers Builds is connected to this repo. Every push to `main` runs `npm run build` and `npx wrangler deploy`, which publishes `dist/` as static assets (see `wrangler.jsonc`).
