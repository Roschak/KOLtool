import {
  AlertCircle,
  Bot,
  CheckCircle2,
  FileSpreadsheet,
  PlayCircle,
  Trash2,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import {
  buildDatasetFromMapping,
  parseSpreadsheetBuffer,
  type ColumnMapping,
  type MappingField,
  type SheetPreview,
  type WorkbookParseResult,
} from "../core/excelIO";
import type { CampaignDataset } from "../core/types";

interface ImportDataPageProps {
  currentDataset: CampaignDataset;
  activeFolderName: string;
  onApplyDataset: (dataset: CampaignDataset) => void;
  onLoadDemo: () => void;
  onClearData: () => void;
  onDoneNavigate: () => void;
  onNavigateScraper?: () => void;
}

const MAPPING_FIELDS: Array<{ field: MappingField; label: string; required?: boolean }> = [
  { field: "username", label: "Username / Handle", required: true },
  { field: "kolCanonicalName", label: "Nama KOL (Canonical)" },
  { field: "platform", label: "Platform (TikTok / Instagram)" },
  { field: "actualViews", label: "Actual Views", required: true },
  { field: "likes", label: "Likes" },
  { field: "comments", label: "Comments" },
  { field: "shares", label: "Shares" },
  { field: "saves", label: "Saves" },
  { field: "impressions", label: "Impressions" },
  { field: "reach", label: "Reach" },
  { field: "followers", label: "Followers" },
  { field: "tier", label: "Tier (Nano/Micro/Mid/Macro)" },
  { field: "persona", label: "Persona / Kategori" },
  { field: "rateIdr", label: "Rate / Cost (IDR)" },
  { field: "postDate", label: "Tanggal Post" },
  { field: "linkPost", label: "Link Post" },
  { field: "phase", label: "Phase / Batch" },
  { field: "kpiViewsTarget", label: "Target KPI Views" },
];

export function ImportDataPage({
  currentDataset,
  activeFolderName,
  onApplyDataset,
  onLoadDemo,
  onClearData,
  onDoneNavigate,
  onNavigateScraper,
}: ImportDataPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isParsing, setIsParsing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parseResult, setParseResult] = useState<WorkbookParseResult | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [selectedSheetIdx, setSelectedSheetIdx] = useState(0);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [showManualMapper, setShowManualMapper] = useState(false);
  const [successInfo, setSuccessInfo] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    setSuccessInfo(null);
    setIsParsing(true);
    try {
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!["xlsx", "xls", "csv"].includes(ext)) {
        setErrorMsg("Format file belum didukung. Gunakan file .xlsx, .xls, atau .csv.");
        setIsParsing(false);
        return;
      }
      const buffer = await file.arrayBuffer();
      const result = parseSpreadsheetBuffer(buffer, file.name);
      setFileName(file.name);
      setParseResult(result);
      setSelectedSheetIdx(0);

      if ((result.mode === "ldb-workbook" || result.mode === "auto-mapped") && result.dataset) {
        onApplyDataset(result.dataset);
        setSuccessInfo(
          `Berhasil mengimpor ${result.dataset.deliverables.length} konten secara otomatis dari ${file.name}.`
        );
        setMapping(result.previews[0]?.suggestedMapping ?? null);
        setShowManualMapper(false);
      } else if (result.previews.length > 0) {
        setMapping(result.previews[0]!.suggestedMapping);
        setShowManualMapper(true);
      } else {
        setShowManualMapper(false);
        setErrorMsg(
          result.diagnostics.warnings[0] ??
            "Tidak ditemukan data tabular yang valid di file tersebut."
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? `Gagal membaca file: ${err.message}` : "Gagal membaca file."
      );
    } finally {
      setIsParsing(false);
    }
  };

  const activePreview: SheetPreview | undefined = parseResult?.previews[selectedSheetIdx];

  const handleSelectSheet = (idx: number) => {
    setSelectedSheetIdx(idx);
    const next = parseResult?.previews[idx];
    if (next) {
      setMapping(next.suggestedMapping);
    }
  };

  const handleApplyGeneric = () => {
    if (!activePreview || !mapping) return;
    const { dataset, diagnostics } = buildDatasetFromMapping(
      activePreview,
      mapping,
      fileName || "imported.xlsx"
    );
    if (dataset.deliverables.length === 0) {
      setErrorMsg("Tidak ada baris valid yang terbaca. Pastikan kolom Username atau Link Post sudah dipetakan.");
      return;
    }
    onApplyDataset(dataset);
    setSuccessInfo(
      `Berhasil mengimpor ${diagnostics.totalRowsRead} konten dari sheet "${activePreview.sheetName}".`
    );
    setParseResult(null);
  };

  return (
    <div className="space-y-5">
      {/* Upload Dropzone */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Upload Data Hasil Posting KOL (Excel / CSV)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Mendukung workbook multi-sheet campaign maupun file Excel/CSV custom dengan flexible
              column mapping. Seluruh data diproses lokal secara instan.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => {
                onLoadDemo();
                setParseResult(null);
                setErrorMsg(null);
                setSuccessInfo("Data simulasi sintetis berhasil dimuat.");
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <PlayCircle className="h-3.5 w-3.5 text-sky-600" />
              Muat Simulasi
            </button>
            {currentDataset.deliverables.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onClearData();
                  setParseResult(null);
                  setErrorMsg(null);
                  setSuccessInfo("Data campaign dikosongkan.");
                }}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rose-200 px-3 text-xs font-medium text-rose-700 hover:bg-rose-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Kosongkan
              </button>
            )}
          </div>
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            const file = e.dataTransfer.files[0];
            if (file) void handleFile(file);
          }}
          className={`mt-4 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
            isDragging
              ? "border-sky-500 bg-sky-50/50"
              : "border-slate-300 bg-slate-50/60 hover:border-slate-400"
          }`}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
            <Upload className="h-5 w-5 text-slate-700" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-900">
            {isParsing ? "Memproses workbook..." : "Tarik & lepas file Excel/CSV di sini"}
          </p>
          <p className="mt-1 text-xs text-slate-500">Format didukung: .xlsx, .xls, .csv</p>

          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = "";
            }}
          />
          <button
            type="button"
            disabled={isParsing}
            onClick={() => fileInputRef.current?.click()}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Pilih File dari Perangkat
          </button>
        </div>

        {/* Status Alerts */}
        {errorMsg && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successInfo && (
          <div className="mt-4 flex flex-col gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <div>
                <p className="font-semibold">{successInfo}</p>
                {parseResult?.diagnostics.warnings.map((w) => (
                  <p key={w} className="mt-0.5 text-emerald-800">
                    Catatan audit: {w}
                  </p>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {activePreview && mapping && !showManualMapper && (
                <button
                  type="button"
                  onClick={() => setShowManualMapper(true)}
                  className="min-h-[38px] shrink-0 rounded-lg border border-emerald-300 bg-white px-3 font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  Sesuaikan Kolom
                </button>
              )}
              <button
                type="button"
                onClick={onDoneNavigate}
                className="min-h-[38px] shrink-0 rounded-lg bg-emerald-700 px-3 font-medium text-white hover:bg-emerald-800"
              >
                Lihat Dashboard →
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Flexible Column Mapper (Shown only when needed or requested) */}
      {showManualMapper && parseResult && activePreview && mapping && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Pemetaan Kolom Fleksibel — {fileName}
              </h3>
              <p className="text-xs text-slate-500">
                Sesuaikan kolom dari file Anda sebelum diproses ke dashboard ({activePreview.rows.length} baris terdeteksi).
              </p>
            </div>

            {parseResult.previews.length > 1 && (
              <select
                aria-label="Pilih Sheet"
                value={selectedSheetIdx}
                onChange={(e) => handleSelectSheet(Number(e.target.value))}
                className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800"
              >
                {parseResult.previews.map((p, idx) => (
                  <option key={p.sheetName} value={idx}>
                    Sheet: {p.sheetName} ({p.rows.length} baris)
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {MAPPING_FIELDS.map(({ field, label, required }) => (
              <label key={field} className="block text-xs">
                <span className="font-medium text-slate-700">
                  {label} {required && <span className="text-rose-500">*</span>}
                </span>
                <select
                  value={mapping[field]}
                  onChange={(e) =>
                    setMapping((prev) => (prev ? { ...prev, [field]: e.target.value } : prev))
                  }
                  className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
                >
                  <option value="">— Abaikan / Kosong —</option>
                  {activePreview.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>

          <div className="mt-5 flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setParseResult(null)}
              className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleApplyGeneric}
              className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Proses & Terapkan Data
            </button>
          </div>
        </section>
      )}

      {/* Active Dataset Summary */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
        <p className="font-semibold text-slate-900">Sumber Data Aktif Saat Ini</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <div>
            <span className="text-slate-400">File Sumber:</span>{" "}
            <strong className="text-slate-800">{currentDataset.sourceFileName}</strong>
          </div>
          <div>
            <span className="text-slate-400">Jumlah Konten:</span>{" "}
            <strong className="text-slate-800 tabular-nums">
              {currentDataset.deliverables.length} baris
            </strong>
          </div>
          <div>
            <span className="text-slate-400">Diimpor:</span>{" "}
            <strong className="text-slate-800">
              {new Date(currentDataset.importedAt).toLocaleString("id-ID")}
            </strong>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-sky-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Butuh Auto-Scraper Langsung dari Link TikTok / Instagram?
            </h3>
            <p className="text-xs text-slate-500">
              Gunakan halaman khusus <strong>Auto-Scraper</strong> untuk mengambil data real Views,
              Likes, Comments, Shares, Saves & Followers ke folder{" "}
              <strong>{activeFolderName}</strong>.
            </p>
          </div>
        </div>
        {onNavigateScraper && (
          <button
            type="button"
            onClick={onNavigateScraper}
            className="min-h-[40px] shrink-0 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Buka Halaman Auto-Scraper →
          </button>
        )}
      </section>
    </div>
  );
}
