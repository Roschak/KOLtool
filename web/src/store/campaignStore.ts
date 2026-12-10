import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computeDailyTrend,
  computeDeliverableRow,
  computePersonaBreakdown,
  computePlatformBreakdown,
  computeTierBreakdown,
  deduplicateDeliverables,
  filterDeliverables,
  generateCampaignInsights,
} from "../core/kpiEngine";
import type {
  CampaignConfig,
  CampaignDataset,
  FilterState,
  RawDeliverableInput,
} from "../core/types";
import {
  createEmptyCampaignDataset,
  createSampleCampaignDataset,
} from "../data/sampleCampaign";
import {
  backendCreateCampaign,
  backendDeleteCampaign,
  backendListCampaigns,
  backendListDeliverables,
  backendPatchDeliverable,
  backendReplaceDeliverables,
  backendUpdateCampaign,
  type BackendAuthSession,
  type BackendCampaignFolder,
} from "../platform/backendClient";

const DB_NAME = "kol_pulse_db";
const STORE_NAME = "datasets";
const RETENTION_DAYS = 90; // 3 months automatic retention
const REALTIME_SYNC_INTERVAL_MS = 4000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isBackendUuid(id: string): boolean {
  return UUID_RE.test(id);
}

function makeStorageKeys(accountScope?: string): { idbKey: string; lsKey: string } {
  const cleanScope = (accountScope || "default")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9@._-]+/g, "_");
  return {
    idbKey: `workspace_folders_v3_${cleanScope}`,
    lsKey: `kol_pulse_workspace_v3_${cleanScope}`,
  };
}

export interface CampaignFolder {
  id: string;
  name: string;
  createdAt: string;
  expiresAt: string;
  updatedAt?: string;
  serverDeliverablesCount?: number;
  dataset: CampaignDataset;
}

interface WorkspaceState {
  folders: CampaignFolder[];
  activeFolderId: string;
}

function makeExpiryIso(fromDate = new Date()): string {
  const dt = new Date(fromDate.getTime() + RETENTION_DAYS * 24 * 60 * 60 * 1000);
  return dt.toISOString();
}

