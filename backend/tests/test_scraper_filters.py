import asyncio
import json
from typing import Any

import httpx
import pytest

from app.scraper_service import (
    _is_indonesian_content,
    _is_instagram_reel_item,
    _is_non_human_or_ai_content,
    _parse_clockworks_tiktok_item,
    auto_discover_and_scrape,
    reset_scraper_runtime_state,
)


def test_rejects_ai_and_animal_content() -> None:
    assert _is_non_human_or_ai_content("Video keren #aigenerated #sora", "ai_creator", "AI Studio") is True
    assert _is_non_human_or_ai_content("Made with sora ai prompt harian", "budi_vlog", "Budi") is True
    assert _is_non_human_or_ai_content("Cewek AI paling realistis", "virtual_girl", "Luna") is True
    assert _is_non_human_or_ai_content("Lucu banget #kucinglucu #anabul", "kucing_id", "Kucing") is True
    assert _is_non_human_or_ai_content("Kucing oren gemoy banget hari ini", "si_oyen", "Oyen") is True
    assert _is_non_human_or_ai_content("Normal review skincare", "budi_id", "Budi", is_aigc=True) is True
    assert (
        _is_non_human_or_ai_content(
            "Video viral", "akun_random", "Akun Random", alt_text="May be an image of a cat"
        )
        is True
    )
    assert (
        _is_non_human_or_ai_content(
            "Toko lucu", "pet_store_jkt", "Pet Store", category="Pet Store"
        )
        is True
    )
    # Real human beauty/skincare KOL must NOT be false-flagged for normal Indonesian words like "pakai"
    assert (
        _is_non_human_or_ai_content(
            "Review sunscreen yang aku pakai tiap hari ringan banget di kulit wajah!",
            "tasya_farasya",
            "Tasya",
            alt_text="Video by Tasya on June 10, 2026.",
        )
        is False
    )


def test_indonesian_content_filter() -> None:
    assert _is_indonesian_content("Spill skincare yang lagi viral banget di Jakarta!", region="ID") is True
    assert _is_indonesian_content("Great morning routine!", region="US") is False
    assert _is_indonesian_content("Dégustation de Wagyu", region="FR", text_language="fr") is False
    assert _is_indonesian_content("오늘의 메이크업", region="") is False
    assert _is_indonesian_content("Racun shopee buat kalian yang mau tampil kece", location="Bandung") is True
    # Malaysian creator must be rejected when no Indonesian marker is present
    assert (
        _is_indonesian_content(
            "Korang kena cuba skincare murah RM25 kat Kuala Lumpur!",
            region="MY",
            location="Kuala Lumpur, Malaysia",
            text_language="ms",
        )
        is False
    )
    # Real Indonesian beauty KOLs with English captions tagging _id / _indonesia brands must PASS
    assert (
        _is_indonesian_content(
            "how I turned my face around ✨ #klarskinjourney brand used: @celimax_id @skin1004_indonesia",
            username="klarissa_klarr",
            full_name="Klarissa ❀",
            mentions=["celimax_id", "skin1004_indonesia"],
            hashtags=["klarskinjourney"],
        )
        is True
    )
    assert (
        _is_indonesian_content(
            "self-care is a priority ✨ #skincare @skin1004_indonesia",
            username="n.lidiawaty",
            full_name="リディア",
            mentions=["skin1004_indonesia"],
            hashtags=["skincare"],
        )
        is True
    )


def test_instagram_reel_detection() -> None:
    assert _is_instagram_reel_item({}, "https://www.instagram.com/reel/ABC123/") is True
    assert _is_instagram_reel_item({"productType": "clips"}, "https://www.instagram.com/p/ABC123/") is True
    assert _is_instagram_reel_item({"type": "Video"}, "https://www.instagram.com/p/ABC123/") is True
    assert _is_instagram_reel_item({"type": "Image"}, "https://www.instagram.com/p/ABC123/") is False
    assert _is_instagram_reel_item({"type": "Sidecar"}, "https://www.instagram.com/p/ABC123/") is False


