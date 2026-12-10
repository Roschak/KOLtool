-- ============================================================================
-- KOL Pulse — Supabase (PostgreSQL) Schema
-- Jalankan di Supabase SQL Editor untuk menyimpan akun, sesi maks 3 device,
-- folder per campaign, data deliverable real, dan auto-hapus per 3 bulan.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Tabel Akun Agency (atau hubungkan ke auth.users milik Supabase Auth)
CREATE TABLE IF NOT EXISTS public.agency_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'agency',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Tabel Sesi Device (Maksimal 3 device aktif per akun)
CREATE TABLE IF NOT EXISTS public.device_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.agency_accounts(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL,
    device_name TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
    UNIQUE (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_device_sessions_online
    ON public.device_sessions (user_id, last_seen_at DESC);

-- 3. Tabel Folder per Campaign (Terisolasi per pemilik, masa retensi 90 hari / 3 bulan)
CREATE TABLE IF NOT EXISTS public.campaign_folders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id UUID NOT NULL REFERENCES public.agency_accounts(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    brand_name TEXT NOT NULL DEFAULT 'KOL Campaign',
    sub_category TEXT NOT NULL DEFAULT '',
    grid_month TEXT NOT NULL DEFAULT '',
    budget_idr NUMERIC(15, 2) NOT NULL DEFAULT 0,
    target_kol_count INTEGER NOT NULL DEFAULT 10 CHECK (target_kol_count > 0),
    target_deliverables_count INTEGER NOT NULL DEFAULT 20 CHECK (target_deliverables_count > 0),
    target_views_kpi BIGINT NOT NULL DEFAULT 1000000 CHECK (target_views_kpi > 0),
    target_engagement_kpi BIGINT NOT NULL DEFAULT 25000 CHECK (target_engagement_kpi > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days'),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_campaign_folders_owner
    ON public.campaign_folders (owner_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_campaign_folders_expires
    ON public.campaign_folders (expires_at);

-- 4. Tabel Deliverable per Folder (Anti-double URL unik per campaign, nilai real nullable)
CREATE TABLE IF NOT EXISTS public.campaign_deliverables (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id UUID NOT NULL REFERENCES public.campaign_folders(id) ON DELETE CASCADE,
    kol_canonical_name TEXT NOT NULL,
    username TEXT NOT NULL,
    platform TEXT NOT NULL,
    deliverable_type TEXT NOT NULL DEFAULT 'Content',
    followers BIGINT,
    tier TEXT NOT NULL DEFAULT 'NANO',
    persona TEXT NOT NULL DEFAULT 'Uncategorized',
    phase TEXT NOT NULL DEFAULT 'Unassigned',
    post_date DATE,
    link_post TEXT NOT NULL DEFAULT '',
    normalized_url TEXT NOT NULL DEFAULT '',
    rate_idr NUMERIC(15, 2) NOT NULL DEFAULT 0,
    actual_views BIGINT,
    boosted_views BIGINT NOT NULL DEFAULT 0,
    likes BIGINT,
    comments BIGINT,
    shares BIGINT,
    saves BIGINT,
    metrics_status TEXT NOT NULL DEFAULT 'complete',
    metric_source TEXT NOT NULL DEFAULT '',
    remarks TEXT NOT NULL DEFAULT '',
    last_updated_utc TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_campaign_normalized_url
    ON public.campaign_deliverables (campaign_id, normalized_url)
    WHERE normalized_url <> '';

-- 5. Log Audit Worker Pembersihan 3 Bulan
CREATE TABLE IF NOT EXISTS public.retention_audit_logs (
    id BIGSERIAL PRIMARY KEY,
    purged_campaigns_count INTEGER NOT NULL,
    purged_campaign_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    executed_at_utc TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Fungsi Pembersihan Otomatis Folder > 90 Hari (3 Bulan)
CREATE OR REPLACE FUNCTION public.run_campaign_retention_cleanup()
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
    deleted_ids UUID[];
    deleted_count INTEGER;
BEGIN
    WITH deleted AS (
        DELETE FROM public.campaign_folders
        WHERE expires_at <= NOW()
        RETURNING id
    )
    SELECT ARRAY_AGG(id), COUNT(*) INTO deleted_ids, deleted_count FROM deleted;

    INSERT INTO public.retention_audit_logs (purged_campaigns_count, purged_campaign_ids)
    VALUES (COALESCE(deleted_count, 0), COALESCE(to_jsonb(deleted_ids), '[]'::jsonb));

    RETURN COALESCE(deleted_count, 0);
END;
$$;

-- 7. Row Level Security (WAJIB AKTIF agar publishable key di browser tidak bisa query tabel langsung)
ALTER TABLE public.agency_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.device_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_folders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.campaign_deliverables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.retention_audit_logs ENABLE ROW LEVEL SECURITY;

-- Kebijakan default: tolak akses langsung dari role publik (anon/authenticated);
-- hanya Backend dengan Secret Key (service_role) yang dapat mengelola data secara tervalidasi.
DROP POLICY IF EXISTS deny_public_agency_accounts ON public.agency_accounts;
CREATE POLICY deny_public_agency_accounts ON public.agency_accounts FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_public_device_sessions ON public.device_sessions;
CREATE POLICY deny_public_device_sessions ON public.device_sessions FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_public_campaign_folders ON public.campaign_folders;
CREATE POLICY deny_public_campaign_folders ON public.campaign_folders FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_public_campaign_deliverables ON public.campaign_deliverables;
CREATE POLICY deny_public_campaign_deliverables ON public.campaign_deliverables FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS deny_public_retention_logs ON public.retention_audit_logs;
CREATE POLICY deny_public_retention_logs ON public.retention_audit_logs FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

-- Opsional: Aktifkan pg_cron di Supabase (Database -> Extensions -> pg_cron)
-- lalu jalankan baris di bawah agar otomatis jalan tiap jam 02:00 UTC:
-- SELECT cron.schedule('kol_pulse_90d_cleanup', '0 2 * * *', 'SELECT public.run_campaign_retention_cleanup();');
w