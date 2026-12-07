import {
  BookOpen,
  Calculator,
  CloudUpload,
  FileSpreadsheet,
  HelpCircle,
  Layers,
  Smartphone,
  Target,
  Upload,
} from "lucide-react";

interface GuidePageProps {
  onNavigate: (tab: "overview" | "kols" | "content" | "import" | "export" | "guide") => void;
}

const WORKFLOW_STEPS = [
  {
    step: "1",
    title: "Upload Data Excel / CSV",
    desc: "Buka tab Import Data lalu pilih atau drag-and-drop file .xlsx, .xls, atau .csv. Jika memakai template multi-sheet campaign, sistem otomatis membaca sheet Final/Weekly Report, Monitoring Brief, dan Summary Phase. Untuk file custom, sesuaikan kolom lewat pemetaan fleksibel.",
    actionLabel: "Buka Import Data",
    target: "import" as const,
    icon: Upload,
  },
  {
    step: "2",
    title: "Pantau Ringkasan & Insight",
    desc: "Buka tab Overview untuk melihat total KOL live, konten terbit, views, impressions, reach, engagement, pencapaian KPI, grafik platform/tier/phase/persona, serta insight & rekomendasi otomatis.",
    actionLabel: "Lihat Overview",
    target: "overview" as const,
    icon: Layers,
  },
  {
    step: "3",
    title: "Audit Ranking KOL & Konten",
    desc: "Gunakan tab KOL Performance untuk melihat ranking KOL gabungan (Utama + Mirroring) dan klik baris KOL untuk membuka detail postingannya. Gunakan tab Content untuk menyortir konten terbaik hingga terendah.",
    actionLabel: "Lihat KOL Performance",
    target: "kols" as const,
    icon: Target,
  },
  {
    step: "4",
    title: "Atur Target KPI & Export Report",
    desc: "Buka tab KPI & Export untuk mengubah target KOL, Views, Engagement, dan Budget. Unduh laporan siap kirim ke client dalam format Excel (.xlsx 44 kolom), PowerPoint (.pptx), PDF (.pdf), atau CSV.",
    actionLabel: "Buka KPI & Export",
    target: "export" as const,
    icon: FileSpreadsheet,
  },
];

const METRIC_FORMULAS = [
  {
    name: "Engagement",
    formula: "Likes + Comments + Shares + Saves",
    note: "Nilai Likes/Saves yang tersembunyi (null) otomatis dihitung sebagai 0 agar tidak error.",
  },
  {
    name: "Organic Views",
    formula: "max(0, Actual Views - Boosted Views)",
    note: "Jika Boosted Views belum diisi, seluruh Actual Views dihitung sebagai Organic Views.",
  },
  {
    name: "ER Views (%)",
    formula: "(Engagement / Actual Views) × 100%",
    note: "Mengembalikan tanda — jika Actual Views = 0 (aman dari #DIV/0!).",
  },
  {
    name: "CPV & CPE (IDR)",
    formula: "CPV = Total Cost / Actual Views · CPE = Total Cost / Engagement",
    note: "Menampilkan biaya efektif per view dan per interaksi untuk tiap tier & KOL.",
  },
  {
    name: "Achievement (%)",
    formula: "(Actual / Target KPI) × 100%",
    note: "Overall Achievement adalah rata-rata pencapaian Deliverables, Views, dan Engagement.",
  },
];

