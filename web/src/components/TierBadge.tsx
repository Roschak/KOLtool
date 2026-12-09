import type { KolTier } from "../core/types";

interface TierBadgeProps {
  tier: KolTier | null;
  showSizeHint?: boolean;
}

const TIER_STYLES: Record<KolTier, { label: string; hint: string; cls: string }> = {
  NANO: {
    label: "NANO",
    hint: "<10K",
    cls: "bg-slate-100 text-slate-700 ring-slate-200",
  },
  MICRO: {
    label: "MICRO",
    hint: "10K–50K",
    cls: "bg-sky-50 text-sky-800 ring-sky-200",
  },
  MID: {
    label: "MID",
    hint: "50K–100K",
    cls: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  },
  MACRO: {
    label: "MACRO (Big)",
    hint: "100K–1M",
    cls: "bg-amber-50 text-amber-800 ring-amber-200",
  },
  MEGA: {
    label: "MEGA (Big)",
    hint: "1M+",
    cls: "bg-purple-50 text-purple-800 ring-purple-200",
  },
};

export function TierBadge({ tier, showSizeHint = false }: TierBadgeProps) {
  if (!tier) {
    return (
      <span className="inline-flex items-center rounded-md bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-400 ring-1 ring-slate-200">
        Belum ada followers
      </span>
    );
  }
  const style = TIER_STYLES[tier];
  return (
    <span
      title={`${style.label} (${style.hint} followers)`}
      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold tracking-wide ring-1 ${style.cls}`}
    >
      <span>{style.label}</span>
      {showSizeHint && <span className="font-normal opacity-75">{style.hint}</span>}
    </span>
  );
}
