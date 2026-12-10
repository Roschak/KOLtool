from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import re
import socket
import time
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

from .db import utc_iso, utc_now

BLOCKED_HOSTS = {"localhost", "metadata.google.internal"}
_SCRAPE_CACHE: dict[str, tuple[float, "ScrapedMetricResult"]] = {}
_DISCOVERY_CACHE: dict[str, tuple[float, list["ScrapedMetricResult"]]] = {}
_FOLLOWER_CACHE: dict[tuple[str, str], tuple[float, int]] = {}
_APIFY_DAILY_USAGE: dict[str, int] = {}
FOLLOWER_CACHE_TTL_SECONDS = 24 * 3600


def get_effective_apify_token(explicit_token: str | None = None) -> str:
    return (explicit_token or "").strip() or os.environ.get("APIFY_API_TOKEN", "").strip()


def get_apify_cache_ttl_hours() -> int:
    try:
        return max(0, int(os.environ.get("APIFY_CACHE_TTL_HOURS", "6") or 6))
    except ValueError:
        return 6


def get_apify_daily_limit() -> int:
    try:
        return max(1, int(os.environ.get("APIFY_MAX_PAID_ITEMS_PER_DAY", "80") or 80))
    except ValueError:
        return 80


def _today_utc_key() -> str:
    return utc_now().strftime("%Y-%m-%d")


def get_scraper_budget_status() -> dict[str, Any]:
    day = _today_utc_key()
    used = _APIFY_DAILY_USAGE.get(day, 0)
    limit = get_apify_daily_limit()
    return {
        "apify_configured": bool(get_effective_apify_token()),
        "cache_ttl_hours": get_apify_cache_ttl_hours(),
        "daily_paid_items_used": used,
        "daily_paid_items_limit": limit,
        "daily_paid_items_remaining": max(0, limit - used),
    }


def _reserve_apify_budget(requested: int) -> int:
    day = _today_utc_key()
    used = _APIFY_DAILY_USAGE.get(day, 0)
    limit = get_apify_daily_limit()
    remaining = max(0, limit - used)
    granted = min(requested, remaining)
    if granted > 0:
        _APIFY_DAILY_USAGE[day] = used + granted
    return granted


def reset_scraper_runtime_state() -> None:
    _SCRAPE_CACHE.clear()
    _DISCOVERY_CACHE.clear()
    _FOLLOWER_CACHE.clear()
    _APIFY_DAILY_USAGE.clear()


def is_safe_public_url(raw_url: str) -> tuple[bool, str]:
    """
    SSRF guard: allows only public http/https URLs and blocks loopback,
    link-local (169.254.169.254), and private RFC1918/ULA network targets.
    """
    try:
        parsed = urlparse(raw_url)
    except Exception:
        return False, "URL tidak valid."

    if parsed.scheme.lower() not in ("http", "https"):
        return False, "Hanya skema http/https yang diizinkan."

    host = (parsed.hostname or "").strip().lower()
    if not host or host in BLOCKED_HOSTS or host.endswith((".local", ".internal")):
        return False, "Host internal/lokal diblokir untuk mencegah SSRF."

    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False, "Alamat IP privat/internal diblokir."
    except ValueError:
        # Domain name: verify DNS does not resolve to a private/loopback IP when resolvable
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos:
                addr_str = str(info[4][0])
                ip_obj = ipaddress.ip_address(addr_str)
                if (
                    ip_obj.is_private
                    or ip_obj.is_loopback
                    or ip_obj.is_link_local
                    or ip_obj.is_reserved
                    or ip_obj.is_multicast
                ):
                    return False, "Domain mengarah ke alamat IP internal yang diblokir."
        except socket.gaierror:
            # Allow offline/unit-test domain parsing; httpx request itself will fail safely if unresolvable
            pass

    return True, ""

REQUEST_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9,id;q=0.8",
}


@dataclass
class ScrapedMetricResult:
    username: str
    kol_canonical_name: str
    platform: str
    deliverable_type: str
    link_post: str
    normalized_url: str
    followers: int | None
    actual_views: int | None
    likes: int | None
    comments: int | None
    shares: int | None
    saves: int | None
    post_date: str | None
    metrics_status: str  # complete | partial | hidden_metrics | unavailable
    metric_source: str
    remarks: str
    last_updated_utc: str

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def normalize_post_url(raw_url: str) -> str:
    trimmed = raw_url.strip()
    if not trimmed:
        return ""
    candidate = trimmed if re.match(r"^https?://", trimmed, re.I) else f"https://{trimmed}"
    try:
        parsed = urlparse(candidate)
        host = parsed.netloc.lower().removeprefix("www.")
        path = parsed.path.rstrip("/")
        if "tiktok.com" in host:
            return f"https://{host}{path.lower()}"
        if "instagram.com" in host:
            return f"https://{host}{path}"
        query = f"?{parsed.query}" if parsed.query else ""
        return f"https://{host}{path}{query}"
    except Exception:
        return trimmed.split("?")[0]


def detect_platform(url: str) -> str:
    low = url.lower()
    if "tiktok.com" in low:
        return "TikTok"
    if "instagram.com" in low:
        return "Instagram"
    if "youtube.com" in low or "youtu.be" in low:
        return "YouTube"
    return "Other"


def _to_int_or_none(val: Any) -> int | None:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        return int(val) if val >= 0 else None
    text = str(val).strip().replace(",", "").replace(".", "")
    if text.isdigit():
        return int(text)
    return None


def _parse_compact_text_count(raw: str) -> int | None:
    s = raw.strip().replace(",", "").upper()
    m = re.match(r"^(\d+(?:\.\d+)?)\s*([KM]?)$", s)
    if not m:
        return None
    num = float(m.group(1))
    suffix = m.group(2)
    if suffix == "K":
        return int(round(num * 1_000))
    if suffix == "M":
        return int(round(num * 1_000_000))
    return int(num)


def parse_tiktok_rehydration_html(html: str, url: str) -> ScrapedMetricResult:
    norm_url = normalize_post_url(url)
    now_utc = utc_iso()
    fallback_user_match = re.search(r"/@([^/?#]+)", norm_url)
    fallback_user = fallback_user_match.group(1) if fallback_user_match else "tiktok_creator"

    script_match = re.search(
        r'<script[^>]*id="__UNIVERSAL_DATA_FOR_REHYDRATION__"[^>]*>(.*?)</script>',
        html,
        re.S,
    )
    if not script_match:
        return ScrapedMetricResult(
            username=fallback_user,
            kol_canonical_name=fallback_user,
            platform="TikTok",
            deliverable_type="TikTok",
            link_post=url,
            normalized_url=norm_url,
            followers=None,
            actual_views=None,
            likes=None,
            comments=None,
            shares=None,
            saves=None,
            post_date=None,
            metrics_status="unavailable",
            metric_source="TikTok public page (rehydration missing)",
            remarks="Data rehydration TikTok tidak ditemukan (post mungkin private/dihapus atau dibatasi).",
            last_updated_utc=now_utc,
        )

    try:
        payload = json.loads(script_match.group(1))
        scope = payload.get("__DEFAULT_SCOPE__", {})
        video_detail = scope.get("webapp.video-detail", {})
        item = video_detail.get("itemInfo", {}).get("itemStruct", {})
    except Exception:
        item = {}

    if not item:
        return ScrapedMetricResult(
            username=fallback_user,
            kol_canonical_name=fallback_user,
            platform="TikTok",
            deliverable_type="TikTok",
            link_post=url,
            normalized_url=norm_url,
            followers=None,
            actual_views=None,
            likes=None,
            comments=None,
            shares=None,
            saves=None,
            post_date=None,
            metrics_status="unavailable",
            metric_source="TikTok public page (itemStruct missing)",
            remarks="itemStruct TikTok tidak tersedia untuk URL ini.",
            last_updated_utc=now_utc,
        )

    author = item.get("author", {}) if isinstance(item.get("author"), dict) else {}
    author_stats = item.get("authorStats", {}) if isinstance(item.get("authorStats"), dict) else {}
    stats = item.get("stats", {}) if isinstance(item.get("stats"), dict) else {}

    username = str(author.get("uniqueId") or fallback_user).strip()
    canonical = str(author.get("nickname") or username).strip()
    followers = _to_int_or_none(author_stats.get("followerCount"))
    views = _to_int_or_none(stats.get("playCount"))
    likes = _to_int_or_none(stats.get("diggCount"))
    comments = _to_int_or_none(stats.get("commentCount"))
    shares = _to_int_or_none(stats.get("shareCount"))
    saves = _to_int_or_none(stats.get("collectCount"))

    create_ts = _to_int_or_none(item.get("createTime"))
    post_date = (
        datetime.fromtimestamp(create_ts, tz=timezone.utc).strftime("%Y-%m-%d")
        if create_ts
        else None
    )

    status = "complete" if views is not None else "partial"
    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=canonical,
        platform="TikTok",
        deliverable_type="TikTok",
        link_post=url,
        normalized_url=norm_url,
        followers=followers,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status=status,
        metric_source="__UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__.webapp.video-detail.itemInfo.itemStruct",
        remarks="",
        last_updated_utc=now_utc,
    )


