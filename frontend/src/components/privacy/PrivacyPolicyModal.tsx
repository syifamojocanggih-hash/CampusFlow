import React, { useRef, useState } from "react";
import {
  Check,
  Clock,
  Cookie,
  Database,
  FileText,
  Info,
  Lock,
  Mail,
  RefreshCw,
  Share2,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { PRIVACY_POLICY_VERSION } from "@/utils/privacyConsent";
import { CampusFlowMark } from "@/components/BrandLogo";

export interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAcceptPolicy?: () => void;
  acceptLabel?: string;
}

type PolicySectionId =
  | "pendahuluan"
  | "data-dikumpulkan"
  | "cara-penggunaan"
  | "cookies-pelacakan"
  | "pihak-ketiga"
  | "retensi-data"
  | "keamanan-data"
  | "hak-pengguna"
  | "perubahan-kebijakan"
  | "informasi-kontak";

const TOC_ITEMS: Array<{
  id: PolicySectionId;
  num: string;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "pendahuluan", num: "01", label: "Pendahuluan", Icon: Info },
  { id: "data-dikumpulkan", num: "02", label: "Data yang Kami Kumpulkan", Icon: Database },
  { id: "cara-penggunaan", num: "03", label: "Cara Kami Menggunakan Data", Icon: FileText },
  { id: "cookies-pelacakan", num: "04", label: "Cookies & Pelacakan", Icon: Cookie },
  { id: "pihak-ketiga", num: "05", label: "Pihak Ketiga", Icon: Share2 },
  { id: "retensi-data", num: "06", label: "Retensi Data", Icon: Clock },
  { id: "keamanan-data", num: "07", label: "Keamanan Data", Icon: ShieldCheck },
  { id: "hak-pengguna", num: "08", label: "Hak Pengguna", Icon: UserCheck },
  { id: "perubahan-kebijakan", num: "09", label: "Perubahan Kebijakan", Icon: RefreshCw },
  { id: "informasi-kontak", num: "10", label: "Informasi Kontak", Icon: Mail },
];

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  onAcceptPolicy,
  acceptLabel = "Saya Mengerti & Setuju",
}) => {
  const [activeSection, setActiveSection] = useState<PolicySectionId>("pendahuluan");
  const sectionRefs = useRef<Partial<Record<PolicySectionId, HTMLElement | null>>>({});

  if (!isOpen) return null;

  const scrollToSection = (id: PolicySectionId) => {
    setActiveSection(id);
    const target = sectionRefs.current[id];
    if (target && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-[#EFE9DE]/92 backdrop-blur-xs overflow-y-auto p-2.5 sm:p-6 md:p-8 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-policy-modal-title"
    >
      <div className="max-w-[980px] mx-auto bg-[#FDFBF8] rounded-[1.75rem] sm:rounded-[2rem] border border-[#E6DFD1] shadow-2xl overflow-x-clip">
        {/* Top Hero Header Banner */}
        <header className="bg-[#243225] text-white relative overflow-hidden px-5 sm:px-10 pt-5 pb-9 sm:pb-12 rounded-t-[1.75rem] sm:rounded-t-[2rem] rounded-b-[1.5rem] sm:rounded-b-[1.75rem]">
          <svg
            aria-hidden="true"
            viewBox="0 0 1200 160"
            preserveAspectRatio="none"
            className="pointer-events-none select-none absolute inset-x-0 bottom-0 w-full h-24 opacity-20"
          >
            <path
              d="M0,120 C220,40 460,145 720,85 C920,38 1080,82 1200,110 L1200,160 L0,160 Z"
              fill="#CFD8C4"
            />
          </svg>

          {/* Top Bar Navigation inside Hero */}
          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <CampusFlowMark className="w-6 h-6 text-[#FAF6F0] shrink-0" />
              <span className="font-heading font-extrabold text-sm sm:text-base tracking-tight">
                CampusFlow
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white/15 text-[#E8EEDF] text-[10px] font-semibold shrink-0">
                v{PRIVACY_POLICY_VERSION}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {onAcceptPolicy && (
                <button
                  type="button"
                  onClick={onAcceptPolicy}
                  className="hidden sm:inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#CFD8C4] hover:bg-[#DDE6D3] text-[#1D2B20] text-xs font-bold transition-colors cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                  <span>{acceptLabel}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup Kebijakan Privasi"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Tutup</span>
              </button>
            </div>
          </div>

          {/* Centered Title, Subtitle & Quick Guarantees */}
          <div className="relative z-10 text-center max-w-2xl mx-auto mt-6 sm:mt-8 space-y-3">
            <h1
              id="privacy-policy-modal-title"
              className="font-heading font-extrabold text-2xl sm:text-4xl tracking-tight text-white leading-tight"
            >
              Kebijakan Privasi
            </h1>
            <p className="text-xs sm:text-sm text-[#D6E0D3] leading-relaxed">
              Transparansi penuh mengenai data apa yang dikumpulkan CampusFlow, bagaimana diproses secara aman, serta kendali yang Anda pegang setiap saat.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1 text-[11px] font-semibold text-[#E8EEDF]">
              <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15">
                Kamera Default OFF
              </span>
              <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15">
                KRS PDF RAM-Only
              </span>
              <span className="px-3 py-1 rounded-full bg-white/10 border border-white/15">
                Hak Hapus Data Penuh
              </span>
            </div>
          </div>
        </header>

        {/* Two-Column Editorial Document Body (Sticky non-scrolling TOC on desktop, original generous sizing) */}
        <div className="px-4 sm:px-8 md:px-10 py-6 sm:py-10 grid grid-cols-1 md:grid-cols-12 gap-6 lg:gap-10">
          {/* Table of Contents */}
          <aside className="md:col-span-4 min-w-0">
            <div className="md:sticky md:top-6 space-y-2.5">
              <p className="text-[11px] font-heading font-extrabold uppercase tracking-wider text-[#636B60] px-1">
                Daftar Isi (10 Bagian)
              </p>
              <nav
                aria-label="Daftar Isi Kebijakan Privasi"
                className="flex md:flex-col gap-1.5 overflow-x-auto md:overflow-visible pb-2 md:pb-0 -mx-1 px-1"
              >
                {TOC_ITEMS.map(({ id, num, label, Icon }) => {
                  const isActive = activeSection === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => scrollToSection(id)}
                      className={`shrink-0 md:w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left text-xs transition-colors cursor-pointer whitespace-nowrap md:whitespace-normal ${
                        isActive
                          ? "bg-[#2F3A2E] text-white font-bold"
                          : "bg-[#FAF6F0] md:bg-transparent text-[#526053] hover:text-[#2F3A2E] hover:bg-[#FAF6F0] border border-[#E8DDCF] md:border-transparent font-medium"
                      }`}
                    >
                      <span
                        className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                          isActive
                            ? "bg-white/15 text-[#CFD8C4]"
                            : "bg-[#E8DDCF]/70 text-[#2F3A2E]"
                        }`}
                      >
                        {num}
                      </span>
                      <Icon
                        className={`w-3.5 h-3.5 shrink-0 hidden sm:block ${
                          isActive ? "text-[#CFD8C4]" : "text-[#7A8277]"
                        }`}
                      />
                      <span className="leading-snug">{label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>

          {/* Right Main Content Column */}
          <article className="md:col-span-8 min-w-0 divide-y divide-[#EFE8DB] text-[13px] sm:text-[13.5px] leading-[1.72] text-[#4C564C]">
            {/* 01. Pendahuluan */}
            <section
              ref={(el) => {
                sectionRefs.current.pendahuluan = el;
              }}
              className="pb-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  01
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Pendahuluan
                </h2>
              </div>
              <p>
                Selamat datang di <strong>CampusFlow</strong>. Kami berkomitmen menjaga privasi mahasiswa dengan serius. Kebijakan Privasi ini menjelaskan bagaimana kami mengumpulkan, menggunakan, memproses, menyimpan, dan melindungi informasi Anda saat menggunakan aplikasi web, fitur pelacakan kebugaran, maupun asisten AI Coach kami.
              </p>
              <p>
                CampusFlow dibangun di atas prinsip <strong>minimalisasi data</strong> dan <strong>pemrosesan lokal (on-device)</strong> untuk fitur sensitif seperti kamera, sehingga Anda tetap memegang kendali penuh atas data pribadi Anda.
              </p>
            </section>

            {/* 02. Data yang Kami Kumpulkan */}
            <section
              ref={(el) => {
                sectionRefs.current["data-dikumpulkan"] = el;
              }}
              className="py-7 space-y-4 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  02
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Data yang Kami Kumpulkan
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-4 space-y-2">
                  <p className="font-heading font-bold text-xs uppercase tracking-wide text-[#2F3A2E]">
                    Data yang Anda Berikan
                  </p>
                  <ul className="space-y-1.5 text-xs leading-relaxed">
                    <li>
                      <strong>Profil Akun:</strong> Nama, NIM, program studi, email kampus, dan target aktivitas mingguan.
                    </li>
                    <li>
                      <strong>Akademik &amp; Wellbeing:</strong> Jadwal kuliah/KRS (setelah konfirmasi), check-in stres PSS-4, jam tidur, aktivitas fisik, dan riwayat percakapan AI Coach.
                    </li>
                    <li>
                      <strong>Preferensi Privasi:</strong> Pilihan izin opsional yang Anda aktifkan atau tolak.
                    </li>
                  </ul>
                </div>

                <div className="rounded-2xl bg-[#F4F7F1] border border-[#CFD8C4] p-4 space-y-2">
                  <div className="flex items-center gap-1.5 text-[#2F3A2E]">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <p className="font-heading font-bold text-xs uppercase tracking-wide">
                      Tidak Pernah Dikumpulkan
                    </p>
                  </div>
                  <ul className="space-y-1.5 text-xs leading-relaxed">
                    <li>
                      <strong>Tanpa screenshot / isi layar:</strong> Tidak merekam tampilan layar, dokumen, atau judul aplikasi lain.
                    </li>
                    <li>
                      <strong>Tanpa keylogger:</strong> Tidak mencatat teks ketukan keyboard Anda.
                    </li>
                    <li>
                      <strong>Tanpa upload foto/video kamera:</strong> Video kamera tidak pernah dikirim ke server.
                    </li>
                    <li>
                      <strong>Tanpa simpan file PDF KRS:</strong> Berkas PDF tidak pernah disimpan ke disk server.
                    </li>
                  </ul>
                </div>
              </div>
            </section>

            {/* 03. Cara Kami Menggunakan Data */}
            <section
              ref={(el) => {
                sectionRefs.current["cara-penggunaan"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  03
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Cara Kami Menggunakan Data
                </h2>
              </div>
              <ul className="space-y-2 pl-5 list-disc marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Kalkulasi Burnout Risk Index:</strong> Menggabungkan beban SKS/ujian, durasi layar, durasi tidur, dan jeda aktif terverifikasi menjadi skor harian yang mudah dipahami.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Rekomendasi AI Coach Kontekstual:</strong> Menyusun arahan peregangan ringan–sedang dan pengingat jeda sesuai keluhan atau kondisi kelelahan Anda.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Pengingat &amp; Gamifikasi Sehat:</strong> Mengirim notifikasi pengingat jeda aktif (jika diizinkan) serta menghitung streak dan progres maskot pendamping.
                </li>
              </ul>
            </section>

            {/* 04. Cookies dan Teknologi Pelacakan */}
            <section
              ref={(el) => {
                sectionRefs.current["cookies-pelacakan"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  04
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Cookies dan Teknologi Pelacakan
                </h2>
              </div>
              <p>
                CampusFlow tidak menggunakan cookie iklan pihak ketiga. Teknologi penyimpanan dan sensor yang dipakai terbatas pada fungsi aplikasi berikut:
              </p>
              <ul className="space-y-2 pl-5 list-disc marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Penyimpanan Lokal Browser (localStorage):</strong> Menyimpan token sesi login, preferensi izin privasi, dan cache status tema/sesi agar tidak perlu mengatur ulang setiap membuka halaman.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Page Visibility &amp; Log Daya OS (Opt-In):</strong> Jika Anda mengizinkan, sistem membaca timestamp <em>Boot/Wake/Sleep/Shutdown</em> dan status tab aktif untuk menghitung durasi layar dan estimasi Tidur Semalam otomatis.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Kamera On-Demand MediaPipe WebGL/WASM (2 Menit):</strong> Kamera default <strong>OFF</strong> dan hanya aktif saat Anda menekan tombol <strong>Active Break</strong>. Seluruh pemindaian pose berjalan 100% lokal di browser Anda.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Sensor Gerak Pedometer (Opt-In):</strong> Menggunakan akselerometer perangkat (<em>DeviceMotionEvent</em>) untuk validasi langkah dan aktivitas fisik secara akurat.
                </li>
              </ul>
            </section>

            {/* 05. Pihak Ketiga yang Kami Gunakan */}
            <section
              ref={(el) => {
                sectionRefs.current["pihak-ketiga"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  05
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Pihak Ketiga yang Kami Gunakan
                </h2>
              </div>
              <p>
                Untuk menjalankan fitur tertentu, CampusFlow dapat terhubung dengan layanan pendukung berikut secara minimal:
              </p>
              <ul className="space-y-2 pl-5 list-disc marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Mesin AI (Ollama / Gemini API):</strong> Digunakan untuk analisis konsultasi AI Coach atau ekstraksi teks jadwal KRS sementara di RAM tanpa menyertakan video atau kata sandi Anda.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Layanan Push Browser (FCM / Mozilla / Apple Push):</strong> Hanya menyalurkan payload notifikasi pengingat terenkripsi apabila Anda mengaktifkan izin Web Push.
                </li>
              </ul>
            </section>

            {/* 06. Retensi Data */}
            <section
              ref={(el) => {
                sectionRefs.current["retensi-data"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  06
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Retensi Data
                </h2>
              </div>
              <ul className="space-y-2 pl-5 list-disc marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Data Akun &amp; Riwayat Harian:</strong> Disimpan selama akun Anda aktif agar tren 7–14 hari dan perhitungan burnout tetap akurat, hingga Anda menghapusnya secara mandiri.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Berkas PDF KRS:</strong> Diproses sementara di memori RAM server (alur <em>Preview &rarr; Confirm</em>) dan langsung dibuang begitu jadwal selesai diekstrak.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Sesi Akun Demo:</strong> Data akun demo bersifat terisolasi dan dibersihkan secara berkala oleh sistem setelah masa sesi berakhir.
                </li>
              </ul>
            </section>

            {/* 07. Keamanan Data */}
            <section
              ref={(el) => {
                sectionRefs.current["keamanan-data"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  07
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Keamanan Data
                </h2>
              </div>
              <ul className="space-y-2 pl-5 list-disc marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Autentikasi &amp; Isolasi JWT:</strong> Setiap permintaan API dilindungi JSON Web Token (JWT) terverifikasi dan terisolasi per akun pengguna.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Enkripsi Transport &amp; Hashing Password:</strong> Kredensial kata sandi disimpan dalam bentuk hash terenkripsi dan komunikasi web direkomendasikan berjalan melalui HTTPS.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Batasan Layanan:</strong> Rekomendasi AI Coach bertujuan mendukung pencegahan burnout akademik dan bukan pengganti diagnosis medis atau psikolog profesional.
                </li>
              </ul>
            </section>

            {/* 08. Hak Pengguna */}
            <section
              ref={(el) => {
                sectionRefs.current["hak-pengguna"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  08
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Hak Pengguna
                </h2>
              </div>
              <p>
                Anda berhak mengakses, mengubah, menolak, maupun menghapus data pribadi Anda kapan saja:
              </p>
              <ul className="space-y-2 pl-5 list-disc marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Kendali Izin Granular:</strong> Mengaktifkan atau menonaktifkan pelacakan OS, sensor gerak, dan Web Push kapan pun lewat menu <strong>Pengaturan</strong> (atau memilih <em>Hanya Fitur Dasar</em> saat awal masuk).
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Penghapusan Data Permanen:</strong> Menghapus seluruh riwayat aktivitas, jadwal KRS, check-in, notifikasi, dan insight AI Anda melalui endpoint <code>DELETE /api/v1/users/me/data</code> (tombol <strong>Hapus Semua Data Saya</strong>).
                </li>
              </ul>
            </section>

            {/* 09. Perubahan Kebijakan Privasi */}
            <section
              ref={(el) => {
                sectionRefs.current["perubahan-kebijakan"] = el;
              }}
              className="py-7 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  09
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Perubahan Kebijakan Privasi
                </h2>
              </div>
              <p>
                Kami dapat memperbarui Kebijakan Privasi ini sewaktu-waktu apabila terdapat penambahan fitur atau penyesuaian praktik pengelolaan data. Nomor versi kebijakan (saat ini <strong>v{PRIVACY_POLICY_VERSION}</strong>) akan diperbarui, dan apabila terdapat perubahan material, Anda akan diminta meninjau ulang persetujuan melalui modal onboarding.
              </p>
            </section>

            {/* 10. Informasi Kontak */}
            <section
              ref={(el) => {
                sectionRefs.current["informasi-kontak"] = el;
              }}
              className="pt-7 pb-2 space-y-3 scroll-mt-6"
            >
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-extrabold px-2 py-0.5 rounded-lg bg-[#CFD8C4] text-[#2F3A2E]">
                  10
                </span>
                <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                  Informasi Kontak
                </h2>
              </div>
              <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-xs leading-relaxed">
                  Jika Anda memiliki pertanyaan mengenai privasi, izin perangkat, atau permintaan klarifikasi data, hubungi tim pengelola CampusFlow melalui email resmi kami.
                </p>
                <a
                  href="mailto:support@campusflow.id"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-[#CFD8C4] border border-[#E8DDCF] text-xs font-bold text-[#2F3A2E] transition-colors shrink-0"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>support@campusflow.id</span>
                </a>
              </div>
            </section>
          </article>
        </div>

        {/* Clean Bottom Footer */}
        <footer className="px-5 sm:px-10 py-4 bg-[#FAF6F0] border-t border-[#E8DDCF] rounded-b-[1.75rem] sm:rounded-b-[2rem] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
          <p className="text-[11px] text-[#636B60] text-center sm:text-left">
            CampusFlow &bull; Kebijakan Privasi v{PRIVACY_POLICY_VERSION}
          </p>
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 sm:py-2 rounded-xl bg-white hover:bg-[#EFE8DB] text-[#2F3A2E] text-xs font-bold border border-[#E6DFD1] transition-colors cursor-pointer text-center"
            >
              Tutup
            </button>
            {onAcceptPolicy && (
              <button
                type="button"
                onClick={onAcceptPolicy}
                className="px-5 py-2.5 sm:py-2 rounded-xl bg-[#2F3A2E] hover:bg-[#232C22] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 stroke-[3]" />
                <span>{acceptLabel}</span>
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
};
