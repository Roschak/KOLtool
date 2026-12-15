import type { MetricsStatus, RawDeliverableInput } from "../core/types";
import { resolvePlatform } from "../core/kpiEngine";

export interface BackendDeviceInfo {
  device_id: string;
  device_name: string;
  last_seen_at: string;
  is_online?: boolean;
}

export interface BackendAuthSession {
  baseUrl: string;
  token: string;
  email: string;
  role: string;
  deviceId: string;
  maxDevices: number;
  connectedCount: number;
  onlineCount: number;
  activeDevices: BackendDeviceInfo[];
}

export interface MaxDevicesConflictError {
  kind: "max_devices";
  message: string;
  activeDevices: BackendDeviceInfo[];
}

export interface BackendUserSummary {
  id: string;
  email: string;
  role: string;
  created_at: string;
  active_devices_count: number;
}

const SESSION_STORAGE_KEY = "kol_pulse_backend_session_v1";
const DEVICE_ID_KEY = "kol_pulse_device_id_v1";

export class BackendUnauthorizedError extends Error {
  constructor(message = "Sesi tidak valid atau sudah dicabut.") {
    super(message);
    this.name = "BackendUnauthorizedError";
  }
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const generated = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev-ephemeral-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function isLoopbackUrl(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(url.trim());
}

export function isLocalBrowserHost(hostname?: string): boolean {
  const h = (
    hostname ?? (typeof window !== "undefined" ? window.location.hostname : "")
  ).toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}

export function resolveDefaultBackendUrl(
  envUrl?: string,
  loc?: { hostname?: string; origin?: string }
): string {
  const rawEnv = (envUrl ?? import.meta.env.VITE_BACKEND_URL ?? "").trim();
  const cleanEnv =
    rawEnv && !rawEnv.includes("example.com") && !rawEnv.includes("YOUR_") ? rawEnv : "";
  if (cleanEnv) return normalizeBaseUrl(cleanEnv);

  const hostname =
    loc?.hostname ?? (typeof window !== "undefined" ? window.location.hostname : "");
  const origin = loc?.origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  if (hostname && !isLocalBrowserHost(hostname) && origin.startsWith("http")) {
    return normalizeBaseUrl(origin);
  }
  return "http://127.0.0.1:8000";
}

export function loadSavedBackendSession(): BackendAuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BackendAuthSession;
    if (!parsed?.token || typeof parsed.baseUrl !== "string") return null;
    if (!isLocalBrowserHost() && isLoopbackUrl(parsed.baseUrl)) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveBackendSession(session: BackendAuthSession | null): void {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    }
  } catch {
    // Ignore storage quota restrictions
  }
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, "");
}

export interface BackendHealthResult {
  ok: boolean;
  database?: string;
  supabase_configured?: boolean;
  serverless?: boolean;
  status?: string;
}

export async function backendHealthDetails(baseUrl: string): Promise<BackendHealthResult> {
  const res = await fetch(`${normalizeBaseUrl(baseUrl)}/health`, { method: "GET" });
  if (!res.ok) return { ok: false };
  const data = (await res.json().catch(() => ({}))) as Partial<BackendHealthResult>;
  return { ok: true, ...data };
}

export async function backendHealthCheck(baseUrl: string): Promise<boolean> {
  const res = await backendHealthDetails(baseUrl);
  return res.ok;
}

export async function backendRegister(
  baseUrl: string,
  email: string,
  password: string
): Promise<void> {
  const res = await fetch(`${normalizeBaseUrl(baseUrl)}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal mendaftar akun.");
  }
}

export async function backendLogin(
  baseUrl: string,
  email: string,
  password: string,
  deviceName: string,
  replaceDeviceId?: string
): Promise<BackendAuthSession | MaxDevicesConflictError> {
  const deviceId = getOrCreateDeviceId();
  const cleanUrl = normalizeBaseUrl(baseUrl);
  const res = await fetch(`${cleanUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      password,
      device_id: deviceId,
      device_name: deviceName,
      replace_device_id: replaceDeviceId || null,
    }),
  });

  if (res.status === 409) {
    const payload = (await res.json()) as {
      detail?: { message?: string; active_devices?: BackendDeviceInfo[] };
    };
    return {
      kind: "max_devices",
      message: payload.detail?.message ?? "Akun sudah aktif di 2 perangkat.",
      activeDevices: payload.detail?.active_devices ?? [],
    };
  }

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Login gagal.");
  }

  const data = (await res.json()) as {
    token: string;
    user: { email: string; role?: string };
    max_devices?: number;
    connected_count?: number;
    online_count?: number;
    active_devices: BackendDeviceInfo[];
  };

  const session: BackendAuthSession = {
    baseUrl: cleanUrl,
    token: data.token,
    email: data.user.email,
    role: data.user.role ?? "agency",
    deviceId,
    maxDevices: data.max_devices ?? 3,
    connectedCount: data.connected_count ?? data.active_devices.length,
    onlineCount: data.online_count ?? data.active_devices.length,
    activeDevices: data.active_devices,
  };
  saveBackendSession(session);
  return session;
}

