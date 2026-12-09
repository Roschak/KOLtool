import { RotateCcw, Search } from "lucide-react";
import type { FilterState, KolTier, SocialPlatform } from "../core/types";

interface FilterBarProps {
  filters: FilterState;
  onChange: (next: FilterState) => void;
  onReset: () => void;
  personas: string[];
  phases: string[];
  totalShowing: number;
  totalAll: number;
}

const PLATFORMS: Array<"ALL" | SocialPlatform> = ["ALL", "TikTok", "Instagram", "YouTube"];
const TIER_OPTIONS: Array<{ value: "ALL" | KolTier; label: string }> = [
  { value: "ALL", label: "Semua Tier" },
  { value: "NANO", label: "NANO (<10K)" },
  { value: "MICRO", label: "MICRO (10K–50K)" },
  { value: "MID", label: "MID (50K–100K)" },
  { value: "MACRO", label: "MACRO / Big (100K–1M)" },
  { value: "MEGA", label: "MEGA / Big (1M+)" },
];

export function FilterBar({
  filters,
  onChange,
  onReset,
  personas,
  phases,
  totalShowing,
  totalAll,
}: FilterBarProps) {
  const hasActiveFilter =
    filters.search !== "" ||
    filters.platform !== "ALL" ||
    filters.tier !== "ALL" ||
    filters.persona !== "ALL" ||
    filters.phase !== "ALL";

  return (
    <section
      aria-label="Filter Data Kampanye"
      className="no-print rounded-xl border border-slate-200 bg-white p-3"
    >
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filters.search}
            onChange={(e) => onChange({ ...filters, search: e.target.value })}
            placeholder="Cari nama KOL, @username, persona, trend, atau PIC..."
            aria-label="Cari KOL atau konten"
            className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <select
            aria-label="Filter Platform"
            value={filters.platform}
            onChange={(e) =>
              onChange({ ...filters, platform: e.target.value as FilterState["platform"] })
            }
            className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            {PLATFORMS.map((p) => (
              <option key={p} value={p}>
                {p === "ALL" ? "Semua Platform" : p}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Tier"
            value={filters.tier}
            onChange={(e) =>
              onChange({ ...filters, tier: e.target.value as FilterState["tier"] })
            }
            className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            {TIER_OPTIONS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Persona"
            value={filters.persona}
            onChange={(e) => onChange({ ...filters, persona: e.target.value })}
            className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            <option value="ALL">Semua Persona</option>
            {personas.map((persona) => (
              <option key={persona} value={persona}>
                {persona}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter Phase"
            value={filters.phase}
            onChange={(e) => onChange({ ...filters, phase: e.target.value })}
            className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-slate-900 focus:outline-none"
          >
            <option value="ALL">Semua Phase</option>
            {phases.map((phase) => (
              <option key={phase} value={phase}>
                {phase}
              </option>
            ))}
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
        <span>
          Menampilkan <strong className="text-slate-800 tabular-nums">{totalShowing}</strong> dari{" "}
          <strong className="text-slate-800 tabular-nums">{totalAll}</strong> deliverable konten
        </span>
      </div>
    </section>
  );
}
