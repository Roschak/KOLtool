import { ArrowUpDown, ChevronRight, ExternalLink, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  formatCompactNumber,
  formatCurrencyIdr,
  formatNumber,
  formatPercent,
} from "../core/formatters";
import { safeExternalUrl } from "../core/kpiEngine";
import type { KolSummary, TierPerformanceRow } from "../core/types";

interface KolPerformancePageProps {
  kols: KolSummary[];
  tiers: TierPerformanceRow[];
}

type SortKey = "totalViews" | "totalEngagement" | "avgViewsPerContent" | "erPct" | "totalCostIdr";

export function KolPerformancePage({ kols, tiers }: KolPerformancePageProps) {
  const [sortBy, setSortBy] = useState<SortKey>("totalViews");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const [selectedKol, setSelectedKol] = useState<KolSummary | null>(null);
  const pageSize = 25;

  const sortedKols = useMemo(() => {
    const copy = [...kols];
    copy.sort((a, b) => {
      const av = a[sortBy] ?? -1;
      const bv = b[sortBy] ?? -1;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return copy;
  }, [kols, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedKols.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleKols = sortedKols.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir("desc");
    }
    setPage(1);
  };

  return (
    <div className="space-y-5">
      {/* Tier Comparison Matrix */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-semibold text-slate-900">
          Perbandingan Performa Kategori Tier KOL (Nano, Micro, Mid, Macro)
        </h2>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3 font-semibold">Tier</th>
                <th className="py-2 pr-3 font-semibold text-right">KOL</th>
                <th className="py-2 pr-3 font-semibold text-right">Konten</th>
                <th className="py-2 pr-3 font-semibold text-right">Total Views</th>
                <th className="py-2 pr-3 font-semibold text-right">Avg Views</th>
                <th className="py-2 pr-3 font-semibold text-right">Engagement</th>
                <th className="py-2 pr-3 font-semibold text-right">ER Views</th>
                <th className="py-2 pr-3 font-semibold text-right">CPV Aktual</th>
                <th className="py-2 font-semibold text-right">CPE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {tiers.map((t) => (
                <tr key={t.tier} className="hover:bg-slate-50/70">
                  <td className="py-2.5 pr-3 font-semibold text-slate-900">{t.tier}</td>
                  <td className="py-2.5 pr-3 text-right">{formatNumber(t.kolCount)}</td>
                  <td className="py-2.5 pr-3 text-right">{formatNumber(t.deliverablesCount)}</td>
                  <td className="py-2.5 pr-3 text-right font-semibold text-slate-900">
                    {formatNumber(t.totalViews)}
                  </td>
                  <td className="py-2.5 pr-3 text-right">{formatNumber(t.avgViewsPerContent)}</td>
                  <td className="py-2.5 pr-3 text-right">{formatNumber(t.totalEngagement)}</td>
                  <td className="py-2.5 pr-3 text-right">{formatPercent(t.avgErByViewsPct)}</td>
                  <td className="py-2.5 pr-3 text-right">{formatCurrencyIdr(t.cpvActualIdr)}</td>
                  <td className="py-2.5 text-right">{formatCurrencyIdr(t.cpeIdr)}</td>
                </tr>
              ))}
              {tiers.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-slate-400">
                    Tidak ada data tier yang cocok dengan filter saat ini.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* KOL Leaderboard */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Ranking & Breakdown Performa per KOL ({formatNumber(sortedKols.length)} KOL)
            </h2>
            <p className="text-xs text-slate-500">
              Klik KOL untuk melihat rincian postingan Utama & Mirroring
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["totalViews", "Views"],
                ["totalEngagement", "Engagement"],
                ["erPct", "ER%"],
                ["avgViewsPerContent", "Avg Views"],
              ] as Array<[SortKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleSort(key)}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  sortBy === key
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <ArrowUpDown className="h-3 w-3" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Mobile / iOS Card List */}
        <div className="divide-y divide-slate-100 lg:hidden">
          {visibleKols.map((kol, idx) => {
            const rank = (safePage - 1) * pageSize + idx + 1;
            return (
              <button
                key={kol.kolCanonicalName}
                type="button"
                onClick={() => setSelectedKol(kol)}
                className="flex w-full items-center justify-between gap-3 p-4 text-left hover:bg-slate-50 active:bg-slate-100"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-5 min-w-[24px] items-center justify-center rounded bg-slate-100 px-1 text-[11px] font-bold text-slate-700 tabular-nums">
                      #{rank}
                    </span>
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {kol.kolCanonicalName}
                    </p>
                    <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                      {kol.tier}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs text-slate-500">
                    {kol.platforms.join(" + ")} · {kol.persona} · {kol.deliverablesCount} konten
                  </p>
                  <div className="mt-2 flex gap-4 text-xs tabular-nums">
                    <span>
                      <strong className="text-slate-900">{formatCompactNumber(kol.totalViews)}</strong>{" "}
                      <span className="text-slate-400">views</span>
                    </span>
                    <span>
                      <strong className="text-slate-900">{formatNumber(kol.totalEngagement)}</strong>{" "}
                      <span className="text-slate-400">eng</span>
                    </span>
                    <span>
                      <strong className="text-slate-900">{formatPercent(kol.erPct)}</strong>{" "}
                      <span className="text-slate-400">ER</span>
                    </span>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
            );
          })}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                <th className="px-4 py-2.5 font-semibold">Rank</th>
                <th className="px-3 py-2.5 font-semibold">KOL</th>
                <th className="px-3 py-2.5 font-semibold">Tier</th>
                <th className="px-3 py-2.5 font-semibold">Persona</th>
                <th className="px-3 py-2.5 font-semibold text-right">Konten</th>
                <th className="px-3 py-2.5 font-semibold text-right">Total Views</th>
                <th className="px-3 py-2.5 font-semibold text-right">Avg Views</th>
                <th className="px-3 py-2.5 font-semibold text-right">Engagement</th>
                <th className="px-3 py-2.5 font-semibold text-right">Avg Eng</th>
                <th className="px-3 py-2.5 font-semibold text-right">ER Views</th>
                <th className="px-3 py-2.5 font-semibold text-right">Cost</th>
                <th className="px-4 py-2.5 font-semibold text-right">CPV</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {visibleKols.map((kol, idx) => {
                const rank = (safePage - 1) * pageSize + idx + 1;
                return (
                  <tr
                    key={kol.kolCanonicalName}
                    onClick={() => setSelectedKol(kol)}
                    className="cursor-pointer transition-colors hover:bg-slate-50"
                  >
                    <td className="px-4 py-3 font-bold text-slate-500">#{rank}</td>
                    <td className="px-3 py-3">
                      <p className="font-semibold text-slate-900">{kol.kolCanonicalName}</p>
                      <p className="text-[11px] text-slate-400">
                        @{kol.usernames.join(", @")} · {kol.platforms.join(" & ")}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                        {kol.tier}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-slate-600">{kol.persona}</td>
                    <td className="px-3 py-3 text-right">{kol.deliverablesCount}</td>
                    <td className="px-3 py-3 text-right font-semibold text-slate-900">
                      {formatNumber(kol.totalViews)}
                    </td>
                    <td className="px-3 py-3 text-right">{formatNumber(kol.avgViewsPerContent)}</td>
                    <td className="px-3 py-3 text-right">{formatNumber(kol.totalEngagement)}</td>
                    <td className="px-3 py-3 text-right">{formatNumber(kol.avgEngagementPerContent)}</td>
                    <td className="px-3 py-3 text-right">{formatPercent(kol.erPct)}</td>
                    <td className="px-3 py-3 text-right">{formatCurrencyIdr(kol.totalCostIdr)}</td>
                    <td className="px-4 py-3 text-right">{formatCurrencyIdr(kol.cpvActualIdr)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {sortedKols.length === 0 && (
          <p className="py-10 text-center text-sm text-slate-400">
            Tidak ada KOL yang sesuai dengan filter.
          </p>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
            <span>
              Halaman <strong>{safePage}</strong> dari <strong>{totalPages}</strong>
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="min-h-[36px] rounded-lg border border-slate-200 px-3 font-medium disabled:opacity-40"
              >
                Sebelumnya
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="min-h-[36px] rounded-lg border border-slate-200 px-3 font-medium disabled:opacity-40"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
      </section>

      {/* KOL Detail Drawer Modal */}
      {selectedKol && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-end bg-slate-900/40 backdrop-blur-[1px] sm:items-stretch"
          role="dialog"
          aria-modal="true"
          aria-label={`Detail performa ${selectedKol.kolCanonicalName}`}
          onClick={() => setSelectedKol(null)}
        >
          <div
            className="safe-pb max-h-[90vh] w-full overflow-y-auto rounded-t-2xl bg-white p-5 shadow-xl sm:max-h-full sm:max-w-lg sm:rounded-none"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {selectedKol.kolCanonicalName}
                </h3>
                <p className="text-xs text-slate-500">
                  {selectedKol.tier} · {selectedKol.persona}
                  {selectedKol.picName ? ` · PIC ${selectedKol.picName}` : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedKol(null)}
                aria-label="Tutup detail KOL"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-slate-500">Total Views</p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatNumber(selectedKol.totalViews)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-slate-500">Total Engagement</p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatNumber(selectedKol.totalEngagement)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-slate-500">Total Rate / Cost</p>
                <p className="mt-1 text-base font-bold text-slate-900 tabular-nums">
                  {formatCurrencyIdr(selectedKol.totalCostIdr)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-slate-500">CPV / CPE</p>
                <p className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                  {formatCurrencyIdr(selectedKol.cpvActualIdr)} / {formatCurrencyIdr(selectedKol.cpeIdr)}
                </p>
              </div>
            </div>

            <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-slate-500">
              Deliverables ({selectedKol.deliverablesCount})
            </h4>
            <div className="mt-2 space-y-2.5">
              {selectedKol.deliverables.map((d) => (
                <div key={d.id} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">
                      {d.platform} · @{d.username}
                    </span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                      {d.postDate ?? "No date"}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-4 gap-2 text-[11px] tabular-nums">
                    <div>
                      <p className="text-slate-400">Views</p>
                      <p className="font-semibold text-slate-900">{formatNumber(d.actualViews)}</p>
                    </div>
                    <div>
                      <p className="text-slate-400">Likes</p>
                      <p className="font-semibold text-slate-900">{formatNumber(d.likes)}</p>
                    </div>
                    <div>
                      <p className="text-slate-400">Comments</p>
                      <p className="font-semibold text-slate-900">{formatNumber(d.comments)}</p>
                    </div>
                    <div>
                      <p className="text-slate-400">Shares/Saves</p>
                      <p className="font-semibold text-slate-900">
                        {d.shares === null && d.saves === null
                          ? "Hidden"
                          : formatNumber((d.shares ?? 0) + (d.saves ?? 0))}
                      </p>
                    </div>
                  </div>
                  {safeExternalUrl(d.linkPost) && (
                    <a
                      href={safeExternalUrl(d.linkPost)!}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1 font-medium text-sky-700 hover:underline"
                    >
                      Lihat Konten <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
