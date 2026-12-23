#!/usr/bin/env python3
"""Zero-dependency Telegram Bot setup CLI for AI Radar (@ai_radar_ua_news_bot).

Configures:
- setMyCommands (Ukrainian descriptions)
- setChatMenuButton (Mini App WebApp button)
- setWebhook (optional, when --webhook-url is provided)

Reads TELEGRAM_BOT_TOKEN (and optional WEBHOOK_SECRET / MINI_APP_URL / WEBHOOK_URL)
from environment variables and never prints secret values.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

DEFAULT_MINI_APP_URL = "https://denyysss.github.io/ai-radar/"
MAX_URL_LENGTH = 2048
SECRET_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{1,256}$")

BOT_COMMANDS: list[dict[str, str]] = [
    {"command": "free", "description": "Безкоштовні AI-інструменти та API"},
    {"command": "releases", "description": "Останні релізи моделей і фреймворків"},
    {"command": "limits", "description": "Скидання лімітів, квоти й free tier"},
    {"command": "courses", "description": "Безкоштовні курси та навчання з AI"},
    {"command": "freebies", "description": "Халява, промо та бонусні кредити"},
    {"command": "hot", "description": "Гарячі новини (70+ балів)"},
    {"command": "top", "description": "Топ матеріалів за рейтингом"},
    {"command": "latest", "description": "Найсвіжіші оновлення"},
    {"command": "find", "description": "Пошук: /find claude"},
    {"command": "stats", "description": "Статистика радару"},
    {"command": "help", "description": "Меню команд і підказки"},
]


def validate_https_url(raw_url: str, label: str) -> str:
    url = raw_url.strip()
    if not url or len(url) > MAX_URL_LENGTH:
        raise ValueError(f"{label} must be a non-empty HTTPS URL (<= {MAX_URL_LENGTH} chars).")
    if any(ch.isspace() or ord(ch) < 32 for ch in url):
        raise ValueError(f"{label} contains invalid whitespace or control characters.")
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme != "https" or not parsed.netloc:
        raise ValueError(f"{label} must use https:// and include a valid host.")
    return url


def call_telegram(token: str, method: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Call Telegram Bot API without ever leaking the token in errors or logs."""
    endpoint = f"https://api.telegram.org/bot{token}/{method}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=data,
        method="POST",
        headers={"Content-Type": "application/json; charset=utf-8"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        description = f"HTTP {exc.code}"
        try:
            err_body = json.loads(exc.read().decode("utf-8"))
            if isinstance(err_body, dict) and isinstance(err_body.get("description"), str):
                description = f"HTTP {exc.code}: {err_body['description']}"
        except Exception:
            pass
        raise RuntimeError(f"Telegram API {method} failed ({description}).") from None
    except urllib.error.URLError as exc:
        reason = type(exc.reason).__name__ if exc.reason else "network error"
        raise RuntimeError(f"Telegram API {method} network error ({reason}).") from None
    except Exception:
        raise RuntimeError(f"Telegram API {method} failed unexpectedly.") from None

    if not isinstance(body, dict) or not body.get("ok"):
        desc = body.get("description") if isinstance(body, dict) else "invalid response"
        raise RuntimeError(f"Telegram API {method} returned ok=false ({desc}).")
    return body


def build_actions(
    mini_app_url: str,
    webhook_url: str | None,
    webhook_secret: str | None,
    *,
    commands_only: bool,
    menu_only: bool,
    drop_pending: bool,
) -> list[tuple[str, dict[str, Any]]]:
    actions: list[tuple[str, dict[str, Any]]] = []

    if not menu_only:
        actions.append(("setMyCommands", {"commands": BOT_COMMANDS}))

    if not commands_only:
        actions.append(
            (
                "setChatMenuButton",
                {
                    "menu_button": {
                        "type": "web_app",
                        "text": "AI Radar",
                        "web_app": {"url": mini_app_url},
                    }
                },
            )
        )

    if webhook_url and not commands_only and not menu_only:
        wh_payload: dict[str, Any] = {
            "url": webhook_url,
            "allowed_updates": ["message", "callback_query"],
        }
        if drop_pending:
            wh_payload["drop_pending_updates"] = True
        if webhook_secret:
            if not SECRET_TOKEN_RE.match(webhook_secret):
                raise ValueError(
                    "WEBHOOK_SECRET must be 1-256 characters matching [A-Za-z0-9_-]."
                )
            wh_payload["secret_token"] = webhook_secret
        actions.append(("setWebhook", wh_payload))

    return actions


def sanitize_for_display(method: str, payload: dict[str, Any]) -> dict[str, Any]:
    if method == "setWebhook" and "secret_token" in payload:
        redacted = dict(payload)
        redacted["secret_token"] = "***REDACTED***"
        return redacted
    return payload


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Configure commands, Mini App menu button, and webhook for AI Radar Telegram bot."
    )
    parser.add_argument("--dry-run", action="store_true", help="Print actions without calling Telegram API.")
    parser.add_argument("--commands-only", action="store_true", help="Only call setMyCommands.")
    parser.add_argument("--menu-only", action="store_true", help="Only call setChatMenuButton.")
    parser.add_argument(
        "--webhook-url",
        default=None,
        help="HTTPS Worker webhook URL to register via setWebhook (e.g. https://ai-radar-bot.<sub>.workers.dev/webhook).",
    )
    parser.add_argument(
        "--mini-app-url",
        default=None,
        help="Override MINI_APP_URL env var (default: https://denyysss.github.io/ai-radar/).",
    )
    parser.add_argument(
        "--drop-pending",
        action="store_true",
        help="Pass drop_pending_updates=true to setWebhook.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    if args.commands_only and args.menu_only:
        print("Error: --commands-only and --menu-only cannot be used together.", file=sys.stderr)
        return 2

    raw_mini_app = (
        args.mini_app_url
        if args.mini_app_url is not None
        else os.environ.get("MINI_APP_URL", DEFAULT_MINI_APP_URL)
    )
    raw_webhook = (
        args.webhook_url
        if args.webhook_url is not None
        else (os.environ.get("WEBHOOK_URL", "").strip() or None)
    )
    webhook_secret = os.environ.get("WEBHOOK_SECRET", "").strip() or None
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()

    try:
        mini_app_url = validate_https_url(raw_mini_app, "MINI_APP_URL")
        webhook_url = (
            validate_https_url(raw_webhook, "WEBHOOK_URL")
            if raw_webhook and not args.commands_only and not args.menu_only
            else None
        )
        actions = build_actions(
            mini_app_url,
            webhook_url,
            webhook_secret,
            commands_only=args.commands_only,
            menu_only=args.menu_only,
            drop_pending=args.drop_pending,
        )
    except ValueError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2

    if not args.dry_run and not token:
        print(
            "Error: TELEGRAM_BOT_TOKEN environment variable is required (or pass --dry-run).",
            file=sys.stderr,
        )
        return 2

    if args.dry_run:
        print("Dry run — no API calls made:")
        for method, payload in actions:
            safe_payload = sanitize_for_display(method, payload)
            print(f"\n[{method}]\n{json.dumps(safe_payload, ensure_ascii=False, indent=2)}")
        return 0

    for method, payload in actions:
        try:
            call_telegram(token, method, payload)
            print(f"OK: {method}")
        except RuntimeError as exc:
            print(f"Error: {exc}", file=sys.stderr)
            return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
