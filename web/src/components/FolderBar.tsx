import { Folder, FolderPlus, Trash2 } from "lucide-react";
import { useState } from "react";
import type { CampaignFolder } from "../store/campaignStore";

interface FolderBarProps {
  folders: CampaignFolder[];
  activeFolder: CampaignFolder;
  purgedCount: number;
  onSelect: (id: string) => void;
  onCreate: (name: string) => void;
  onDelete: (id: string) => void;
}

export function FolderBar({
  folders,
  activeFolder,
  purgedCount,
  onSelect,
  onCreate,
  onDelete,
}: FolderBarProps) {
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const daysLeft = Math.max(
    0,
    Math.ceil((Date.parse(activeFolder.expiresAt) - Date.now()) / (1000 * 60 * 60 * 24))
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newName.trim();
    if (!clean) return;
    onCreate(clean);
    setNewName("");
    setCreating(false);
  };

  return (
    <div className="no-print rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Folder className="h-3.5 w-3.5 text-slate-500" />
            Folder Campaign:
          </span>
          {folders.map((folder) => {
            const isActive = folder.id === activeFolder.id;
            return (
              <button
                key={folder.id}
                type="button"
                onClick={() => onSelect(folder.id)}
                className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  isActive
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span className="max-w-[140px] truncate">{folder.name}</span>
                <span
                  className={`rounded px-1 text-[10px] tabular-nums ${
                    isActive ? "bg-slate-700 text-slate-200" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {folder.dataset.deliverables.length > 0
                    ? folder.dataset.deliverables.length
                    : (folder.serverDeliverablesCount ?? 0)}
                </span>
              </button>
            );
          })}

          {creating ? (
            <form onSubmit={handleSubmit} className="inline-flex items-center gap-1">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Nama folder campaign..."
                autoFocus
                className="min-h-[34px] w-44 rounded-lg border border-slate-300 px-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[34px] rounded-lg bg-slate-900 px-2.5 text-xs font-semibold text-white"
              >
                Buat
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setNewName("");
                }}
                className="min-h-[34px] rounded-lg border border-slate-200 px-2 text-xs text-slate-600"
              >
                Batal
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreating(true)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 text-xs font-medium text-slate-600 hover:border-slate-400 hover:text-slate-900"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              Folder Baru
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500">
          <span className="tabular-nums">Retensi aktif: {daysLeft} hari (auto-hapus 3 bln)</span>
          {folders.length > 1 && (
            <button
              type="button"
              onClick={() => onDelete(activeFolder.id)}
              title="Hapus folder aktif"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {purgedCount > 0 && (
        <p className="mt-1.5 text-[11px] text-amber-700">
          {purgedCount} folder campaign melewati batas retensi 90 hari (3 bulan) telah dibersihkan
          otomatis.
        </p>
      )}
    </div>
  );
}