def parse_instagram_web_json(payload: dict[str, Any], url: str) -> ScrapedMetricResult | None:
    """
    Parses Instagram web JSON payloads following postaddictme/instagram-php-scraper
    structures (?__a=1&__d=dis / graphql.shortcode_media / v1 items[0]).
    """
    norm_url = normalize_post_url(url)
    now_utc = utc_iso()
    deliverable_type = "IG Reels" if "/reel/" in norm_url.lower() else "IG Post"

    node = (
        payload.get("graphql", {}).get("shortcode_media")
        or payload.get("data", {}).get("xdt_shortcode_media")
        or ((payload.get("items") or [None])[0] if isinstance(payload.get("items"), list) else None)
    )
    if not isinstance(node, dict) or not node:
        return None

    owner = node.get("owner") if isinstance(node.get("owner"), dict) else node.get("user")
    if not isinstance(owner, dict):
        owner = {}

    username = str(owner.get("username") or "ig_creator").strip().lstrip("@")
    canonical = str(owner.get("full_name") or username).strip()
    followers = _to_int_or_none(
        (owner.get("edge_followed_by") or {}).get("count")
        if isinstance(owner.get("edge_followed_by"), dict)
        else owner.get("follower_count")
    )

    is_video = bool(node.get("is_video") or node.get("media_type") == 2 or "/reel/" in norm_url.lower())
    views = _to_int_or_none(
        node.get("play_count") or node.get("video_play_count") or node.get("video_view_count")
    )
    likes_disabled = bool(node.get("like_and_view_counts_disabled"))
    raw_likes = (
        node.get("like_count")
        if "like_count" in node
        else (
            (node.get("edge_media_preview_like") or {}).get("count")
            if isinstance(node.get("edge_media_preview_like"), dict)
            else None
        )
    )
    likes = None if likes_disabled else _to_int_or_none(raw_likes)

    raw_comments = (
        node.get("comment_count")
        if "comment_count" in node
        else (
            (node.get("edge_media_to_parent_comment") or {}).get("count")
            if isinstance(node.get("edge_media_to_parent_comment"), dict)
            else (
                (node.get("edge_media_to_comment") or {}).get("count")
                if isinstance(node.get("edge_media_to_comment"), dict)
                else None
            )
        )
    )
    comments = _to_int_or_none(raw_comments)
    shares = _to_int_or_none(node.get("reshare_count"))

    ts = _to_int_or_none(node.get("taken_at") or node.get("taken_at_timestamp"))
    post_date = (
        datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
        if ts
        else None
    )

    hidden_likes = likes is None or likes_disabled
    if hidden_likes:
        status = "hidden_metrics"
        remarks = "Likes disembunyikan (hidden) oleh pemilik akun; gunakan IG Graph API (izin kreator) atau Verifikasi Manual."
    elif (is_video and views is None) or shares is None:
        status = "partial"
        remarks = "Data publik Instagram terbaca via Web JSON (shares/saves hanya tersedia via IG Graph API / Insight Kreator)."
    else:
        status = "complete"
        remarks = ""

    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=canonical,
        platform="Instagram",
        deliverable_type=deliverable_type,
        link_post=url,
        normalized_url=norm_url,
        followers=followers,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=None,
        post_date=post_date,
        metrics_status=status,
        metric_source="Instagram Web JSON (__a=1)",
        remarks=remarks,
        last_updated_utc=now_utc,
    )


def parse_instagram_embed_html(html: str, url: str) -> ScrapedMetricResult:
    norm_url = normalize_post_url(url)
    now_utc = utc_iso()
    deliverable_type = "IG Reels" if "/reel/" in norm_url.lower() else "IG Post"

    ctx_username: str | None = None
    ctx_likes: int | None = None
    ctx_comments: int | None = None
    ctx_views: int | None = None
    ctx_match = re.search(r'"contextJSON"\s*:\s*"((?:\\.|[^"\\])*)"', html)
    if ctx_match:
        try:
            ctx_raw = json.loads(f'"{ctx_match.group(1)}"')
            ctx_obj = json.loads(ctx_raw)
            inner = ctx_obj.get("context", {}) if isinstance(ctx_obj, dict) else {}
            if isinstance(inner, dict):
                if inner.get("owner_username"):
                    ctx_username = str(inner["owner_username"]).strip().lstrip("@")
                ctx_likes = _to_int_or_none(inner.get("likes_count"))
                ctx_comments = _to_int_or_none(inner.get("comments_count"))
                ctx_views = _to_int_or_none(inner.get("video_views_count"))
        except Exception:
            pass

    og_match = re.search(
        r'property="og:description"\s+content="([^"]+)"', html, re.I
    )
    og_text = og_match.group(1) if og_match else ""
    search_blob = f"{html}\n{og_text}"

    user_match = (
        re.search(r'"username":"([^"]+)"', search_blob)
        or re.search(r'class="UsernameText"[^>]*>([^<]+)<', search_blob)
        or re.search(r"-\s*([A-Za-z0-9._]+)\s+on\s+[A-Z][a-z]+\s+\d{1,2},\s+\d{4}", og_text)
    )
    username = (
        ctx_username
        or (user_match.group(1).strip().lstrip("@") if user_match else "ig_creator")
    )

    likes: int | None = ctx_likes
    comments: int | None = ctx_comments
    views: int | None = ctx_views

    if likes is None:
        like_match = (
            re.search(r"(\d[\d,\.]*[KM]?)\s+(?:likes?|suka)\b", search_blob, re.I)
            or re.search(r'"like_count"\s*:\s*(\d+)', search_blob)
            or re.search(r'"edge_media_preview_like"\s*:\s*\{\s*"count"\s*:\s*(\d+)', search_blob)
        )
        if like_match:
            raw_like = like_match.group(1)
            likes = int(raw_like) if raw_like.isdigit() else _parse_compact_text_count(raw_like)

    if comments is None:
        comment_match = (
            re.search(r"(\d[\d,\.]*[KM]?)\s+(?:comments?|komentar)\b", search_blob, re.I)
            or re.search(r'"comment_count"\s*:\s*(\d+)', search_blob)
            or re.search(r'"edge_media_to_comment"\s*:\s*\{\s*"count"\s*:\s*(\d+)', search_blob)
        )
        if comment_match:
            raw_comm = comment_match.group(1)
            comments = int(raw_comm) if raw_comm.isdigit() else _parse_compact_text_count(raw_comm)

    # Instagram embed never verifies shares, saves, or followers publicly
    hidden_likes = likes is None
    remark_parts = [
        "Instagram public embed tidak mengekspos shares, saves, atau followers."
    ]
    if hidden_likes:
        remark_parts.append(
            "Likes tampak disembunyikan (hidden) atau dibatasi Meta; gunakan IG Graph API (izin kreator), Apify Token, atau Verifikasi Manual."
        )

    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=username,
        platform="Instagram",
        deliverable_type=deliverable_type,
        link_post=url,
        normalized_url=norm_url,
        followers=None,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=None,
        saves=None,
        post_date=None,
        metrics_status="hidden_metrics" if hidden_likes else "partial",
        metric_source="Instagram public embed page",
        remarks=" ".join(remark_parts),
        last_updated_utc=now_utc,
    )


async def fetch_instagram_graph_api(
    client: httpx.AsyncClient,
    url: str,
    ig_media_id: str,
    ig_access_token: str,
) -> ScrapedMetricResult:
    norm_url = normalize_post_url(url)
    now_utc = utc_iso()
    deliverable_type = "IG Reels" if "/reel/" in norm_url.lower() else "IG Post"

    fields_resp = await client.get(
        f"https://graph.facebook.com/v21.0/{ig_media_id}",
        params={
            "fields": "id,username,media_type,like_count,comments_count,timestamp",
            "access_token": ig_access_token,
        },
        timeout=15.0,
    )
    fields_resp.raise_for_status()
    media = fields_resp.json()

    insights_resp = await client.get(
        f"https://graph.facebook.com/v21.0/{ig_media_id}/insights",
        params={
            "metric": "plays,reach,saved,shares",
            "access_token": ig_access_token,
        },
        timeout=15.0,
    )
    insight_map: dict[str, int] = {}
    if insights_resp.status_code == 200:
        for item in insights_resp.json().get("data", []):
            name = item.get("name")
            vals = item.get("values") or []
            if name and vals:
                parsed = _to_int_or_none(vals[0].get("value"))
                if parsed is not None:
                    insight_map[str(name)] = parsed

    username = str(media.get("username") or "ig_creator")
    ts = str(media.get("timestamp") or "")
    post_date = ts[:10] if len(ts) >= 10 else None
    likes = _to_int_or_none(media.get("like_count"))
    comments = _to_int_or_none(media.get("comments_count"))
    views = insight_map.get("plays") or insight_map.get("reach")
    shares = insight_map.get("shares")
    saves = insight_map.get("saved")

    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=username,
        platform="Instagram",
        deliverable_type=deliverable_type,
        link_post=url,
        normalized_url=norm_url,
        followers=None,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status="complete" if views is not None and likes is not None else "partial",
        metric_source="Instagram Graph API v21.0 (Official)",
        remarks="",
        last_updated_utc=now_utc,
    )


def _parse_instagram_apify_item(item: dict[str, Any], raw_url: str, norm_url: str) -> ScrapedMetricResult:
    now_utc = utc_iso()
    deliverable_type = (
        "IG Reels" if _is_instagram_reel_item(item, raw_url) else "IG Post"
    )
    username = str(item.get("ownerUsername") or "ig_creator").strip().lstrip("@") or "ig_creator"
    views = _to_int_or_none(
        item.get("videoPlayCount")
        if item.get("videoPlayCount") is not None
        else (
            item.get("videoViewCount")
            if item.get("videoViewCount") is not None
            else item.get("igPlayCount")
        )
    )
    # Apify returns -1 or None when IG creator hides likes count
    raw_likes = item.get("likesCount")
    likes = None if raw_likes == -1 else _to_int_or_none(raw_likes)
    comments = _to_int_or_none(item.get("commentsCount"))
    shares = _to_int_or_none(item.get("sharesCount") or item.get("reshareCount"))
    saves = _to_int_or_none(item.get("savesCount"))
    ts = str(item.get("timestamp") or "")
    post_date = ts[:10] if len(ts) >= 10 and ts[:4].isdigit() else None

    hidden_likes = likes is None
    if hidden_likes:
        status = "hidden_metrics"
        remarks = "Likes disembunyikan (hidden) pada post ini; metrik lain diambil via Apify."
    elif views is None and deliverable_type == "IG Reels":
        status = "partial"
        remarks = ""
    else:
        status = "complete"
        remarks = ""

    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=str(item.get("ownerFullName") or username).strip() or username,
        platform="Instagram",
        deliverable_type=deliverable_type,
        link_post=raw_url,
        normalized_url=norm_url,
        followers=_to_int_or_none(item.get("ownerFollowersCount")),
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status=status,
        metric_source="Apify Instagram Scraper (Batch)",
        remarks=remarks,
        last_updated_utc=now_utc,
    )


def _extract_ig_shortcode(url: str) -> str:
    m = re.search(r"/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)", url, re.I)
    return m.group(1) if m else ""


