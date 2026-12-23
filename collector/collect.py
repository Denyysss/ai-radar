#!/usr/bin/env python3
"""AI Radar collector & Telegram notifier (Python 3.10+ stdlib only)."""

from __future__ import annotations

import argparse
import concurrent.futures
import email.utils
import hashlib
import html
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
SOURCES_PATH = Path(__file__).resolve().parent / "sources.json"
ITEMS_PATH = ROOT_DIR / "web" / "data" / "items.json"
META_PATH = ROOT_DIR / "web" / "data" / "meta.json"
SENT_IDS_PATH = ROOT_DIR / "data" / "sent_ids.json"

DEFAULT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
HTTP_TIMEOUT = 15
MAX_RESPONSE_BYTES = 5_000_000
def _env_int(name: str, default: int, min_val: int = 1) -> int:
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        return max(min_val, int(raw))
    except ValueError:
        return default


MAX_ITEMS = _env_int("MAX_ITEMS", 150, min_val=1)
MIN_PER_CATEGORY = 15
MAX_SENT_IDS = 2000
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
FALLBACK_GEMINI_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-3.6-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.8-flash",
)
GEMINI_BATCH_SIZE = 12
MAX_GEMINI_ITEMS = 30

ALLOWED_CATEGORIES = ("release", "limits", "course", "freebie")
ALLOWED_TAGS = ("hot", "free", "limits", "release", "course", "official")

CATEGORY_EMOJI = {
    "release": "🚀",
    "limits": "⚡",
    "course": "🎓",
    "freebie": "🎁",
}

CATEGORY_HASHTAGS = {
    "release": "#релізи",
    "limits": "#ліміти",
    "course": "#курси",
    "freebie": "#халява",
}

TOPIC_ENV_VARS = {
    "release": "TELEGRAM_TOPIC_RELEASE",
    "limits": "TELEGRAM_TOPIC_LIMITS",
    "course": "TELEGRAM_TOPIC_COURSE",
    "freebie": "TELEGRAM_TOPIC_FREEBIE",
}

TRACKING_PARAMS = {
    "fbclid",
    "gclid",
    "mc_cid",
    "mc_eid",
    "igshid",
    "ref",
    "ref_src",
    "ref_url",
    "si",
    "source",
    "spm",
    "campaign",
}

