import { ArrowUpDown, Edit3, ExternalLink, TrendingDown, TrendingUp, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
  formatCompactNumber,
  formatCurrencyIdr,
  formatNumber,
  formatPercent,
} from "../core/formatters";
import { safeExternalUrl } from "../core/kpiEngine";
import type { ContentDeliverableRow, RawDeliverableInput } from "../core/types";

interface ContentPerformancePageProps {
  rows: ContentDeliverableRow[];
  bestContent: ContentDeliverableRow | null;
  lowestContent: ContentDeliverableRow | null;
  onUpdateDeliverable?: (id: string, patch: Partial<RawDeliverableInput>) => void;
}

type ContentSortKey = "actualViews" | "engagement" | "erByViewsPct" | "likes" | "cpvActualIdr";

export function ContentPerformancePage({
  rows,
  bestContent,
  lowestContent,
  onUpdateDeliverable,
}: ContentPerformancePageProps) {
  const [sortBy, setSortBy] = useState<ContentSortKey>("actualViews");
  const [sortDir, setSortDir] = useState<"desc" | "asc">("desc");
  const [page, setPage] = useState(1);
  const [editingRow, setEditingRow] = useState<ContentDeliverableRow | null>(null);
  const pageSize = 25;

  const sortedRows = useMemo(() => {
    const copy = [...rows];
    copy.sort((a, b) => {
      const av = a[sortBy] ?? -1;
      const bv = b[sortBy] ?? -1;
      return sortDir === "desc" ? bv - av : av - bv;
    });
    return copy;
  }, [rows, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleRows = sortedRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: ContentSortKey) => {
    if (sortBy === key) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(key);
      setSortDir("desc");
    }
    setPage(1);
  };

  return (
    <div className="space-y-4">
      {/* Best & Lowest Spotlight Strip */}
      <div className="grid gap-3 md:grid-cols-2">
        {bestContent && (
          <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/50 px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <TrendingUp className="h-3.5 w-3.5" />
                Best Performing Content
              </div>
              <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
                @{bestContent.username} ({bestContent.platform})
              </p>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-sm font-bold text-emerald-800">
                {formatNumber(bestContent.actualViews)} views
              </p>
              <p className="text-xs text-slate-500">
                {formatNumber(bestContent.engagement)} eng · {formatPercent(bestContent.erByViewsPct)} ER
              </p>
            </div>
          </div>
        )}

        {lowestContent && (
          <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/50 px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                <TrendingDown className="h-3.5 w-3.5" />
                Lowest Performing Content
              </div>
              <p className="mt-0.5 truncate text-sm font-bold text-slate-900">
                @{lowestContent.username} ({lowestContent.platform})
              </p>
            </div>
            <div className="text-right tabular-nums">
              <p className="text-sm font-bold text-amber-900">
                {formatNumber(lowestContent.actualViews)} views
              </p>
              <p className="text-xs text-slate-500">
                {formatNumber(lowestContent.engagement)} eng · {formatPercent(lowestContent.erByViewsPct)} ER
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Content Explorer Table / Cards */}
      <section className="rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Content Performance ({formatNumber(sortedRows.length)} Konten)
            </h2>
            <p className="text-xs text-slate-500">
              Metrik per deliverable: Views, Likes, Comments, Shares, Saves, ER, & CPV
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["actualViews", "Views"],
                ["engagement", "Engagement"],
                ["erByViewsPct", "ER%"],
                ["likes", "Likes"],
              ] as Array<[ContentSortKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleSort(key)}
                className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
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

        {/* Mobile Cards */}
        <div className="divide-y divide-slate-100 lg:hidden">
          {visibleRows.map((d) => (
            <article key={d.id} className="space-y-2 p-4 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">@{d.username}</p>
                  <p className="truncate text-slate-500">
                    {d.kolCanonicalName} · {d.platform} · {d.tier} · {d.postDate ?? "—"}
                  </p>
                </div>
                {safeExternalUrl(d.linkPost) && (
                  <a
                    href={safeExternalUrl(d.linkPost)!}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Buka konten ${d.username}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-sky-700 hover:bg-slate-50"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 tabular-nums">
                <div>
                  <p className="text-slate-400">Views</p>
                  <p className="font-bold text-slate-900">{formatCompactNumber(d.actualViews)}</p>
                </div>
                <div>
                  <p className="text-slate-400">Engagement</p>
                  <p className="font-bold text-slate-900">{formatNumber(d.engagement)}</p>
                </div>
                <div>
                  <p className="text-slate-400">ER Views</p>
                  <p className="font-bold text-slate-900">{formatPercent(d.erByViewsPct)}</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-3 text-[11px] text-slate-500 tabular-nums">
                <span>Likes: {d.likes === null ? "Hidden" : formatNumber(d.likes)}</span>
                <span>Comments: {d.comments === null ? "—" : formatNumber(d.comments)}</span>
                <span>Shares: {d.shares === null ? "Hidden" : formatNumber(d.shares)}</span>
                <span>Saves: {d.saves === null ? "Hidden" : formatNumber(d.saves)}</span>
              </div>
              {onUpdateDeliverable && (
                <button
                  type="button"
                  onClick={() => setEditingRow(d)}
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Edit3 className="h-3 w-3" />
                  Verifikasi / Edit Metrik
                </button>
              )}
            </article>
          ))}
        </div>

        {/* Desktop Table */}
        <div className="hidden overflow-x-auto lg:block">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/60 text-slate-500">
                <th className="px-4 py-2.5 font-semibold">Akun / KOL</th>
                <th className="px-3 py-2.5 font-semibold">Platform</th>
                <th className="px-3 py-2.5 font-semibold">Tier</th>
                <th className="px-3 py-2.5 font-semibold">Tanggal</th>
                <th className="px-3 py-2.5 font-semibold text-right">Views</th>
                <th className="px-3 py-2.5 font-semibold text-right">Likes</th>
                <th className="px-3 py-2.5 font-semibold text-right">Comment</th>
                <th className="px-3 py-2.5 font-semibold text-right">Share</th>
                <th className="px-3 py-2.5 font-semibold text-right">Save</th>
                <th className="px-3 py-2.5 font-semibold text-right">Engagement</th>
                <th className="px-3 py-2.5 font-semibold text-right">ER%</th>
                <th className="px-3 py-2.5 font-semibold text-right">CPV</th>
                <th className="px-4 py-2.5 font-semibold text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {visibleRows.map((d) => (
                <tr key={d.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <p className="font-semibold text-slate-900">@{d.username}</p>
                      {(d.metricsStatus === "hidden_metrics" || d.metricsStatus === "partial") && (
                        <span
                          title={d.remarks || "Sebagian metrik disembunyikan oleh platform"}
                          className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                        >
                          Hidden IG
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400">{d.kolCanonicalName}</p>
                  </td>
                  <td className="px-3 py-2.5">{d.platform}</td>
                  <td className="px-3 py-2.5">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-medium text-slate-700">
                      {d.tier}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-slate-500">{d.postDate ?? "—"}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                    {formatNumber(d.actualViews)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {d.likes === null ? "Hidden" : formatNumber(d.likes)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {d.comments === null ? "—" : formatNumber(d.comments)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {d.shares === null ? "Hidden" : formatNumber(d.shares)}
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    {d.saves === null ? "Hidden" : formatNumber(d.saves)}
                  </td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-900">
                    {formatNumber(d.engagement)}
                  </td>
                  <td className="px-3 py-2.5 text-right">{formatPercent(d.erByViewsPct)}</td>
                  <td className="px-3 py-2.5 text-right">{formatCurrencyIdr(d.cpvActualIdr)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="inline-flex items-center gap-2">
                      {onUpdateDeliverable && (
                        <button
                          type="button"
                          onClick={() => setEditingRow(d)}
                          title="Lengkapi metrik hidden secara manual"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <Edit3 className="h-3 w-3" />
                          Edit
                        </button>
                      )}
                      {safeExternalUrl(d.linkPost) ? (
                        <a
                          href={safeExternalUrl(d.linkPost)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-sky-700 hover:underline"
                        >
                          Buka <ExternalLink className="h-3 w-3" />
                        </a>
                      ) : (
                        "—"
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {sortedRows.length === 0 && (
          <p className="py-10 text-center text-sm text-slate-400">
            Tidak ada konten yang sesuai dengan filter.
          </p>
        )}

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

      {/* Manual Metric Override Modal (for Hidden Instagram Insights) */}
      {editingRow && onUpdateDeliverable && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditingRow(null)}
        >
          <form
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const parseOpt = (k: string): number | null => {
                const raw = String(fd.get(k) ?? "").trim();
                if (!raw) return null;
                const n = Number(raw);
                return Number.isFinite(n) && n >= 0 ? n : null;
              };
              onUpdateDeliverable(editingRow.id, {
                followers: parseOpt("followers"),
                actualViews: parseOpt("actualViews"),
                likes: parseOpt("likes"),
                comments: parseOpt("comments"),
                shares: parseOpt("shares"),
                saves: parseOpt("saves"),
                metricsStatus: "verified_manual",
                metricSource: "Verified Creator Insight (Manual)",
                remarks: String(fd.get("remarks") ?? "").trim(),
              });
              setEditingRow(null);
            }}
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Verifikasi Metrik — @{editingRow.username}
                </h3>
                <p className="text-xs text-slate-500">
                  Isi nilai real dari insight kreator (kosongkan jika tidak tersedia)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
              {(
                [
                  ["followers", "Followers", editingRow.followers],
                  ["actualViews", "Actual Views", editingRow.actualViews],
                  ["likes", "Likes", editingRow.likes],
                  ["comments", "Comments", editingRow.comments],
                  ["shares", "Shares", editingRow.shares],
                  ["saves", "Saves", editingRow.saves],
                ] as Array<[string, string, number | null]>
              ).map(([name, label, val]) => (
                <label key={name}>
                  <span className="font-medium text-slate-700">{label}</span>
                  <input
                    name={name}
                    type="number"
                    min={0}
                    defaultValue={val ?? ""}
                    placeholder="Kosong / Hidden"
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 px-2.5 text-sm text-slate-900 tabular-nums"
                  />
                </label>
              ))}
              <label className="col-span-2">
                <span className="font-medium text-slate-700">Catatan / Sumber</span>
                <input
                  name="remarks"
                  defaultValue={editingRow.remarks}
                  placeholder="Mis. Screenshot insight kreator"
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900"
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-3">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="min-h-[40px] rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                className="min-h-[40px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white"
              >
                Simpan Nilai Real
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