async def fetch_instagram_apify_batch(
    client: httpx.AsyncClient,
    targets: list[tuple[str, str]],  # (raw_url, norm_url)
    apify_token: str,
) -> dict[str, ScrapedMetricResult]:
    if not targets:
        return {}
    code_to_target: dict[str, tuple[str, str]] = {}
    direct_urls: list[str] = []
    for raw_url, norm_url in targets:
        code = _extract_ig_shortcode(norm_url)
        if code:
            code_to_target[code] = (raw_url, norm_url)
            direct_urls.append(f"https://www.instagram.com/p/{code}/")

    if not direct_urls:
        return {}

    resp = await client.post(
        "https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items",
        params={"token": apify_token},
        json={
            "directUrls": direct_urls,
            "resultsType": "posts",
            "resultsLimit": 1,
        },
        timeout=90.0,
    )
    if resp.status_code >= 400:
        return {}
    items = resp.json()
    if not isinstance(items, list):
        return {}

    matched: dict[str, ScrapedMetricResult] = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        code = (
            str(item.get("shortCode") or "")
            or _extract_ig_shortcode(str(item.get("url") or ""))
            or _extract_ig_shortcode(str(item.get("inputUrl") or ""))
        )
        target = code_to_target.get(code)
        if not target and len(targets) == 1:
            target = targets[0]
        if target:
            raw_u, norm_u = target
            matched[norm_u] = _parse_instagram_apify_item(item, raw_u, norm_u)
    return matched


async def fetch_instagram_apify(
    client: httpx.AsyncClient,
    url: str,
    apify_token: str,
) -> ScrapedMetricResult | None:
    norm_url = normalize_post_url(url)
    batch = await fetch_instagram_apify_batch(client, [(url, norm_url)], apify_token)
    return batch.get(norm_url)


def _parse_clockworks_tiktok_item(item: dict[str, Any], raw_url: str, norm_url: str) -> ScrapedMetricResult:
    """Parse clockworks/tiktok-scraper item including exact authorMeta.fans followers."""
    now_utc = utc_iso()
    author = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
    username = str(author.get("name") or "tiktok_creator").strip().lstrip("@") or "tiktok_creator"
    canonical = str(author.get("nickName") or username).strip() or username

    views = _to_int_or_none(item.get("playCount"))
    likes = _to_int_or_none(item.get("diggCount"))
    comments = _to_int_or_none(item.get("commentCount"))
    shares = _to_int_or_none(item.get("shareCount"))
    saves = _to_int_or_none(item.get("collectCount"))
    followers = _to_int_or_none(author.get("fans"))

    iso_date = str(item.get("createTimeISO") or "").strip()
    if len(iso_date) >= 10 and iso_date[:4].isdigit():
        post_date: str | None = iso_date[:10]
    else:
        ts = _to_int_or_none(item.get("createTime"))
        post_date = (
            datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
            if ts
            else None
        )

    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=canonical,
        platform="TikTok",
        deliverable_type="TikTok",
        link_post=raw_url,
        normalized_url=norm_url,
        followers=followers,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status="complete" if views is not None else "partial",
        metric_source="Clockworks TikTok Scraper (Auto)",
        remarks="",
        last_updated_utc=now_utc,
    )


def _extract_tt_video_id(url: str) -> str:
    m = re.search(r"/video/(\d+)", url)
    return m.group(1) if m else ""


def _parse_apidojo_tiktok_item(item: dict[str, Any], raw_url: str, norm_url: str) -> ScrapedMetricResult:
    now_utc = utc_iso()
    channel = item.get("channel") if isinstance(item.get("channel"), dict) else {}
    author = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
    username = str(
        channel.get("username")
        or author.get("name")
        or item.get("authorName")
        or "tiktok_creator"
    ).strip().lstrip("@")
    canonical = str(
        channel.get("name") or author.get("nickName") or username
    ).strip()

    raw_views = item.get("views") if item.get("views") is not None else item.get("playCount")
    raw_likes = item.get("likes") if item.get("likes") is not None else item.get("diggCount")
    raw_comments = item.get("comments") if item.get("comments") is not None else item.get("commentCount")
    raw_shares = item.get("shares") if item.get("shares") is not None else item.get("shareCount")
    raw_saves = item.get("bookmarks") if item.get("bookmarks") is not None else item.get("collectCount")
    raw_followers = channel.get("followers") if channel.get("followers") is not None else author.get("fans")

    views = _to_int_or_none(raw_views)
    likes = _to_int_or_none(raw_likes)
    comments = _to_int_or_none(raw_comments)
    shares = _to_int_or_none(raw_shares)
    saves = _to_int_or_none(raw_saves)
    followers = _to_int_or_none(raw_followers)

    fmt_date = str(item.get("uploadedAtFormatted") or "").strip()
    if len(fmt_date) >= 10 and fmt_date[:4].isdigit():
        post_date: str | None = fmt_date[:10]
    else:
        ts = _to_int_or_none(item.get("uploadedAt") or item.get("createTime"))
        post_date = (
            datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
            if ts
            else None
        )
    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=canonical,
        platform="TikTok",
        deliverable_type="TikTok",
        link_post=raw_url,
        normalized_url=norm_url,
        followers=followers,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status="complete" if views is not None else "partial",
        metric_source="Apidojo TikTok Scraper (Batch)",
        remarks="",
        last_updated_utc=now_utc,
    )


async def fetch_tiktok_apify_batch(
    client: httpx.AsyncClient,
    targets: list[tuple[str, str, str]],  # (raw_url, norm_url, resolved_url)
    apify_token: str,
) -> dict[str, ScrapedMetricResult]:
    if not targets:
        return {}
    start_urls = [resolved or raw for raw, _, resolved in targets]
    resp = await client.post(
        "https://api.apify.com/v2/acts/apidojo~tiktok-scraper/run-sync-get-dataset-items",
        params={"token": apify_token},
        json={
            "startUrls": start_urls,
            "maxItems": len(targets),
            "includeSearchKeywords": False,
        },
        timeout=90.0,
    )
    if resp.status_code >= 400:
        return {}
    items = resp.json()
    if not isinstance(items, list):
        return {}

    id_to_target: dict[str, tuple[str, str]] = {}
    for raw_u, norm_u, resolved_u in targets:
        vid = _extract_tt_video_id(resolved_u or norm_u)
        if vid:
            id_to_target[vid] = (raw_u, norm_u)

    matched: dict[str, ScrapedMetricResult] = {}
    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        vid = (
            str(item.get("id") or "")
            or _extract_tt_video_id(str(item.get("inputSource") or ""))
            or _extract_tt_video_id(str(item.get("postPage") or ""))
            or _extract_tt_video_id(str(item.get("webVideoUrl") or ""))
        )
        target = id_to_target.get(vid)
        if not target and idx < len(targets):
            target = (targets[idx][0], targets[idx][1])
        if target:
            raw_u, norm_u = target
            matched[norm_u] = _parse_apidojo_tiktok_item(item, raw_u, norm_u)
    return matched


async def fetch_tiktok_apify(
    client: httpx.AsyncClient,
    url: str,
    apify_token: str,
) -> ScrapedMetricResult | None:
    norm_url = normalize_post_url(url)
    batch = await fetch_tiktok_apify_batch(client, [(url, norm_url, url)], apify_token)
    return batch.get(norm_url)


