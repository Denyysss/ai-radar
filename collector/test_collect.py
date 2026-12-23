"""Unit tests for AI Radar collector."""

from __future__ import annotations

import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import collect  # noqa: E402


class TestUrlAndTextHelpers(unittest.TestCase):
    def test_canonicalize_url_strips_tracking_and_trailing_slash(self) -> None:
        raw = "https://www.Example.com/blog/post/?utm_source=x&utm_medium=social&ref=hn&id=42#section"
        self.assertEqual(collect.canonicalize_url(raw), "https://example.com/blog/post?id=42")

    def test_canonicalize_url_rejects_non_http(self) -> None:
        self.assertEqual(collect.canonicalize_url("javascript:alert(1)"), "")
        self.assertEqual(collect.canonicalize_url("ftp://example.com/file"), "")

    def test_strip_html_removes_scripts_tags_and_decodes_entities(self) -> None:
        raw = "<p>Hello &amp; <b>world</b><script>alert(1)</script> — &quot;AI&quot;</p>"
        self.assertEqual(collect.strip_html(raw), 'Hello & world — "AI"')

    def test_parse_timestamp_rfc2822_and_iso(self) -> None:
        self.assertEqual(
            collect.parse_timestamp("Tue, 22 Dec 2026 19:00:00 GMT"),
            "2026-12-22T19:00:00Z",
        )
        self.assertEqual(
            collect.parse_timestamp("2026-12-23T07:30:00-05:00"),
            "2026-12-23T12:30:00Z",
        )


