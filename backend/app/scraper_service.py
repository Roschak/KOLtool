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
_APIFY_DAILY_USAGE: dict[str, int] = {}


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
    deliverable_type = "IG Reels" if "/reel/" in norm_url.lower() or "/reels/" in norm_url.lower() else "IG Post"
    username = str(item.get("ownerUsername") or "ig_creator").strip().lstrip("@")
    views = _to_int_or_none(item.get("videoPlayCount") or item.get("videoViewCount"))
    # Apify returns -1 or None when IG creator hides likes count
    raw_likes = item.get("likesCount")
    likes = None if raw_likes == -1 else _to_int_or_none(raw_likes)
    comments = _to_int_or_none(item.get("commentsCount"))
    shares = _to_int_or_none(item.get("sharesCount") or item.get("reshareCount"))
    saves = _to_int_or_none(item.get("savesCount"))
    ts = str(item.get("timestamp") or "")
    post_date = ts[:10] if len(ts) >= 10 else None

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
        kol_canonical_name=str(item.get("ownerFullName") or username).strip(),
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


def _extract_tt_video_id(url: str) -> str:
    m = re.search(r"/video/(\d+)", url)
    return m.group(1) if m else ""


def _parse_apidojo_tiktok_item(item: dict[str, Any], raw_url: str, norm_url: str) -> ScrapedMetricResult:
    now_utc = utc_iso()
    author = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
    username = str(author.get("name") or item.get("authorName") or "tiktok_creator").strip()
    canonical = str(author.get("nickName") or username).strip()
    views = _to_int_or_none(item.get("playCount"))
    likes = _to_int_or_none(item.get("diggCount"))
    comments = _to_int_or_none(item.get("commentCount"))
    shares = _to_int_or_none(item.get("shareCount"))
    saves = _to_int_or_none(item.get("collectCount"))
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
        followers=_to_int_or_none(author.get("fans")),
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
        vid = str(item.get("id") or "") or _extract_tt_video_id(str(item.get("webVideoUrl") or ""))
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
        code_match = re.search(r"/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)", urlparse(norm_url).path, re.I)
        if not code_match:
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
                    remarks="URL ini mengarah ke beranda/feed/profil Instagram, bukan link postingan spesifik (/reel/KODE atau /p/KODE).",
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
        if cached.metrics_status != "unavailable":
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

        for norm, res, resolved in free_outputs:
            results_by_norm[norm] = res
            if not eff_token or res.metric_source in (
                "SSRF Security Guard",
                "URL Check (Bukan Link Post/Reel)",
            ):
                continue
            if res.platform == "TikTok" and res.actual_views is None:
                pending_tt.append((res.link_post, norm, resolved))
            elif res.platform == "Instagram" and (
                res.metrics_status == "unavailable" or res.actual_views is None
            ):
                pending_ig.append((res.link_post, norm))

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

    now_mono = time.monotonic()
    ordered: list[ScrapedMetricResult] = []
    for u in unique_urls:
        norm = normalize_post_url(u)
        final_res = results_by_norm[norm]
        if final_res.metrics_status != "unavailable":
            _SCRAPE_CACHE[norm] = (now_mono, final_res)
        ordered.append(final_res)

    return ordered, duplicates_skipped
