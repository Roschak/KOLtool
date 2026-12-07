import { useCallback, useEffect, useMemo, useState } from "react";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computeDailyTrend,
  computePersonaBreakdown,
  computePlatformBreakdown,
  computeTierBreakdown,
  filterDeliverables,
  generateCampaignInsights,
} from "../core/kpiEngine";
import type { CampaignConfig, CampaignDataset, FilterState } from "../core/types";
import {
  createEmptyCampaignDataset,
  createSampleCampaignDataset,
} from "../data/sampleCampaign";

const DB_NAME = "kol_pulse_db";
const STORE_NAME = "datasets";
const ACTIVE_KEY = "active_campaign_v1";
const FALLBACK_LS_KEY = "kol_pulse_active_campaign_v1";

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

async function persistDataset(dataset: CampaignDataset): Promise<void> {
  try {
    const db = await openIndexedDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(dataset, ACTIVE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    });
    db.close();
  } catch {
    try {
      localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(dataset));
    } catch {
      // Ignore quota errors on private/restricted browsing modes
    }
  }
}

async function loadPersistedDataset(): Promise<CampaignDataset | null> {
  try {
    const db = await openIndexedDb();
    const result = await new Promise<CampaignDataset | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
      req.onsuccess = () => resolve((req.result as CampaignDataset | undefined) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB read failed"));
    });
    db.close();
    if (result && Array.isArray(result.deliverables)) {
      return result;
    }
  } catch {
    // Fallback to localStorage below
  }

  try {
    const raw = localStorage.getItem(FALLBACK_LS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CampaignDataset;
    if (parsed && Array.isArray(parsed.deliverables)) {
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

export function useCampaignStore() {
  const [dataset, setDatasetState] = useState<CampaignDataset>(() =>
    createEmptyCampaignDataset()
  );
  const [isHydrated, setIsHydrated] = useState(false);
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);

  useEffect(() => {
    let cancelled = false;
    loadPersistedDataset().then((stored) => {
      if (!cancelled) {
        if (stored) {
          setDatasetState(stored);
        }
        setIsHydrated(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const setDataset = useCallback((next: CampaignDataset) => {
    setDatasetState(next);
    setFilters(DEFAULT_FILTERS);
    void persistDataset(next);
  }, []);

  const updateConfig = useCallback((patch: Partial<CampaignConfig>) => {
    setDatasetState((prev) => {
      const next: CampaignDataset = {
        ...prev,
        config: {
          ...prev.config,
          ...patch,
          updatedAt: new Date().toISOString(),
        },
      };
      void persistDataset(next);
      return next;
    });
  }, []);

  const resetToSample = useCallback(() => {
    const sample = createSampleCampaignDataset();
    setDatasetState(sample);
    setFilters(DEFAULT_FILTERS);
    void persistDataset(sample);
  }, []);

  const clearDataset = useCallback(() => {
    const empty = createEmptyCampaignDataset();
    setDatasetState(empty);
    setFilters(DEFAULT_FILTERS);
    void persistDataset(empty);
  }, []);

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
    dataset,
    isHydrated,
    filters,
    setFilters,
    resetFilters: useCallback(() => setFilters(DEFAULT_FILTERS), []),
    setDataset,
    updateConfig,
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
