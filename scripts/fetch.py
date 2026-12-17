#!/usr/bin/env python3
"""Sieve — pull podcasts, YouTube, arXiv and Hacker News into one feed.json.

Stdlib only. Run locally or from GitHub Actions:

    python3 scripts/fetch.py

Config lives in sources.json (edit it to change sources).
Output goes to data/feed.json; optional AI one-liners go to data/gists.json.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = "Sieve/1.0 (+https://github.com/hashmapr/sieve)"
BROWSER_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
TIMEOUT = 25
RETRIES = 2

NS = {
    "a": "http://www.w3.org/2005/Atom",
    "yt": "http://www.youtube.com/xml/schemas/2015",
    "media": "http://search.yahoo.com/mrss/",
    "itunes": "http://www.itunes.com/dtds/podcast-1.0.dtd",
}


# --------------------------------------------------------------------------- io
def http_get(url: str, timeout: int = TIMEOUT, retries: int = RETRIES) -> bytes:
    last: Exception | None = None
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": UA, "Accept-Encoding": "identity"}
            )
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = e
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
    raise last if last is not None else RuntimeError("request failed")


# ----------------------------------------------------------------- text helpers
def collapse(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def strip_html(s: str) -> str:
    s = s or ""
    s = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", s)
    s = html.unescape(s)
    s = re.sub(r"(?is)<br\s*/?>|</p>|</li>|</div>|</h\d>", " ", s)
    s = re.sub(r"(?s)<[^>]+>", " ", s)
    s = html.unescape(s).replace("\u00a0", " ")
    return collapse(s)


def truncate(text: str, limit: int = 300) -> str:
    text = collapse(text)
    if len(text) <= limit:
        return text
    cut = text[:limit]
    if " " in cut:
        cut = cut.rsplit(" ", 1)[0]
    return cut.rstrip(" ,;:-–—") + "…"


def to_iso(value: str) -> str | None:
    """RFC-822 (RSS) or ISO-8601 (Atom) -> 'YYYY-MM-DDTHH:MM:SSZ'."""
    value = (value or "").strip()
    if not value:
        return None
    try:
        dt = parsedate_to_datetime(value)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except Exception:  # noqa: BLE001
        pass
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except Exception:  # noqa: BLE001
        return None


def parse_duration(value: str) -> int | None:
    """Seconds, 'MM:SS' or 'HH:MM:SS' -> int seconds."""
    value = (value or "").strip()
    if not value:
        return None
    if re.fullmatch(r"\d+(\.\d+)?", value):
        return int(float(value))
    parts = value.split(":")
    try:
        nums = [int(float(p)) for p in parts]
    except ValueError:
        return None
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    if len(nums) == 3:
        return nums[0] * 3600 + nums[1] * 60 + nums[2]
    return None


def now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


# ------------------------------------------------- readable-text extraction (stdlib)
class _ReadableParser(HTMLParser):
    """Collect visible text blocks from HTML, dropping chrome (nav/header/footer/…)."""

    SKIP = {"script", "style", "noscript", "nav", "header", "footer", "aside", "form",
            "svg", "iframe", "figure", "figcaption", "template", "button", "select",
            "textarea", "video", "audio", "canvas", "title"}
    BLOCK = {"p", "div", "section", "article", "main", "li", "h1", "h2", "h3", "h4",
             "h5", "h6", "blockquote", "pre", "td", "th", "dd", "dt"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.content_depth = 0   # inside <article> or <main>
        self.blocks: list[tuple[bool, str]] = []
        self._buf: list[str] = []

    def _flush(self):
        text = collapse(" ".join(self._buf)) if self._buf else ""
        if text:
            self.blocks.append((self.content_depth > 0, text))
        self._buf = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in self.SKIP:
            self.skip_depth += 1
            return
        if tag in ("article", "main"):
            self.content_depth += 1
        if tag in self.BLOCK:
            self._flush()

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in self.SKIP:
            if self.skip_depth:
                self.skip_depth -= 1
            return
        if tag in ("article", "main"):
            if self.content_depth:
                self.content_depth -= 1
        if tag in self.BLOCK:
            self._flush()

    def handle_data(self, data):
        if self.skip_depth:
            return
        if data and data.strip():
            self._buf.append(data)

    def close(self):
        super().close()
        self._flush()


def extract_readable_text(html_text: str, limit: int = 4000) -> tuple[str, bool]:
    """HTML -> paragraphs joined by blank lines. Prefers <article>/<main> content.
    Returns (text, truncated)."""
    parser = _ReadableParser()
    try:
        parser.feed(html_text or "")
        parser.close()
    except Exception:  # noqa: BLE001
        parser.close()
    blocks = parser.blocks
    preferred = [t for in_content, t in blocks if in_content]
    if sum(len(t) for t in preferred) >= 400:
        use = preferred
    else:
        use = [t for _, t in blocks]

    paras: list[str] = []
    junk = re.compile(
        r"^((copy (url|link) to clipboard|copied!?|share( this( page| article)?)?|tweet|menu|search|close|"
        r"skip to (main )?content|advertisement|sign in|log in|log out|subscribe( to .*)?|read more|"
        r"continue reading|photo:.*|image:.*|getty images)\s*)+$",
        re.I,
    )
    for t in use:
        if len(t) < 20:
            continue
        if junk.match(t.strip()):
            continue
        if paras and paras[-1] == t:
            continue
        paras.append(t)

    text = "\n\n".join(paras)
    truncated = False
    if len(text) > limit:
        cut = text[:limit]
        sp = cut.rfind(" ")
        if sp > int(limit * 0.7):
            cut = cut[:sp]
        text = cut.rstrip(" ,;:-–—") + "…"
        truncated = True
    return text, truncated


def fetch_readable(url: str, limit: int = 4000, timeout: int = 15):
    """Fetch an HTML page and return (text, truncated) or None."""
    if not url or not re.match(r"^https?://", url):
        return None
    try:
        req = urllib.request.Request(url, headers={
            "User-Agent": BROWSER_UA,
            "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
            "Accept-Encoding": "identity",
        })
        with urllib.request.urlopen(req, timeout=timeout) as r:
            ctype = (r.headers.get("Content-Type") or "").lower()
            if "html" not in ctype:
                return None
            raw = r.read(600_000)
            charset = r.headers.get_content_charset() or "utf-8"
    except Exception:  # noqa: BLE001
        return None
    try:
        html_text = raw.decode(charset, "ignore")
    except LookupError:
        html_text = raw.decode("utf-8", "ignore")
    text, truncated = extract_readable_text(html_text, limit)
    if len(text) < 120:
        return None
    return text, truncated


# -------------------------------------------------------------------- parsers
def parse_arxiv(xml_bytes: bytes, source_name: str, limit: int = 10) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    items: list[dict] = []
    for e in root.findall("a:entry", NS)[:limit]:
        raw_id = (e.findtext("a:id", "", NS) or "").strip()
        aid = raw_id.rsplit("/abs/", 1)[-1]
        base_id = re.sub(r"v\d+$", "", aid)
        title = collapse(e.findtext("a:title", "", NS))
        summary = collapse(e.findtext("a:summary", "", NS))
        published = to_iso(e.findtext("a:published", "", NS))
        authors = [collapse(a.findtext("a:name", "", NS)) for a in e.findall("a:author", NS)]
        authors = [a for a in authors if a]
        author_str = ", ".join(authors[:4]) + (", et al." if len(authors) > 4 else "")
        pdf = None
        for link in e.findall("a:link", NS):
            if (link.get("title") or "").lower() == "pdf" or link.get("type") == "application/pdf":
                pdf = link.get("href")
        if not title or not published or not aid:
            continue
        items.append(
            {
                "id": "paper:" + base_id,
                "type": "paper",
                "source": source_name,
                "title": title,
                "url": f"https://arxiv.org/abs/{aid}",
                "published": published,
                "summary": truncate(summary, 1200),
                "meta": {
                    "authors": author_str,
                    "pdf": pdf or f"https://arxiv.org/pdf/{aid}",
                    "arxiv": aid,
                },
            }
        )
    return items


def parse_youtube(xml_bytes: bytes, source_name: str, limit: int = 4) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    channel_title = collapse(root.findtext("a:title", "", NS)) or source_name
    items: list[dict] = []
    for e in root.findall("a:entry", NS)[:limit]:
        vid = (e.findtext("yt:videoId", "", NS) or "").strip()
        title = collapse(e.findtext("a:title", "", NS))
        published = to_iso(e.findtext("a:published", "", NS))
        link = e.find("a:link[@rel='alternate']", NS)
        url = link.get("href") if link is not None else (
            f"https://www.youtube.com/watch?v={vid}" if vid else None
        )
        desc = ""
        views = None
        group = e.find("media:group", NS)
        if group is not None:
            desc = strip_html(group.findtext("media:description", "", NS))
            stats = group.find("media:statistics", NS)
            raw_views = (stats.get("views") if stats is not None else None) or ""
            if raw_views:
                try:
                    views = int(raw_views)
                except ValueError:
                    views = None
        if not title or not published or not url:
            continue
        items.append(
            {
                "id": f"video:{vid or url}",
                "type": "video",
                "source": channel_title,
                "title": title,
                "url": url,
                "published": published,
                "summary": truncate(desc, 260),
                "image": f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg" if vid else None,
                "meta": {"channel": channel_title, "views": views},
            }
        )
    return items


def parse_podcast(xml_bytes: bytes, source_name: str, limit: int = 3) -> list[dict]:
    root = ET.fromstring(xml_bytes)
    ch = root.find("channel")
    if ch is None:
        return []
    channel_title = collapse(ch.findtext("title", "")) or source_name
    art = None
    art_el = ch.find("itunes:image", NS)
    if art_el is not None:
        art = art_el.get("href")
    if not art:
        img = ch.find("image")
        if img is not None:
            art = (img.findtext("url") or "").strip() or None
    items: list[dict] = []
    for it in ch.findall("item")[:limit]:
        title = collapse(it.findtext("title", ""))
        link = (it.findtext("link", "") or "").strip()
        guid = (it.findtext("guid", "") or link or title).strip()
        published = to_iso(it.findtext("pubDate", ""))
        desc_raw = it.findtext("description", "") or it.findtext(
            "{http://purl.org/rss/1.0/modules/content/}encoded", ""
        )
        desc = strip_html(desc_raw)
        dur = parse_duration(it.findtext("itunes:duration", "", NS))
        enc = it.find("enclosure")
        audio = None
        if enc is not None and (enc.get("type") or "").startswith("audio"):
            audio = enc.get("url")
        if not title or not published:
            continue
        items.append(
            {
                "id": "podcast:" + hashlib.sha1(guid.encode("utf-8")).hexdigest()[:16],
                "type": "podcast",
                "source": channel_title,
                "title": title,
                "url": link or audio or "",
                "published": published,
                "summary": truncate(desc, 300),
                "image": art,
                "meta": {"duration": dur, "audio": audio},
            }
        )
    return items


def hn_to_entry(it: dict | None, cfg: dict) -> dict | None:
    if not it or it.get("type") != "story":
        return None
    if (it.get("score") or 0) < int(cfg.get("min_points", 60)):
        return None
    sid = it.get("id")
    title = collapse(it.get("title") or "")
    ts = it.get("time")
    if not sid or not title or not ts:
        return None
    url = it.get("url") or f"https://news.ycombinator.com/item?id={sid}"
    try:
        domain = urllib.parse.urlparse(url).netloc.replace("www.", "")
    except Exception:  # noqa: BLE001
        domain = ""
    published = datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "id": f"story:{sid}",
        "type": "story",
        "source": "Hacker News",
        "title": title,
        "url": url,
        "published": published,
        "summary": "",
        "meta": {
            "points": it.get("score") or 0,
            "comments": it.get("descendants") or 0,
            "domain": domain,
            "hn": f"https://news.ycombinator.com/item?id={sid}",
        },
    }


# ------------------------------------------------------------- network fetchers
def fetch_arxiv(src: dict) -> list[dict]:
    params = urllib.parse.urlencode(
        {
            "search_query": src["query"],
            "start": 0,
            "max_results": int(src.get("max", 10)),
            "sortBy": "submittedDate",
            "sortOrder": "descending",
        }
    )
    raw = http_get("https://export.arxiv.org/api/query?" + params)
    return parse_arxiv(raw, src.get("name", src["query"]), int(src.get("max", 10)))


def fetch_youtube(src: dict) -> list[dict]:
    url = "https://www.youtube.com/feeds/videos.xml?" + urllib.parse.urlencode(
        {"channel_id": src["channel_id"]}
    )
    raw = http_get(url)
    return parse_youtube(raw, src.get("name", "YouTube"), int(src.get("max", 4)))


def fetch_podcast(src: dict) -> list[dict]:
    raw = http_get(src["feed"], timeout=30)
    return parse_podcast(raw, src.get("name", "Podcast"), int(src.get("max", 3)))


def enrich_story_pages(entries: list[dict], limit: int = 4000) -> list[dict]:
    """Attach readable article text to story entries so Sieve can show it in-app."""
    def grab(entry):
        if entry["url"] == (entry.get("meta") or {}).get("hn"):
            return None
        return fetch_readable(entry["url"], limit=limit)

    with ThreadPoolExecutor(max_workers=6) as ex:
        results = list(ex.map(grab, entries))
    for entry, res in zip(entries, results):
        if not res:
            continue
        text, truncated = res
        entry["content"] = text
        entry.setdefault("meta", {})["truncated"] = truncated
    return entries


def fetch_hn(cfg: dict) -> list[dict]:
    top = json.loads(http_get("https://hacker-news.firebaseio.com/v0/topstories.json"))
    ids = list(top)[: int(cfg.get("scan", 30))]
    max_n = int(cfg.get("max", 12))

    def get(sid):
        try:
            return json.loads(
                http_get(f"https://hacker-news.firebaseio.com/v0/item/{sid}.json", timeout=15, retries=1)
            )
        except Exception:  # noqa: BLE001
            return None

    with ThreadPoolExecutor(max_workers=6) as ex:
        stories = list(ex.map(get, ids))

    out: list[dict] = []
    for it in stories:
        entry = hn_to_entry(it, cfg)
        if entry:
            out.append(entry)
        if len(out) >= max_n:
            break
    return enrich_story_pages(out)


# ------------------------------------------------------------------- merging
def _sort_key(it: dict):
    try:
        return datetime.strptime(it["published"], "%Y-%m-%dT%H:%M:%SZ")
    except Exception:  # noqa: BLE001
        return datetime.min


def merge_items(items: list[dict], limit: int = 150) -> list[dict]:
    """Newest first, dedupe by id (first occurrence wins), cap at limit."""
    ordered = sorted(items, key=_sort_key, reverse=True)
    seen: set[str] = set()
    out: list[dict] = []
    for it in ordered:
        iid = it.get("id")
        if not iid or iid in seen:
            continue
        seen.add(iid)
        out.append(it)
        if len(out) >= limit:
            break
    return out


# ------------------------------------------------------------ optional AI gists
GIST_PROMPT = (
    "You are the editor of a personal reading feed about AI, security and technology. "
    "In ONE plain sentence of at most 22 words, say what this is and why a curious reader might care. "
    "No hype, no 'this article', no questions, no quotes. Plain text only."
)


def llm_config() -> dict | None:
    key = (os.environ.get("OPENAI_API_KEY") or "").strip()
    if not key:
        return None
    base = (os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").strip().rstrip("/")
    model = (os.environ.get("OPENAI_MODEL") or "gpt-4o-mini").strip()
    return {"key": key, "base": base, "model": model}


def make_gist(llm: dict, item: dict) -> str | None:
    content = (
        f"Title: {item['title']}\n"
        f"Type: {item['type']} from {item['source']}\n"
        f"Excerpt: {(item.get('summary') or '')[:900]}"
    )
    body = json.dumps(
        {
            "model": llm["model"],
            "messages": [
                {"role": "system", "content": GIST_PROMPT},
                {"role": "user", "content": content},
            ],
            "temperature": 0.2,
            "max_tokens": 64,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        llm["base"] + "/chat/completions",
        data=body,
        headers={
            "Authorization": "Bearer " + llm["key"],
            "Content-Type": "application/json",
            "User-Agent": UA,
        },
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        data = json.loads(r.read())
    text = collapse(data["choices"][0]["message"]["content"])
    return truncate(text, 180) or None


def enrich_gists(items: list[dict], cache: dict, make_fn, limit: int = 24, log=print) -> int:
    """Attach cached gists; generate up to `limit` new ones. Fail-open, 3 strikes."""
    added = 0
    fails = 0
    for it in items:
        cached = cache.get(it["id"])
        if cached and cached.get("gist"):
            it["gist"] = cached["gist"]
            continue
        if added >= limit or fails >= 3:
            continue
        if it.get("type") == "story" or len(it.get("summary") or "") < 40:
            continue
        try:
            g = make_fn(it)
        except Exception as e:  # noqa: BLE001
            fails += 1
            log(f"  gist error ({type(e).__name__}): {str(e)[:120]}")
            continue
        if g:
            it["gist"] = g
            cache[it["id"]] = {"gist": g, "at": now_iso()}
            added += 1
    return added


def prune_gists(cache: dict, items: list[dict]) -> dict:
    ids = {it["id"] for it in items}
    return {k: v for k, v in cache.items() if k in ids}


# ------------------------------------------------------------------------ main
def load_json(path: str, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return default


def write_json(path: str, payload) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def main() -> int:
    ap = argparse.ArgumentParser(description="Refresh the Sieve feed")
    ap.add_argument("--config", default=os.path.join(ROOT, "sources.json"))
    ap.add_argument("--out", default=os.path.join(ROOT, "data", "feed.json"))
    ap.add_argument("--gists", default=os.path.join(ROOT, "data", "gists.json"))
    ap.add_argument("--limit", type=int, default=150)
    ap.add_argument("--no-llm", action="store_true")
    args = ap.parse_args()

    config = load_json(args.config, None)
    if not isinstance(config, dict):
        print(f"error: cannot read config {args.config}", file=sys.stderr)
        return 1

    collected: list[dict] = []
    errors: list[str] = []

    for i, src in enumerate(config.get("arxiv", [])):
        if src.get("enabled", True) is False:
            continue
        try:
            got = fetch_arxiv(src)
            collected += got
            print(f"arxiv   {src.get('name', src.get('query')):<30} {len(got):>3} items")
        except Exception as e:  # noqa: BLE001
            errors.append(f"arxiv {src.get('name')}: {e}")
            print(f"arxiv   {src.get('name', src.get('query')):<30} FAILED {type(e).__name__}: {str(e)[:100]}")
        if i < len(config.get("arxiv", [])) - 1:
            time.sleep(3)  # arXiv API asks for ~3s between calls

    for src in config.get("youtube", []):
        if src.get("enabled", True) is False:
            continue
        try:
            got = fetch_youtube(src)
            collected += got
            print(f"youtube {src.get('name', '?'):<30} {len(got):>3} items")
        except Exception as e:  # noqa: BLE001
            errors.append(f"youtube {src.get('name')}: {e}")
            print(f"youtube {src.get('name', '?'):<30} FAILED {type(e).__name__}: {str(e)[:100]}")

    for src in config.get("podcasts", []):
        if src.get("enabled", True) is False:
            continue
        try:
            got = fetch_podcast(src)
            collected += got
            print(f"podcast {src.get('name', '?'):<30} {len(got):>3} items")
        except Exception as e:  # noqa: BLE001
            errors.append(f"podcast {src.get('name')}: {e}")
            print(f"podcast {src.get('name', '?'):<30} FAILED {type(e).__name__}: {str(e)[:100]}")

    hn_cfg = config.get("hackernews") or {}
    if hn_cfg.get("enabled", True):
        try:
            got = fetch_hn(hn_cfg)
            collected += got
            print(f"hn      {'top stories':<30} {len(got):>3} items")
        except Exception as e:  # noqa: BLE001
            errors.append(f"hackernews: {e}")
            print(f"hn      {'top stories':<30} FAILED {type(e).__name__}: {str(e)[:100]}")

    items = merge_items(collected, args.limit)
    if not items:
        print("error: no items fetched; keeping existing feed", file=sys.stderr)
        return 1

    gists_payload = load_json(args.gists, {"gists": {}})
    cache = gists_payload.get("gists") if isinstance(gists_payload, dict) else {}
    cache = cache if isinstance(cache, dict) else {}

    llm = None if args.no_llm else llm_config()
    if llm:
        limit = int(os.environ.get("MAX_GISTS_PER_RUN", "24"))
        added = enrich_gists(items, cache, lambda it: make_gist(llm, it), limit=limit)
        print(f"gists   model={llm['model']}  new={added}  cached={sum(1 for i in items if i.get('gist'))}")
    else:
        for it in items:
            c = cache.get(it["id"])
            if c and c.get("gist"):
                it["gist"] = c["gist"]
    cache = prune_gists(cache, items)
    write_json(args.gists, {"gists": cache})

    by_type: dict[str, int] = {}
    by_source: dict[str, int] = {}
    for it in items:
        by_type[it["type"]] = by_type.get(it["type"], 0) + 1
        by_source[it["source"]] = by_source.get(it["source"], 0) + 1

    write_json(
        args.out,
        {
            "generatedAt": now_iso(),
            "count": len(items),
            "byType": by_type,
            "bySource": by_source,
            "errors": errors,
            "items": items,
        },
    )
    print(f"wrote   {args.out}  ({len(items)} items)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