class TestFeedParsing(unittest.TestCase):
    def test_parse_rss2_with_cdata(self) -> None:
        xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel><title>OpenAI</title>
          <item>
            <title><![CDATA[Introducing GPT-6 Mini]]></title>
            <link>https://openai.com/index/gpt-6-mini/?utm_source=rss</link>
            <description><![CDATA[<p>Faster &amp; free tier available now.</p>]]></description>
            <pubDate>Tue, 22 Dec 2026 18:00:00 GMT</pubDate>
          </item>
        </channel></rss>"""
        source = {"id": "openai-news", "name": "OpenAI News", "official": True, "default_category": "release", "max_items": 5}
        items = collect.parse_rss_or_atom(xml, source, "2026-12-23T10:00:00Z")
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["url"], "https://openai.com/index/gpt-6-mini")
        self.assertEqual(item["id"], collect.make_item_id(item["url"]))
        self.assertEqual(item["summary"], "Faster & free tier available now.")
        self.assertEqual(item["published_at"], "2026-12-22T18:00:00Z")
        self.assertIn("official", item["tags"])

    def test_parse_atom_feed(self) -> None:
        xml = b"""<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <title>Ollama Releases</title>
          <entry>
            <title>v0.40.25</title>
            <link rel="alternate" href="https://github.com/ollama/ollama/releases/tag/v0.40.25"/>
            <updated>2026-12-19T21:04:12Z</updated>
            <summary>Added new Qwen model support.</summary>
          </entry>
        </feed>"""
        source = {"id": "ollama-releases", "name": "Ollama Releases", "official": True, "default_category": "release", "max_items": 5}
        items = collect.parse_rss_or_atom(xml, source, "2026-12-23T10:00:00Z")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["title"], "Ollama v0.40.25")
        self.assertEqual(items[0]["published_at"], "2026-12-19T21:04:12Z")

    def test_parse_hn_json(self) -> None:
        payload = {
            "hits": [
                {
                    "objectID": "12345",
                    "title": "Free credits for AI API tokens",
                    "url": "https://example.com/credits?ref=hn",
                    "points": 120,
                    "num_comments": 45,
                    "created_at": "2026-12-22T12:00:00.000Z",
                }
            ]
        }
        source = {"id": "hn-free-credits", "name": "HN: Free Credits", "default_category": "limits", "max_items": 5}
        items = collect.parse_hn_json(json.dumps(payload).encode("utf-8"), source, "2026-12-23T10:00:00Z")
        self.assertEqual(len(items), 1)
        self.assertEqual(items[0]["category"], "limits")
        self.assertTrue(items[0]["is_free"])


class TestClassificationScoringAndDedup(unittest.TestCase):
    def test_chatgpt_limit_reset(self) -> None:
        res = collect.classify_and_score("ChatGPT Plus limit reset + extra usage", "OpenAI resets weekly quota for Plus users.")
        self.assertEqual(res["category"], "limits")
        self.assertTrue(res["is_hot"])
        self.assertTrue(res["is_free"])
        self.assertIn("limits", res["tags"])
        self.assertIn("hot", res["tags"])

    def test_opus_release(self) -> None:
        res = collect.classify_and_score("Anthropic launches Claude Opus 5.6", "New flagship reasoning model now available.", official=True)
        self.assertEqual(res["category"], "release")
        self.assertTrue(res["is_hot"])
        self.assertGreaterEqual(res["score"], 80)
        self.assertIn("official", res["tags"])

    def test_oracle_free_course(self) -> None:
        res = collect.classify_and_score("Oracle AI Free Course & Certification 2026", "Free training with official certificate.")
        self.assertEqual(res["category"], "course")
        self.assertTrue(res["is_free"])
        self.assertGreaterEqual(res["score"], 70)
        self.assertIn("course", res["tags"])
        self.assertIn("free", res["tags"])

    def test_free_open_source_alternative(self) -> None:
        res = collect.classify_and_score("Free open source alternative to Grammarly", "Runs locally for $0.")
        self.assertEqual(res["category"], "freebie")
        self.assertTrue(res["is_free"])
        self.assertGreaterEqual(res["score"], 55)

    def test_noise_downranked(self) -> None:
        res = collect.classify_and_score("We're hiring a senior ML engineer (Podcast opinion)", "Apply today.")
        self.assertLess(res["score"], 30)

    def test_false_free_ignored(self) -> None:
        res = collect.classify_and_score("AI Is Making Ad-Free Games for Christmas", "No ads during gameplay.")
        self.assertFalse(res["is_free"])

    def test_deduplication_by_url_and_near_title(self) -> None:
        items = [
            {
                "id": "aaa111222333",
                "title": "Anthropic launches Claude Opus 5.6 model",
                "original_title": "Anthropic launches Claude Opus 5.6 model",
                "summary": "Short",
                "url": "https://a.com/opus",
                "tags": [],
                "score": 72,
                "published_at": "2026-12-22T10:00:00Z",
            },
            {
                "id": "bbb111222333",
                "title": "Anthropic launches the Claude Opus 5.6 model!",
                "original_title": "Anthropic launches the Claude Opus 5.6 model!",
                "summary": "Official announcement with benchmarks and pricing details.",
                "url": "https://anthropic.com/news/opus",
                "tags": ["official"],
                "score": 90,
                "published_at": "2026-12-22T10:05:00Z",
            },
            {
                "id": "aaa111222333",
                "title": "Anthropic launches Claude Opus 5.6 model",
                "original_title": "Anthropic launches Claude Opus 5.6 model",
                "summary": "Duplicate ID entry.",
                "url": "https://a.com/opus",
                "tags": [],
                "score": 60,
                "published_at": "2026-12-22T09:00:00Z",
            },
        ]
        deduped = collect.deduplicate_items(items)
        self.assertEqual(len(deduped), 1)
        self.assertEqual(deduped[0]["id"], "bbb111222333")


class TestTelegramAndErrorHandling(unittest.TestCase):
    def test_telegram_html_escaping_and_payload(self) -> None:
        item = {
            "title": "GPT <6> & Claude \"Pro\" free tier",
            "summary": "Save <100%> on API & limits!",
            "url": "https://example.com/post?a=1&b=2",
            "source": "Test & News",
            "category": "limits",
            "is_hot": True,
            "is_free": True,
        }
        payload = collect.build_telegram_payload(item, "@my_channel", thread_id="7")
        self.assertEqual(payload["chat_id"], "@my_channel")
        self.assertEqual(payload["message_thread_id"], 7)
        self.assertEqual(payload["parse_mode"], "HTML")
        self.assertIn("⚡", payload["text"])
        self.assertIn("GPT &lt;6&gt; &amp; Claude \"Pro\" free tier", payload["text"])
        self.assertIn("Save &lt;100%&gt; on API &amp; limits!", payload["text"])
        self.assertIn("Test &amp; News", payload["text"])
        self.assertIn("🔥 Гаряче", payload["text"])
        self.assertIn("🆓 Безкоштовно", payload["text"])
        btn = payload["reply_markup"]["inline_keyboard"][0][0]
        self.assertEqual(btn["text"], "Відкрити джерело")
        self.assertEqual(btn["url"], item["url"])
        self.assertEqual(len(payload["reply_markup"]["inline_keyboard"][0]), 1)
        self.assertTrue(payload["text"].endswith("#ліміти #безкоштовно #гаряче"))

    def test_telegram_hashtags_for_categories_and_flags(self) -> None:
        cases = [
            ("release", False, True, "#релізи #гаряче"),
            ("limits", True, False, "#ліміти #безкоштовно"),
            ("course", True, True, "#курси #безкоштовно #гаряче"),
            ("freebie", False, False, "#халява"),
            ("unknown", False, True, "#релізи #гаряче"),
        ]
        for category, is_free, is_hot, expected in cases:
            with self.subTest(category=category, is_free=is_free, is_hot=is_hot):
                msg = collect.format_telegram_message(
                    {
                        "title": "Test Title",
                        "summary": "Test summary.",
                        "source": "AI Radar",
                        "category": category,
                        "is_free": is_free,
                        "is_hot": is_hot,
                    }
                )
                self.assertEqual(msg.splitlines()[-1], expected)

    def test_resolve_thread_id_routing_and_validation(self) -> None:
        topic_map = {
            "release": " 101 ",
            "limits": "abc",
            "course": "0",
            "freebie": "",
        }
        self.assertEqual(collect.resolve_thread_id("release", "7", topic_map), "101")
        self.assertEqual(collect.resolve_thread_id("RELEASE", "7", topic_map), "101")
        self.assertEqual(collect.resolve_thread_id("limits", "7", topic_map), "7")
        self.assertEqual(collect.resolve_thread_id("course", " 9 ", topic_map), "9")
        self.assertEqual(collect.resolve_thread_id("freebie", "7", topic_map), "7")
        self.assertIsNone(collect.resolve_thread_id("limits", "invalid", topic_map))
        self.assertIsNone(collect.resolve_thread_id("limits", "-5", topic_map))
        self.assertIsNone(collect.resolve_thread_id("limits", "12.5", topic_map))
        self.assertIsNone(collect.resolve_thread_id("limits", None, {}))

        payload_invalid = collect.build_telegram_payload(
            {"title": "T", "summary": "S", "url": "https://example.com", "category": "release"},
            "@my_channel",
            thread_id="0",
        )
        self.assertNotIn("message_thread_id", payload_invalid)

    def test_telegram_site_url_button_optional_and_validated(self) -> None:
        item = {
            "title": "New Course",
            "summary": "Learn AI.",
            "url": "https://example.com/course",
            "source": "Oracle",
            "category": "course",
            "is_hot": False,
            "is_free": True,
        }
        payload_with_site = collect.build_telegram_payload(
            item, "@my_channel", site_url="https://denyysss.github.io/ai-radar/"
        )
        row = payload_with_site["reply_markup"]["inline_keyboard"][0]
        self.assertEqual(len(row), 2)
        self.assertEqual(row[1]["text"], "Усі фільтри")
        self.assertEqual(row[1]["url"], "https://denyysss.github.io/ai-radar/?category=course")

        payload_existing_query = collect.build_telegram_payload(
            item, "@my_channel", site_url="https://example.com/radar?lang=uk&category=release"
        )
        self.assertEqual(
            payload_existing_query["reply_markup"]["inline_keyboard"][0][1]["url"],
            "https://example.com/radar?lang=uk&category=course",
        )

        unknown_item = dict(item, category="other")
        payload_unknown_cat = collect.build_telegram_payload(
            unknown_item, "@my_channel", site_url="https://denyysss.github.io/ai-radar/"
        )
        self.assertEqual(
            payload_unknown_cat["reply_markup"]["inline_keyboard"][0][1]["url"],
            "https://denyysss.github.io/ai-radar/",
        )

        for bad_url in ("", "   ", "javascript:alert(1)", "ftp://example.com/x", "https://bad url.com/"):
            with self.subTest(bad_url=bad_url):
                payload_no_site = collect.build_telegram_payload(item, "@my_channel", site_url=bad_url)
                self.assertEqual(len(payload_no_site["reply_markup"]["inline_keyboard"][0]), 1)

    def test_main_routes_topic_and_site_url_from_env(self) -> None:
        item = {
            "id": "abc123def456",
            "title": "Oracle AI Free Course",
            "original_title": "Oracle AI Free Course",
            "summary": "Free certificate.",
            "url": "https://example.com/oracle",
            "source": "Oracle",
            "source_id": "oracle",
            "category": "course",
            "tags": ["course", "free", "hot"],
            "score": 85,
            "published_at": "2026-12-23T10:00:00Z",
            "collected_at": "2026-12-23T10:00:00Z",
            "is_hot": True,
            "is_free": True,
        }
        env = {
            "TELEGRAM_BOT_TOKEN": "123:TEST",
            "TELEGRAM_CHAT_ID": "-1001234567890",
            "TELEGRAM_THREAD_ID": "7",
            "TELEGRAM_TOPIC_COURSE": "42",
            "SITE_URL": "https://denyysss.github.io/ai-radar/",
            "DRY_RUN": "false",
        }
        fake_sources = [{"id": "oracle", "name": "Oracle", "enabled": True}]
        with (
            mock.patch.dict(os.environ, env, clear=True),
            mock.patch.object(collect, "load_json_file", side_effect=[fake_sources, [], []]),
            mock.patch.object(collect, "fetch_source", return_value=({"id": "oracle", "name": "Oracle", "ok": True, "count": 1, "error": None}, [item])),
            mock.patch.object(collect, "atomic_write_json"),
            mock.patch.object(collect, "send_telegram_alert", return_value=(True, None)) as send_mock,
        ):
            rc = collect.main(["--no-ai", "--min-score", "50", "--max-tg", "5"])
        self.assertEqual(rc, 0)
        send_mock.assert_called_once_with(
            item,
            "123:TEST",
            "-1001234567890",
            "42",
            site_url="https://denyysss.github.io/ai-radar/",
        )

    def test_fetch_source_isolates_errors(self) -> None:
        source = {"id": "broken", "name": "Broken Feed", "type": "rss", "url": "https://invalid.local/rss.xml"}
        with mock.patch.object(collect, "fetch_url_bytes", side_effect=OSError("HTTP 404 Not Found")):
            status, items = collect.fetch_source(source, "2026-12-23T10:00:00Z")
        self.assertFalse(status["ok"])
        self.assertEqual(status["count"], 0)
        self.assertIn("404", status["error"])
        self.assertEqual(items, [])

    def test_sanitize_error_redacts_secrets(self) -> None:
        err = "Failed https://api.telegram.org/bot123456:ABC-DEF_ghi/sendMessage?key=SECRET123"
        cleaned = collect.sanitize_error(err, ["SECRET123"])
        self.assertNotIn("ABC-DEF_ghi", cleaned)
        self.assertNotIn("SECRET123", cleaned)

    def test_needs_translation_detection(self) -> None:
        self.assertTrue(
            collect._needs_translation(
                {
                    "title": "Introducing Claude Opus 5.6",
                    "original_title": "Introducing Claude Opus 5.6",
                    "summary": "Оновлення з джерела Anthropic News.",
                }
            )
        )
        self.assertFalse(
            collect._needs_translation(
                {
                    "title": "Представлено Claude Opus 5.6",
                    "original_title": "Introducing Claude Opus 5.6",
                    "summary": "Anthropic випустила нову модель.",
                }
            )
        )
        self.assertFalse(
            collect._needs_translation(
                {
                    "title": "GPT-6.2 Cyber",
                    "original_title": "Introducing GPT-6.2 Cyber",
                    "summary": "Нова модель безпеки від OpenAI.",
                }
            )
        )

    def test_main_translates_pending_telegram_candidates_even_if_existing(self) -> None:
        existing_item = {
            "id": "abc123def456",
            "title": "OpenAI resets ChatGPT limits",
            "original_title": "OpenAI resets ChatGPT limits",
            "summary": "Monthly quotas were reset today.",
            "url": "https://openai.com/news/reset",
            "source": "OpenAI News",
            "source_id": "openai-news",
            "category": "limits",
            "tags": ["hot", "limits", "official"],
            "score": 95,
            "published_at": "2026-12-23T10:00:00Z",
            "collected_at": "2026-12-23T10:00:00Z",
            "is_hot": True,
            "is_free": True,
        }
        translated_item = dict(existing_item)
        translated_item["title"] = "OpenAI скинула ліміти ChatGPT"
        translated_item["summary"] = "Місячні квоти скинуто сьогодні."

        def fake_load(path, default):
            if path == collect.ITEMS_PATH:
                return [existing_item]
            if path == collect.SOURCES_PATH:
                return []
            return default

        env = {
            "GEMINI_API_KEY": "FAKE_GEMINI_KEY",
            "TELEGRAM_BOT_TOKEN": "123:TEST",
            "TELEGRAM_CHAT_ID": "-100123",
        }
        with (
            mock.patch.dict(collect.os.environ, env, clear=True),
            mock.patch.object(collect, "load_json_file", side_effect=fake_load),
            mock.patch.object(collect, "summarize_with_gemini", return_value=([translated_item], 1)) as gem_mock,
            mock.patch.object(collect, "atomic_write_json"),
            mock.patch.object(collect, "send_telegram_alert", return_value=(True, None)) as send_mock,
        ):
            rc = collect.main(["--max-tg", "1"])
        self.assertEqual(rc, 0)
        gem_mock.assert_called_once()
        sent_item = send_mock.call_args.args[0]
        self.assertEqual(sent_item["title"], "OpenAI скинула ліміти ChatGPT")


if __name__ == "__main__":
    unittest.main()
