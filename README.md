# Sieve 篩

**The internet, sifted.** A personal feed that pulls podcasts, YouTube, arXiv papers and Hacker News into one calm, paper-coloured page — rebuilt every 3 hours — installable as an app and listenable with your device's own voice.

**Open it:** https://hashmapr.github.io/sieve/
**Install it:** Safari (iPhone): Share → **Add to Home Screen**. Chrome (Android/desktop): the **Install** button in the banner, or menu → Install app.

## What it does

- **Sources** (edit `sources.json` to change them):
  - **arXiv** — latest papers in cs.AI, cs.CR, cs.CL
  - **YouTube** — latest videos from Fireship, 3Blue1Brown, LiveOverflow, Veritasium, Kurzgesagt, ThePrimeagen (channel RSS, no API key)
  - **Podcasts** — Lex Fridman, Huberman Lab, Darknet Diaries, Acquired (RSS)
  - **News** — 11 RSS feeds: BBC (World, Tech), The Guardian (World, Tech), NPR, Al Jazeera, Ars Technica, The Verge, TechCrunch, Wired, MIT Technology Review
  - **Hacker News** — top stories above a points threshold
- **Top — Particle-style clustered stories** — the same event covered by several outlets becomes one story: *"TOP STORY · 3 outlets"* with a briefing, the lead article, and the full coverage list (BBC, Al Jazeera, Wired, …). With an API key the briefing is a neutral AI synthesis of the headlines; without one it's the lead article's first substantive paragraph. See [How "Top" works](#how-top-works-particle-style).
- **Reader** — filter by type, search titles/authors/sources/summaries, group by day, bookmark, mark-as-read, expand summaries, jump to PDFs / HN comments.
- **Stays inside Sieve** — tapping a card opens an in-app sheet instead of leaving the site:
  - **Stories** show the readable article text that the pipeline extracted (with "Open original ↗" / "HN discussion ↗" as secondary buttons).
  - **Papers** show the full abstract (PDF / arXiv links as secondary buttons).
  - **Videos** play in an embedded YouTube player (no-cookie embed) with "Open on YouTube ↗" secondary.
  - **Podcasts** show show notes with an in-app ▶ Listen button.
  - Modified clicks (⌘/Ctrl-click) still open the real URL in a new tab.
- **Sieve Briefing (listen)** — tap **▶ Brief** (or **▶ Read** on any card) and Sieve reads the items on screen aloud with the device's built-in voice: source, title, then the gist or summary. One queue, mini player, pause/resume, next/prev, tap-to-jump, 0.9×–1.5× speed.
- **Podcasts** — **▶ Listen** plays the episode audio itself, with native lock-screen/now-playing controls via MediaSession where the browser supports it.
- **App (PWA)** — web manifest, home-screen icons (incl. maskable), standalone display, app shortcut "Listen to the feed" (`#listen`), install prompts for iOS and Chrome, and a service worker that keeps the shell + last feed available offline.
- **Optional AI gists** — with an OpenAI-compatible API key, each new item gets a one-sentence "what and why" written above its summary (and read first in briefings), and each Top story cluster gets a neutral multi-outlet briefing.

## How it works

```
sources.json ──► scripts/fetch.py ──► data/feed.json ──► index.html (GitHub Pages)
 (you edit)     (GitHub Actions,       (committed by      (PWA reader + listen player;
                 every 3 hours)         the bot)            no backend)
```

- `.github/workflows/sieve.yml` runs on a cron (`17 */3 * * *`), on manual dispatch, and when `scripts/` or `sources.json` change.
- `fetch.py` is **stdlib only** (no pip installs): `urllib`, `xml.etree`, `json`. Each source is fetched independently — one failing feed never blocks the rest; the run only fails if *zero* items were collected.
- **In-app reading:** for each HN story the pipeline also fetches the article and extracts readable paragraphs with a stdlib `HTMLParser` (drops nav/header/footer/scripts, prefers `<article>`/`<main>` blocks, filters UI junk, caps at 4000 chars) into `content`. Sites that block bots or are JS-only simply fall back to an "open original" note. arXiv abstracts are kept up to 1200 chars so the paper reader has the full abstract.
- The bot commits `data/feed.json` (and `data/gists.json`), which triggers a Pages rebuild.

## How "Top" works (Particle-style)

Particle reports news by folding many outlets' coverage of the same event into one story with a short synthesis and a source list. Sieve does the same in three steps, all in `scripts/fetch.py`:

1. **Cluster** — headlines from all `news` feeds (plus identical-title duplicates) are tokenised (stopwords + plurals stripped) and compared with an overlap coefficient (`shared / smaller headline`, needing ≥2 shared distinctive words and ≥0.34 overlap). Greedy clustering plus a merge pass groups the same event; a cluster needs **≥2 distinct outlets** and keeps **one entry per outlet**.
2. **Summarise** — the newest article leads. Its page is fetched and the first substantive paragraph (skipping bylines, datelines, paywalls) becomes the card summary and the fallback briefing. If `OPENAI_API_KEY` is set, the cluster's headlines + lead excerpt are sent to the model for a neutral 2–3 sentence briefing (≤45 words), cached in `data/gists.json` under the cluster id.
3. **Present** — the **Top** tab lists clusters (newest/most-covered first); opening one shows the briefing, the lead article text, a **COVERAGE** list linking every outlet, and an "Open lead article ↗" button. Briefing playback (`▶ Brief`) on the Top tab reads the clusters' briefings in order.

Clusters are capped at 8 per refresh (`--max-clusters`). Because clustering is headline-based, borderline cases (related-but-different stories) can occasionally group together or stay apart; raising/lowering `threshold` in `build_clusters` trades precision for recall.

## Listening details

- **Briefing** uses the Web Speech API (`speechSynthesis`) with a preferred English system voice (Samantha / Google US English / Aria / …). Text is split into ≤220-character sentence chunks so pause/resume works on every browser (including iOS Safari, where `speechSynthesis.pause()` is unreliable — pause cancels, resume re-speaks the current sentence).
- Briefing audio plays while the app is open/foregrounded; for lock-screen listening use **podcast episodes**, which are real audio elements with MediaSession metadata and controls.
- Stories with extracted article text are briefed from the first ~300 characters of the article; papers/videos from gist or summary.
- The queue is whatever is currently filtered on screen: type tab + search + saved view all shape what gets read.

## Add or change sources

Edit `sources.json`:

```jsonc
{
  "arxiv":    [{ "name": "arXiv cs.AI", "query": "cat:cs.AI", "max": 10 }],
  "youtube":  [{ "name": "Fireship", "channel_id": "UCsBjURrPoezykLs9EqgamOA", "max": 4 }],
  "podcasts": [{ "name": "Lex Fridman Podcast", "feed": "https://lexfridman.com/feed/podcast/", "max": 3 }],
  "hackernews": { "enabled": true, "max": 12, "min_points": 80, "scan": 30 }
}
```

- YouTube: `channel_id` is the `UC…` id (view-source on the channel page → `"channelId"`).
- Podcasts: any RSS feed with audio enclosures.
- arXiv: any [API query](https://info.arxiv.org/help/api/user-manual.html) (`cat:cs.LG`, `au:hinton`, `all:"prompt injection"`).
- Any source can be disabled with `"enabled": false`.

## Enable AI gists (optional)

The workflow reads three repository settings:

| Setting | Kind | Example |
|---|---|---|
| `OPENAI_API_KEY` | secret | `sk-…` / `gsk_…` |
| `OPENAI_BASE_URL` | variable | `https://api.groq.com/openai/v1` |
| `OPENAI_MODEL` | variable | `llama-3.1-8b-instant` |

```bash
gh secret set OPENAI_API_KEY --repo hashmapr/sieve        # paste key when prompted
gh variable set OPENAI_BASE_URL --repo hashmapr/sieve --body "https://api.groq.com/openai/v1"
gh variable set OPENAI_MODEL --repo hashmapr/sieve --body "llama-3.1-8b-instant"
```

Without a key everything still works — gists are simply skipped. With a key, up to 24 new gists are generated per run (override with `MAX_GISTS_PER_RUN`), cached in `data/gists.json`, and reused across runs. API errors fail open (3 strikes and the run continues without gists).

## Run locally

```bash
python3 scripts/fetch.py            # refresh data/feed.json (~60 s, network required)
python3 -m unittest discover -s scripts -p "test_*.py"   # 33 pipeline tests
python3 -m http.server 8000         # then open http://localhost:8000
```

Open `tests.html` in the browser for the 58 frontend helper tests. Service workers only register on `https://` or `localhost`.

## Files

```
index.html                 app shell (masthead, tabs, search, feed, mini player, listen sheet, install banner)
manifest.webmanifest       PWA manifest (standalone, icons, "Listen" shortcut)
sw.js                      service worker: cached shell + network-first feed for offline
css/style.css              warm-paper editorial styling + player/sheet/install UI
js/core.js                 pure helpers: escaping, time, filtering, grouping, speech chunking (tested)
js/player.js               SievePlayer: device-voice briefing (speechSynthesis) + podcast audio + MediaSession
js/app.js                  data loading, rendering, bookmarks, read state, player UI wiring
js/pwa.js                  service worker registration + install prompts
icons/                     icon-192, icon-512, icon-maskable-512, apple-touch-icon-180
tests.html                 frontend test runner (58 assertions)
sources.json               which feeds to pull
scripts/fetch.py           stdlib pipeline: fetch → parse → merge → cluster → (optional gists) → feed.json
scripts/test_fetch.py      pipeline unit tests (33)
data/feed.json             generated feed + top-story clusters (committed by the Action)
data/gists.json            AI gist cache (committed by the Action)
.github/workflows/sieve.yml  cron + manual dispatch workflow
```