async def _try_free_single_url(
    client: httpx.AsyncClient,
    url: str,
    ig_access_token: str | None = None,
    ig_media_id: str | None = None,
) -> tuple[ScrapedMetricResult, str]:
    """
    Free-First extraction layer (0 Apify credit). Returns (result, resolved_url).
    """
    norm_url = normalize_post_url(url)
    platform = detect_platform(norm_url)
    now_utc = utc_iso()

    is_safe, reason = is_safe_public_url(norm_url)
    if not is_safe:
        return (
            ScrapedMetricResult(
                username="blocked",
                kol_canonical_name="blocked",
                platform=platform,
                deliverable_type="Content",
                link_post=url,
                normalized_url=norm_url,
                followers=None,
                actual_views=None,
                likes=None,
                comments=None,
                shares=None,
                saves=None,
                post_date=None,
                metrics_status="unavailable",
                metric_source="SSRF Security Guard",
                remarks=reason,
                last_updated_utc=now_utc,
            ),
            url,
        )

    if platform == "TikTok":
        resolved_url = url
        try:
            resp = await client.get(url, headers=REQUEST_HEADERS, follow_redirects=True, timeout=20.0)
            resolved_url = str(resp.url)
            if resp.status_code >= 400:
                return (
                    ScrapedMetricResult(
                        username="tiktok_creator",
                        kol_canonical_name="tiktok_creator",
                        platform="TikTok",
                        deliverable_type="TikTok",
                        link_post=url,
                        normalized_url=norm_url,
                        followers=None,
                        actual_views=None,
                        likes=None,
                        comments=None,
                        shares=None,
                        saves=None,
                        post_date=None,
                        metrics_status="unavailable",
                        metric_source="TikTok public request",
                        remarks=f"HTTP {resp.status_code} saat mengakses URL TikTok.",
                        last_updated_utc=now_utc,
                    ),
                    resolved_url,
                )
            parsed_tt = parse_tiktok_rehydration_html(resp.text, url)
            if parsed_tt.metrics_status == "unavailable" and (
                "SlardarWAF" in resp.text or "slardarClient" in resp.text
            ):
                fallback_user = parsed_tt.username
                try:
                    oe = await client.get(
                        "https://www.tiktok.com/oembed",
                        params={"url": resolved_url},
                        timeout=10.0,
                    )
                    if oe.status_code == 200:
                        oe_data = oe.json()
                        fallback_user = str(
                            oe_data.get("author_unique_id") or oe_data.get("author_name") or fallback_user
                        )
                except Exception:
                    pass
                return (
                    ScrapedMetricResult(
                        username=fallback_user,
                        kol_canonical_name=fallback_user,
                        platform="TikTok",
                        deliverable_type="TikTok",
                        link_post=url,
                        normalized_url=norm_url,
                        followers=None,
                        actual_views=None,
                        likes=None,
                        comments=None,
                        shares=None,
                        saves=None,
                        post_date=None,
                        metrics_status="unavailable",
                        metric_source="TikTok public WAF (anti-bot)",
                        remarks="TikTok mengaktifkan verifikasi WAF/anti-bot pada request ini.",
                        last_updated_utc=now_utc,
                    ),
                    resolved_url,
                )
            return parsed_tt, resolved_url
        except Exception as exc:
            return (
                ScrapedMetricResult(
                    username="tiktok_creator",
                    kol_canonical_name="tiktok_creator",
                    platform="TikTok",
                    deliverable_type="TikTok",
                    link_post=url,
                    normalized_url=norm_url,
                    followers=None,
                    actual_views=None,
                    likes=None,
                    comments=None,
                    shares=None,
                    saves=None,
                    post_date=None,
                    metrics_status="unavailable",
                    metric_source="TikTok public request",
                    remarks=f"Gagal menghubungi TikTok: {exc}",
                    last_updated_utc=now_utc,
                ),
                resolved_url,
            )

    if platform == "Instagram":
        path_clean = urlparse(norm_url).path.strip("/")
        code_match = re.search(r"/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)", urlparse(norm_url).path, re.I)
        if not code_match:
            # Check if this is an Instagram creator profile URL (e.g. instagram.com/suwongsofamily)
            reserved_ig = {"", "reel", "reels", "p", "tv", "explore", "accounts", "stories", "direct"}
            first_seg = path_clean.split("/")[0].lower() if path_clean else ""
            if (
                first_seg
                and first_seg not in reserved_ig
                and "/" not in path_clean
                and re.match(r"^[A-Za-z0-9._]{2,40}$", first_seg)
            ):
                return (
                    ScrapedMetricResult(
                        username=first_seg,
                        kol_canonical_name=first_seg,
                        platform="Instagram",
                        deliverable_type="IG Profile",
                        link_post=url,
                        normalized_url=norm_url,
                        followers=None,
                        actual_views=None,
                        likes=None,
                        comments=None,
                        shares=None,
                        saves=None,
                        post_date=None,
                        metrics_status="unavailable",
                        metric_source="Instagram Profile URL",
                        remarks="Profil Instagram terdeteksi — akan diambil via Apify Instagram Profile Scraper jika token aktif.",
                        last_updated_utc=now_utc,
                    ),
                    url,
                )
            return (
                ScrapedMetricResult(
                    username="ig_creator",
                    kol_canonical_name="ig_creator",
                    platform="Instagram",
                    deliverable_type="IG Content",
                    link_post=url,
                    normalized_url=norm_url,
                    followers=None,
                    actual_views=None,
                    likes=None,
                    comments=None,
                    shares=None,
                    saves=None,
                    post_date=None,
                    metrics_status="unavailable",
                    metric_source="URL Check (Bukan Link Post/Reel)",
                    remarks="URL ini mengarah ke beranda/feed Instagram, bukan link postingan spesifik (/reel/KODE atau /p/KODE).",
                    last_updated_utc=now_utc,
                ),
                url,
            )

        shortcode = code_match.group(1)

        if ig_access_token and ig_media_id:
            try:
                return await fetch_instagram_graph_api(client, url, ig_media_id, ig_access_token), url
            except Exception:
                pass

        json_url = f"https://www.instagram.com/p/{shortcode}/?__a=1&__d=dis"
        ig_rate_limited = False
        try:
            resp_json = await client.get(
                json_url,
                headers={**REQUEST_HEADERS, "X-IG-App-ID": "936619743392459"},
                follow_redirects=False,
                timeout=15.0,
            )
            if resp_json.status_code == 429:
                ig_rate_limited = True
            elif resp_json.status_code == 200 and "json" in resp_json.headers.get("content-type", ""):
                parsed_json = parse_instagram_web_json(resp_json.json(), url)
                if parsed_json is not None:
                    return parsed_json, url
        except Exception:
            pass

        embed_url = f"https://www.instagram.com/p/{shortcode}/embed/captioned/"
        try:
            resp_embed = await client.get(
                embed_url, headers=REQUEST_HEADERS, follow_redirects=True, timeout=20.0
            )
            if resp_embed.status_code == 429:
                ig_rate_limited = True
            elif resp_embed.status_code < 400:
                parsed_embed = parse_instagram_embed_html(resp_embed.text, url)
                if (
                    parsed_embed.likes is not None
                    or parsed_embed.comments is not None
                    or parsed_embed.actual_views is not None
                    or parsed_embed.username != "ig_creator"
                ):
                    return parsed_embed, url
        except Exception:
            pass

        return (
            ScrapedMetricResult(
                username="ig_creator",
                kol_canonical_name="ig_creator",
                platform="Instagram",
                deliverable_type="IG Reels" if "/reel/" in norm_url.lower() else "IG Post",
                link_post=url,
                normalized_url=norm_url,
                followers=None,
                actual_views=None,
                likes=None,
                comments=None,
                shares=None,
                saves=None,
                post_date=None,
                metrics_status="unavailable",
                metric_source="Instagram Web/Embed (429/Login Gate)" if ig_rate_limited else "Instagram public embed",
                remarks=(
                    "Meta membatasi akses publik anonim (HTTP 429 / Login Wall)."
                    if ig_rate_limited
                    else "Meta tidak menampilkan data publik pada post ini tanpa login/token."
                ),
                last_updated_utc=now_utc,
            ),
            url,
        )

    return (
        ScrapedMetricResult(
            username="creator",
            kol_canonical_name="creator",
            platform=platform,
            deliverable_type="Content",
            link_post=url,
            normalized_url=norm_url,
            followers=None,
            actual_views=None,
            likes=None,
            comments=None,
            shares=None,
            saves=None,
            post_date=None,
            metrics_status="unavailable",
            metric_source="Unsupported public scraper",
            remarks="Platform belum didukung untuk auto-scrape; silakan input via Excel/CSV atau Edit Manual.",
            last_updated_utc=now_utc,
        ),
        url,
    )


async def scrape_single_url(
    client: httpx.AsyncClient,
    url: str,
    apify_token: str | None = None,
    ig_access_token: str | None = None,
    ig_media_id: str | None = None,
) -> ScrapedMetricResult:
    free_res, resolved_url = await _try_free_single_url(
        client, url, ig_access_token=ig_access_token, ig_media_id=ig_media_id
    )
    eff_token = get_effective_apify_token(apify_token)
    if not eff_token:
        return free_res
    if free_res.metric_source in ("SSRF Security Guard", "URL Check (Bukan Link Post/Reel)"):
        return free_res

    norm_url = normalize_post_url(url)
    needs_tt = free_res.platform == "TikTok" and free_res.actual_views is None
    needs_ig = free_res.platform == "Instagram" and (
        free_res.metrics_status == "unavailable" or free_res.actual_views is None
    )
    if needs_tt and _reserve_apify_budget(1) == 1:
        res_map = await fetch_tiktok_apify_batch(client, [(url, norm_url, resolved_url)], eff_token)
        if norm_url in res_map:
            return res_map[norm_url]
    elif needs_ig and _reserve_apify_budget(1) == 1:
        res_map = await fetch_instagram_apify_batch(client, [(url, norm_url)], eff_token)
        if norm_url in res_map:
            return res_map[norm_url]
    return free_res


