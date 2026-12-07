import { formatCompactNumber, formatNumber, formatPercent } from "../core/formatters";
import type {
  DailyTrendPoint,
  PersonaQuotaRow,
  PhasePacingRow,
  PlatformPerformanceRow,
  TierPerformanceRow,
} from "../core/types";

const PLATFORM_BAR_COLORS: Record<string, string> = {
  TikTok: "bg-slate-900",
  Instagram: "bg-rose-500",
  YouTube: "bg-red-600",
  Other: "bg-slate-400",
};

const TIER_BAR_COLORS: Record<string, string> = {
  NANO: "bg-sky-500",
  MICRO: "bg-indigo-500",
  MID: "bg-emerald-500",
  MACRO: "bg-amber-500",
  MEGA: "bg-rose-500",
};

export function PlatformDistributionChart({ data }: { data: PlatformPerformanceRow[] }) {
  if (data.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400">Belum ada data platform.</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
        {data.map((item) => (
          <div
            key={item.platform}
            className={`${PLATFORM_BAR_COLORS[item.platform] ?? "bg-slate-500"} transition-all`}
            style={{ width: `${Math.max(2, item.shareOfViewsPct)}%` }}
            title={`${item.platform}: ${item.shareOfViewsPct}% views`}
          />
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {data.map((item) => (
          <div
            key={item.platform}
            className="rounded-lg border border-slate-100 bg-slate-50/70 p-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${PLATFORM_BAR_COLORS[item.platform] ?? "bg-slate-500"}`}
                />
                <span className="text-sm font-semibold text-slate-900">{item.platform}</span>
              </div>
              <span className="text-xs font-semibold text-slate-600 tabular-nums">
                {formatPercent(item.shareOfViewsPct, 1)} views
              </span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div>
                <p className="text-slate-400">Konten</p>
                <p className="font-semibold text-slate-800 tabular-nums">{formatNumber(item.deliverablesCount)}</p>
              </div>
              <div>
                <p className="text-slate-400">Total Views</p>
                <p className="font-semibold text-slate-800 tabular-nums">{formatCompactNumber(item.totalViews)}</p>
              </div>
              <div>
                <p className="text-slate-400">Avg / Post</p>
                <p className="font-semibold text-slate-800 tabular-nums">{formatCompactNumber(item.avgViewsPerContent)}</p>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TierComparisonChart({ data }: { data: TierPerformanceRow[] }) {
  if (data.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400">Belum ada data tier KOL.</p>;
  }

  const maxViews = Math.max(1, ...data.map((d) => d.totalViews));

  return (
    <div className="space-y-3">
      {data.map((row) => {
        const widthPct = Math.max(3, (row.totalViews / maxViews) * 100);
        return (
          <div key={row.tier} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <div className="flex items-center gap-2">
                <span className="inline-flex min-w-[54px] justify-center rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                  {row.tier}
                </span>
                <span className="text-slate-500 tabular-nums">
                  {row.kolCount} KOL · {row.deliverablesCount} konten
                </span>
              </div>
              <div className="flex items-center gap-3 tabular-nums">
                <span className="font-semibold text-slate-900">
                  {formatCompactNumber(row.totalViews)} views
                </span>
                <span className="hidden text-slate-500 sm:inline">
                  ER {formatPercent(row.avgErByViewsPct)}
                </span>
              </div>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full ${TIER_BAR_COLORS[row.tier] ?? "bg-indigo-500"}`}
                style={{ width: `${widthPct}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PhasePacingChart({ phases }: { phases: PhasePacingRow[] }) {
  if (phases.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-slate-400">
        Data Phase Pacing belum tersedia di file sumber ini.
      </p>
    );
  }

  const maxVal = Math.max(1, ...phases.flatMap((p) => [p.planned, p.actual]));

  return (
    <div className="space-y-3">
      {phases.map((p) => {
        const plannedW = (p.planned / maxVal) * 100;
        const actualW = (p.actual / maxVal) * 100;
        const ahead = p.variance >= 0;

        return (
          <div key={p.phase} className="rounded-lg border border-slate-100 p-2.5">
            <div className="flex items-center justify-between text-xs">
              <div>
                <span className="font-semibold text-slate-900">{p.phase}</span>
                {p.startDate && p.endDate && (
                  <span className="ml-2 text-slate-400 tabular-nums">
                    {p.startDate} → {p.endDate}
                  </span>
                )}
              </div>
              <span
                className={`rounded-full px-2 py-0.5 font-semibold tabular-nums ${
                  ahead ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                }`}
              >
                {ahead ? `+${p.variance}` : p.variance} vs plan
              </span>
            </div>

            <div className="mt-2 space-y-1.5">
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <span className="w-12 shrink-0">Plan</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-slate-400" style={{ width: `${plannedW}%` }} />
                </div>
                <span className="w-8 text-right font-medium text-slate-700 tabular-nums">{p.planned}</span>
              </div>
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <span className="w-12 shrink-0">Actual</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${ahead ? "bg-emerald-500" : "bg-sky-500"}`}
                    style={{ width: `${actualW}%` }}
                  />
                </div>
                <span className="w-8 text-right font-semibold text-slate-900 tabular-nums">{p.actual}</span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function PersonaBreakdownList({ data }: { data: PersonaQuotaRow[] }) {
  if (data.length === 0) {
    return <p className="py-6 text-center text-sm text-slate-400">Belum ada data persona.</p>;
  }

  const maxViews = Math.max(1, ...data.map((d) => d.totalViews));

  return (
    <div className="space-y-2.5">
      {data.slice(0, 8).map((item) => {
        const w = Math.max(3, (item.totalViews / maxViews) * 100);
        return (
          <div key={item.persona} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="truncate font-medium text-slate-800">{item.persona}</span>
              <span className="shrink-0 text-slate-500 tabular-nums">
                {item.actualKolCount}
                {item.targetQuota !== null ? `/${item.targetQuota}` : ""} KOL ·{" "}
                <strong className="text-slate-900">{formatCompactNumber(item.totalViews)}</strong>
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-indigo-500" style={{ width: `${w}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function DailyTrendChart({ data }: { data: DailyTrendPoint[] }) {
  if (data.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-slate-400">
        Tanggal posting belum tersedia di data sumber untuk membuat grafik tren harian.
      </p>
    );
  }

  const maxViews = Math.max(1, ...data.map((d) => d.views));
  const totalViews = data.reduce((s, d) => s + d.views, 0);
  const peakDay = data.reduce((best, cur) => (cur.views > best.views ? cur : best), data[0]!);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <span>
          Rentang: <strong className="text-slate-800">{data[0]!.date}</strong> →{" "}
          <strong className="text-slate-800">{data[data.length - 1]!.date}</strong> ({data.length}{" "}
          hari aktif)
        </span>
        <span>
          Puncak: <strong className="text-slate-900">{peakDay.date}</strong> (
          {formatCompactNumber(peakDay.views)} views · {peakDay.deliverablesCount} konten)
        </span>
      </div>

      {/* Crisp SVG Bar + Trend Polyline */}
      <div className="overflow-x-auto">
        <div className="min-w-[420px]">
          <div className="flex h-40 items-end gap-1.5 border-b border-slate-200 pb-1 pt-4">
            {data.map((point) => {
              const heightPct = Math.max(4, Math.round((point.views / maxViews) * 100));
              return (
                <div
                  key={point.date}
                  className="group relative flex h-full flex-1 flex-col items-center justify-end"
                  title={`${point.date}: ${formatNumber(point.views)} views · ${formatNumber(point.engagement)} eng (${point.deliverablesCount} konten)`}
                >
                  <div
                    className="w-full max-w-[34px] rounded-t bg-sky-500 transition-colors group-hover:bg-slate-900"
                    style={{ height: `${heightPct}%` }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 tabular-nums">
            <span>{data[0]!.date.slice(5)}</span>
            {data.length > 2 && <span>{data[Math.floor(data.length / 2)]!.date.slice(5)}</span>}
            <span>{data[data.length - 1]!.date.slice(5)}</span>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-slate-500 tabular-nums">
        Total views bertanggal: <strong className="text-slate-800">{formatNumber(totalViews)}</strong>
      </p>
    </div>
  );
}