export async function backendAdminCreateUser(
  session: BackendAuthSession,
  email: string,
  password: string,
  role: "agency" | "superadmin" = "agency"
): Promise<{ user_id: string; email: string; role: string }> {
  const res = await fetch(`${session.baseUrl}/api/admin/users`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({ email, password, role }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal membuat akun.");
  }
  return (await res.json()) as { user_id: string; email: string; role: string };
}

export async function backendAdminListUsers(
  session: BackendAuthSession
): Promise<BackendUserSummary[]> {
  const res = await fetch(`${session.baseUrl}/api/admin/users`, {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal mengambil daftar akun.");
  }
  return (await res.json()) as BackendUserSummary[];
}

export async function backendAdminResetUserPassword(
  session: BackendAuthSession,
  userId: string,
  newPassword: string
): Promise<{
  reset: boolean;
  user_id: string;
  email: string;
  role: string;
  revoked_sessions: number;
}> {
  const res = await fetch(
    `${session.baseUrl}/api/admin/users/${encodeURIComponent(userId)}/reset-password`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify({ new_password: newPassword }),
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal mereset password user.");
  }
  return (await res.json()) as {
    reset: boolean;
    user_id: string;
    email: string;
    role: string;
    revoked_sessions: number;
  };
}

export async function backendChangeOwnPassword(
  session: BackendAuthSession,
  currentPassword: string,
  newPassword: string,
  revokeOtherSessions = true
): Promise<{
  updated: boolean;
  email: string;
  role: string;
  revoked_other_sessions: number;
}> {
  const res = await fetch(`${session.baseUrl}/api/auth/change-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
      revoke_other_sessions: revokeOtherSessions,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal mengubah password.");
  }
  return (await res.json()) as {
    updated: boolean;
    email: string;
    role: string;
    revoked_other_sessions: number;
  };
}

export async function backendAdminInitSupabaseBucket(
  session: BackendAuthSession
): Promise<{ configured: boolean; bucket: string; status: string; message?: string }> {
  const res = await fetch(`${session.baseUrl}/api/admin/supabase/init-bucket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal menginisialisasi bucket Supabase.");
  }
  return (await res.json()) as {
    configured: boolean;
    bucket: string;
    status: string;
    message?: string;
  };
}

export interface SupabaseAdminStatus {
  database_backend: string;
  configured: boolean;
  supabase_url: string | null;
  bucket_name: string;
}

export async function backendAdminGetSupabaseStatus(
  session: BackendAuthSession
): Promise<SupabaseAdminStatus> {
  const res = await fetch(`${session.baseUrl}/api/admin/supabase/status`, {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal memeriksa status Supabase.");
  return (await res.json()) as SupabaseAdminStatus;
}

export async function backendAdminRunRetentionCleanup(
  session: BackendAuthSession
): Promise<{ purged_count: number; purged_campaign_ids: string[]; executed_at_utc: string }> {
  const res = await fetch(`${session.baseUrl}/api/admin/run-retention-cleanup`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal menjalankan pembersihan retensi 90 hari.");
  }
  return (await res.json()) as {
    purged_count: number;
    purged_campaign_ids: string[];
    executed_at_utc: string;
  };
}

export async function backendFetchDevices(
  session: BackendAuthSession,
  onlineOnly = false
): Promise<{
  maxDevices: number;
  connectedCount: number;
  onlineCount: number;
  devices: BackendDeviceInfo[];
}> {
  const res = await fetch(
    `${session.baseUrl}/api/auth/devices?online_only=${onlineOnly ? "true" : "false"}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${session.token}` },
    }
  );
  if (res.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (!res.ok) {
    throw new Error("Gagal memeriksa perangkat aktif.");
  }
  const data = (await res.json()) as {
    max_devices: number;
    connected_count: number;
    online_count: number;
    devices: BackendDeviceInfo[];
  };
  return {
    maxDevices: data.max_devices,
    connectedCount: data.connected_count,
    onlineCount: data.online_count,
    devices: data.devices,
  };
}

export async function backendHeartbeat(session: BackendAuthSession): Promise<{
  maxDevices: number;
  connectedCount: number;
  onlineCount: number;
  devices: BackendDeviceInfo[];
}> {
  const res = await fetch(`${session.baseUrl}/api/auth/heartbeat`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (!res.ok) {
    throw new Error("Heartbeat gagal.");
  }
  const data = (await res.json()) as {
    max_devices: number;
    connected_count: number;
    online_count: number;
    devices: BackendDeviceInfo[];
  };
  return {
    maxDevices: data.max_devices,
    connectedCount: data.connected_count,
    onlineCount: data.online_count,
    devices: data.devices,
  };
}

export async function backendLogout(session: BackendAuthSession): Promise<void> {
  try {
    await fetch(`${session.baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${session.token}` },
    });
  } finally {
    saveBackendSession(null);
  }
}

interface BackendScrapeItem {
  username: string;
  kol_canonical_name: string;
  platform: string;
  deliverable_type: string;
  link_post: string;
  followers: number | null;
  actual_views: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  post_date: string | null;
  metrics_status: MetricsStatus;
  metric_source: string;
  remarks: string;
  last_updated_utc: string;
}

export interface ScraperBudgetStatus {
  apify_configured: boolean;
  cache_ttl_hours: number;
  daily_paid_items_used: number;
  daily_paid_items_limit: number;
  daily_paid_items_remaining: number;
}

export async function backendFetchScraperStatus(
  session: BackendAuthSession
): Promise<ScraperBudgetStatus> {
  const res = await fetch(`${session.baseUrl}/api/scraper/status`, {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (!res.ok) {
    throw new Error("Gagal memeriksa status kuota scraper.");
  }
  return (await res.json()) as ScraperBudgetStatus;
}

export interface BackendCampaignFolder {
  id: string;
  owner_id: string;
  name: string;
  brand_name: string;
  sub_category: string;
  grid_month: string;
  budget_idr: number;
  target_kol_count: number;
  target_deliverables_count: number;
  target_views_kpi: number;
  target_engagement_kpi: number;
  created_at: string;
  expires_at: string;
  updated_at: string;
  deliverables_count?: number;
}

export interface BackendDeliverableRecord {
  id: string;
  campaign_id: string;
  kol_canonical_name: string;
  username: string;
  platform: string;
  deliverable_type: string;
  followers: number | null;
  tier: string;
  persona: string;
  phase: string;
  post_date: string | null;
  link_post: string;
  rate_idr: number;
  actual_views: number | null;
  boosted_views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  metrics_status: MetricsStatus;
  metric_source: string;
  remarks: string;
  last_updated_utc: string | null;
}

function toBackendDeliverablePayload(d: RawDeliverableInput) {
  return {
    kol_canonical_name: (d.kolCanonicalName || d.username || "creator").slice(0, 200),
    username: (d.username || "creator").slice(0, 120),
    platform: d.platform || "TikTok",
    deliverable_type: d.deliverableType || "Content",
    followers: d.followers ?? null,
    tier: d.tier || "NANO",
    persona: d.persona || "Uncategorized",
    phase: d.phase || "Unassigned",
    post_date: d.postDate && /^\d{4}-\d{2}-\d{2}/.test(d.postDate) ? d.postDate.slice(0, 10) : null,
    link_post: d.linkPost || "",
    rate_idr: d.rateIdr ?? 0,
    actual_views: d.actualViews ?? null,
    boosted_views: d.boostedViews ?? 0,
    likes: d.likes ?? null,
    comments: d.comments ?? null,
    shares: d.shares ?? null,
    saves: d.saves ?? null,
    metrics_status: d.metricsStatus || "complete",
    metric_source: d.metricSource || "",
    remarks: d.remarks || "",
    last_updated_utc: d.lastUpdatedUtc || null,
  };
}

export function mapBackendDeliverableToRaw(r: BackendDeliverableRecord): RawDeliverableInput {
  return {
    id: r.id,
    kolCanonicalName: r.kol_canonical_name,
    username: r.username,
    platform: resolvePlatform(r.platform, r.link_post),
    deliverableType: r.deliverable_type,
    followers: r.followers,
    tier: r.tier,
    persona: r.persona,
    phase: r.phase,
    postDate: r.post_date,
    linkPost: r.link_post,
    rateIdr: r.rate_idr,
    actualViews: r.actual_views,
    boostedViews: r.boosted_views,
    likes: r.likes,
    comments: r.comments,
    shares: r.shares,
    saves: r.saves,
    metricsStatus: r.metrics_status,
    metricSource: r.metric_source,
    remarks: r.remarks,
    lastUpdatedUtc: r.last_updated_utc,
  };
}

export async function backendListCampaigns(
  session: BackendAuthSession
): Promise<BackendCampaignFolder[]> {
  const res = await fetch(`${session.baseUrl}/api/campaigns`, {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal mengambil daftar folder campaign.");
  return (await res.json()) as BackendCampaignFolder[];
}

export async function backendCreateCampaign(
  session: BackendAuthSession,
  payload: {
    name: string;
    brand_name?: string;
    sub_category?: string;
    grid_month?: string;
    budget_idr?: number;
    target_kol_count?: number;
    target_deliverables_count?: number;
    target_views_kpi?: number;
    target_engagement_kpi?: number;
  }
): Promise<BackendCampaignFolder> {
  const res = await fetch(`${session.baseUrl}/api/campaigns`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal membuat folder campaign di server.");
  return (await res.json()) as BackendCampaignFolder;
}

export async function backendUpdateCampaign(
  session: BackendAuthSession,
  campaignId: string,
  payload: Partial<{
    name: string;
    brand_name: string;
    sub_category: string;
    grid_month: string;
    budget_idr: number;
    target_kol_count: number;
    target_deliverables_count: number;
    target_views_kpi: number;
    target_engagement_kpi: number;
  }>
): Promise<BackendCampaignFolder> {
  const res = await fetch(`${session.baseUrl}/api/campaigns/${campaignId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal memperbarui folder campaign di server.");
  return (await res.json()) as BackendCampaignFolder;
}

export async function backendDeleteCampaign(
  session: BackendAuthSession,
  campaignId: string
): Promise<void> {
  const res = await fetch(`${session.baseUrl}/api/campaigns/${campaignId}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok && res.status !== 404) {
    throw new Error("Gagal menghapus folder campaign di server.");
  }
}

export async function backendListDeliverables(
  session: BackendAuthSession,
  campaignId: string
): Promise<RawDeliverableInput[]> {
  const res = await fetch(`${session.baseUrl}/api/campaigns/${campaignId}/deliverables`, {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal mengambil isi konten folder campaign.");
  const rows = (await res.json()) as BackendDeliverableRecord[];
  return rows.map(mapBackendDeliverableToRaw);
}

export async function backendReplaceDeliverables(
  session: BackendAuthSession,
  campaignId: string,
  items: RawDeliverableInput[]
): Promise<void> {
  const res = await fetch(`${session.baseUrl}/api/campaigns/${campaignId}/deliverables/replace`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify(items.map(toBackendDeliverablePayload)),
  });
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal menyinkronkan data konten ke server.");
}

export async function backendPatchDeliverable(
  session: BackendAuthSession,
  campaignId: string,
  deliverableId: string,
  patch: Partial<{
    followers: number | null;
    actual_views: number | null;
    likes: number | null;
    comments: number | null;
    shares: number | null;
    saves: number | null;
    metrics_status: string;
    metric_source: string;
    remarks: string;
  }>
): Promise<void> {
  const res = await fetch(
    `${session.baseUrl}/api/campaigns/${campaignId}/deliverables/${deliverableId}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.token}`,
      },
      body: JSON.stringify(patch),
    }
  );
  if (res.status === 401) throw new BackendUnauthorizedError();
  if (!res.ok) throw new Error("Gagal menyimpan perubahan metrik ke server.");
}

async function ensureBackendCampaignId(
  session: BackendAuthSession,
  campaignName: string
): Promise<string> {
  const listRes = await fetch(`${session.baseUrl}/api/campaigns`, {
    method: "GET",
    headers: { Authorization: `Bearer ${session.token}` },
  });
  if (listRes.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (listRes.ok) {
    const existingList = (await listRes.json()) as Array<{ id: string; name: string }>;
    const found = existingList.find(
      (c) => c.name.trim().toLowerCase() === campaignName.trim().toLowerCase()
    );
    if (found) return found.id;
  }

  const createRes = await fetch(`${session.baseUrl}/api/campaigns`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({ name: campaignName, brand_name: campaignName }),
  });
  if (createRes.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (!createRes.ok) {
    const err = (await createRes.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal membuat folder campaign di backend.");
  }
  const campaign = (await createRes.json()) as { id: string };
  return campaign.id;
}

function mapScrapePayload(payload: {
  duplicates_skipped: number;
  budget_status?: ScraperBudgetStatus;
  results: BackendScrapeItem[];
}): {
  items: RawDeliverableInput[];
  duplicatesSkipped: number;
  budgetStatus?: ScraperBudgetStatus;
} {
  const items: RawDeliverableInput[] = payload.results.map((r) => ({
    kolCanonicalName: r.kol_canonical_name,
    username: r.username,
    platform: resolvePlatform(r.platform, r.link_post),
    deliverableType: r.deliverable_type,
    followers: r.followers,
    actualViews: r.actual_views,
    likes: r.likes,
    comments: r.comments,
    shares: r.shares,
    saves: r.saves,
    postDate: r.post_date,
    linkPost: r.link_post,
    metricsStatus: r.metrics_status,
    metricSource: r.metric_source,
    remarks: r.remarks,
    lastUpdatedUtc: r.last_updated_utc,
  }));

  return {
    items,
    duplicatesSkipped: payload.duplicates_skipped,
    budgetStatus: payload.budget_status,
  };
}

export async function backendScrapeUrls(
  session: BackendAuthSession,
  campaignName: string,
  urls: string[],
  options?: { apifyToken?: string; igAccessToken?: string; forceRefresh?: boolean }
): Promise<{
  items: RawDeliverableInput[];
  duplicatesSkipped: number;
  budgetStatus?: ScraperBudgetStatus;
}> {
  const campaignId = await ensureBackendCampaignId(session, campaignName);
  const scrapeRes = await fetch(`${session.baseUrl}/api/campaigns/${campaignId}/scrape`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({
      urls,
      apify_token: options?.apifyToken?.trim() || null,
      ig_access_token: options?.igAccessToken?.trim() || null,
      save_to_campaign: true,
      force_refresh: options?.forceRefresh === true,
    }),
  });

  if (scrapeRes.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (!scrapeRes.ok) {
    const err = (await scrapeRes.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal menjalankan batch scraping.");
  }

  const payload = (await scrapeRes.json()) as {
    duplicates_skipped: number;
    budget_status?: ScraperBudgetStatus;
    results: BackendScrapeItem[];
  };
  return mapScrapePayload(payload);
}

export async function backendAutoDiscoverScrape(
  session: BackendAuthSession,
  campaignName: string,
  options: {
    mode: "auto" | "keyword" | "usernames" | "folder_sync";
    queries?: string[];
    platforms?: Array<"tiktok" | "instagram">;
    maxItems?: number;
    apifyToken?: string;
    forceRefresh?: boolean;
  }
): Promise<{
  items: RawDeliverableInput[];
  duplicatesSkipped: number;
  budgetStatus?: ScraperBudgetStatus;
}> {
  const campaignId = await ensureBackendCampaignId(session, campaignName);
  const scrapeRes = await fetch(`${session.baseUrl}/api/campaigns/${campaignId}/auto-scrape`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.token}`,
    },
    body: JSON.stringify({
      mode: options.mode,
      queries: options.queries ?? [],
      platforms: options.platforms ?? ["tiktok", "instagram"],
      max_items: options.maxItems ?? 5,
      apify_token: options.apifyToken?.trim() || null,
      save_to_campaign: true,
      force_refresh: options.forceRefresh === true,
    }),
  });

  if (scrapeRes.status === 401) {
    throw new BackendUnauthorizedError();
  }
  if (!scrapeRes.ok) {
    const err = (await scrapeRes.json().catch(() => ({}))) as { detail?: string };
    throw new Error(err.detail ?? "Gagal menjalankan Auto-Cari & Scrap.");
  }

  const payload = (await scrapeRes.json()) as {
    duplicates_skipped: number;
    budget_status?: ScraperBudgetStatus;
    results: BackendScrapeItem[];
  };
  return mapScrapePayload(payload);
}
