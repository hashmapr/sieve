# Sieve 篩

**The internet, sifted.** A personal feed that pulls podcasts, YouTube, arXiv papers and Hacker News into one calm, paper-coloured page — rebuilt automatically every 3 hours.

**Read it:** https://hashmapr.github.io/sieve/

## What it does

- **Sources** (edit `sources.json` to change them):
  - **arXiv** — latest papers in cs.AI, cs.CR, cs.CL
  - **YouTube** — latest videos from Fireship, 3Blue1Brown, LiveOverflow, Veritasium, Kurzgesagt, ThePrimeagen (via channel RSS, no API key)
  - **Podcasts** — Lex Fridman, Huberman Lab, Darknet Diaries, Acquired (RSS)
  - **Hacker News** — top stories above a points threshold
- **One `data/feed.json`** — every item is normalised to the same shape (`id`, `type`, `source`, `title`, `url`, `published`, `summary`, `meta`) and deduped.
- **Reader** — filter by type, search titles/authors/sources/summaries, group by day, bookmark (persisted in `localStorage`), mark-as-read, expand summaries, play podcast episodes inline, jump to PDFs / HN comments.
- **Optional AI gists** — if an OpenAI-compatible API key is configured, each new item gets a one-sentence "what and why" written above its summary.

## How it works

```
sources.json ──► scripts/fetch.py ──► data/feed.json ──► index.html (GitHub Pages)
 (you edit)     (GitHub Actions,       (committed by      (static reader; no backend)
                 every 3 hours)         the bot)
```

- `.github/workflows/sieve.yml` runs on a cron (`17 */3 * * *`), on manual dispatch, and when `scripts/` or `sources.json` change.
- `fetch.py` is **stdlib only** (no pip installs): `urllib`, `xml.etree`, `json`. Each source is fetched independently — one failing feed never blocks the rest; the run only fails if *zero* items were collected.
- The bot commits `data/feed.json` (and `data/gists.json`), which triggers a Pages rebuild.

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
python3 scripts/fetch.py            # refresh data/feed.json (~20 s, network required)
python3 -m unittest discover -s scripts -p "test_*.py"   # 19 pipeline tests
python3 -m http.server 8000         # then open http://localhost:8000
```

Open `tests.html` in the browser for the 36 frontend helper tests.

## Files

```
index.html                 reader shell (masthead, tabs, search, feed)
css/style.css              warm-paper editorial styling
js/core.js                 pure helpers: escaping, time, filtering, grouping (tested)
js/app.js                  data loading, rendering, bookmarks, read state, audio
tests.html                 frontend test runner (36 assertions)
sources.json               which feeds to pull
scripts/fetch.py           stdlib pipeline: fetch → parse → merge → (optional gists) → feed.json
scripts/test_fetch.py      pipeline unit tests (19)
data/feed.json             generated feed (committed by the Action)
data/gists.json            AI gist cache (committed by the Action)
.github/workflows/sieve.yml  cron + manual dispatch workflow
```
