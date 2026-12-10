import type { LucideIcon } from "lucide-react";

interface KpiCardProps {
  label: string;
  value: string;
  subValue?: string;
  icon: LucideIcon;
  accent?: "slate" | "sky" | "emerald" | "indigo" | "amber";
  progressPct?: number | null;
}

const ACCENT_MAP = {
  slate: "bg-slate-100 text-slate-700",
  sky: "bg-sky-50 text-sky-700",
  emerald: "bg-emerald-50 text-emerald-700",
  indigo: "bg-indigo-50 text-indigo-700",
  amber: "bg-amber-50 text-amber-700",
};

export function KpiCard({
  label,
  value,
  subValue,
  icon: Icon,
  accent = "slate",
  progressPct,
}: KpiCardProps) {
  const clampedPct =
    progressPct !== null && progressPct !== undefined
      ? Math.min(100, Math.max(0, progressPct))
      : null;

  return (
    <article className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
          <p className="mt-1.5 truncate text-xl font-bold tracking-tight text-slate-900 tabular-nums sm:text-2xl">
            {value}
          </p>
          {subValue && (
            <p className="mt-1 truncate text-xs text-slate-500 tabular-nums">{subValue}</p>
          )}
        </div>
        <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${ACCENT_MAP[accent]}`}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </div>
      </div>

      {clampedPct !== null && (
        <div className="mt-3">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                (progressPct ?? 0) >= 100
                  ? "bg-emerald-500"
                  : (progressPct ?? 0) >= 75
                    ? "bg-sky-500"
                    : "bg-amber-500"
              }`}
              style={{ width: `${clampedPct}%` }}
            />
          </div>
        </div>
      )}
    </article>
  );
}
