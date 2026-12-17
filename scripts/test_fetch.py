"""Unit tests for scripts/fetch.py — run with:

    python3 -m unittest discover -s scripts -p "test_*.py" -v
"""
import hashlib
import os
import sys
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch  # noqa: E402

YOUTUBE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"
      xmlns:media="http://search.yahoo.com/mrss/"
      xmlns="http://www.w3.org/2005/Atom">
  <title>Fireship</title>
  <entry>
    <id>yt:video:abc12345678</id>
    <yt:videoId>abc12345678</yt:videoId>
    <title>Testing things &amp; stuff</title>
    <link rel="alternate" href="https://www.youtube.com/watch?v=abc12345678"/>
    <published>2026-12-16T21:15:00+00:00</published>
    <media:group>
      <media:description>Hello &lt;b&gt;world&lt;/b&gt; line one.

Line two</media:description>
      <media:statistics views="1325172"/>
    </media:group>
  </entry>
</feed>
"""

PODCAST_XML = """<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Test Podcast</title>
    <itunes:image href="https://example.com/art.jpg"/>
    <item>
      <title>Episode One</title>
      <link>https://example.com/ep1</link>
      <guid isPermaLink="false">guid-1</guid>
      <pubDate>Tue, 01 Dec 2026 22:43:29 +0000</pubDate>
      <description><![CDATA[<p>First <strong>paragraph</strong> here.</p><p>Sponsors: <a href="https://x">X</a></p>]]></description>
      <itunes:duration>1:02:03</itunes:duration>
      <enclosure url="https://example.com/ep1.mp3" type="audio/mpeg" length="123"/>
    </item>
  </channel>
</rss>
"""

ARXIV_XML = """<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2612.27231v2</id>
    <title>Noisy Latent
    Semantics</title>
    <published>2026-12-16T18:59:56Z</published>
    <summary>  An abstract about   things. </summary>
    <author><name>Ada Lovelace</name></author>
    <author><name>Alan Turing</name></author>
    <link href="http://arxiv.org/abs/2612.27231v2" rel="alternate" type="text/html"/>
    <link title="pdf" href="http://arxiv.org/pdf/2612.27231v2" rel="related" type="application/pdf"/>
  </entry>