export function GuidePage({ onNavigate }: GuidePageProps) {
  return (
    <div className="space-y-5">
      {/* Intro Banner */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-sky-400">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Panduan Pemakaian KOL Pulse
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-600">
              Aplikasi ini mengolah data raw hasil posting KOL menjadi dashboard analitik dan laporan
              client-ready secara otomatis di browser Anda — cepat, tanpa rekap manual, dan tersimpan
              secara lokal di perangkat.
            </p>
          </div>
        </div>
      </section>

      {/* 4-Step Workflow */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h3 className="text-sm font-semibold text-slate-900">Alur Kerja 4 Langkah</h3>
        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {WORKFLOW_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/60 p-4"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="inline-flex h-6 items-center rounded-full bg-slate-900 px-2.5 text-[11px] font-bold text-white">
                      Langkah {item.step}
                    </span>
                    <Icon className="h-4 w-4 text-slate-500" />
                  </div>
                  <h4 className="mt-2.5 text-sm font-semibold text-slate-900">{item.title}</h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.desc}</p>
                </div>

                <button
                  type="button"
                  onClick={() => onNavigate(item.target)}
                  className="mt-3 inline-flex min-h-[38px] w-fit items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  {item.actionLabel} →
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Formulas & Calculation Reference */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <Calculator className="h-4 w-4 text-slate-700" />
          <h3 className="text-sm font-semibold text-slate-900">
            Rumus Perhitungan Otomatis
          </h3>
        </div>
        <div className="mt-3 divide-y divide-slate-100">
          {METRIC_FORMULAS.map((m) => (
            <div key={m.name} className="py-3 text-xs first:pt-1 last:pb-0">
              <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                <span className="font-semibold text-slate-900">{m.name}</span>
                <code className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-800">
                  {m.formula}
                </code>
              </div>
              <p className="mt-1 text-slate-500">{m.note}</p>
            </div>
          ))}
        </div>
      </section>

      {/* iOS / Mobile Install & Vercel Deploy Guide */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-sky-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Cara Pakai di iPhone / iPad (iOS)
            </h3>
          </div>
          <ol className="mt-3 list-inside list-decimal space-y-2 text-xs leading-relaxed text-slate-600">
            <li>
              Buka URL web aplikasi ini di <strong>Safari (iOS)</strong>.
            </li>
            <li>
              Ketuk tombol <strong>Share</strong> (ikon kotak dengan panah ke atas) di bagian bawah
              layar.
            </li>
            <li>
              Pilih <strong>Add to Home Screen</strong> lalu ketuk <strong>Add</strong>.
            </li>
            <li>
              Aplikasi akan berjalan full-screen seperti aplikasi native iOS dengan navigasi tab di
              bawah.
            </li>
          </ol>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center gap-2">
            <CloudUpload className="h-4 w-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Cara Upload / Deploy ke Vercel
            </h3>
          </div>
          <ol className="mt-3 list-inside list-decimal space-y-2 text-xs leading-relaxed text-slate-600">
            <li>
              Push folder repository ini ke GitHub/GitLab/Bitbucket, atau buka dashboard{" "}
              <strong>Vercel → Add New Project</strong>.
            </li>
            <li>
              Set <strong>Root Directory</strong> ke <code className="rounded bg-slate-100 px-1.5 py-0.5">web</code>.
            </li>
            <li>
              Pastikan Framework Preset: <strong>Vite</strong>, Build Command:{" "}
              <code className="rounded bg-slate-100 px-1.5 py-0.5">npm run build</code>, Output
              Directory: <code className="rounded bg-slate-100 px-1.5 py-0.5">dist</code>.
            </li>
            <li>
              Konfigurasi SPA & header di <code className="rounded bg-slate-100 px-1.5 py-0.5">web/vercel.json</code> sudah otomatis aktif. Klik <strong>Deploy</strong>.
            </li>
          </ol>
        </div>
      </section>

      <div className="flex items-center gap-2 rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-900">
        <HelpCircle className="h-4 w-4 shrink-0 text-sky-700" />
        <span>
          Tips: Aplikasi dimulai dalam kondisi bersih tanpa data client apa pun. Anda dapat langsung
          mengunggah file Excel/CSV Anda di tab <strong>Import Data</strong> atau mencoba tombol{" "}
          <strong>Coba Data Simulasi</strong>.
        </span>
      </div>
    </div>
  );
}