export function createFolderRecord(
  name: string,
  dataset?: CampaignDataset
): CampaignFolder {
  const now = new Date();
  return {
    id: `folder-${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim() || "Campaign Baru",
    createdAt: now.toISOString(),
    expiresAt: makeExpiryIso(now),
    dataset: dataset ?? createEmptyCampaignDataset(),
  };
}

export function purgeExpiredFolders(
  folders: CampaignFolder[],
  nowMs = Date.now()
): { active: CampaignFolder[]; purgedCount: number } {
  const active = folders.filter((f) => {
    const exp = Date.parse(f.expiresAt);
    return Number.isNaN(exp) || exp > nowMs;
  });
  return { active, purgedCount: folders.length - active.length };
}

function createDefaultWorkspace(): WorkspaceState {
  const initial = createFolderRecord("Campaign 1", createEmptyCampaignDataset());
  return {
    folders: [initial],
    activeFolderId: initial.id,
  };
}

function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Failed to open IndexedDB"));
  });
}

async function persistWorkspace(ws: WorkspaceState, accountScope?: string): Promise<void> {
  const { idbKey, lsKey } = makeStorageKeys(accountScope);
  try {
    const db = await openIndexedDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(ws, idbKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    });
    db.close();
  } catch {
    try {
      localStorage.setItem(lsKey, JSON.stringify(ws));
    } catch {
      // Ignore quota errors on restricted browsing modes
    }
  }
}

async function loadPersistedWorkspace(accountScope?: string): Promise<WorkspaceState | null> {
  const { idbKey, lsKey } = makeStorageKeys(accountScope);
  try {
    const db = await openIndexedDb();
    const result = await new Promise<WorkspaceState | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(idbKey);
      req.onsuccess = () => resolve((req.result as WorkspaceState | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
    });
    db.close();

    if (result && Array.isArray(result.folders) && result.folders.length > 0) {
      return result;
    }
  } catch {
    // Fallback to localStorage
  }

  try {
    const raw = localStorage.getItem(lsKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WorkspaceState;
    if (parsed && Array.isArray(parsed.folders) && parsed.folders.length > 0) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

export const DEFAULT_FILTERS: FilterState = {
  search: "",
  platform: "ALL",
  tier: "ALL",
  persona: "ALL",
  phase: "ALL",
};

function mapServerFolderToCampaignFolder(
  srv: BackendCampaignFolder,
  existing?: CampaignFolder
): CampaignFolder {
  const baseDataset = existing?.dataset ?? createEmptyCampaignDataset();
  return {
    id: srv.id,
    name: srv.name,
    createdAt: srv.created_at,
    expiresAt: srv.expires_at,
    updatedAt: srv.updated_at,
    serverDeliverablesCount: srv.deliverables_count ?? baseDataset.deliverables.length,
    dataset: {
      ...baseDataset,
      config: {
        ...baseDataset.config,
        brandName: srv.brand_name || srv.name,
        subCategory: srv.sub_category ?? baseDataset.config.subCategory,
        gridMonth: srv.grid_month ?? baseDataset.config.gridMonth,
        budgetIdr: Number(srv.budget_idr ?? baseDataset.config.budgetIdr),
        targetKolCount: Number(srv.target_kol_count ?? baseDataset.config.targetKolCount),
        targetDeliverablesCount: Number(
          srv.target_deliverables_count ?? baseDataset.config.targetDeliverablesCount
        ),
        targetViewsKpi: Number(srv.target_views_kpi ?? baseDataset.config.targetViewsKpi),
        targetEngagementKpi: Number(
          srv.target_engagement_kpi ?? baseDataset.config.targetEngagementKpi
        ),
        updatedAt: srv.updated_at,
      },
    },
  };
}

export function useCampaignStore(
  accountScope?: string,
  backendSession?: BackendAuthSession | null,
  syncIntervalMs = REALTIME_SYNC_INTERVAL_MS
) {
  const [workspace, setWorkspace] = useState<WorkspaceState>(() =>
    createDefaultWorkspace()
  );
  const [isHydrated, setIsHydrated] = useState(false);
  const [purgedFoldersCount, setPurgedFoldersCount] = useState(0);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const workspaceRef = useRef<WorkspaceState>(workspace);
  workspaceRef.current = workspace;
  const pendingWritesRef = useRef(0);
  const syncingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setIsHydrated(false);
    loadPersistedWorkspace(accountScope).then((stored) => {
      if (cancelled) return;
      if (stored) {
        const { active, purgedCount } = purgeExpiredFolders(stored.folders);
        setPurgedFoldersCount(purgedCount);
        if (active.length > 0) {
          const activeId = active.some((f) => f.id === stored.activeFolderId)
            ? stored.activeFolderId
            : active[0]!.id;
          const next = { folders: active, activeFolderId: activeId };
          setWorkspace(next);
          if (purgedCount > 0) void persistWorkspace(next, accountScope);
        } else {
          const fresh = createDefaultWorkspace();
          setWorkspace(fresh);
          void persistWorkspace(fresh, accountScope);
        }
      } else {
        setWorkspace(createDefaultWorkspace());
      }
      setIsHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [accountScope]);

  const activeFolder = useMemo(
    () =>
      workspace.folders.find((f) => f.id === workspace.activeFolderId) ??
      workspace.folders[0]!,
    [workspace]
  );

  const dataset = activeFolder.dataset;

  const commitWorkspace = useCallback(
    (updater: (prev: WorkspaceState) => WorkspaceState) => {
      setWorkspace((prev) => {
        const next = updater(prev);
        void persistWorkspace(next, accountScope);
        return next;
      });
    },
    [accountScope]
  );

  const loadFolderDeliverables = useCallback(
    async (folderId: string) => {
      if (!backendSession?.token || !isBackendUuid(folderId)) return;
      try {
        const rawRows = await backendListDeliverables(backendSession, folderId);
        const computedRows = rawRows.map((raw, idx) => computeDeliverableRow(raw, idx));
        commitWorkspace((prev) => ({
          ...prev,
          folders: prev.folders.map((f) =>
            f.id === folderId
              ? {
                  ...f,
                  serverDeliverablesCount: computedRows.length,
                  dataset: {
                    ...f.dataset,
                    deliverables: computedRows,
                    sourceFileName:
                      computedRows.length > 0 && f.dataset.sourceFileName.startsWith("Belum")
                        ? "Supabase Cloud Sync"
                        : f.dataset.sourceFileName,
                  },
                }
              : f
          ),
        }));
      } catch {
        // Keep cached local copy on transient network blip
      }
    },
    [backendSession, commitWorkspace]
  );

  const syncFromBackend = useCallback(
    async (forceLoadActive = false) => {
      if (!backendSession?.token) return;
      if (syncingRef.current || pendingWritesRef.current > 0) return;
      syncingRef.current = true;
      try {
        let serverFolders = await backendListCampaigns(backendSession);
        if (serverFolders.length === 0) {
          const firstLocal = workspaceRef.current.folders[0];
          const created = await backendCreateCampaign(backendSession, {
            name: firstLocal?.name || "Campaign 1",
            brand_name: firstLocal?.dataset.config.brandName || "KOL Campaign",
          });
          if (firstLocal && firstLocal.dataset.deliverables.length > 0) {
            await backendReplaceDeliverables(
              backendSession,
              created.id,
              firstLocal.dataset.deliverables
            );
          }
          serverFolders = await backendListCampaigns(backendSession);
        }
        if (serverFolders.length === 0 || pendingWritesRef.current > 0) return;

        const prevWs = workspaceRef.current;
        const prevById = new Map(prevWs.folders.map((f) => [f.id, f]));
        const prevByName = new Map(
          prevWs.folders.map((f) => [f.name.trim().toLowerCase(), f])
        );

        const nextFolders = serverFolders.map((srv) => {
          const matchedPrev =
            prevById.get(srv.id) ?? prevByName.get(srv.name.trim().toLowerCase());
          return mapServerFolderToCampaignFolder(srv, matchedPrev);
        });

        const prevActive = prevWs.folders.find((f) => f.id === prevWs.activeFolderId);
        const targetActiveId = nextFolders.some((f) => f.id === prevWs.activeFolderId)
          ? prevWs.activeFolderId
          : (prevActive &&
              nextFolders.find(
                (f) => f.name.trim().toLowerCase() === prevActive.name.trim().toLowerCase()
              )?.id) ??
            nextFolders[0]!.id;

        const activeSrv = serverFolders.find((s) => s.id === targetActiveId);
        const activePrev = prevById.get(targetActiveId);
        const activeChangedOnServer = Boolean(
          activeSrv &&
            (!activePrev ||
              activePrev.updatedAt !== activeSrv.updated_at ||
              activePrev.serverDeliverablesCount !==
                (activeSrv.deliverables_count ?? activePrev.serverDeliverablesCount))
        );

        commitWorkspace(() => ({
          folders: nextFolders,
          activeFolderId: targetActiveId,
        }));

        if (forceLoadActive || activeChangedOnServer) {
          await loadFolderDeliverables(targetActiveId);
        }
      } catch {
        // Ignore transient offline errors; background polling will retry
      } finally {
        syncingRef.current = false;
      }
    },
    [backendSession, commitWorkspace, loadFolderDeliverables]
  );

  useEffect(() => {
    if (!backendSession?.token || !isHydrated) return;
    void syncFromBackend(true);

    const timer =
      syncIntervalMs > 0
        ? window.setInterval(() => {
            if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
            void syncFromBackend(false);
          }, syncIntervalMs)
        : null;

    const handleWake = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void syncFromBackend(false);
      }
    };
    window.addEventListener("focus", handleWake);
    document.addEventListener("visibilitychange", handleWake);

    return () => {
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener("focus", handleWake);
      document.removeEventListener("visibilitychange", handleWake);
    };
  }, [backendSession?.token, isHydrated, syncFromBackend, syncIntervalMs]);

  const createFolder = useCallback(
    (name: string) => {
      const folder = createFolderRecord(name, createEmptyCampaignDataset());
      folder.dataset.config.brandName = folder.name;
      const tempId = folder.id;
      commitWorkspace((prev) => ({
        folders: [...prev.folders, folder],
        activeFolderId: tempId,
      }));
      setFilters(DEFAULT_FILTERS);

      if (backendSession?.token) {
        pendingWritesRef.current += 1;
        void backendCreateCampaign(backendSession, {
          name: folder.name,
          brand_name: folder.dataset.config.brandName,
        })
          .then((created) => {
            commitWorkspace((prev) => ({
              folders: prev.folders.map((f) =>
                f.id === tempId ? mapServerFolderToCampaignFolder(created, f) : f
              ),
              activeFolderId: prev.activeFolderId === tempId ? created.id : prev.activeFolderId,
            }));
          })
          .catch(() => {})
          .finally(() => {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          });
      }
      return folder;
    },
    [backendSession, commitWorkspace]
  );

  const selectFolder = useCallback(
    (folderId: string) => {
      commitWorkspace((prev) => {
        if (!prev.folders.some((f) => f.id === folderId)) return prev;
        return { ...prev, activeFolderId: folderId };
      });
      setFilters(DEFAULT_FILTERS);
      void loadFolderDeliverables(folderId);
    },
    [commitWorkspace, loadFolderDeliverables]
  );

  const renameFolder = useCallback(
    (folderId: string, newName: string) => {
      const clean = newName.trim();
      if (!clean) return;
      commitWorkspace((prev) => ({
        ...prev,
        folders: prev.folders.map((f) => (f.id === folderId ? { ...f, name: clean } : f)),
      }));
      if (backendSession?.token && isBackendUuid(folderId)) {
        pendingWritesRef.current += 1;
        void backendUpdateCampaign(backendSession, folderId, { name: clean })
          .catch(() => {})
          .finally(() => {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          });
      }
    },
    [backendSession, commitWorkspace]
  );

  const deleteFolder = useCallback(
    (folderId: string) => {
      commitWorkspace((prev) => {
        const remaining = prev.folders.filter((f) => f.id !== folderId);
        if (remaining.length === 0) {
          return createDefaultWorkspace();
        }
        const activeId =
          prev.activeFolderId === folderId ? remaining[0]!.id : prev.activeFolderId;
        return { folders: remaining, activeFolderId: activeId };
      });
      setFilters(DEFAULT_FILTERS);

      if (backendSession?.token && isBackendUuid(folderId)) {
        pendingWritesRef.current += 1;
        void backendDeleteCampaign(backendSession, folderId)
          .catch(() => {})
          .finally(() => {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          });
      }
    },
    [backendSession, commitWorkspace]
  );

  const setDataset = useCallback(
    (nextDataset: CampaignDataset) => {
      const targetId = workspaceRef.current.activeFolderId;
      const curFolder = workspaceRef.current.folders.find((f) => f.id === targetId);
      const nextName =
        curFolder &&
        curFolder.name.startsWith("Campaign ") &&
        nextDataset.config.brandName !== "KOL Campaign"
          ? nextDataset.config.brandName
          : (curFolder?.name ?? nextDataset.config.brandName);

      commitWorkspace((prev) => ({
        ...prev,
        folders: prev.folders.map((f) =>
          f.id === prev.activeFolderId
            ? {
                ...f,
                name: nextName,
                serverDeliverablesCount: nextDataset.deliverables.length,
                dataset: nextDataset,
              }
            : f
        ),
      }));
      setFilters(DEFAULT_FILTERS);

      if (backendSession?.token && isBackendUuid(targetId)) {
        pendingWritesRef.current += 1;
        void Promise.all([
          backendUpdateCampaign(backendSession, targetId, {
            name: nextName,
            brand_name: nextDataset.config.brandName,
            sub_category: nextDataset.config.subCategory,
            grid_month: nextDataset.config.gridMonth,
            budget_idr: nextDataset.config.budgetIdr,
            target_kol_count: nextDataset.config.targetKolCount,
            target_deliverables_count: nextDataset.config.targetDeliverablesCount,
            target_views_kpi: nextDataset.config.targetViewsKpi,
            target_engagement_kpi: nextDataset.config.targetEngagementKpi,
          }),
          backendReplaceDeliverables(backendSession, targetId, nextDataset.deliverables),
        ])
          .then(() => loadFolderDeliverables(targetId))
          .catch(() => {})
          .finally(() => {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          });
      }
    },
    [backendSession, commitWorkspace, loadFolderDeliverables]
  );

  const updateConfig = useCallback(
    (patch: Partial<CampaignConfig>) => {
      const targetId = workspaceRef.current.activeFolderId;
      commitWorkspace((prev) => ({
        ...prev,
        folders: prev.folders.map((f) =>
          f.id === prev.activeFolderId
            ? {
                ...f,
                dataset: {
                  ...f.dataset,
                  config: {
                    ...f.dataset.config,
                    ...patch,
                    updatedAt: new Date().toISOString(),
                  },
                },
              }
            : f
        ),
      }));

      if (backendSession?.token && isBackendUuid(targetId)) {
        pendingWritesRef.current += 1;
        void backendUpdateCampaign(backendSession, targetId, {
          ...(patch.brandName !== undefined ? { brand_name: patch.brandName } : {}),
          ...(patch.subCategory !== undefined ? { sub_category: patch.subCategory } : {}),
          ...(patch.gridMonth !== undefined ? { grid_month: patch.gridMonth } : {}),
          ...(patch.budgetIdr !== undefined ? { budget_idr: patch.budgetIdr } : {}),
          ...(patch.targetKolCount !== undefined ? { target_kol_count: patch.targetKolCount } : {}),
          ...(patch.targetDeliverablesCount !== undefined
            ? { target_deliverables_count: patch.targetDeliverablesCount }
            : {}),
          ...(patch.targetViewsKpi !== undefined ? { target_views_kpi: patch.targetViewsKpi } : {}),
          ...(patch.targetEngagementKpi !== undefined
            ? { target_engagement_kpi: patch.targetEngagementKpi }
            : {}),
        })
          .catch(() => {})
          .finally(() => {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          });
      }
    },
    [backendSession, commitWorkspace]
  );

  const updateDeliverable = useCallback(
    (id: string, patch: Partial<RawDeliverableInput>) => {
      const targetId = workspaceRef.current.activeFolderId;
      commitWorkspace((prev) => ({
        ...prev,
        folders: prev.folders.map((f) => {
          if (f.id !== prev.activeFolderId) return f;
          const updatedRows = f.dataset.deliverables.map((row, idx) => {
            if (row.id !== id) return row;
            const mergedRaw: RawDeliverableInput = {
              id: row.id,
              rowSeq: row.rowSeq,
              kolCanonicalName: patch.kolCanonicalName ?? row.kolCanonicalName,
              username: patch.username ?? row.username,
              platform: patch.platform ?? row.platform,
              deliverableType: patch.deliverableType ?? row.deliverableType,
              followers: patch.followers !== undefined ? patch.followers : row.followers,
              tier: patch.tier ?? row.tier,
              persona: patch.persona ?? row.persona,
              tribes: row.tribes,
              phase: row.phase,
              postDate: row.postDate,
              linkPost: patch.linkPost ?? row.linkPost,
              rateIdr: patch.rateIdr ?? row.rateIdr,
              traackrViews: row.traackrViews,
              avgViews: row.avgViews,
              actualViews: patch.actualViews !== undefined ? patch.actualViews : row.actualViews,
              boostedViews: row.boostedViews,
              clicks: row.clicks,
              impressions: row.impressions,
              reach: row.reach,
              likes: patch.likes !== undefined ? patch.likes : row.likes,
              comments: patch.comments !== undefined ? patch.comments : row.comments,
              shares: patch.shares !== undefined ? patch.shares : row.shares,
              saves: patch.saves !== undefined ? patch.saves : row.saves,
              metricsStatus: patch.metricsStatus ?? row.metricsStatus,
              metricSource: patch.metricSource ?? row.metricSource,
              remarks: patch.remarks ?? row.remarks,
              lastUpdatedUtc: new Date().toISOString(),
              kpiViewsTarget: row.kpiViewsTarget,
            };
            return computeDeliverableRow(mergedRaw, idx);
          });
          return {
            ...f,
            dataset: { ...f.dataset, deliverables: updatedRows },
          };
        }),
      }));

      if (backendSession?.token && isBackendUuid(targetId) && isBackendUuid(id)) {
        pendingWritesRef.current += 1;
        void backendPatchDeliverable(backendSession, targetId, id, {
          ...(patch.followers !== undefined ? { followers: patch.followers } : {}),
          ...(patch.actualViews !== undefined ? { actual_views: patch.actualViews } : {}),
          ...(patch.likes !== undefined ? { likes: patch.likes } : {}),
          ...(patch.comments !== undefined ? { comments: patch.comments } : {}),
          ...(patch.shares !== undefined ? { shares: patch.shares } : {}),
          ...(patch.saves !== undefined ? { saves: patch.saves } : {}),
          ...(patch.metricsStatus !== undefined ? { metrics_status: patch.metricsStatus } : {}),
          ...(patch.metricSource !== undefined ? { metric_source: patch.metricSource } : {}),
          ...(patch.remarks !== undefined ? { remarks: patch.remarks } : {}),
        })
          .catch(() => {})
          .finally(() => {
            pendingWritesRef.current = Math.max(0, pendingWritesRef.current - 1);
          });
      }
    },
    [backendSession, commitWorkspace]
  );

  const appendScrapedDeliverables = useCallback(
    (rawItems: RawDeliverableInput[], sourceLabel = "Python Scraper") => {
      const existing = activeFolder.dataset.deliverables;
      const incoming = rawItems.map((item, idx) =>
        computeDeliverableRow(item, existing.length + idx)
      );
      const merged = deduplicateDeliverables([...existing, ...incoming]);
      const addedCount = merged.rows.length - existing.length;
      const updatedCount = rawItems.length - addedCount;
      const dedupSkipped = Math.max(0, merged.duplicatesRemoved - updatedCount);

      commitWorkspace((prev) => ({
        ...prev,
        folders: prev.folders.map((f) => {
          if (f.id !== prev.activeFolderId) return f;
          const cur = f.dataset.deliverables;
          const nextIncoming = rawItems.map((item, idx) =>
            computeDeliverableRow(item, cur.length + idx)
          );
          const nextMerged = deduplicateDeliverables([...cur, ...nextIncoming]);
          return {
            ...f,
            serverDeliverablesCount: nextMerged.rows.length,
            dataset: {
              ...f.dataset,
              deliverables: nextMerged.rows,
              sourceFileName: cur.length === 0 ? sourceLabel : f.dataset.sourceFileName,
              importedAt: new Date().toISOString(),
            },
          };
        }),
      }));

      if (backendSession?.token) {
        void syncFromBackend(true);
      }

      return { addedCount, dedupSkipped };
    },
    [activeFolder.dataset.deliverables, backendSession?.token, commitWorkspace, syncFromBackend]
  );

  const resetToSample = useCallback(() => {
    setDataset(createSampleCampaignDataset());
  }, [setDataset]);

  const clearDataset = useCallback(() => {
    setDataset(createEmptyCampaignDataset());
  }, [setDataset]);

  const availablePersonas = useMemo(() => {
    const set = new Set<string>();
    for (const d of dataset.deliverables) {
      if (d.persona) set.add(d.persona);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [dataset.deliverables]);

  const availablePhases = useMemo(() => {
    const set = new Set<string>();
    for (const d of dataset.deliverables) {
      if (d.phase) set.add(d.phase);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [dataset.deliverables]);

  const filteredDeliverables = useMemo(
    () => filterDeliverables(dataset.deliverables, filters),
    [dataset.deliverables, filters]
  );

  const kolSummaries = useMemo(
    () => aggregateKolSummaries(filteredDeliverables),
    [filteredDeliverables]
  );

  const overview = useMemo(
    () => computeCampaignOverview(filteredDeliverables, kolSummaries, dataset.config),
    [filteredDeliverables, kolSummaries, dataset.config]
  );

  const tierBreakdown = useMemo(
    () => computeTierBreakdown(filteredDeliverables),
    [filteredDeliverables]
  );

  const platformBreakdown = useMemo(
    () => computePlatformBreakdown(filteredDeliverables),
    [filteredDeliverables]
  );

  const personaBreakdown = useMemo(
    () => computePersonaBreakdown(filteredDeliverables, dataset.personaTargets),
    [filteredDeliverables, dataset.personaTargets]
  );

  const dailyTrend = useMemo(
    () => computeDailyTrend(filteredDeliverables),
    [filteredDeliverables]
  );

  const insights = useMemo(
    () =>
      generateCampaignInsights(
        overview,
        kolSummaries,
        tierBreakdown,
        platformBreakdown,
        dataset.config
      ),
    [overview, kolSummaries, tierBreakdown, platformBreakdown, dataset.config]
  );

  return {
    folders: workspace.folders,
    activeFolder,
    purgedFoldersCount,
    dataset,
    isHydrated,
    filters,
    setFilters,
    resetFilters: useCallback(() => setFilters(DEFAULT_FILTERS), []),
    createFolder,
    selectFolder,
    renameFolder,
    deleteFolder,
    setDataset,
    updateConfig,
    updateDeliverable,
    appendScrapedDeliverables,
    resetToSample,
    clearDataset,
    availablePersonas,
    availablePhases,
    filteredDeliverables,
    kolSummaries,
    overview,
    tierBreakdown,
    platformBreakdown,
    personaBreakdown,
    dailyTrend,
    insights,
  };
}