</feed>
"""


class TestTextHelpers(unittest.TestCase):
    def test_strip_html_handles_markup_and_entities(self):
        self.assertEqual(
            fetch.strip_html("<p>First <strong>paragraph</strong> here.</p><p>Bye</p>"),
            "First paragraph here. Bye",
        )
        self.assertEqual(fetch.strip_html("Hello &lt;b&gt;world&lt;/b&gt; ok"), "Hello world ok")
        self.assertEqual(fetch.strip_html("a &amp; b\u00a0c"), "a & b c")
        self.assertEqual(fetch.strip_html("<script>evil()</script>safe"), "safe")

    def test_truncate_respects_words(self):
        text = "word " * 100
        out = fetch.truncate(text, 50)
        self.assertLessEqual(len(out), 51)
        self.assertTrue(out.endswith("…"))
        self.assertNotIn("  ", out)
        self.assertEqual(fetch.truncate("short", 50), "short")

    def test_parse_duration(self):
        self.assertEqual(fetch.parse_duration("1:02:03"), 3723)
        self.assertEqual(fetch.parse_duration("46:10"), 2770)
        self.assertEqual(fetch.parse_duration("3600"), 3600)
        self.assertEqual(fetch.parse_duration("3600.0"), 3600)
        self.assertIsNone(fetch.parse_duration(""))
        self.assertIsNone(fetch.parse_duration("abc"))
        self.assertIsNone(fetch.parse_duration("1:2:3:4"))

    def test_to_iso(self):
        self.assertEqual(fetch.to_iso("Tue, 01 Dec 2026 22:43:29 +0000"), "2026-12-01T22:43:29Z")
        self.assertEqual(fetch.to_iso("Tue, 01 Dec 2026 17:43:29 -0500"), "2026-12-01T22:43:29Z")
        self.assertEqual(fetch.to_iso("2026-12-16T21:15:00+00:00"), "2026-12-16T21:15:00Z")
        self.assertEqual(fetch.to_iso("2026-12-16T18:59:56Z"), "2026-12-16T18:59:56Z")
        self.assertIsNone(fetch.to_iso(""))
        self.assertIsNone(fetch.to_iso("not a date"))


class TestParsers(unittest.TestCase):
    def test_parse_youtube(self):
        items = fetch.parse_youtube(YOUTUBE_XML.encode(), "fallback", 5)
        self.assertEqual(len(items), 1)
        it = items[0]
        self.assertEqual(it["id"], "video:abc12345678")
        self.assertEqual(it["type"], "video")
        self.assertEqual(it["source"], "Fireship")
        self.assertEqual(it["title"], "Testing things & stuff")
        self.assertEqual(it["url"], "https://www.youtube.com/watch?v=abc12345678")
        self.assertEqual(it["published"], "2026-12-16T21:15:00Z")
        self.assertEqual(it["summary"], "Hello world line one. Line two")
        self.assertEqual(it["image"], "https://i.ytimg.com/vi/abc12345678/mqdefault.jpg")
        self.assertEqual(it["meta"]["views"], 1325172)

    def test_parse_youtube_limit(self):
        items = fetch.parse_youtube(YOUTUBE_XML.encode(), "fallback", 0)
        self.assertEqual(items, [])

    def test_parse_podcast(self):
        items = fetch.parse_podcast(PODCAST_XML.encode(), "fallback", 3)
        self.assertEqual(len(items), 1)
        it = items[0]
        expected_id = "podcast:" + hashlib.sha1(b"guid-1").hexdigest()[:16]
        self.assertEqual(it["id"], expected_id)
        self.assertEqual(it["type"], "podcast")
        self.assertEqual(it["source"], "Test Podcast")
        self.assertEqual(it["title"], "Episode One")
        self.assertEqual(it["url"], "https://example.com/ep1")
        self.assertEqual(it["published"], "2026-12-01T22:43:29Z")
        self.assertEqual(it["summary"], "First paragraph here. Sponsors: X")
        self.assertEqual(it["image"], "https://example.com/art.jpg")
        self.assertEqual(it["meta"]["duration"], 3723)
        self.assertEqual(it["meta"]["audio"], "https://example.com/ep1.mp3")

    def test_parse_podcast_skips_unplayable_enclosure(self):
        xml = PODCAST_XML.replace('type="audio/mpeg"', 'type="image/png"').replace(
            'url="https://example.com/ep1.mp3"', 'url="https://example.com/cover.png"'
        )
        it = fetch.parse_podcast(xml.encode(), "fallback", 3)[0]
        self.assertIsNone(it["meta"]["audio"])

    def test_parse_arxiv(self):
        items = fetch.parse_arxiv(ARXIV_XML.encode(), "arXiv cs.AI", 10)
        self.assertEqual(len(items), 1)
        it = items[0]
        self.assertEqual(it["id"], "paper:2612.27231")
        self.assertEqual(it["type"], "paper")
        self.assertEqual(it["source"], "arXiv cs.AI")
        self.assertEqual(it["title"], "Noisy Latent Semantics")
        self.assertEqual(it["url"], "https://arxiv.org/abs/2612.27231v2")
        self.assertEqual(it["published"], "2026-12-16T18:59:56Z")
        self.assertEqual(it["summary"], "An abstract about things.")
        self.assertEqual(it["meta"]["authors"], "Ada Lovelace, Alan Turing")
        self.assertEqual(it["meta"]["pdf"], "http://arxiv.org/pdf/2612.27231v2")

    def test_hn_to_entry(self):
        cfg = {"min_points": 100}
        story = {
            "id": 42, "type": "story", "title": "Big  news", "url": "https://www.example.com/a",
            "score": 446, "descendants": 210, "time": 1765900000, "by": "pg",
        }
        e = fetch.hn_to_entry(story, cfg)
        self.assertEqual(e["id"], "story:42")
        self.assertEqual(e["type"], "story")
        self.assertEqual(e["source"], "Hacker News")
        self.assertEqual(e["title"], "Big news")
        self.assertEqual(e["url"], "https://www.example.com/a")
        self.assertEqual(e["summary"], "")
        self.assertEqual(e["meta"]["points"], 446)
        self.assertEqual(e["meta"]["comments"], 210)
        self.assertEqual(e["meta"]["domain"], "example.com")
        self.assertEqual(e["meta"]["hn"], "https://news.ycombinator.com/item?id=42")
        self.assertEqual(e["published"], "2025-12-16T15:46:40Z")

    def test_hn_to_entry_rejects_low_score_and_non_stories(self):
        cfg = {"min_points": 100}
        base = {"id": 1, "type": "story", "title": "x", "time": 1765900000, "score": 5}
        self.assertIsNone(fetch.hn_to_entry(base, cfg))
        self.assertIsNone(fetch.hn_to_entry(dict(base, score=500, type="job"), cfg))
        self.assertIsNone(fetch.hn_to_entry(None, cfg))

    def test_hn_to_entry_falls_back_to_hn_url(self):
        cfg = {"min_points": 0}
        story = {"id": 7, "type": "story", "title": "Ask HN", "time": 1765900000, "score": 10}
        e = fetch.hn_to_entry(story, cfg)
        self.assertEqual(e["url"], "https://news.ycombinator.com/item?id=7")
        self.assertEqual(e["meta"]["domain"], "news.ycombinator.com")


class TestMerge(unittest.TestCase):
    def test_merge_sorts_desc_dedupes_and_limits(self):
        items = [
            {"id": "a", "published": "2026-12-15T10:00:00Z"},
            {"id": "b", "published": "2026-12-17T10:00:00Z"},
            {"id": "a", "published": "2026-12-16T10:00:00Z"},  # duplicate id, older
            {"id": "c", "published": "2026-12-16T10:00:00Z"},
        ]
        out = fetch.merge_items(items, limit=2)
        self.assertEqual([x["id"] for x in out], ["b", "a"])
        out_all = fetch.merge_items(items, limit=10)
        self.assertEqual([x["id"] for x in out_all], ["b", "a", "c"])
        self.assertEqual(out_all[1]["published"], "2026-12-16T10:00:00Z")  # newest copy of "a" wins


class TestGists(unittest.TestCase):
    def _items(self):
        return [
            {"id": "x1", "type": "paper", "title": "T1", "source": "S", "summary": "A long enough summary about a paper on agents."},
            {"id": "x2", "type": "video", "title": "T2", "source": "S", "summary": "Another long enough summary about a video on ciphers."},
            {"id": "x3", "type": "story", "title": "T3", "source": "S", "summary": ""},
            {"id": "x4", "type": "podcast", "title": "T4", "source": "S", "summary": "Short"},
        ]

    def test_enrich_adds_gists_and_caches(self):
        items = self._items()
        cache = {}
        calls = []

        def fake(it):
            calls.append(it["id"])
            return "gist for " + it["id"]

        added = fetch.enrich_gists(items, cache, fake, limit=5, log=lambda *_: None)
        self.assertEqual(added, 2)
        self.assertEqual(calls, ["x1", "x2"])  # story skipped, short summary skipped
        self.assertEqual(items[0]["gist"], "gist for x1")
        self.assertEqual(cache["x1"]["gist"], "gist for x1")
        self.assertIn("at", cache["x1"])

    def test_enrich_uses_cache_without_calling(self):
        items = self._items()
        cache = {"x1": {"gist": "cached gist", "at": "2026-01-01T00:00:00Z"}}

        def fake(it):
            raise AssertionError("should not be called for cached item " + it["id"])

        added = fetch.enrich_gists(items, cache, fake, limit=1, log=lambda *_: None)
        self.assertEqual(items[0]["gist"], "cached gist")
        self.assertEqual(added, 0)

    def test_enrich_stops_after_three_failures(self):
        items = [
            {"id": f"x{i}", "type": "paper", "title": f"T{i}", "source": "S",
             "summary": "A long enough summary about a paper on agents, number " + str(i)}
            for i in range(6)
        ]
        calls = []

        def boom(it):
            calls.append(it["id"])
            raise RuntimeError("bad key")

        added = fetch.enrich_gists(items, {}, boom, limit=10, log=lambda *_: None)
        self.assertEqual(added, 0)
        self.assertEqual(len(calls), 3)
        self.assertFalse(any("gist" in it for it in items))

    def test_enrich_respects_limit(self):
        items = self._items()
        added = fetch.enrich_gists(items, {}, lambda it: "g", limit=1, log=lambda *_: None)
        self.assertEqual(added, 1)
        self.assertIn("gist", items[0])
        self.assertNotIn("gist", items[1])

    def test_prune_gists(self):
        cache = {"x1": {}, "gone": {}, "x2": {}}
        items = [{"id": "x1"}, {"id": "x2"}]
        self.assertEqual(set(fetch.prune_gists(cache, items)), {"x1", "x2"})

    def test_llm_config(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(fetch.llm_config())
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "  "}, clear=True):
            self.assertIsNone(fetch.llm_config())
        env = {"OPENAI_API_KEY": "k", "OPENAI_BASE_URL": "https://api.groq.com/openai/v1/", "OPENAI_MODEL": "llama"}
        with mock.patch.dict(os.environ, env, clear=True):
            cfg = fetch.llm_config()
            self.assertEqual(cfg, {"key": "k", "base": "https://api.groq.com/openai/v1", "model": "llama"})
        with mock.patch.dict(os.environ, {"OPENAI_API_KEY": "k"}, clear=True):
            cfg = fetch.llm_config()
            self.assertEqual(cfg["base"], "https://api.openai.com/v1")
            self.assertEqual(cfg["model"], "gpt-4o-mini")


ARTICLE_HTML = """<html><head><title>Test Page</title>
<style>.x{color:red}</style><script>var secret = "NO";</script></head>
<body>
<nav>Home About Contact</nav>
<header>Site Name Daily</header>
<main>
<article>
<h1>The Big Story</h1>
<p>First paragraph of the actual article, with enough words to pass filters.</p>
<p>Second paragraph explains <b>details</b> &amp; more.</p>
<p>tiny</p>
<div>Copy url to clipboard Copied</div>
<div>Nested block text inside the article element.</div>
</article>
</main>
<footer>Copyright 2026</footer>
<aside>Related links</aside>
</body></html>"""


class TestReadable(unittest.TestCase):
    def test_extract_prefers_article_content(self):
        text, truncated = fetch.extract_readable_text(ARTICLE_HTML)
        self.assertFalse(truncated)
        self.assertIn("First paragraph of the actual article", text)
        self.assertIn("Second paragraph explains details & more.", text)
        self.assertIn("Nested block text inside the article element.", text)
        self.assertNotIn("Home About Contact", text)
        self.assertNotIn("Site Name Daily", text)
        self.assertNotIn("Copyright", text)
        self.assertNotIn("Related links", text)
        self.assertNotIn("secret", text)
        self.assertNotIn("color:red", text)
        self.assertNotIn("tiny", text)
        self.assertNotIn("Copy url to clipboard", text)
        self.assertIn("\n\n", text)

    def test_extract_falls_back_when_no_article(self):
        html = "<html><body><nav>Nav junk here</nav><p>" + ("word " * 60) + "</p><p>Second para of plain body.</p></body></html>"
        text, _ = fetch.extract_readable_text(html)
        self.assertIn("Second para of plain body.", text)

    def test_extract_truncates_on_word_boundary(self):
        html = "<article><p>" + ("alpha beta gamma delta " * 50) + "</p></article>"
        text, truncated = fetch.extract_readable_text(html, limit=100)
        self.assertTrue(truncated)
        self.assertLessEqual(len(text), 101)
        self.assertTrue(text.endswith("…"))
        # the text before the ellipsis must end on a whole word
        before = text[:-1].rstrip()
        self.assertTrue(before.endswith(("alpha", "beta", "gamma", "delta")), before[-20:])

    def test_parse_arxiv_keeps_long_abstract(self):
        long_abs = " ".join(["sentence about models"] * 60)
        xml = ARXIV_XML.replace("  An abstract about   things. ", "  " + long_abs + " ")
        it = fetch.parse_arxiv(xml.encode(), "arXiv cs.AI", 10)[0]
        self.assertGreater(len(it["summary"]), 900)
        self.assertLessEqual(len(it["summary"]), 1201)
        self.assertTrue(it["summary"].endswith("…"))

    def test_enrich_story_pages_attaches_content_and_meta(self):
        entries = [
            {"id": "story:1", "url": "https://example.com/a", "meta": {"hn": "https://news.ycombinator.com/item?id=1"}},
            {"id": "story:2", "url": "https://example.com/b", "meta": {"hn": "https://news.ycombinator.com/item?id=2"}},
            {"id": "story:3", "url": "https://news.ycombinator.com/item?id=3", "meta": {"hn": "https://news.ycombinator.com/item?id=3"}},
        ]

        def fake(url, limit=4000):
            if "example.com/a" in url:
                return ("Text of A.\n\nMore.", True)
            return None

        with mock.patch.object(fetch, "fetch_readable", side_effect=fake):
            out = fetch.enrich_story_pages(entries)
        self.assertEqual(out[0]["content"], "Text of A.\n\nMore.")
        self.assertTrue(out[0]["meta"]["truncated"])
        self.assertNotIn("content", out[1])
        self.assertNotIn("content", out[2])  # HN self-post is never fetched


if __name__ == "__main__":
    unittest.main()