INVALID_XML_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
SCRIPT_STYLE_RE = re.compile(r"<(script|style)\b[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)
HTML_TAG_RE = re.compile(r"<[^>]+>")
WHITESPACE_RE = re.compile(r"\s+")
STOPWORDS = {
    "a", "an", "the", "to", "for", "of", "in", "on", "at", "by", "with", "from",
    "is", "are", "was", "were", "be", "and", "or", "new", "now", "how", "what",
    "why", "your", "our", "its", "this", "that", "show", "hn", "ask", "tell",
}

ATOM_NS = {"atom": "http://www.w3.org/2005/Atom"}
DC_DATE_TAG = "{http://purl.org/dc/elements/1.1/}date"
CONTENT_ENCODED_TAG = "{http://purl.org/rss/1.0/modules/content/}encoded"

# Regex banks for categorization and scoring
LIMITS_RE = re.compile(
    r"\b("
    r"limit\s+reset|reset(?:s|ting)?\s+(?:the\s+)?(?:usage\s+)?limit|"
    r"rate\s+limit(?:s|ed|ing)?|usage\s+limit(?:s)?|quota(?:s)?|"
    r"free\s+credits?|api\s+credits?|bonus\s+credits?|free\s+tokens?|"
    r"free\s+tier(?:s)?|free\s+plan(?:s)?|double\s+limit(?:s)?|extra\s+usage|"
    r"promo(?:\s+code)?|coupon|discount|\$0\b|zero\s+cost|"
    r"free\s+(?:pro|plus|team|max)|free\s+trial|pricing\s+(?:drop|cut)|"
    r"ending\s+their\s+free\s+tier|allowance|free\s+llm\s+api"
    r")\b",
    re.IGNORECASE,
)

COURSE_RE = re.compile(
    r"\b("
    r"free\s+course(?:s)?|certification(?:s)?|certificate(?:s)?|free\s+cert(?:s)?|"
    r"bootcamp(?:s)?|oracle\s+ai|google\s+ai\s+course|aws\s+(?:training|skill|cert)|"
    r"microsoft\s+learn|deeplearning\.ai|coursera|edx|mooc|curriculum|"
    r"academy|hands-on\s+lab|free\s+training|learn\s+(?:ai|llm|machine\s+learning)|"
    r"course(?:s)?\s+(?:on|for|to)\b"
    r")\b",
    re.IGNORECASE,
)

FREEBIE_RE = re.compile(
    r"\b("
    r"giveaway(?:s)?|freebie(?:s)?|open[\s-]source\s+alternative(?:s)?|"
    r"free\s+(?:ai\s+)?tool(?:s)?|free\s+for\b|100%\s+free|completely\s+free|"
    r"free\s+forever|self-hosted\s+alternative|free\s+(?:app|studio|plugin|extension|browser)"
    r")\b",
    re.IGNORECASE,
)

MAJOR_MODEL_RE = re.compile(
    r"\b("
    r"gpt[\s-]?\d+(?:\.\d+)?|gpt[\s-]?[a-z0-9]+|chatgpt|"
    r"claude(?:\s+(?:opus|sonnet|haiku|code))?(?:\s+\d+(?:\.\d+)?)?|"
    r"opus\s+\d+(?:\.\d+)?|sonnet\s+\d+(?:\.\d+)?|haiku\s+\d+(?:\.\d+)?|"
    r"gemini(?:\s+\d+(?:\.\d+)?)?|gemma(?:\s+\d+(?:\.\d+)?)?|"
    r"llama(?:[\s-]?\d+(?:\.\d+)?|\.cpp)?|deepseek(?:[\s-]?v?\d+(?:\.\d+)?)?|"
    r"mistral|mixtral|qwen(?:[\s-]?\d+(?:\.\d+)?)?|sora|veo|grok|kimi|"
    r"codex|o[1345](?:[\s-](?:mini|pro|preview))?|ollama|lfm\d+"
    r")\b",
    re.IGNORECASE,
)

RELEASE_ACTION_RE = re.compile(
    r"\b("
    r"release(?:s|d|ing)?|launch(?:es|ed|ing)?|introduc(?:e|es|ed|ing)|"
    r"announc(?:e|es|ed|ing)|available\s+now|rolls?\s+out|rolling\s+out|"
    r"new\s+model|open[\s-]weights?|weights\s+released|generally\s+available|"
    r"preview|v\d+\.\d+(?:\.\d+)?|now\s+live"
    r")\b",
    re.IGNORECASE,
)

FALSE_FREE_RE = re.compile(
    r"\b(?:ad|gluten|hands|risk|sugar|tax|royalty|toll|virus|bug|debt|stress|care|trouble)[\s-]?free\b",
    re.IGNORECASE,
)

FREE_SIGNAL_RE = re.compile(
    r"\b("
    r"free|freebie|giveaway|\$0|zero[\s-]cost|no[\s-]cost|open[\s-]source|"
    r"open[\s-]weights?|credits?|quota|limit\s+reset|reset.*limit|"
    r"scholarship|promo|coupon|discount|trial|grant|bonus\s+usage|extra\s+usage"
    r")\b",
    re.IGNORECASE,
)

NOISE_RE = re.compile(
    r"\b("
    r"we['’]re\s+hiring|is\s+hiring|job\s+posting|career(?:s)?|podcast|"
    r"opinion:|editorial:|lawsuit|sued|doomsday|compound|wedding|pendant|"
    r"sabotaged|billionaire|funding\s+round|valuation|layoffs?|ipo\b|"
    r"sponsor(?:ed)?|webinar\s+replay|newsletter\s+#\d+"
    r")\b",
    re.IGNORECASE,
)

MAJOR_PROVIDER_RE = re.compile(
    r"\b(openai|anthropic|google|deepmind|oracle|aws|amazon|microsoft|azure|meta|mistral|deepseek|qwen|hugging\s*face|nvidia|github|ollama)\b",
    re.IGNORECASE,
)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def sanitize_error(err: BaseException | str, secrets: list[str] | None = None) -> str:
    msg = str(err)
    for secret in secrets or []:
        if secret:
            msg = msg.replace(secret, "***")
    msg = re.sub(r"bot\d+(?::|%3A)[A-Za-z0-9_-]+", "bot***", msg, flags=re.IGNORECASE)
    msg = re.sub(r"(?:key|token)=[A-Za-z0-9_.\-%]+", "***", msg, flags=re.IGNORECASE)
    msg = WHITESPACE_RE.sub(" ", msg).strip()
    return msg[:180]


def truncate_text(text: str, max_len: int) -> str:
    clean = WHITESPACE_RE.sub(" ", text).strip()
    if max_len and len(clean) > max_len:
        cut = clean[: max_len - 1].rsplit(" ", 1)[0]
        if len(cut) < max_len // 2:
            cut = clean[: max_len - 1]
        clean = cut.rstrip(" ,.;:-") + "…"
    return clean


def strip_html(raw: str | None, max_len: int = 0) -> str:
    if not raw:
        return ""
    text = str(raw)
    text = html.unescape(text)
    text = SCRIPT_STYLE_RE.sub(" ", text)
    text = HTML_TAG_RE.sub(" ", text)
    text = html.unescape(text)
    return truncate_text(text, max_len)


def canonicalize_url(url: str) -> str:
    raw = (url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urllib.parse.urlsplit(raw)
    except ValueError:
        return ""
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        return ""
    netloc = parsed.netloc.lower()
    if netloc.startswith("www."):
        netloc = netloc[4:]
    # Strip default ports
    if scheme == "https" and netloc.endswith(":443"):
        netloc = netloc[:-4]
    elif scheme == "http" and netloc.endswith(":80"):
        netloc = netloc[:-3]

    path = re.sub(r"/{2,}", "/", parsed.path or "/")
    if path != "/" and path.endswith("/"):
        path = path.rstrip("/")

    query_pairs = []
    for k, v in urllib.parse.parse_qsl(parsed.query, keep_blank_values=False):
        kl = k.lower()
        if kl.startswith("utm_") or kl in TRACKING_PARAMS:
            continue
        query_pairs.append((k, v))
    query_pairs.sort()
    query = urllib.parse.urlencode(query_pairs)
    return urllib.parse.urlunsplit((scheme, netloc, path, query, ""))


def make_item_id(canonical_url: str) -> str:
    return hashlib.sha256(canonical_url.encode("utf-8")).hexdigest()[:12]


def parse_timestamp(raw: str | None, fallback: str | None = None) -> str:
    if not raw:
        return fallback or utc_now_iso()
    value = str(raw).strip()
    if not value:
        return fallback or utc_now_iso()
    # Try ISO-8601
    iso_candidate = value
    if iso_candidate.endswith("Z"):
        iso_candidate = iso_candidate[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(iso_candidate)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except ValueError:
        pass
    # Try RFC-2822
    try:
        dt = email.utils.parsedate_to_datetime(value)
        if dt is not None:
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (TypeError, ValueError, IndexError):
        pass
    return fallback or utc_now_iso()


def title_tokens(title: str) -> set[str]:
    clean = re.sub(r"[^\w\s]", " ", title.lower())
    return {tok for tok in clean.split() if len(tok) > 1 and tok not in STOPWORDS}


def title_fingerprint(title: str) -> str:
    tokens = sorted(title_tokens(title))
    return " ".join(tokens[:12])


def are_titles_near_duplicate(title_a: str, title_b: str) -> bool:
    fp_a = title_fingerprint(title_a)
    fp_b = title_fingerprint(title_b)
    if fp_a and fp_a == fp_b:
        return True
    toks_a = title_tokens(title_a)
    toks_b = title_tokens(title_b)
    if len(toks_a) < 4 or len(toks_b) < 4:
        return False
    inter = len(toks_a & toks_b)
    union = len(toks_a | toks_b)
    return (inter / union) >= 0.85 if union else False


def matches_keywords(text: str, keywords: list[str] | None) -> bool:
    if not keywords:
        return True
    lower = text.lower()
    for kw in keywords:
        kw_l = kw.lower().strip()
        if not kw_l:
            continue
        if len(kw_l) <= 3 and kw_l.isalpha():
            if re.search(rf"\b{re.escape(kw_l)}\b", lower):
                return True
        elif kw_l in lower:
            return True
    return False


def classify_and_score(
    title: str,
    summary: str,
    default_category: str = "release",
    official: bool = False,
    points: int = 0,
    source_name: str = "",
) -> dict[str, Any]:
    """Rule-based categorization, scoring (0..100), flags, and tag assignment."""
    t_text = title or ""
    s_text = summary or ""
    full = f"{t_text} {s_text}"
    ctx = f"{t_text} {s_text} {source_name}"

    lim_t = len(LIMITS_RE.findall(t_text))
    lim_s = len(LIMITS_RE.findall(s_text))
    crs_t = len(COURSE_RE.findall(t_text))
    crs_s = len(COURSE_RE.findall(s_text))
    frb_t = len(FREEBIE_RE.findall(t_text))
    frb_s = len(FREEBIE_RE.findall(s_text))
    mod_t = len(MAJOR_MODEL_RE.findall(t_text))
    mod_s = len(MAJOR_MODEL_RE.findall(s_text))
    act_t = len(RELEASE_ACTION_RE.findall(t_text))
    act_s = len(RELEASE_ACTION_RE.findall(s_text))
    prov_t = len(MAJOR_PROVIDER_RE.findall(ctx))
    noise_t = len(NOISE_RE.findall(t_text))
    free_hit = bool(FREE_SIGNAL_RE.search(FALSE_FREE_RE.sub(" ", full)))

    cat_votes = {
        "limits": lim_t * 6 + lim_s * 2,
        "course": crs_t * 6 + crs_s * 2,
        "freebie": frb_t * 5 + frb_s * 2,
        "release": (mod_t * 3 + act_t * 3 if (mod_t or act_t) else 0) + (mod_s + act_s),
    }
    if default_category in cat_votes:
        cat_votes[default_category] += 2

    best_cat = max(ALLOWED_CATEGORIES, key=lambda c: cat_votes[c])
    if cat_votes[best_cat] <= 2 and default_category in ALLOWED_CATEGORIES:
        category = default_category
    else:
        category = best_cat

    # Explicit overrides for unmistakable headlines
    if lim_t > 0 and re.search(r"limit\s+reset|reset.*limit|free\s+credits?|api\s+credits?|free\s+tier|quota|extra\s+usage", t_text, re.IGNORECASE):
        category = "limits"
    elif crs_t > 0 and re.search(r"free\s+course|certification|certificate|free\s+cert|bootcamp|oracle\s+ai", t_text, re.IGNORECASE):
        category = "course"

    score = 32
    if official:
        score += 14
    if prov_t:
        score += 10

    if category == "limits":
        if lim_t:
            score += 32
        elif lim_s:
            score += 18
        if re.search(r"limit\s+reset|reset.*limit|double\s+limit|extra\s+usage|bonus\s+credits?|free\s+credits?|api\s+credits?|free\s+llm\s+api|free\s+ai\s+api", t_text, re.IGNORECASE):
            score += 18
        if re.search(r"free\s+(?:tier|pro|plus|max|team)|\$0", t_text, re.IGNORECASE):
            score += 10
    elif category == "course":
        if crs_t:
            score += 28
        elif crs_s:
            score += 15
        if re.search(r"oracle|google|aws|amazon|microsoft|deeplearning\.ai|coursera", ctx, re.IGNORECASE):
            score += 14
        if re.search(r"free", t_text, re.IGNORECASE):
            score += 10
    elif category == "freebie":
        if frb_t:
            score += 24
        elif frb_s:
            score += 12
        if free_hit:
            score += 10
        if mod_t:
            score += 8
    else:  # release
        is_patch_release = bool(re.search(r"\bv\d+\.\d+\.\d+\b", t_text, re.IGNORECASE)) and not re.search(r"release|launch|introducing|announce", t_text, re.IGNORECASE)
        if mod_t:
            score += 14 if is_patch_release else 22
        elif mod_s:
            score += 8
        if act_t:
            score += 10 if is_patch_release else 18
        elif act_s:
            score += 6
        if not is_patch_release and re.search(r"\b(opus|sonnet|gpt|gemini|deepseek|qwen|llama|mistral|sora|veo|codex|claude\s+code)\b", t_text, re.IGNORECASE):
            score += 8

    if free_hit and category in ("release", "course", "freebie"):
        score += 6

    if points > 0:
        if points >= 500:
            score += 22
        elif points >= 150:
            score += 15
        elif points >= 50:
            score += 9
        elif points >= 20:
            score += 4

    # Down-rank noise, jobs, opinion, drama
    if noise_t:
        score -= 28 * min(noise_t, 2)
    if re.search(r"^ask\s+hn:|^tell\s+hn:", t_text, re.IGNORECASE) and not lim_t and not crs_t:
        score -= 14

    score = max(0, min(100, int(round(score))))
    is_hot = score >= 70
    is_free = bool(
        free_hit
        or category == "freebie"
        or (category == "course" and re.search(r"free|scholarship|open", full, re.IGNORECASE))
        or (category == "limits" and re.search(r"free|reset|bonus|extra\s+usage|credit|\$0|trial|quota", full, re.IGNORECASE))
    )

    tags: list[str] = []
    if is_hot:
        tags.append("hot")
    if is_free:
        tags.append("free")
    if category in ("limits", "release", "course"):
        tags.append(category)
    if official:
        tags.append("official")

    return {
        "category": category,
        "score": score,
        "is_hot": is_hot,
        "is_free": is_free,
        "tags": [t for t in ALLOWED_TAGS if t in tags],
    }


def fetch_url_bytes(url: str, timeout: int = HTTP_TIMEOUT, max_bytes: int = MAX_RESPONSE_BYTES) -> bytes:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": DEFAULT_USER_AGENT,
            "Accept": "application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.8",
            "Accept-Language": "en-US,en;q=0.9,uk;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read(max_bytes)


def _find_child_text(elem: ET.Element, tags: tuple[str, ...]) -> str:
    for tag in tags:
        child = elem.find(tag, ATOM_NS) if ":" in tag else elem.find(tag)
        if child is not None:
            text = "".join(child.itertext()).strip()
            if text:
                return text
    return ""


def parse_rss_or_atom(xml_bytes: bytes, source: dict[str, Any], collected_at: str) -> list[dict[str, Any]]:
    raw_text = xml_bytes.decode("utf-8-sig", errors="replace")
    raw_text = INVALID_XML_CHARS_RE.sub("", raw_text)
    root = ET.fromstring(raw_text)

    max_items = int(source.get("max_items", 15))
    keywords = source.get("filter_keywords") or []
    source_name = source["name"]
    source_id = source["id"]
    official = bool(source.get("official", False))
    default_cat = source.get("default_category", "release")

    items_out: list[dict[str, Any]] = []

    rss_items = root.findall(".//item")
    if rss_items:
        for node in rss_items:
            if len(items_out) >= max_items:
                break
            title = strip_html(_find_child_text(node, ("title",)))
            link = _find_child_text(node, ("link", "guid"))
            raw_desc = _find_child_text(node, ("description", CONTENT_ENCODED_TAG, "summary"))
            summary = strip_html(raw_desc, max_len=280)
            pub_raw = _find_child_text(node, ("pubDate", DC_DATE_TAG, "published", "updated"))
            canonical = canonicalize_url(link)
            if not title or not canonical:
                continue
            if not matches_keywords(f"{title} {summary}", keywords):
                continue
            pub_iso = parse_timestamp(pub_raw, fallback=collected_at)
            cls = classify_and_score(title, summary, default_cat, official, 0, source_name)
            items_out.append(
                {
                    "id": make_item_id(canonical),
                    "title": title,
                    "original_title": title,
                    "summary": summary or f"Оновлення з джерела {source_name}.",
                    "url": canonical,
                    "source": source_name,
                    "source_id": source_id,
                    "category": cls["category"],
                    "tags": cls["tags"],
                    "score": cls["score"],
                    "published_at": pub_iso,
                    "collected_at": collected_at,
                    "is_hot": cls["is_hot"],
                    "is_free": cls["is_free"],
                }
            )
        return items_out

    # Atom entries (with or without default namespace)
    atom_entries = root.findall(".//atom:entry", ATOM_NS) or root.findall(".//entry")
    for node in atom_entries:
        if len(items_out) >= max_items:
            break
        title = strip_html(_find_child_text(node, ("atom:title", "title")))
        link = ""
        link_elems = node.findall("atom:link", ATOM_NS) or node.findall("link")
        for le in link_elems:
            href = (le.attrib.get("href") or "").strip()
            rel = (le.attrib.get("rel") or "alternate").strip()
            if href and rel == "alternate":
                link = href
                break
            if href and not link:
                link = href
        if not link:
            link = _find_child_text(node, ("atom:id", "id"))
        raw_desc = _find_child_text(node, ("atom:summary", "atom:content", "summary", "content"))
        summary = strip_html(raw_desc, max_len=280)
        pub_raw = _find_child_text(node, ("atom:published", "atom:updated", "published", "updated"))
        canonical = canonicalize_url(link)
        if not title or not canonical:
            continue
        # Prefix GitHub release versions (v1.2.3, 1.2.3, b13656) with repo name for clarity
        if source_id.endswith("-releases") and re.match(r"^(?:v?\d|b\d+)", title.strip()):
            label = source_name.replace(" Releases", "")
            if label.lower() not in title.lower():
                title = f"{label} {title.strip()}"
        if not matches_keywords(f"{title} {summary}", keywords):
            continue
        pub_iso = parse_timestamp(pub_raw, fallback=collected_at)
        cls = classify_and_score(title, summary, default_cat, official, 0, source_name)
        items_out.append(
            {
                "id": make_item_id(canonical),
                "title": title,
                "original_title": title,
                "summary": summary or f"Оновлення з джерела {source_name}.",
                "url": canonical,
                "source": source_name,
                "source_id": source_id,
                "category": cls["category"],
                "tags": cls["tags"],
                "score": cls["score"],
                "published_at": pub_iso,
                "collected_at": collected_at,
                "is_hot": cls["is_hot"],
                "is_free": cls["is_free"],
            }
        )
    return items_out


def build_hn_url(source: dict[str, Any]) -> str:
    url = source["url"]
    filters: list[str] = []
    recent_days = source.get("hn_recent_days")
    if recent_days:
        since = int((datetime.now(timezone.utc) - timedelta(days=int(recent_days))).timestamp())
        filters.append(f"created_at_i>{since}")
    min_points = source.get("min_points")
    if min_points and "search?" in url:
        filters.append(f"points>={int(min_points)}")
    if filters and "numericFilters=" not in url:
        sep = "&" if "?" in url else "?"
        url = f"{url}{sep}numericFilters={urllib.parse.quote(','.join(filters), safe=',<>')}"
    return url


def parse_hn_json(raw_bytes: bytes, source: dict[str, Any], collected_at: str) -> list[dict[str, Any]]:
    payload = json.loads(raw_bytes.decode("utf-8", errors="replace"))
    hits = payload.get("hits") or []
    max_items = int(source.get("max_items", 10))
    keywords = source.get("filter_keywords") or []
    min_points = int(source.get("min_points", 0) or 0)
    source_name = source["name"]
    source_id = source["id"]
    official = bool(source.get("official", False))
    default_cat = source.get("default_category", "release")

    items_out: list[dict[str, Any]] = []
    for hit in hits:
        if len(items_out) >= max_items:
            break
        title = strip_html(hit.get("title") or hit.get("story_title") or "")
        points = int(hit.get("points") or 0)
        comments = int(hit.get("num_comments") or 0)
        if points < min_points:
            continue
        raw_url = hit.get("url") or ""
        obj_id = hit.get("objectID") or ""
        if not raw_url and obj_id:
            raw_url = f"https://news.ycombinator.com/item?id={obj_id}"
        canonical = canonicalize_url(raw_url)
        if not title or not canonical:
            continue
        story_text = strip_html(hit.get("story_text") or "", max_len=240)
        if not matches_keywords(f"{title} {story_text}", keywords):
            continue
        summary = story_text or f"Обговорення на Hacker News ({points} балів, {comments} коментарів)."
        pub_iso = parse_timestamp(hit.get("created_at"), fallback=collected_at)
        cls = classify_and_score(title, summary, default_cat, official, points, source_name)
        items_out.append(
            {
                "id": make_item_id(canonical),
                "title": title,
                "original_title": title,
                "summary": summary,
                "url": canonical,
                "source": source_name,
                "source_id": source_id,
                "category": cls["category"],
                "tags": cls["tags"],
                "score": cls["score"],
                "published_at": pub_iso,
                "collected_at": collected_at,
                "is_hot": cls["is_hot"],
                "is_free": cls["is_free"],
            }
        )
    return items_out


def parse_devto_json(raw_bytes: bytes, source: dict[str, Any], collected_at: str) -> list[dict[str, Any]]:
    articles = json.loads(raw_bytes.decode("utf-8", errors="replace"))
    if not isinstance(articles, list):
        return []
    max_items = int(source.get("max_items", 10))
    keywords = source.get("filter_keywords") or []
    source_name = source["name"]
    source_id = source["id"]
    official = bool(source.get("official", False))
    default_cat = source.get("default_category", "release")

    items_out: list[dict[str, Any]] = []
    for art in articles:
        if len(items_out) >= max_items:
            break
        title = strip_html(art.get("title") or "")
        canonical = canonicalize_url(art.get("canonical_url") or art.get("url") or "")
        summary = strip_html(art.get("description") or "", max_len=280)
        tag_list = " ".join(art.get("tag_list") or []) if isinstance(art.get("tag_list"), list) else str(art.get("tags") or "")
        if not title or not canonical:
            continue
        if not matches_keywords(f"{title} {summary} {tag_list}", keywords):
            continue
        points = int(art.get("public_reactions_count") or art.get("positive_reactions_count") or 0)
        pub_iso = parse_timestamp(art.get("published_timestamp") or art.get("published_at"), fallback=collected_at)
        cls = classify_and_score(title, summary, default_cat, official, points, source_name)
        items_out.append(
            {
                "id": make_item_id(canonical),
                "title": title,
                "original_title": title,
                "summary": summary or f"Матеріал із {source_name}.",
                "url": canonical,
                "source": source_name,
                "source_id": source_id,
                "category": cls["category"],
                "tags": cls["tags"],
                "score": cls["score"],
                "published_at": pub_iso,
                "collected_at": collected_at,
                "is_hot": cls["is_hot"],
                "is_free": cls["is_free"],
            }
        )
    return items_out


def fetch_source(source: dict[str, Any], collected_at: str, limit_override: int | None = None) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    src = dict(source)
    if limit_override is not None and limit_override > 0:
        src["max_items"] = min(int(src.get("max_items", limit_override)), limit_override)
    stype = src.get("type", "rss").lower()
    url = build_hn_url(src) if stype == "hn" else src["url"]
    status = {
        "id": src["id"],
        "name": src["name"],
        "ok": False,
        "count": 0,
        "error": None,
    }
    try:
        body = fetch_url_bytes(url)
        if stype == "hn":
            items = parse_hn_json(body, src, collected_at)
        elif stype == "devto":
            items = parse_devto_json(body, src, collected_at)
        else:
            items = parse_rss_or_atom(body, src, collected_at)
        status["ok"] = True
        status["count"] = len(items)
        return status, items
    except Exception as exc:
        status["error"] = sanitize_error(exc)
        return status, []


def _prefer_item(candidate: dict[str, Any], existing: dict[str, Any]) -> bool:
    cand_off = 1 if "official" in (candidate.get("tags") or []) else 0
    exist_off = 1 if "official" in (existing.get("tags") or []) else 0
    cand_key = (int(candidate.get("score", 0)), cand_off, len(candidate.get("summary") or ""))
    exist_key = (int(existing.get("score", 0)), exist_off, len(existing.get("summary") or ""))
    return cand_key > exist_key


def deduplicate_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_id: dict[str, dict[str, Any]] = {}
    for item in items:
        item_id = item["id"]
        if item_id not in by_id or _prefer_item(item, by_id[item_id]):
            by_id[item_id] = item

    unique: list[dict[str, Any]] = []
    for item in sorted(by_id.values(), key=lambda x: (x.get("score", 0), x.get("published_at", "")), reverse=True):
        cand_title = item.get("original_title") or item.get("title") or ""
        dup_idx = None
        for idx, kept in enumerate(unique):
            kept_title = kept.get("original_title") or kept.get("title") or ""
            if are_titles_near_duplicate(cand_title, kept_title):
                dup_idx = idx
                break
        if dup_idx is None:
            unique.append(item)
        elif _prefer_item(item, unique[dup_idx]):
            unique[dup_idx] = item
    return unique


def summarize_with_gemini(
    items: list[dict[str, Any]],
    api_key: str,
    model: str = DEFAULT_GEMINI_MODEL,
    max_items: int = MAX_GEMINI_ITEMS,
) -> tuple[list[dict[str, Any]], int]:
    """Optionally translate/enrich top items to crisp Ukrainian via Gemini REST API."""
    if not api_key or not items:
        return items, 0

    candidates = sorted(items, key=lambda x: (x.get("score", 0), x.get("published_at", "")), reverse=True)[:max_items]
    candidate_ids = {it["id"] for it in candidates}
    dropped_ids: set[str] = set()
    updates: dict[str, dict[str, Any]] = {}

    clean_model = model.strip().removeprefix("models/") or DEFAULT_GEMINI_MODEL
    model_chain: list[str] = []
    for cand_model in (clean_model, *FALLBACK_GEMINI_MODELS):
        if cand_model and cand_model not in model_chain:
            model_chain.append(cand_model)
    preferred_model_idx = 0
    schema = {
        "type": "ARRAY",
        "items": {
            "type": "OBJECT",
            "properties": {
                "id": {"type": "STRING"},
                "keep": {"type": "BOOLEAN"},
                "title_uk": {"type": "STRING"},
                "summary_uk": {"type": "STRING"},
                "category": {"type": "STRING", "enum": list(ALLOWED_CATEGORIES)},
                "score": {"type": "INTEGER"},
                "is_free": {"type": "BOOLEAN"},
                "tags": {
                    "type": "ARRAY",
                    "items": {"type": "STRING", "enum": list(ALLOWED_TAGS)},
                },
            },
            "required": ["id", "keep", "title_uk", "summary_uk", "category", "score", "is_free", "tags"],
        },
    }

    for start in range(0, len(candidates), GEMINI_BATCH_SIZE):
        batch = candidates[start : start + GEMINI_BATCH_SIZE]
        compact_input = [
            {
                "id": it["id"],
                "title": it["original_title"],
                "summary": it["summary"][:320],
                "source": it["source"],
                "initial_category": it["category"],
                "initial_score": it["score"],
                "official": "official" in (it.get("tags") or []),
            }
            for it in batch
        ]
        prompt = (
            "Ти редактор українського ШІ-радару AI Radar. "
            "Опрацюй кожну новину зі списку JSON нижче та поверни масив JSON за схемою.\n"
            "Правила:\n"
            "1. Переклади title_uk та summary_uk (1-2 стислі природні речення) українською мовою. "
            "Назви моделей, компаній і продуктів (GPT, Claude, Opus, Gemini, Llama, DeepSeek, Mistral, Qwen, Oracle, ChatGPT) залишай латиницею.\n"
            "2. keep=false лише для очевидного клікбейту, вакансій, спаму або порожніх пліток.\n"
            "3. category: release (нові моделі/релізи/оновлення), limits (скидання лімітів, квоти, безкоштовні кредити, промо, free tier), "
            "course (безкоштовні курси/сертифікації), freebie (халява, open-source альтернативи, безкоштовні інструменти).\n"
            "4. score: ціле 0..100 за корисністю для українського ШІ-ентузіаста (70+ для великих релізів, скидань лімітів, щедрих кредитів і топ-курсів).\n"
            "5. tags: підмножина ['hot', 'free', 'limits', 'release', 'course', 'official'].\n\n"
            f"Новини:\n{json.dumps(compact_input, ensure_ascii=False)}"
        )
        body = {
            "contents": [{"role": "user", "parts": [{"text": prompt}]}],
            "generationConfig": {
                "responseMimeType": "application/json",
                "responseSchema": schema,
            },
        }
        payload_bytes = json.dumps(body).encode("utf-8")
        batch_num = (start // GEMINI_BATCH_SIZE) + 1
        total_batches = (len(candidates) + GEMINI_BATCH_SIZE - 1) // GEMINI_BATCH_SIZE
        raw: dict[str, Any] | None = None
        used_model = ""
        last_err = ""
        auth_failed = False

        # Try active preferred model first, falling back on 503/429/404 spikes
        for offset in range(len(model_chain)):
            m_idx = (preferred_model_idx + offset) % len(model_chain)
            active_model = model_chain[m_idx]
            endpoint = f"https://generativelanguage.googleapis.com/v1beta/models/{urllib.parse.quote(active_model, safe='.-')}:generateContent"
            for attempt in range(2):
                req = urllib.request.Request(
                    endpoint,
                    data=payload_bytes,
                    headers={
                        "Content-Type": "application/json",
                        "x-goog-api-key": api_key,
                    },
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req, timeout=45) as resp:
                        raw = json.loads(resp.read(2_000_000).decode("utf-8", errors="replace"))
                    used_model = active_model
                    preferred_model_idx = m_idx
                    break
                except urllib.error.HTTPError as http_exc:
                    last_err = sanitize_error(http_exc, [api_key])
                    if http_exc.code in (401, 403):
                        print(f"[warn] Gemini auth failed ({last_err}); stopping enrichment.")
                        auth_failed = True
                        break
                    if http_exc.code in (404, 400):
                        # Model unavailable or rejected request — jump immediately to next fallback model
                        break
                    if attempt == 0 and http_exc.code in (429, 500, 502, 503, 504):
                        time.sleep(1.5)
                        continue
                    break
                except Exception as exc:
                    last_err = sanitize_error(exc, [api_key])
                    if attempt == 0:
                        time.sleep(1.5)
                        continue
                    break
            if raw is not None or auth_failed:
                break

        if raw is None:
            print(f"[warn] Gemini batch {batch_num}/{total_batches} failed ({last_err}); keeping rule-based text for this batch.")
            if auth_failed:
                break
            continue

        try:
            candidates_raw = raw.get("candidates") or []
            if not candidates_raw or not isinstance(candidates_raw[0], dict):
                continue
            parts = candidates_raw[0].get("content", {}).get("parts", [])
            text_out = "".join(
                p.get("text", "")
                for p in parts
                if isinstance(p, dict) and not p.get("thought")
            ).strip()
            parsed = json.loads(text_out)
            if not isinstance(parsed, list):
                continue
            applied_in_batch = 0
            for row in parsed:
                if not isinstance(row, dict):
                    continue
                rid = str(row.get("id") or "")
                if rid not in candidate_ids:
                    continue
                if row.get("keep") is False:
                    dropped_ids.add(rid)
                    continue
                updates[rid] = row
                applied_in_batch += 1
            print(f"[info] Gemini batch {batch_num}/{total_batches}: localized {applied_in_batch}/{len(batch)} items via {used_model}.")
        except Exception as exc:
            print(f"[warn] Gemini batch {batch_num}/{total_batches} parse error ({sanitize_error(exc, [api_key])}); continuing.")
            continue

    enriched: list[dict[str, Any]] = []
    summarized_count = 0
    for item in items:
        iid = item["id"]
        if iid in dropped_ids:
            continue
        row = updates.get(iid)
        if row:
            title_uk = strip_html(row.get("title_uk") or item["title"], max_len=160)
            summary_uk = strip_html(row.get("summary_uk") or item["summary"], max_len=360)
            category = row.get("category") if row.get("category") in ALLOWED_CATEGORIES else item["category"]
            try:
                score = max(0, min(100, int(row.get("score", item["score"]))))
            except (TypeError, ValueError):
                score = item["score"]
            is_hot = score >= 70
            is_free = bool(row.get("is_free", item["is_free"]))
            raw_tags = row.get("tags") if isinstance(row.get("tags"), list) else []
            tag_set = {t for t in raw_tags if t in ALLOWED_TAGS}
            # Recompute derived tags cleanly from validated fields so stale tags don't stick
            for derived_tag in ("hot", "free", "limits", "release", "course"):
                tag_set.discard(derived_tag)
            if "official" in item.get("tags", []):
                tag_set.add("official")
            if is_hot:
                tag_set.add("hot")
            if is_free:
                tag_set.add("free")
            if category in ("limits", "release", "course"):
                tag_set.add(category)

            item = dict(item)
            item["title"] = title_uk or item["title"]
            item["summary"] = summary_uk or item["summary"]
            item["category"] = category
            item["score"] = score
            item["is_hot"] = is_hot
            item["is_free"] = is_free
            item["tags"] = [t for t in ALLOWED_TAGS if t in tag_set]
            summarized_count += 1
        enriched.append(item)

    return enriched, summarized_count


def atomic_write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(data, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def load_json_file(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        with path.open("r", encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return default


def _clean_thread_id(value: str | int | None) -> str | None:
    if value is None or isinstance(value, bool):
        return None
    text = str(value).strip()
    if not text or not re.fullmatch(r"[0-9]+", text):
        return None
    num = int(text)
    return str(num) if num > 0 else None


def resolve_thread_id(
    category: str,
    default_thread_id: str | None = None,
    topic_map: dict[str, str] | None = None,
) -> str | None:
    if topic_map:
        cat_key = str(category or "").strip().lower()
        resolved = _clean_thread_id(topic_map.get(cat_key))
        if resolved is not None:
            return resolved
    return _clean_thread_id(default_thread_id)


def _build_site_filter_url(site_url: str | None, category: str | None = None) -> str:
    raw = str(site_url or "").strip()
    if not raw or len(raw) > 2048 or any(ch.isspace() for ch in raw):
        return ""
    if not raw.startswith(("https://", "http://")):
        return ""
    try:
        parsed = urllib.parse.urlsplit(raw)
    except ValueError:
        return ""
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return ""
    cat = str(category or "").strip().lower()
    if cat in ALLOWED_CATEGORIES:
        pairs = [
            (k, v)
            for k, v in urllib.parse.parse_qsl(parsed.query, keep_blank_values=False)
            if k.lower() != "category"
        ]
        pairs.append(("category", cat))
        query = urllib.parse.urlencode(pairs)
        candidate = urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, query, parsed.fragment))
        return candidate if len(candidate) <= 2048 else raw
    return raw


def format_telegram_message(item: dict[str, Any]) -> str:
    category = str(item.get("category") or "release").strip().lower()
    emoji = CATEGORY_EMOJI.get(category, "🚀")
    title = html.escape(truncate_text(str(item.get("title") or ""), 256), quote=False)
    summary = html.escape(truncate_text(str(item.get("summary") or ""), 320), quote=False)
    source = html.escape(truncate_text(str(item.get("source") or "AI Radar"), 80), quote=False)

    badges: list[str] = []
    if item.get("is_hot"):
        badges.append("🔥 Гаряче")
    if item.get("is_free"):
        badges.append("🆓 Безкоштовно")
    badge_line = (" · ".join(badges) + "\n") if badges else ""

    hashtags: list[str] = [CATEGORY_HASHTAGS.get(category, "#релізи")]
    if item.get("is_free"):
        hashtags.append("#безкоштовно")
    if item.get("is_hot"):
        hashtags.append("#гаряче")
    hashtag_line = html.escape(" ".join(hashtags), quote=False)

    lines = [
        f"{emoji} <b>{title}</b>",
    ]
    if badge_line:
        lines.append(badge_line.rstrip("\n"))
    if summary:
        lines.append(summary)
    lines.append(f"📌 Джерело: <i>{source}</i>")
    lines.append(hashtag_line)
    return "\n\n".join(lines[:1] + [x for x in lines[1:] if x])


def build_telegram_payload(
    item: dict[str, Any],
    chat_id: str,
    thread_id: str | None = None,
    site_url: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "chat_id": chat_id,
        "text": format_telegram_message(item),
        "parse_mode": "HTML",
        "link_preview_options": {"is_disabled": False},
    }
    buttons: list[dict[str, str]] = []
    url = str(item.get("url") or "").strip()
    if len(url) <= 2048 and url.startswith(("https://", "http://")):
        try:
            parsed_url = urllib.parse.urlsplit(url)
            if parsed_url.scheme in ("http", "https") and parsed_url.netloc:
                buttons.append({"text": "Відкрити джерело", "url": url})
        except ValueError:
            pass
    filter_url = _build_site_filter_url(site_url, item.get("category"))
    if filter_url:
        buttons.append({"text": "Усі фільтри", "url": filter_url})
    if buttons:
        payload["reply_markup"] = {"inline_keyboard": [buttons]}
    clean_thread = _clean_thread_id(thread_id)
    if clean_thread is not None:
        payload["message_thread_id"] = int(clean_thread)
    return payload


def send_telegram_alert(
    item: dict[str, Any],
    bot_token: str,
    chat_id: str,
    thread_id: str | None = None,
    site_url: str | None = None,
) -> tuple[bool, str | None]:
    endpoint = f"https://api.telegram.org/bot{bot_token}/sendMessage"
    payload = build_telegram_payload(item, chat_id, thread_id, site_url=site_url)
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            result = json.loads(resp.read(100_000).decode("utf-8", errors="replace"))
        if result.get("ok"):
            return True, None
        return False, sanitize_error(result.get("description") or "Telegram API error", [bot_token])
    except Exception as exc:
        return False, sanitize_error(exc, [bot_token])


CYRILLIC_RE = re.compile(r"[а-яіїєґА-ЯІЇЄҐ]")
BOILERPLATE_UK_PREFIXES = (
    "Оновлення з джерела ",
    "Обговорення на Hacker News",
    "Матеріал із ",
)


def _needs_translation(item: dict[str, Any]) -> bool:
    """Return True if an item's title/summary are not yet localized to Ukrainian."""
    title = str(item.get("title") or "")
    original = str(item.get("original_title") or title)
    summary = str(item.get("summary") or "")
    if title != original and (CYRILLIC_RE.search(title) or CYRILLIC_RE.search(summary)):
        return False
    has_real_uk_summary = bool(CYRILLIC_RE.search(summary)) and not summary.startswith(BOILERPLATE_UK_PREFIXES)
    return not (CYRILLIC_RE.search(title) or has_real_uk_summary)


def _is_truthy(val: str | None) -> bool:
    return (val or "").strip().lower() in ("1", "true", "yes", "on")


def merge_with_existing(new_items: list[dict[str, Any]], existing_items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    existing_by_id = {it["id"]: it for it in existing_items if isinstance(it, dict) and it.get("id")}
    merged: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for item in new_items:
        iid = item["id"]
        prev = existing_by_id.get(iid)
        # Preserve previous AI-translated Ukrainian title/summary if current run didn't translate it
        if prev and (not _needs_translation(prev) or prev.get("title") != prev.get("original_title")) and _needs_translation(item):
            kept = dict(prev)
            kept["collected_at"] = item["collected_at"]
            merged.append(kept)
        else:
            if prev and item.get("published_at") == item.get("collected_at") and prev.get("published_at"):
                item = dict(item)
                item["published_at"] = prev["published_at"]
            merged.append(item)
        seen_ids.add(iid)

    for iid, prev in existing_by_id.items():
        if iid not in seen_ids:
            merged.append(prev)

    deduped = deduplicate_items(merged)
    deduped.sort(key=lambda x: (x.get("published_at", ""), int(x.get("score", 0))), reverse=True)
    if len(deduped) <= MAX_ITEMS:
        return deduped

    # Guarantee category representation so high-volume news blogs don't starve courses/limits/freebies
    selected: list[dict[str, Any]] = []
    selected_ids: set[str] = set()
    for cat in ALLOWED_CATEGORIES:
        cat_items = [it for it in deduped if it.get("category") == cat][:MIN_PER_CATEGORY]
        for it in cat_items:
            if it["id"] not in selected_ids and len(selected) < MAX_ITEMS:
                selected.append(it)
                selected_ids.add(it["id"])
    for it in deduped:
        if len(selected) >= MAX_ITEMS:
            break
        if it["id"] not in selected_ids:
            selected.append(it)
            selected_ids.add(it["id"])
    selected.sort(key=lambda x: (x.get("published_at", ""), int(x.get("score", 0))), reverse=True)
    return selected


def main(argv: list[str] | None = None) -> int:
    configure_stdio()
    parser = argparse.ArgumentParser(description="AI Radar collector and Telegram notifier")
    parser.add_argument("--dry-run", action="store_true", help="Do not send Telegram messages or mutate sent_ids.json")
    parser.add_argument("--max-tg", type=int, default=None, help="Max Telegram notifications per run")
    parser.add_argument("--min-score", type=int, default=None, help="Minimum score for Telegram alerts")
    parser.add_argument("--seed-sent", action="store_true", help="Mark current items as sent without notifying Telegram")
    parser.add_argument("--no-ai", action="store_true", help="Skip Gemini API enrichment")
    parser.add_argument("--translate-existing", action="store_true", help="Backfill Ukrainian translation for existing untranslated items")
    parser.add_argument("--limit-per-source", type=int, default=None, help="Cap items parsed per source")
    args = parser.parse_args(argv)

    dry_run = args.dry_run or _is_truthy(os.environ.get("DRY_RUN"))
    min_tg_score = args.min_score if args.min_score is not None else int(os.environ.get("MIN_TELEGRAM_SCORE", "55") or "55")
    max_tg = args.max_tg if args.max_tg is not None else int(os.environ.get("MAX_TELEGRAM_PER_RUN", "5") or "5")
    skip_initial_tg = _is_truthy(os.environ.get("SKIP_INITIAL_TELEGRAM")) or _is_truthy(os.environ.get("INITIAL_SEED_SKIP_TG"))
    translate_existing = args.translate_existing or _is_truthy(os.environ.get("TRANSLATE_EXISTING"))

    gemini_key = "" if args.no_ai else (os.environ.get("GEMINI_API_KEY") or "").strip()
    gemini_model = (os.environ.get("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL).strip() or DEFAULT_GEMINI_MODEL
    tg_token = (os.environ.get("TELEGRAM_BOT_TOKEN") or "").strip()
    tg_chat_id = (os.environ.get("TELEGRAM_CHAT_ID") or "").strip()
    tg_thread_id = (os.environ.get("TELEGRAM_THREAD_ID") or "").strip() or None
    tg_topic_map = {
        cat: (os.environ.get(env_name) or "").strip()
        for cat, env_name in TOPIC_ENV_VARS.items()
    }
    site_url = (os.environ.get("SITE_URL") or "").strip()

    collected_at = utc_now_iso()
    sources = load_json_file(SOURCES_PATH, [])
    active_sources = [s for s in sources if isinstance(s, dict) and s.get("enabled", True)]

    existing_items = load_json_file(ITEMS_PATH, [])
    if not isinstance(existing_items, list):
        existing_items = []
    existing_ids = {it.get("id") for it in existing_items if isinstance(it, dict)}

    source_statuses: list[dict[str, Any]] = []
    raw_items: list[dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(fetch_source, src, collected_at, args.limit_per_source) for src in active_sources]
        for fut in futures:
            st, fetched = fut.result()
            source_statuses.append(st)
            raw_items.extend(fetched)

    deduped_new = deduplicate_items(raw_items)
    final_items = merge_with_existing(deduped_new, existing_items)

    loaded_sent = load_json_file(SENT_IDS_PATH, [])
    sent_ids: list[str] = [str(x) for x in loaded_sent if isinstance(x, str)] if isinstance(loaded_sent, list) else []
    sent_set = set(sent_ids)

    # Enrich new items AND any untranslated Telegram candidates (or full backlog with --translate-existing)
    ai_summarized = 0
    if gemini_key:
        eligible_preview = [
            it for it in final_items
            if it["id"] not in sent_set and int(it.get("score", 0)) >= min_tg_score
        ]
        eligible_preview.sort(key=lambda x: (int(x.get("score", 0)), x.get("published_at", "")), reverse=True)
        priority_ids = {it["id"] for it in eligible_preview[: max(0, max_tg)] if _needs_translation(it)}
        brand_new_ids = {it["id"] for it in final_items if it["id"] not in existing_ids and _needs_translation(it)}

        max_budget = MAX_ITEMS if translate_existing else MAX_GEMINI_ITEMS
        selected_map: dict[str, dict[str, Any]] = {}
        # 1. Priority: upcoming Telegram alerts + genuinely new items
        for it in final_items:
            if it["id"] in priority_ids or it["id"] in brand_new_ids:
                selected_map[it["id"]] = it
        # 2. Fill remaining budget with highest-scored untranslated items
        if len(selected_map) < max_budget:
            untranslated_sorted = sorted(
                [it for it in final_items if it["id"] not in selected_map and _needs_translation(it)],
                key=lambda x: (int(x.get("score", 0)), x.get("published_at", "")),
                reverse=True,
            )
            for it in untranslated_sorted:
                if len(selected_map) >= max_budget:
                    break
                selected_map[it["id"]] = it

        if selected_map:
            to_enrich = list(selected_map.values())
            enriched, ai_summarized = summarize_with_gemini(
                to_enrich, gemini_key, gemini_model, max_items=max_budget
            )
            enriched_by_id = {it["id"]: it for it in enriched}
            dropped_by_gemini = set(selected_map.keys()) - set(enriched_by_id.keys())
            rebuilt: list[dict[str, Any]] = []
            for it in final_items:
                iid = it["id"]
                if iid in dropped_by_gemini and iid not in sent_set:
                    continue
                rebuilt.append(enriched_by_id.get(iid, it))
            rebuilt.sort(key=lambda x: (x.get("published_at", ""), int(x.get("score", 0))), reverse=True)
            final_items = rebuilt

    localized_total = sum(1 for it in final_items if not _needs_translation(it))

    categories_count = {c: 0 for c in ALLOWED_CATEGORIES}
    for it in final_items:
        cat = it.get("category")
        if cat in categories_count:
            categories_count[cat] += 1

    meta = {
        "updated_at": collected_at,
        "total_items": len(final_items),
        "sources_checked": len(source_statuses),
        "sources_ok": sum(1 for s in source_statuses if s["ok"]),
        "sources": source_statuses,
        "ai_summarized": localized_total if localized_total else ai_summarized,
        "categories": categories_count,
    }

    if not dry_run:
        atomic_write_json(ITEMS_PATH, final_items)
        atomic_write_json(META_PATH, meta)
    else:
        print("[dry-run] Skipping writes to web/data/items.json and web/data/meta.json.")

    print(f"Collected {len(raw_items)} raw -> {len(final_items)} stored items from {meta['sources_ok']}/{meta['sources_checked']} sources.")
    print(f"Categories: {json.dumps(categories_count, ensure_ascii=False)} | AI summarized this run: {ai_summarized} (total UK: {localized_total})")
    failed = [s for s in source_statuses if not s["ok"]]
    if failed:
        print("Failed sources:")
        for fs in failed:
            print(f"  - {fs['id']}: {fs['error']}")

    # Telegram dispatch

    if args.seed_sent or (not sent_ids and skip_initial_tg):
        new_seed_ids = [it["id"] for it in final_items if it["id"] not in sent_set]
        if dry_run:
            print(f"[dry-run] Would seed {len(new_seed_ids)} IDs in {SENT_IDS_PATH.name} without sending Telegram messages.")
            return 0
        for iid in new_seed_ids:
            sent_ids.append(iid)
            sent_set.add(iid)
        sent_ids = sent_ids[-MAX_SENT_IDS:]
        atomic_write_json(SENT_IDS_PATH, sent_ids)
        print(f"Seeded {len(sent_ids)} IDs in {SENT_IDS_PATH.name} without sending Telegram messages.")
        return 0

    candidates = [
        it for it in final_items
        if it["id"] not in sent_set and int(it.get("score", 0)) >= min_tg_score
    ]
    candidates.sort(key=lambda x: (int(x.get("score", 0)), x.get("published_at", "")), reverse=True)
    to_send = candidates[: max(0, max_tg)]

    if dry_run:
        print(f"[dry-run] Would notify {len(to_send)} / {len(candidates)} eligible items (min_score={min_tg_score}, max_tg={max_tg}).")
        for it in to_send:
            item_thread_id = resolve_thread_id(str(it.get("category") or ""), tg_thread_id, tg_topic_map)
            topic_info = f" [topic={item_thread_id}]" if item_thread_id else ""
            print(f"  -> [{it['score']}] ({it['category']}){topic_info} {it['title']} | {it['url']}")
        return 0

    if not tg_token or not tg_chat_id:
        print("[info] TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID not set; skipping Telegram delivery.")
        return 0

    sent_now = 0
    for it in to_send:
        item_thread_id = resolve_thread_id(str(it.get("category") or ""), tg_thread_id, tg_topic_map)
        ok, err = send_telegram_alert(it, tg_token, tg_chat_id, item_thread_id, site_url=site_url)
        if ok:
            sent_ids.append(it["id"])
            sent_set.add(it["id"])
            sent_now += 1
            # Persist after each send so a mid-run failure never duplicates alerts
            sent_ids = sent_ids[-MAX_SENT_IDS:]
            atomic_write_json(SENT_IDS_PATH, sent_ids)
        else:
            print(f"[warn] Telegram send failed for {it['id']}: {err}")

    print(f"Sent {sent_now} Telegram alert(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
