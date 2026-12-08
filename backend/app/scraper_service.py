from __future__ import annotations

import asyncio
import ipaddress
import json
import re
import socket
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlparse

import httpx

from .db import utc_iso

BLOCKED_HOSTS = {"localhost", "metadata.google.internal"}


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


async def fetch_instagram_apify(
    client: httpx.AsyncClient,
    url: str,
    apify_token: str,
) -> ScrapedMetricResult | None:
    norm_url = normalize_post_url(url)
    now_utc = utc_iso()
    deliverable_type = "IG Reels" if "/reel/" in norm_url.lower() else "IG Post"

    resp = await client.post(
        "https://api.apify.com/v2/acts/apify~instagram-post-scraper/run-sync-get-dataset-items",
        params={"token": apify_token},
        json={"username": [norm_url], "resultsLimit": 1},
        timeout=45.0,
    )
    if resp.status_code >= 400:
        return None
    items = resp.json()
    if not isinstance(items, list) or not items:
        return None

    item = items[0]
    username = str(item.get("ownerUsername") or "ig_creator")
    views = _to_int_or_none(item.get("videoPlayCount") or item.get("videoViewCount"))
    likes = _to_int_or_none(item.get("likesCount"))
    comments = _to_int_or_none(item.get("commentsCount"))
    shares = _to_int_or_none(item.get("sharesCount"))
    saves = _to_int_or_none(item.get("savesCount"))
    ts = str(item.get("timestamp") or "")
    post_date = ts[:10] if len(ts) >= 10 else None

    hidden_likes = likes is None
    remarks = (
        "Likes disembunyikan (hidden) pada post ini; views/comments diambil melalui Apify."
        if hidden_likes
        else ""
    )

    return ScrapedMetricResult(
        username=username,
        kol_canonical_name=str(item.get("ownerFullName") or username),
        platform="Instagram",
        deliverable_type=deliverable_type,
        link_post=url,
        normalized_url=norm_url,
        followers=_to_int_or_none(item.get("ownerFollowersCount")),
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status="hidden_metrics" if hidden_likes else ("complete" if views is not None else "partial"),
        metric_source="Apify Official Instagram Scraper",
        remarks=remarks,
        last_updated_utc=now_utc,
    )


async def fetch_tiktok_apify(
    client: httpx.AsyncClient,
    url: str,
    apify_token: str,
) -> ScrapedMetricResult | None:
    norm_url = normalize_post_url(url)
    now_utc = utc_iso()
    resp = await client.post(
        "https://api.apify.com/v2/acts/clockworks~tiktok-scraper/run-sync-get-dataset-items",
        params={"token": apify_token},
        json={"postURLs": [url], "resultsPerPage": 1},
        timeout=45.0,
    )
    if resp.status_code >= 400:
        return None
    items = resp.json()
    if not isinstance(items, list) or not items:
        return None

    item = items[0]
    author = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
    username = str(author.get("name") or "tiktok_creator")
    canonical = str(author.get("nickName") or username)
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
        link_post=url,
        normalized_url=norm_url,
        followers=_to_int_or_none(author.get("fans")),
        actual_views=views,
        likes=likes,
        comments=comments,
        shares=shares,
        saves=saves,
        post_date=post_date,
        metrics_status="complete" if views is not None else "partial",
        metric_source="Apify TikTok Scraper",
        remarks="",
        last_updated_utc=now_utc,
    )


async def scrape_single_url(
    client: httpx.AsyncClient,
    url: str,
    apify_token: str | None = None,
    ig_access_token: str | None = None,
    ig_media_id: str | None = None,
) -> ScrapedMetricResult:
    norm_url = normalize_post_url(url)
    platform = detect_platform(norm_url)
    now_utc = utc_iso()

    is_safe, reason = is_safe_public_url(norm_url)
    if not is_safe:
        return ScrapedMetricResult(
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
        )

    if platform == "TikTok":
        if apify_token:
            try:
                apify_tt = await fetch_tiktok_apify(client, url, apify_token)
                if apify_tt is not None:
                    return apify_tt
            except Exception:
                pass

        try:
            resp = await client.get(url, headers=REQUEST_HEADERS, follow_redirects=True, timeout=20.0)
            if resp.status_code >= 400:
                return ScrapedMetricResult(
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
                )
            parsed_tt = parse_tiktok_rehydration_html(resp.text, url)
            if parsed_tt.metrics_status == "unavailable" and (
                "SlardarWAF" in resp.text or "slardarClient" in resp.text
            ):
                fallback_user = parsed_tt.username
                try:
                    oe = await client.get(
                        "https://www.tiktok.com/oembed",
                        params={"url": str(resp.url)},
                        timeout=10.0,
                    )
                    if oe.status_code == 200:
                        oe_data = oe.json()
                        fallback_user = str(
                            oe_data.get("author_unique_id") or oe_data.get("author_name") or fallback_user
                        )
                except Exception:
                    pass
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
                    metric_source="TikTok public WAF (anti-bot)",
                    remarks="TikTok mengaktifkan verifikasi WAF/anti-bot pada request ini. Masukkan Apify API Token atau import Excel/CSV.",
                    last_updated_utc=now_utc,
                )
            return parsed_tt
        except Exception as exc:
            return ScrapedMetricResult(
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
            )

    if platform == "Instagram":
        code_match = re.search(r"/(?:reel|reels|p|tv)/([A-Za-z0-9_-]+)", urlparse(norm_url).path, re.I)
        if not code_match:
            return ScrapedMetricResult(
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
            )

        shortcode = code_match.group(1)

        if ig_access_token and ig_media_id:
            try:
                return await fetch_instagram_graph_api(client, url, ig_media_id, ig_access_token)
            except Exception:
                pass

        if apify_token:
            try:
                apify_res = await fetch_instagram_apify(client, url, apify_token)
                if apify_res is not None:
                    return apify_res
            except Exception:
                pass

        # Waterfall inspired by postaddictme/instagram-php-scraper (?__a=1&__d=dis -> embed -> HTML meta)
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
                    return parsed_json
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
                    return parsed_embed
        except Exception:
            pass

        return ScrapedMetricResult(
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
                "Meta membatasi akses publik anonim (HTTP 429 / Login Wall pada endpoint __a=1 & embed). Masukkan Apify API Token, IG Graph API Token kreator, atau Verifikasi Manual."
                if ig_rate_limited
                else "Meta tidak menampilkan data publik pada post ini tanpa login. Gunakan Apify API Token, IG Graph API Token kreator, atau Verifikasi Manual."
            ),
            last_updated_utc=now_utc,
        )

    return ScrapedMetricResult(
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
    )


async def scrape_batch(
    urls: list[str],
    apify_token: str | None = None,
    ig_access_token: str | None = None,
    ig_media_ids: dict[str, str] | None = None,
) -> tuple[list[ScrapedMetricResult], int]:
    """
    Deduplicates URLs before scraping so each unique post URL is processed once.
    Returns (results, duplicates_skipped).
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

    semaphore = asyncio.Semaphore(4)
    media_lookup = ig_media_ids or {}

    async with httpx.AsyncClient() as client:
        async def _run(u: str) -> ScrapedMetricResult:
            norm = normalize_post_url(u)
            async with semaphore:
                return await scrape_single_url(
                    client,
                    u,
                    apify_token=apify_token,
                    ig_access_token=ig_access_token,
                    ig_media_id=media_lookup.get(norm),
                )

        results = await asyncio.gather(*(_run(u) for u in unique_urls))

    return list(results), duplicates_skipped