def _lookup_fresh_cached_result(
    norm_url: str,
    db_by_url: dict[str, dict[str, Any]],
    ttl_seconds: int,
) -> ScrapedMetricResult | None:
    if ttl_seconds <= 0:
        return None
    mem = _SCRAPE_CACHE.get(norm_url)
    if mem and (time.monotonic() - mem[0]) <= ttl_seconds:
        cached = mem[1]
        if (
            cached.metrics_status != "unavailable"
            and (cached.actual_views is not None or cached.likes is not None or cached.comments is not None)
        ):
            src = cached.metric_source
            return ScrapedMetricResult(
                **{
                    **cached.to_dict(),
                    "metric_source": src if "(Cache Hemat)" in src else f"{src} (Cache Hemat)",
                }
            )

    row = db_by_url.get(norm_url)
    if not row or str(row.get("metrics_status") or "") == "unavailable":
        return None
    if (
        _to_int_or_none(row.get("actual_views")) is None
        and _to_int_or_none(row.get("likes")) is None
        and _to_int_or_none(row.get("comments")) is None
    ):
        return None
    ts_str = str(row.get("last_updated_utc") or "")
    try:
        dt = datetime.fromisoformat(ts_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        if (utc_now() - dt).total_seconds() <= ttl_seconds:
            src = str(row.get("metric_source") or "Supabase Cache")
            return ScrapedMetricResult(
                username=str(row.get("username") or "creator"),
                kol_canonical_name=str(row.get("kol_canonical_name") or row.get("username") or "creator"),
                platform=str(row.get("platform") or detect_platform(norm_url)),
                deliverable_type=str(row.get("deliverable_type") or "Content"),
                link_post=str(row.get("link_post") or norm_url),
                normalized_url=norm_url,
                followers=_to_int_or_none(row.get("followers")),
                actual_views=_to_int_or_none(row.get("actual_views")),
                likes=_to_int_or_none(row.get("likes")),
                comments=_to_int_or_none(row.get("comments")),
                shares=_to_int_or_none(row.get("shares")),
                saves=_to_int_or_none(row.get("saves")),
                post_date=row.get("post_date"),
                metrics_status=str(row.get("metrics_status") or "partial"),
                metric_source=src if "(Cache Hemat)" in src else f"{src} (Cache Hemat)",
                remarks=str(row.get("remarks") or ""),
                last_updated_utc=ts_str,
            )
    except Exception:
        return None
    return None


async def _enrich_missing_followers(
    client: httpx.AsyncClient,
    results: list[ScrapedMetricResult],
    apify_token: str,
    existing_deliverables: list[dict[str, Any]] | None = None,
) -> list[ScrapedMetricResult]:
    """
    Populates missing KOL follower counts (TikTok authorMeta.fans & IG followersCount)
    at most once per 24h per (platform, username), without altering unrounded post metrics.
    """
    now_mono = time.monotonic()
    for row in existing_deliverables or []:
        flw = _to_int_or_none(row.get("followers"))
        uname = str(row.get("username") or "").strip().lstrip("@").lower()
        plat = str(row.get("platform") or "").strip().lower()
        if flw is not None and uname and plat:
            _FOLLOWER_CACHE.setdefault((plat, uname), (now_mono, flw))

    skip_names = {"tiktok_creator", "ig_creator", "blocked", "creator", ""}
    missing_tt: dict[str, str] = {}
    missing_ig: list[str] = []

    def _cached_follower(plat: str, uname: str) -> int | None:
        entry = _FOLLOWER_CACHE.get((plat.lower(), uname.lower()))
        if entry and (now_mono - entry[0]) <= FOLLOWER_CACHE_TTL_SECONDS:
            return entry[1]
        return None

    for r in results:
        if r.followers is not None:
            _FOLLOWER_CACHE[(r.platform.lower(), r.username.lower())] = (now_mono, r.followers)
            continue
        if r.metrics_status == "unavailable":
            continue
        uname = r.username.strip().lstrip("@").lower()
        if uname in skip_names:
            continue
        if _cached_follower(r.platform, uname) is not None:
            continue
        if r.platform == "TikTok" and uname not in missing_tt:
            missing_tt[uname] = r.link_post
        elif r.platform == "Instagram" and uname not in missing_ig:
            missing_ig.append(uname)

    if apify_token and missing_tt:
        allowed = _reserve_apify_budget(len(missing_tt))
        if allowed > 0:
            sample_urls = list(missing_tt.values())[:allowed]
            try:
                resp = await client.post(
                    "https://api.apify.com/v2/acts/clockworks~tiktok-scraper/run-sync-get-dataset-items",
                    params={"token": apify_token},
                    json={"postURLs": sample_urls, "resultsPerPage": 1},
                    timeout=60.0,
                )
                if resp.status_code < 400 and isinstance(resp.json(), list):
                    for item in resp.json():
                        if not isinstance(item, dict):
                            continue
                        am = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
                        uname = str(am.get("name") or "").strip().lstrip("@").lower()
                        fans = _to_int_or_none(am.get("fans"))
                        if uname and fans is not None:
                            _FOLLOWER_CACHE[("tiktok", uname)] = (now_mono, fans)
            except Exception:
                pass

    if apify_token and missing_ig:
        allowed_ig = _reserve_apify_budget(len(missing_ig))
        if allowed_ig > 0:
            try:
                resp = await client.post(
                    "https://api.apify.com/v2/acts/apify~instagram-profile-scraper/run-sync-get-dataset-items",
                    params={"token": apify_token},
                    json={"usernames": missing_ig[:allowed_ig]},
                    timeout=60.0,
                )
                if resp.status_code < 400 and isinstance(resp.json(), list):
                    for prof in resp.json():
                        if not isinstance(prof, dict):
                            continue
                        uname = str(prof.get("username") or "").strip().lstrip("@").lower()
                        flw = _to_int_or_none(prof.get("followersCount"))
                        if uname and flw is not None:
                            _FOLLOWER_CACHE[("instagram", uname)] = (now_mono, flw)
            except Exception:
                pass

    enriched: list[ScrapedMetricResult] = []
    for r in results:
        if r.followers is None:
            flw = _cached_follower(r.platform, r.username.strip().lstrip("@").lower())
            if flw is not None:
                enriched.append(ScrapedMetricResult(**{**r.to_dict(), "followers": flw}))
                continue
        enriched.append(r)
    return enriched


async def scrape_batch(
    urls: list[str],
    apify_token: str | None = None,
    ig_access_token: str | None = None,
    ig_media_ids: dict[str, str] | None = None,
    existing_deliverables: list[dict[str, Any]] | None = None,
    force_refresh: bool = False,
) -> tuple[list[ScrapedMetricResult], int]:
    """
    Cost-optimized batch scraper:
    1. Deduplicates URLs & checks 6h TTL cache/DB first (0 credit).
    2. Tries FREE public endpoints first for TikTok & Instagram (0 credit).
    3. Sends ONLY remaining unavailable/incomplete URLs in a SINGLE Apify batch run per platform,
       capped strictly to daily credit budget (APIFY_MAX_PAID_ITEMS_PER_DAY).
    """
    seen: set[str] = set()
    unique_urls: list[str] = []
    duplicates_skipped = 0

    for raw in urls:
        trimmed = raw.strip()
        if not trimmed:
            continue
        norm = normalize_post_url(trimmed)
        if not norm:
            continue
        if norm in seen:
            duplicates_skipped += 1
            continue
        seen.add(norm)
        unique_urls.append(trimmed)

    ttl_seconds = get_apify_cache_ttl_hours() * 3600
    db_by_url = {
        str(r.get("normalized_url") or normalize_post_url(str(r.get("link_post") or ""))): r
        for r in (existing_deliverables or [])
        if r.get("normalized_url") or r.get("link_post")
    }

    eff_token = get_effective_apify_token(apify_token)
    results_by_norm: dict[str, ScrapedMetricResult] = {}
    to_fetch_free: list[str] = []

    for u in unique_urls:
        norm = normalize_post_url(u)
        if not force_refresh:
            cached = _lookup_fresh_cached_result(norm, db_by_url, ttl_seconds)
            if cached is not None:
                results_by_norm[norm] = cached
                continue
        to_fetch_free.append(u)

    semaphore = asyncio.Semaphore(4)
    media_lookup = ig_media_ids or {}

    async with httpx.AsyncClient() as client:
        async def _run_free(u: str) -> tuple[str, ScrapedMetricResult, str]:
            norm = normalize_post_url(u)
            async with semaphore:
                res, resolved = await _try_free_single_url(
                    client,
                    u,
                    ig_access_token=ig_access_token,
                    ig_media_id=media_lookup.get(norm),
                )
                return norm, res, resolved

        free_outputs = await asyncio.gather(*(_run_free(u) for u in to_fetch_free))

        pending_tt: list[tuple[str, str, str]] = []
        pending_ig: list[tuple[str, str]] = []
        pending_ig_profiles: list[tuple[str, str, str]] = []

        for norm, res, resolved in free_outputs:
            results_by_norm[norm] = res
            if not eff_token or res.metric_source in (
                "SSRF Security Guard",
                "URL Check (Bukan Link Post/Reel)",
            ):
                continue
            if res.metric_source == "Instagram Profile URL":
                pending_ig_profiles.append((res.link_post, norm, res.username))
            elif res.platform == "TikTok" and res.actual_views is None:
                pending_tt.append((res.link_post, norm, resolved))
            elif res.platform == "Instagram" and (
                res.metrics_status == "unavailable" or res.actual_views is None
            ):
                pending_ig.append((res.link_post, norm))

        if eff_token and pending_ig_profiles:
            allowed_prof = _reserve_apify_budget(len(pending_ig_profiles))
            if allowed_prof > 0:
                handles = [u for _, _, u in pending_ig_profiles[:allowed_prof]]
                try:
                    resp = await client.post(
                        "https://api.apify.com/v2/acts/apify~instagram-profile-scraper/run-sync-get-dataset-items",
                        params={"token": eff_token},
                        json={"usernames": handles},
                        timeout=90.0,
                    )
                    if resp.status_code < 400 and isinstance(resp.json(), list):
                        by_uname = {
                            str(p.get("username") or "").strip().lstrip("@").lower(): p
                            for p in resp.json()
                            if isinstance(p, dict)
                        }
                        for raw_u, norm, uname in pending_ig_profiles[:allowed_prof]:
                            prof = by_uname.get(uname.lower())
                            if prof and prof.get("latestPosts"):
                                latest = prof["latestPosts"][0]
                                flw = _to_int_or_none(prof.get("followersCount"))
                                fname = str(prof.get("fullName") or uname)
                                res_prof = _parse_instagram_profile_latest_post(latest, uname, fname, flw)
                                results_by_norm[norm] = ScrapedMetricResult(
                                    **{**res_prof.to_dict(), "link_post": raw_u, "normalized_url": norm}
                                )
                except Exception:
                    pass

        if eff_token and pending_ig:
            allowed_ig = _reserve_apify_budget(len(pending_ig))
            if allowed_ig > 0:
                try:
                    ig_map = await fetch_instagram_apify_batch(
                        client, pending_ig[:allowed_ig], eff_token
                    )
                    results_by_norm.update(ig_map)
                except Exception:
                    pass
            for _, norm in pending_ig[allowed_ig:]:
                cur = results_by_norm[norm]
                results_by_norm[norm] = ScrapedMetricResult(
                    **{
                        **cur.to_dict(),
                        "remarks": f"{cur.remarks} Batas harian hemat kredit Apify ({get_apify_daily_limit()} item/hari) tercapai.",
                    }
                )

        if eff_token and pending_tt:
            allowed_tt = _reserve_apify_budget(len(pending_tt))
            if allowed_tt > 0:
                try:
                    tt_map = await fetch_tiktok_apify_batch(
                        client, pending_tt[:allowed_tt], eff_token
                    )
                    results_by_norm.update(tt_map)
                except Exception:
                    pass
            for _, norm, _ in pending_tt[allowed_tt:]:
                cur = results_by_norm[norm]
                results_by_norm[norm] = ScrapedMetricResult(
                    **{
                        **cur.to_dict(),
                        "remarks": f"{cur.remarks} Batas harian hemat kredit Apify ({get_apify_daily_limit()} item/hari) tercapai.",
                    }
                )

    ordered_raw = [results_by_norm[normalize_post_url(u)] for u in unique_urls]
    async with httpx.AsyncClient() as enrich_client:
        ordered = await _enrich_missing_followers(
            enrich_client,
            ordered_raw,
            eff_token,
            existing_deliverables=existing_deliverables,
        )

    now_mono = time.monotonic()
    for final_res in ordered:
        if final_res.metrics_status != "unavailable":
            _SCRAPE_CACHE[final_res.normalized_url] = (now_mono, final_res)

    return ordered, duplicates_skipped


def _parse_instagram_profile_latest_post(
    post: dict[str, Any],
    profile_username: str,
    profile_fullname: str,
    followers: int | None,
) -> ScrapedMetricResult:
    now_utc = utc_iso()
    code = str(post.get("shortCode") or "").strip()
    raw_url = str(post.get("url") or "").strip() or (
        f"https://www.instagram.com/p/{code}/" if code else f"https://www.instagram.com/{profile_username}/"
    )
    norm_url = normalize_post_url(raw_url)
    deliverable_type = "IG Reels" if _is_instagram_reel_item(post, raw_url) else "IG Post"

    views = _to_int_or_none(
        post.get("videoPlayCount")
        if post.get("videoPlayCount") is not None
        else (
            post.get("videoViewCount")
            if post.get("videoViewCount") is not None
            else post.get("igPlayCount")
        )
    )
    raw_likes = post.get("likesCount")
    likes = None if raw_likes == -1 else _to_int_or_none(raw_likes)
    comments = _to_int_or_none(post.get("commentsCount"))
    ts = str(post.get("timestamp") or "")
    post_date = ts[:10] if len(ts) >= 10 and ts[:4].isdigit() else None

    hidden_likes = likes is None
    if hidden_likes:
        status = "hidden_metrics"
        remarks = "Likes disembunyikan (hidden) pada post ini; metrik lain diambil via Apify."
    elif views is None and deliverable_type == "IG Reels":
        status = "partial"
        remarks = ""
    else:
        status = "complete"
        remarks = ""

    clean_user = profile_username.strip().lstrip("@") or "ig_creator"
    clean_name = (profile_fullname or clean_user).strip() or clean_user
    return ScrapedMetricResult(
        username=clean_user,
        kol_canonical_name=clean_name,
        platform="Instagram",
        deliverable_type=deliverable_type,
        link_post=raw_url,
        normalized_url=norm_url,
        followers=followers,
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=None,
        saves=None,
        post_date=post_date,
        metrics_status=status,
        metric_source="Apify Instagram Profile/Search (Auto)",
        remarks=remarks,
        last_updated_utc=now_utc,
    )


def _extract_tag_strings(raw_tags: Any) -> list[str]:
    if not isinstance(raw_tags, list):
        return []
    out: list[str] = []
    for entry in raw_tags:
        if isinstance(entry, str) and entry.strip():
            out.append(entry.strip())
        elif isinstance(entry, dict):
            val = str(entry.get("name") or entry.get("title") or "").strip()
            if val:
                out.append(val)
    return out


_AI_OR_ANIMAL_PATTERNS = re.compile(
    r"(?:"
    r"#ai\b|#aigenerated\b|#aiart\b|#aivideo\b|#aicontent\b|#aicreator\b|#aimodel\b|#aigirl\b|#aiboy\b|#aiindonesia\b|"
    r"#virtualinfluencer\b|#vtuber\b|#3danimation\b|#cgi\b|#sora\b|#kling\b|#veo2\b|#veo3\b|"
    r"#runwayml\b|#midjourney\b|#stablediffusion\b|#fluxai\b|#hailuo\b|#lumaai\b|#deepfake\b|#aigc\b|"
    r"\bai\s+generated\b|\bai-generated\b|\bmade\s+with\s+ai\b|\bcreated\s+with\s+ai\b|\bgenerated\s+by\s+ai\b|"
    r"\bdibuat\s+dengan\s+ai\b|\bkonten\s+ai\b|\bvideo\s+ai\b|\banimasi\s+ai\b|\bmodel\s+ai\b|\binfluencer\s+ai\b|"
    r"\bcewek\s+ai\b|\bselebgram\s+ai\b|\bkarakter\s+ai\b|\btokoh\s+ai\b|\bvirtual\s+influencer\b|\bvirtual\s+human\b|"
    r"\b(?:midjourney|stable\s*diffusion|stablediffusion|comfyui|kling\s*ai|sora\s*ai|hailuo\s*ai|luma\s*ai|heygen|synthesia|deepfake|vtuber|v-tuber|aigc|faceless\s+ai)\b|"
    r"#cat\b|#cats\b|#catsoftiktok\b|#catsofinstagram\b|#kitten\b|#kucing\b|#kucinglucu\b|#kucinggemoy\b|#kucingoyen\b|"
    r"#anabul\b|#pecintakucing\b|#catlover\b|#catlovers\b|"
    r"#dog\b|#dogs\b|#dogsoftiktok\b|#dogsofinstagram\b|#puppy\b|#anjing\b|#anjinglucu\b|#doglover\b|#doglovers\b|"
    r"#hewan\b|#hewanlucu\b|#satwa\b|#binatang\b|#pets\b|#petsoftiktok\b|#petsofinstagram\b|#animals\b|#wildlife\b|"
    r"#bird\b|#burung\b|#hamster\b|#kelinci\b|#reptil\b|#capybara\b|"
    r"\b(?:kucing\s+lucu|kucing\s+gemoy|kucing\s+oyen|kucing\s+oren|anabul|meong|meow|anjing\s+lucu|hewan\s+lucu|"
    r"hewan\s+peliharaan|pecinta\s+kucing|pecinta\s+anjing|pecinta\s+hewan|cat\s+lover|cat\s+lovers|"
    r"dog\s+lover|dog\s+lovers|pet\s+shop|petshop|kicau\s+mania|ikan\s+cupang|ikan\s+koi|hounddog|hound\s+dog)\b"
    r")",
    re.IGNORECASE,
)

_HANDLE_AI_OR_ANIMAL_RE = re.compile(
    r"(?:^|[._\s-])(?:ai|aigc|aigenerated|aimodel|vtuber|kucing|anabul|meong|anjing|hewan|satwa|petshop|catsoftiktok|dogsoftiktok|petlover|catlover|doglover)(?:$|[._\s-])",
    re.IGNORECASE,
)

_ALT_NON_HUMAN_RE = re.compile(
    r"\b(?:cartoon|illustration|anime|3d\s+render|cgi|cat|kitten|dog|puppy|animal|bird|pet|pets|rabbit|bunny|hamster|monkey|gorilla|lion|tiger|bear|panda|capybara|snake|reptile|frog|fish)\b",
    re.IGNORECASE,
)

_CATEGORY_NON_HUMAN_RE = re.compile(
    r"\b(?:pet|pets|animal|animals|veterinarian|pet\s+store|pet\s+service|zoo|animal\s+shelter|virtual\s+creator)\b",
    re.IGNORECASE,
)

_NON_LATIN_FOREIGN_SCRIPT_RE = re.compile(
    r"[\u0400-\u04FF\u0600-\u06FF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u0900-\u097F]"
)

_INDONESIAN_LOCATION_WORDS = {
    "indonesia",
    "id",
    "jakarta",
    "bandung",
    "surabaya",
    "medan",
    "bali",
    "yogyakarta",
    "jogja",
    "semarang",
    "makassar",
    "palembang",
    "tangerang",
    "bekasi",
    "depok",
    "bogor",
    "malang",
    "solo",
    "denpasar",
    "batam",
    "pekanbaru",
    "sidoarjo",
    "cikarang",
    "karawang",
}

_FOREIGN_NON_ID_PLACE_RE = re.compile(
    r"\b(?:malaysia|kuala\s+lumpur|selangor|penang|johor|sarawak|sabah|singapore|singapura|brunei|"
    r"thailand|bangkok|vietnam|philippines|manila|united\s+states|london|paris|tokyo|seoul|"
    r"ringgit|korang|awak|macam\s+ni|kat\s+sini)\b",
    re.IGNORECASE,
)

_INDONESIAN_HANDLE_OR_TAG_RE = re.compile(
    r"(?:indonesia|indo|jakarta|bandung|surabaya|jogja|yogyakarta|bali|medan|semarang|makassar|"
    r"selebgram|racunshopee|fypindo|reelsindo|skincareindo|_id$|\.id$|\.idn$|_idn$|_indo$|^id_)",
    re.IGNORECASE,
)

_INDONESIAN_TEXT_RE = re.compile(
    r"(?:"
    r"\b(?:yang|dan|ini|itu|aku|kamu|kita|kami|saya|gue|gw|loe|lu|banget|bgt|gak|nggak|ngga|ga|enggak|"
    r"aja|udah|sudah|belum|lagi|mau|bisa|buat|untuk|dari|sama|dengan|karena|kalau|kalo|tapi|juga|jadi|"
    r"yuk|nih|sih|dong|deh|kok|bang|kak|kakak|mba|mbak|mas|bund|bunda|rek|wkwk|hehe|anjir|goks|mantul|"
    r"spill|racun|rekomendasi|jujur|murah|harganya|diskon|promo|keranjang|cek|beli|pakai|pake|bikin|"
    r"cocok|bagus|cakep|kece|glowing|cerahan|jerawat|bopeng|komedo|kulit|wajah|muka|badan|"
    r"endorse|jakarta|bandung|surabaya|bali|jogja|yogyakarta|medan|semarang|makassar|palembang|"
    r"indo|indonesia|rupiah|idr|shopee|tokopedia|tiktokshop|blibli|lazada|selebgram|konten|kreator|"
    r"tukartambah|terbaik|terbaru|wajib)\b|"
    r"#(?:fypindo|fypindonesia|tiktokindonesia|reelsindonesia|indonesia|selebgramindonesia|racunshopee|kontenkreator)\b"
    r")",
    re.IGNORECASE,
)


def _is_non_human_or_ai_content(
    text: str,
    username: str = "",
    full_name: str = "",
    is_aigc: bool = False,
    *,
    hashtags: list[str] | None = None,
    alt_text: str = "",
    category: str = "",
) -> bool:
    """Return True if the item/profile appears to be AI-generated or animal/non-human content."""
    if is_aigc:
        return True
    if alt_text and _ALT_NON_HUMAN_RE.search(alt_text):
        return True
    if category and _CATEGORY_NON_HUMAN_RE.search(category):
        return True
    if username and _HANDLE_AI_OR_ANIMAL_RE.search(username):
        return True
    if full_name and _HANDLE_AI_OR_ANIMAL_RE.search(full_name):
        return True

    tag_tokens = " ".join(
        f"#{t.lstrip('#')} {t.lstrip('#').replace('_', ' ')}" for t in (hashtags or []) if t
    )
    norm_text = re.sub(r"[_]+", " ", text or "")
    combined = f"{text} {norm_text} {tag_tokens} {username} {full_name}".strip()
    if not combined:
        return False
    return bool(_AI_OR_ANIMAL_PATTERNS.search(combined))


def _is_indonesian_content(
    text: str,
    region: str = "",
    location: str = "",
    username: str = "",
    full_name: str = "",
    *,
    text_language: str = "",
    hashtags: list[str] | None = None,
    mentions: list[str] | None = None,
) -> bool:
    """Return True if the item/profile has Indonesian creator/content signals and no foreign region."""
    reg = region.strip().lower()
    if reg:
        if len(reg) == 2 and reg != "id":
            return False

    lang = text_language.strip().lower()
    if lang and lang not in ("id", "in", "en", "ms", "jv", "su", "und"):
        return False

    loc = location.strip().lower()
    has_id_location = bool(
        loc and any(city in loc for city in _INDONESIAN_LOCATION_WORDS if len(city) > 2)
    )

    tag_list = [t.strip().lstrip("#") for t in (hashtags or []) if t and t.strip()]
    mention_list = [m.strip().lstrip("@") for m in (mentions or []) if m and m.strip()]
    has_id_handle_or_tag = any(
        _INDONESIAN_HANDLE_OR_TAG_RE.search(tok)
        for tok in ([username.strip().lstrip("@"), *tag_list, *mention_list])
        if tok
    )

    raw_text_blob = " ".join([text, " ".join(tag_list), " ".join(mention_list)]).strip()
    spaced_blob = re.sub(r"[_.#@/,-]+", " ", f"{raw_text_blob} {username} {full_name}").strip()

    has_foreign_place = bool(
        _FOREIGN_NON_ID_PLACE_RE.search(f"{loc} {spaced_blob}")
    )
    has_explicit_id_place = has_id_location or has_id_handle_or_tag or bool(
        re.search(r"\b(?:indonesia|jakarta|bandung|surabaya|jogja|yogyakarta|bali|medan|idr|rp|shopee\.co\.id)\b", spaced_blob, re.I)
    )
    if has_foreign_place and not has_explicit_id_place:
        return False

    has_indonesian_words = bool(_INDONESIAN_TEXT_RE.search(spaced_blob))
    has_strong_id_signal = (
        reg in _INDONESIAN_LOCATION_WORDS
        or lang in ("id", "in", "jv", "su")
        or has_id_location
        or has_id_handle_or_tag
        or has_indonesian_words
    )

    # Check non-Latin foreign script on actual caption/text/location (or full_name only if no strong ID signal)
    caption_has_foreign_script = bool(_NON_LATIN_FOREIGN_SCRIPT_RE.search(raw_text_blob))
    if caption_has_foreign_script and not (has_indonesian_words or has_id_handle_or_tag or has_id_location):
        return False
    if _NON_LATIN_FOREIGN_SCRIPT_RE.search(f"{username} {full_name}") and not has_strong_id_signal:
        return False

    if lang == "ms" and not (reg == "id" or has_id_location or has_id_handle_or_tag or has_indonesian_words):
        return False

    return has_strong_id_signal


def _has_id_query_marker(query: str) -> bool:
    low = query.strip().lower()
    return any(
        k in low
        for k in (
            "indonesia",
            "indo",
            "jakarta",
            "bandung",
            "surabaya",
            "bali",
            "jogja",
            "yogyakarta",
            "medan",
            "lokal",
            "shopee",
            "racun",
        )
    )


def _format_apify_http_error(actor_label: str, status_code: int) -> str:
    if status_code in (401, 403):
        return f"{actor_label}: APIFY_API_TOKEN tidak valid atau akses ditolak (HTTP {status_code})."
    if status_code == 402:
        return f"{actor_label}: Kuota/kredit Apify sudah habis (HTTP 402)."
    if status_code == 429:
        return f"{actor_label}: Rate limit Apify tercapai (HTTP 429), coba lagi beberapa saat."
    return f"{actor_label}: Gagal menghubungi Apify (HTTP {status_code})."


def _is_instagram_reel_item(item: dict[str, Any], raw_url: str) -> bool:
    """Return True if an Apify Instagram item represents a Reel or video."""
    url_lower = raw_url.lower()
    if "/reel/" in url_lower or "/reels/" in url_lower:
        return True
    product_type = str(item.get("productType") or "").strip().lower()
    item_type = str(item.get("type") or "").strip().lower()
    return product_type == "clips" or item_type == "video" or bool(item.get("isVideo"))


async def auto_discover_and_scrape(
    mode: str,
    queries: list[str],
    platforms: list[str] | None = None,
    max_items: int = 5,
    apify_token: str | None = None,
    force_refresh: bool = False,
) -> tuple[list[ScrapedMetricResult], int]:
    """
    Zero-link 1-click auto-discovery scraper (Indonesian Real-Human KOLs & IG Reels):
    - TikTok: uses clockworks/tiktok-scraper (proxyCountryCode='ID', includes followers + textLanguage)
      with apidojo/tiktok-scraper (location='ID') fallback.
    - Instagram: uses apify/instagram-search-scraper (searchType='popular' Reels) localized to Indonesia
      with apify/instagram-scraper Indonesian hashtag Reels fallback, or instagram-profile-scraper for usernames.
    - Enforces strict AI-generated / animal / non-Indonesian rejection on both platforms.
    """
    clean_mode = "usernames" if mode.strip().lower() == "usernames" else "keyword"
    clean_queries = [q.strip() for q in queries if q.strip()]
    if not clean_queries:
        return [], 0

    clean_platforms = {p.strip().lower() for p in (platforms or ["tiktok", "instagram"]) if p.strip()}
    capped_items = max(1, min(20, int(max_items)))
    eff_token = get_effective_apify_token(apify_token)
    if not eff_token:
        raise ValueError("APIFY_API_TOKEN belum dikonfigurasi di server (.env) untuk Auto-Cari tanpa link.")

    cache_key = f"{clean_mode}|{','.join(sorted(clean_platforms))}|{capped_items}|{','.join(q.lower() for q in clean_queries)}"
    ttl_seconds = get_apify_cache_ttl_hours() * 3600
    if not force_refresh and ttl_seconds > 0:
        cached_entry = _DISCOVERY_CACHE.get(cache_key)
        if cached_entry:
            age = time.monotonic() - cached_entry[0]
            max_age = ttl_seconds if cached_entry[1] else min(600, ttl_seconds)
            if age <= max_age:
                cached_list = [
                    ScrapedMetricResult(
                        **{
                            **r.to_dict(),
                            "metric_source": r.metric_source
                            if "(Cache Hemat)" in r.metric_source
                            else f"{r.metric_source} (Cache Hemat)",
                        }
                    )
                    for r in cached_entry[1]
                ]
                return cached_list, 0

    collected: list[ScrapedMetricResult] = []
    platform_errors: list[str] = []

    async with httpx.AsyncClient() as client:
        if "tiktok" in clean_platforms:
            allowed_tt = _reserve_apify_budget(capped_items)
            if allowed_tt > 0:
                tt_added = 0
                if clean_mode == "usernames":
                    handles = [q.lstrip("@") for q in clean_queries if q.lstrip("@")]
                    cw_input: dict[str, Any] = {
                        "profiles": handles,
                        "resultsPerPage": max(1, allowed_tt // max(1, len(handles))),
                        "profileSorting": "latest",
                        "proxyCountryCode": "ID",
                        "shouldDownloadVideos": False,
                        "shouldDownloadCovers": False,
                        "shouldDownloadAvatars": False,
                        "scrapeRelatedVideos": False,
                    }
                else:
                    search_terms = [q.lstrip("#") for q in clean_queries if q.lstrip("#")]
                    cw_input = {
                        "searchQueries": search_terms[:2],
                        "resultsPerPage": min(25, max(12, allowed_tt * 4)),
                        "proxyCountryCode": "ID",
                        "shouldDownloadVideos": False,
                        "shouldDownloadCovers": False,
                        "shouldDownloadAvatars": False,
                        "scrapeRelatedVideos": False,
                    }
                try:
                    resp = await client.post(
                        "https://api.apify.com/v2/acts/clockworks~tiktok-scraper/run-sync-get-dataset-items",
                        params={"token": eff_token},
                        json=cw_input,
                        timeout=90.0,
                    )
                    if resp.status_code >= 400:
                        platform_errors.append(_format_apify_http_error("TikTok Scraper", resp.status_code))
                    elif isinstance(resp.json(), list):
                        for item in resp.json():
                            if tt_added >= allowed_tt:
                                break
                            if not isinstance(item, dict) or item.get("noResults"):
                                continue
                            author = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
                            handle = str(author.get("name") or "").strip().lstrip("@")
                            cname = str(author.get("nickName") or "").strip()
                            caption = str(item.get("text") or "").strip()
                            bio = str(author.get("signature") or "").strip()
                            tags = _extract_tag_strings(item.get("hashtags"))
                            loc_created = str(item.get("locationCreated") or "").strip()
                            text_lang = str(item.get("textLanguage") or "").strip()
                            is_aigc = bool(
                                item.get("isAIGC")
                                or item.get("aiGenerated")
                                or item.get("is_ai_generated")
                                or item.get("aigcInfo")
                                or item.get("aigcDescription")
                            )
                            if _is_non_human_or_ai_content(
                                f"{caption} {bio}",
                                handle,
                                cname,
                                is_aigc=is_aigc,
                                hashtags=tags,
                            ):
                                continue
                            if not _is_indonesian_content(
                                f"{caption} {bio}",
                                region=loc_created,
                                username=handle,
                                full_name=cname,
                                text_language=text_lang,
                                hashtags=tags,
                            ):
                                continue
                            vid = str(item.get("id") or "").strip()
                            raw_u = str(item.get("webVideoUrl") or "").strip() or (
                                f"https://www.tiktok.com/@{handle}/video/{vid}" if handle and vid else ""
                            )
                            if raw_u:
                                parsed = _parse_clockworks_tiktok_item(item, raw_u, normalize_post_url(raw_u))
                                if parsed.actual_views is not None or parsed.likes is not None:
                                    collected.append(parsed)
                                    tt_added += 1
                except httpx.TimeoutException:
                    platform_errors.append("TikTok Scraper: Timeout menghubungi Apify.")
                except Exception as exc:
                    platform_errors.append(f"TikTok Scraper: {exc.__class__.__name__}")

                # Fallback to Apidojo TikTok Scraper (with valid `location: "ID"`) only if Clockworks yielded 0
                if tt_added == 0:
                    if clean_mode == "usernames":
                        handles = [q.lstrip("@") for q in clean_queries if q.lstrip("@")]
                        tt_input: dict[str, Any] = {
                            "startUrls": [f"https://www.tiktok.com/@{h}" for h in handles],
                            "maxItems": allowed_tt,
                            "includeSearchKeywords": False,
                        }
                    else:
                        localized_kw = [
                            q if _has_id_query_marker(q) else f"{q.lstrip('#')} indonesia"
                            for q in clean_queries
                        ]
                        tt_input = {
                            "keywords": localized_kw[:2],
                            "sortType": "RELEVANCE",
                            "dateRange": "DEFAULT",
                            "location": "ID",
                            "maxItems": min(30, max(10, allowed_tt * 4)),
                            "includeSearchKeywords": False,
                        }
                    try:
                        resp = await client.post(
                            "https://api.apify.com/v2/acts/apidojo~tiktok-scraper/run-sync-get-dataset-items",
                            params={"token": eff_token},
                            json=tt_input,
                            timeout=90.0,
                        )
                        if resp.status_code >= 400:
                            platform_errors.append(_format_apify_http_error("TikTok Fallback", resp.status_code))
                        elif isinstance(resp.json(), list):
                            for item in resp.json():
                                if tt_added >= allowed_tt:
                                    break
                                if not isinstance(item, dict) or item.get("noResults"):
                                    continue
                                vid = str(item.get("id") or "")
                                ch = item.get("channel") if isinstance(item.get("channel"), dict) else {}
                                author = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
                                handle = str(ch.get("username") or author.get("name") or "").strip().lstrip("@")
                                cname = str(ch.get("name") or author.get("nickName") or "").strip()
                                caption = str(item.get("title") or item.get("text") or item.get("desc") or "").strip()
                                bio = str(ch.get("bio") or author.get("signature") or "").strip()
                                tags = _extract_tag_strings(item.get("hashtags"))
                                region = str(
                                    item.get("locationCreated")
                                    or ch.get("region")
                                    or author.get("region")
                                    or item.get("region")
                                    or ""
                                ).strip()
                                is_aigc = bool(
                                    item.get("isAIGC")
                                    or item.get("aiGenerated")
                                    or item.get("is_ai_generated")
                                    or item.get("aigcInfo")
                                )
                                if _is_non_human_or_ai_content(
                                    f"{caption} {bio}",
                                    handle,
                                    cname,
                                    is_aigc=is_aigc,
                                    hashtags=tags,
                                ):
                                    continue
                                if not _is_indonesian_content(
                                    f"{caption} {bio}",
                                    region=region,
                                    username=handle,
                                    full_name=cname,
                                    text_language=str(item.get("textLanguage") or ""),
                                    hashtags=tags,
                                ):
                                    continue
                                raw_u = (
                                    str(item.get("postPage") or item.get("webVideoUrl") or "").strip()
                                    or (
                                        f"https://www.tiktok.com/@{handle}/video/{vid}"
                                        if handle and vid
                                        else str(item.get("inputSource") or "")
                                    )
                                )
                                if raw_u:
                                    parsed = _parse_apidojo_tiktok_item(item, raw_u, normalize_post_url(raw_u))
                                    if parsed.actual_views is not None or parsed.likes is not None:
                                        collected.append(parsed)
                                        tt_added += 1
                    except httpx.TimeoutException:
                        platform_errors.append("TikTok Fallback: Timeout menghubungi Apify.")
                    except Exception as exc:
                        platform_errors.append(f"TikTok Fallback: {exc.__class__.__name__}")

        if "instagram" in clean_platforms:
            allowed_ig = _reserve_apify_budget(capped_items)
            if allowed_ig > 0:
                if clean_mode == "usernames":
                    handles = [q.lstrip("@") for q in clean_queries if q.lstrip("@")]
                    try:
                        resp = await client.post(
                            "https://api.apify.com/v2/acts/apify~instagram-profile-scraper/run-sync-get-dataset-items",
                            params={"token": eff_token},
                            json={"usernames": handles},
                            timeout=90.0,
                        )
                        if resp.status_code >= 400:
                            platform_errors.append(_format_apify_http_error("Instagram Profile", resp.status_code))
                        elif isinstance(resp.json(), list):
                            per_user = max(1, allowed_ig // max(1, len(handles)))
                            for prof in resp.json():
                                if not isinstance(prof, dict) or prof.get("error"):
                                    continue
                                uname = str(prof.get("username") or "ig_creator").strip().lstrip("@")
                                fname = str(prof.get("fullName") or uname).strip()
                                bio = str(prof.get("biography") or "").strip()
                                bcat = str(prof.get("businessCategoryName") or "").strip()
                                flw = _to_int_or_none(prof.get("followersCount"))
                                latest_posts = [p for p in (prof.get("latestPosts") or []) if isinstance(p, dict)]

                                if _is_non_human_or_ai_content(bio, uname, fname, category=bcat):
                                    continue

                                all_post_text = " ".join(str(p.get("caption") or "") for p in latest_posts[:5])
                                all_post_tags = [t for p in latest_posts[:5] for t in _extract_tag_strings(p.get("hashtags"))]
                                all_post_mentions = [m for p in latest_posts[:5] for m in _extract_tag_strings(p.get("mentions"))]
                                all_post_loc = " ".join(str(p.get("locationName") or "") for p in latest_posts[:5])
                                if not _is_indonesian_content(
                                    f"{bio} {all_post_text}",
                                    location=all_post_loc,
                                    username=uname,
                                    full_name=fname,
                                    hashtags=all_post_tags,
                                    mentions=all_post_mentions,
                                ):
                                    continue

                                added_for_user = 0
                                for p in latest_posts:
                                    if added_for_user >= per_user:
                                        break
                                    raw_pu = str(p.get("url") or f"https://www.instagram.com/p/{p.get('shortCode')}/")
                                    if not _is_instagram_reel_item(p, raw_pu):
                                        continue
                                    p_cap = str(p.get("caption") or "").strip()
                                    p_alt = str(p.get("alt") or "").strip()
                                    p_tags = _extract_tag_strings(p.get("hashtags"))
                                    if _is_non_human_or_ai_content(p_cap, uname, fname, hashtags=p_tags, alt_text=p_alt):
                                        continue
                                    collected.append(_parse_instagram_profile_latest_post(p, uname, fname, flw))
                                    added_for_user += 1
                    except httpx.TimeoutException:
                        platform_errors.append("Instagram Profile: Timeout menghubungi Apify.")
                    except Exception as exc:
                        platform_errors.append(f"Instagram Profile: {exc.__class__.__name__}")
                else:
                    ig_found = 0
                    base_q = clean_queries[0].lstrip("#").strip()
                    popular_query = base_q if _has_id_query_marker(base_q) else f"{base_q} indonesia"
                    try:
                        resp = await client.post(
                            "https://api.apify.com/v2/acts/apify~instagram-search-scraper/run-sync-get-dataset-items",
                            params={"token": eff_token},
                            json={
                                "search": popular_query,
                                "searchType": "popular",
                                "searchLimit": min(25, max(12, allowed_ig * 4)),
                            },
                            timeout=90.0,
                        )
                        if resp.status_code >= 400:
                            platform_errors.append(_format_apify_http_error("Instagram Reels Search", resp.status_code))
                        elif isinstance(resp.json(), list):
                            for item in resp.json():
                                if ig_found >= allowed_ig:
                                    break
                                if not isinstance(item, dict) or not (item.get("shortCode") or item.get("url")):
                                    continue
                                raw_u = str(item.get("url") or f"https://www.instagram.com/p/{item.get('shortCode')}/")
                                if not _is_instagram_reel_item(item, raw_u):
                                    continue
                                uname = str(item.get("ownerUsername") or "").strip().lstrip("@")
                                fname = str(item.get("ownerFullName") or "").strip()
                                caption = str(item.get("caption") or "").strip()
                                alt_text = str(item.get("alt") or "").strip()
                                loc = str(item.get("locationName") or "").strip()
                                tags = _extract_tag_strings(item.get("hashtags"))
                                mentions = _extract_tag_strings(item.get("mentions"))
                                if _is_non_human_or_ai_content(
                                    caption, uname, fname, hashtags=tags, alt_text=alt_text
                                ):
                                    continue
                                if not _is_indonesian_content(
                                    caption,
                                    location=loc,
                                    username=uname,
                                    full_name=fname,
                                    hashtags=tags,
                                    mentions=mentions,
                                ):
                                    continue
                                collected.append(_parse_instagram_apify_item(item, raw_u, normalize_post_url(raw_u)))
                                ig_found += 1
                    except httpx.TimeoutException:
                        platform_errors.append("Instagram Reels Search: Timeout menghubungi Apify.")
                    except Exception as exc:
                        platform_errors.append(f"Instagram Reels Search: {exc.__class__.__name__}")

                    if ig_found < allowed_ig:
                        tag_urls: list[str] = []
                        for q in clean_queries:
                            slug = re.sub(r"[^a-zA-Z0-9_]", "", q.lstrip("#").lower())
                            if not slug:
                                continue
                            if not _has_id_query_marker(slug):
                                tag_urls.append(f"https://www.instagram.com/explore/tags/{slug}indonesia/")
                            tag_urls.append(f"https://www.instagram.com/explore/tags/{slug}/")
                        tag_urls = list(dict.fromkeys(tag_urls))[:2]
                        if tag_urls:
                            try:
                                resp = await client.post(
                                    "https://api.apify.com/v2/acts/apify~instagram-scraper/run-sync-get-dataset-items",
                                    params={"token": eff_token},
                                    json={
                                        "directUrls": tag_urls,
                                        "resultsType": "posts",
                                        "resultsLimit": min(30, max(15, (allowed_ig - ig_found) * 5)),
                                    },
                                    timeout=90.0,
                                )
                                if resp.status_code >= 400:
                                    platform_errors.append(_format_apify_http_error("Instagram Hashtag", resp.status_code))
                                elif isinstance(resp.json(), list):
                                    for item in resp.json():
                                        if ig_found >= allowed_ig:
                                            break
                                        if not isinstance(item, dict) or not (item.get("shortCode") or item.get("url")):
                                            continue
                                        raw_u = str(item.get("url") or f"https://www.instagram.com/p/{item.get('shortCode')}/")
                                        if not _is_instagram_reel_item(item, raw_u):
                                            continue
                                        uname = str(item.get("ownerUsername") or "").strip().lstrip("@")
                                        fname = str(item.get("ownerFullName") or "").strip()
                                        caption = str(item.get("caption") or "").strip()
                                        alt_text = str(item.get("alt") or "").strip()
                                        loc = str(item.get("locationName") or "").strip()
                                        tags = _extract_tag_strings(item.get("hashtags"))
                                        mentions = _extract_tag_strings(item.get("mentions"))
                                        if _is_non_human_or_ai_content(
                                            caption, uname, fname, hashtags=tags, alt_text=alt_text
                                        ):
                                            continue
                                        if not _is_indonesian_content(
                                            caption,
                                            location=loc,
                                            username=uname,
                                            full_name=fname,
                                            hashtags=tags,
                                            mentions=mentions,
                                        ):
                                            continue
                                        collected.append(_parse_instagram_apify_item(item, raw_u, normalize_post_url(raw_u)))
                                        ig_found += 1
                            except httpx.TimeoutException:
                                platform_errors.append("Instagram Hashtag: Timeout menghubungi Apify.")
                            except Exception as exc:
                                platform_errors.append(f"Instagram Hashtag: {exc.__class__.__name__}")

    # Deduplicate discovered posts by normalized_url and enrich missing followers
    seen_urls: set[str] = set()
    deduped_raw: list[ScrapedMetricResult] = []
    dups = 0
    for item in collected:
        if item.normalized_url in seen_urls:
            dups += 1
            continue
        seen_urls.add(item.normalized_url)
        deduped_raw.append(item)

    if not deduped_raw and platform_errors:
        raise ValueError(" | ".join(dict.fromkeys(platform_errors)))

    async with httpx.AsyncClient() as enrich_client:
        deduped = await _enrich_missing_followers(enrich_client, deduped_raw, eff_token)

    now_mono = time.monotonic()
    for item in deduped:
        if item.metrics_status != "unavailable":
            _SCRAPE_CACHE[item.normalized_url] = (now_mono, item)

    _DISCOVERY_CACHE[cache_key] = (now_mono, deduped)
    return deduped, dups