def test_clockworks_tiktok_parser_preserves_exact_followers_and_metrics() -> None:
    res = _parse_clockworks_tiktok_item(
        {
            "id": "771234567890",
            "webVideoUrl": "https://www.tiktok.com/@cerryna.aprilia/video/771234567890",
            "playCount": 4_512_345,
            "diggCount": 390_211,
            "commentCount": 1_842,
            "shareCount": 12_055,
            "collectCount": 24_901,
            "createTimeISO": "2026-12-08T10:15:00.000Z",
            "authorMeta": {
                "name": "cerryna.aprilia",
                "nickName": "Cerryna Aprilia",
                "fans": 2_314_567,
            },
        },
        "https://www.tiktok.com/@cerryna.aprilia/video/771234567890",
        "https://tiktok.com/@cerryna.aprilia/video/771234567890",
    )
    assert res.username == "cerryna.aprilia"
    assert res.followers == 2_314_567
    assert res.actual_views == 4_512_345
    assert res.likes == 390_211
    assert res.comments == 1_842
    assert res.shares == 12_055
    assert res.saves == 24_901
    assert res.post_date == "2026-12-08"


def test_auto_discover_filters_ai_animals_foreign_and_non_reels(monkeypatch: Any) -> None:
    reset_scraper_runtime_state()
    monkeypatch.setenv("APIFY_API_TOKEN", "apify_api_fake_test_only")
    monkeypatch.setenv("APIFY_MAX_PAID_ITEMS_PER_DAY", "50")

    def mock_transport(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        body = json.loads(request.content.decode("utf-8"))
        if "clockworks~tiktok-scraper" in url:
            assert body["proxyCountryCode"] == "ID"
            return httpx.Response(
                200,
                json=[
                    # Foreign -> must be rejected
                    {
                        "id": "111",
                        "webVideoUrl": "https://www.tiktok.com/@blushh.ie/video/111",
                        "text": "night selfcare routine",
                        "textLanguage": "en",
                        "locationCreated": "US",
                        "playCount": 679600,
                        "diggCount": 84700,
                        "authorMeta": {"name": "blushh.ie", "nickName": "Blushh", "fans": 5940},
                    },
                    # AI video -> must be rejected
                    {
                        "id": "222",
                        "webVideoUrl": "https://www.tiktok.com/@ai_cantik/video/222",
                        "text": "Skincare routine Indonesia banget #aigenerated #sora",
                        "textLanguage": "id",
                        "isAIGC": True,
                        "playCount": 90000,
                        "diggCount": 1200,
                        "authorMeta": {"name": "ai_cantik", "nickName": "AI Cantik", "fans": 15000},
                    },
                    # Animal video -> must be rejected
                    {
                        "id": "333",
                        "webVideoUrl": "https://www.tiktok.com/@kucing_lucu/video/333",
                        "text": "Kucing oren gemoy pakai skincare wkwk #anabul",
                        "textLanguage": "id",
                        "playCount": 50000,
                        "diggCount": 900,
                        "authorMeta": {"name": "kucing_lucu", "nickName": "Kucing Lucu", "fans": 11000},
                    },
                    # Real Indonesian human KOL -> MUST KEEP
                    {
                        "id": "444",
                        "webVideoUrl": "https://www.tiktok.com/@chyamlia21/video/444",
                        "text": "Jujur paket skincare ini bikin kulit lebih cerahan banget!",
                        "textLanguage": "id",
                        "locationCreated": "ID",
                        "playCount": 3_123_456,
                        "diggCount": 69_210,
                        "commentCount": 512,
                        "shareCount": 120,
                        "collectCount": 890,
                        "authorMeta": {"name": "chyamlia21", "nickName": "Chyamlia", "fans": 42_500},
                    },
                ],
            )
        if "apify~instagram-search-scraper" in url:
            assert body["searchType"] == "popular"
            assert "indonesia" in body["search"].lower()
            return httpx.Response(
                200,
                json=[
                    # Static image (not Reel) -> must be rejected
                    {
                        "shortCode": "ImgOnly1",
                        "url": "https://www.instagram.com/p/ImgOnly1/",
                        "type": "Image",
                        "ownerUsername": "toko_indo",
                        "caption": "Promo skincare murah jakarta!",
                        "likesCount": 50,
                    },
                    # Foreign Reel -> must be rejected
                    {
                        "shortCode": "ForeignReel1",
                        "url": "https://www.instagram.com/p/ForeignReel1/",
                        "type": "Video",
                        "productType": "clips",
                        "ownerUsername": "seoul_beauty",
                        "caption": "오늘의 스킨케어 루틴 #skincare",
                        "videoPlayCount": 99000,
                        "likesCount": 2000,
                    },
                    # Animal Reel -> must be rejected
                    {
                        "shortCode": "CatReel1",
                        "url": "https://www.instagram.com/p/CatReel1/",
                        "type": "Video",
                        "productType": "clips",
                        "ownerUsername": "pecinta_anabul_id",
                        "caption": "Kucing lucu lagi santai di Jakarta",
                        "alt": "May be an image of a cat",
                        "videoPlayCount": 12000,
                        "likesCount": 400,
                    },
                    # Real Indonesian Human KOL Reel -> MUST KEEP
                    {
                        "shortCode": "IndoKolReel1",
                        "url": "https://www.instagram.com/p/IndoKolReel1/",
                        "type": "Video",
                        "productType": "clips",
                        "ownerUsername": "rizkaramelia",
                        "ownerFullName": "Rizkaramelia",
                        "caption": "My night skincare routine @skin1004_indonesia @larocheposay",
                        "mentions": ["skin1004_indonesia", "larocheposay"],
                        "hashtags": ["skincareindonesia"],
                        "videoPlayCount": 220_542,
                        "likesCount": 8_743,
                        "commentsCount": 94,
                    },
                ],
            )
        if "apify~instagram-profile-scraper" in url:
            return httpx.Response(
                200,
                json=[{"username": "rizkaramelia", "followersCount": 148_900}],
            )
        return httpx.Response(200, json=[])

    orig_async_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *args, **kwargs: orig_async_client(
            *args, transport=httpx.MockTransport(mock_transport), **kwargs
        ),
    )

    results, _ = asyncio.run(
        auto_discover_and_scrape(
            mode="keyword",
            queries=["skincare"],
            platforms=["tiktok", "instagram"],
            max_items=5,
        )
    )
    assert len(results) == 2
    by_plat = {r.platform: r for r in results}
    assert by_plat["TikTok"].username == "chyamlia21"
    assert by_plat["TikTok"].followers == 42_500
    assert by_plat["TikTok"].actual_views == 3_123_456
    assert by_plat["Instagram"].username == "rizkaramelia"
    assert by_plat["Instagram"].deliverable_type == "IG Reels"
    assert by_plat["Instagram"].followers == 148_900
    assert by_plat["Instagram"].actual_views == 220_542


def test_auto_discover_surfaces_apify_errors_instead_of_silent_empty(monkeypatch: Any) -> None:
    reset_scraper_runtime_state()
    monkeypatch.setenv("APIFY_API_TOKEN", "apify_api_fake_test_only")
    monkeypatch.setenv("APIFY_MAX_PAID_ITEMS_PER_DAY", "20")

    def mock_402(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(402, json={"error": {"message": "Quota exceeded"}})

    orig_async_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx,
        "AsyncClient",
        lambda *args, **kwargs: orig_async_client(
            *args, transport=httpx.MockTransport(mock_402), **kwargs
        ),
    )

    with pytest.raises(ValueError) as exc_info:
        asyncio.run(
            auto_discover_and_scrape(
                mode="keyword",
                queries=["skincare"],
                platforms=["instagram"],
                max_items=3,
            )
        )
    assert "402" in str(exc_info.value)
    assert "apify_api_fake_test_only" not in str(exc_info.value)
