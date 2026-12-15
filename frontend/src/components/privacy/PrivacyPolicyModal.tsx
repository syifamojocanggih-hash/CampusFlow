import React, { useRef, useState } from "react";
import {
  Camera,
  Check,
  FileText,
  GraduationCap,
  Info,
  Lock,
  Mail,
  Monitor,
  ShieldCheck,
  UserCheck,
  X,
} from "lucide-react";
import { PRIVACY_POLICY_VERSION } from "@/utils/privacyConsent";

export interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAcceptPolicy?: () => void;
  acceptLabel?: string;
}

type PolicySectionId =
  | "introduction"
  | "data-collection"
  | "never-collected"
  | "camera-sensors"
  | "krs-screen"
  | "user-rights"
  | "security-measures"
  | "contact-info";

const TOC_ITEMS: Array<{
  id: PolicySectionId;
  label: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: "introduction", label: "Pendahuluan", Icon: Info },
  { id: "data-collection", label: "Pengumpulan Data", Icon: FileText },
  { id: "never-collected", label: "Tidak Pernah Disimpan", Icon: Lock },
  { id: "camera-sensors", label: "Kamera & Sensor", Icon: Camera },
  { id: "krs-screen", label: "KRS PDF & Layar OS", Icon: Monitor },
  { id: "user-rights", label: "Hak Pengguna", Icon: UserCheck },
  { id: "security-measures", label: "Langkah Keamanan", Icon: ShieldCheck },
  { id: "contact-info", label: "Informasi Kontak", Icon: Mail },
];

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  onAcceptPolicy,
  acceptLabel = "Saya Mengerti & Setuju",
}) => {
  const [activeSection, setActiveSection] = useState<PolicySectionId>("introduction");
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
      className="fixed inset-0 z-[70] bg-[#EFE9DE]/90 backdrop-blur-xs overflow-y-auto p-3 sm:p-6 md:p-8 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-policy-modal-title"
    >
      <div className="max-w-[940px] mx-auto bg-[#FDFBF8] rounded-[2rem] border border-[#E6DFD1] shadow-2xl overflow-hidden">
        {/* Top Hero Header Banner */}
        <header className="bg-[#243225] text-white relative overflow-hidden px-6 sm:px-10 pt-5 pb-12 sm:pb-16 rounded-b-[1.75rem]">
          {/* Subtle botanical hillside silhouette */}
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
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-[#FAF6F0] text-[#243225] flex items-center justify-center shrink-0">
                <GraduationCap className="w-4 h-4" />
              </div>
              <span className="font-heading font-extrabold text-sm sm:text-base tracking-tight">
                CampusFlow
              </span>
              <span className="px-2 py-0.5 rounded-full bg-white/15 text-[#E8EEDF] text-[10px] font-semibold">
                v{PRIVACY_POLICY_VERSION}
              </span>
            </div>

            <div className="flex items-center gap-2">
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

          {/* Centered Title & Subtitle */}
          <div className="relative z-10 text-center max-w-xl mx-auto mt-8 sm:mt-10 space-y-2.5">
            <h1
              id="privacy-policy-modal-title"
              className="font-heading font-extrabold text-3xl sm:text-[2.5rem] tracking-tight text-white leading-tight"
            >
              Kebijakan Privasi
            </h1>
            <p className="text-xs sm:text-sm text-[#D6E0D3] leading-relaxed">
              Bagaimana CampusFlow Mengumpulkan, Menggunakan, dan Melindungi Informasi Anda
            </p>
          </div>
        </header>

        {/* Two-Column Editorial Document Body */}
        <div className="px-6 sm:px-10 md:px-12 py-10 sm:py-12 grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12">
          {/* Left Sticky Sidebar: Table of Contents */}
          <aside className="md:col-span-4">
            <div className="md:sticky md:top-6 space-y-3">
              <p className="text-xs font-heading font-extrabold text-[#2F3A2E] tracking-wide px-1">
                Daftar Isi
              </p>
              <nav aria-label="Daftar Isi Kebijakan Privasi" className="space-y-1">
                {TOC_ITEMS.map(({ id, label, Icon }) => {
                  const isActive = activeSection === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => scrollToSection(id)}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-left text-xs transition-colors cursor-pointer ${
                        isActive
                          ? "bg-[#2F3A2E] text-white font-bold shadow-2xs"
                          : "text-[#526053] hover:text-[#2F3A2E] hover:bg-[#FAF6F0] font-medium"
                      }`}
                    >
                      <Icon
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isActive ? "text-[#CFD8C4]" : "text-[#7A8277]"
                        }`}
                      />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
          </aside>

          {/* Right Main Content Column */}
          <article className="md:col-span-8 space-y-9 text-[13px] sm:text-[13.5px] leading-[1.7] text-[#526053]">
            {/* 1. Introduction */}
            <section
              ref={(el) => {
                sectionRefs.current.introduction = el;
              }}
              className="space-y-3 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-xl sm:text-[1.35rem] text-[#2F3A2E]">
                Selamat datang di kebijakan privasi kami!
              </h2>
              <p>
                Di CampusFlow, kami menjaga privasi mahasiswa dengan serius. Kebijakan ini menjelaskan bagaimana kami mengumpulkan, menggunakan, memproses secara lokal di perangkat, dan melindungi data Anda saat menggunakan aplikasi maupun fitur sensor CampusFlow.
              </p>
              <p>
                Komitmen kami berakar pada prinsip transparansi dan minimalisasi data. Anda memegang kendali penuh atas izin sensor perangkat serta hak penghapusan riwayat data kapan saja.
              </p>
            </section>

            {/* 2. Data Collection */}
            <section
              ref={(el) => {
                sectionRefs.current["data-collection"] = el;
              }}
              className="space-y-4 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Pengumpulan Data:
              </h2>

              <div className="space-y-3">
                <p className="font-bold text-[#2F3A2E]">
                  1. Informasi yang Anda Berikan Secara Langsung:
                </p>
                <ul className="space-y-2.5 pl-6 list-[circle] marker:text-[#8C948A]">
                  <li>
                    <strong className="text-[#2F3A2E]">Informasi Akun:</strong> Nama lengkap, NIM, program studi, email kampus, serta preferensi target aktivitas mingguan saat Anda mendaftar atau masuk.
                  </li>
                  <li>
                    <strong className="text-[#2F3A2E]">Jadwal &amp; Data Kesejahteraan:</strong> Jadwal kuliah (SKS dan tanggal ujian hasil konfirmasi), check-in harian (durasi tidur, skor stres PSS-4), aktivitas fisik, serta pesan konsultasi AI Coach.
                  </li>
                  <li>
                    <strong className="text-[#2F3A2E]">Preferensi Izin:</strong> Pilihan persetujuan privasi dan konfigurasi pengingat jeda istirahat Anda.
                  </li>
                </ul>
              </div>

              <div className="space-y-3 pt-1">
                <p className="font-bold text-[#2F3A2E]">
                  2. Informasi yang Dikumpulkan Secara Otomatis (Opsional / Opt-In):
                </p>
                <ul className="space-y-2.5 pl-6 list-[circle] marker:text-[#8C948A]">
                  <li>
                    <strong className="text-[#2F3A2E]">Log Daya OS &amp; Screen Time Pasif:</strong> Timestamp event daya sistem (<em>Boot</em>, <em>Wake</em>, <em>Sleep</em>, <em>Shutdown</em>, serta batas idle input) dan <em>Page Visibility API</em> untuk menghitung durasi layar dan estimasi Tidur Semalam otomatis.
                  </li>
                  <li>
                    <strong className="text-[#2F3A2E]">Sensor Gerak Pedometer:</strong> Pembacaan akselerometer perangkat (<em>DeviceMotionEvent</em>) saat fitur penghitung langkah dijalankan dengan validasi biomekanik batas wajar.
                  </li>
                </ul>
              </div>
            </section>

            {/* 3. Data Never Collected */}
            <section
              ref={(el) => {
                sectionRefs.current["never-collected"] = el;
              }}
              className="space-y-3 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Data yang Tidak Pernah Dikumpulkan:
              </h2>
              <p>
                Sesuai arsitektur privasi-utama CampusFlow, sistem kami secara teknis <strong>tidak pernah</strong> mengumpulkan atau menyimpan data sensitif berikut:
              </p>
              <ul className="space-y-2.5 pl-6 list-[circle] marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Tanpa screenshot atau isi layar:</strong> Kami tidak pernah merekam tampilan layar, dokumen yang Anda buka, maupun judul tab/aplikasi lain.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Tanpa keylogger:</strong> CampusFlow hanya membaca durasi waktu idle tanpa mencatat teks ketukan keyboard di aplikasi mana pun.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Tanpa upload foto atau video kamera:</strong> Frame kamera tidak pernah dikirim ke server ataupun disimpan di database.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Tanpa penyimpanan file PDF KRS di disk:</strong> Berkas PDF KRS hanya diolah sementara di memori RAM.
                </li>
              </ul>
            </section>

            {/* 4. Camera & Sensors */}
            <section
              ref={(el) => {
                sectionRefs.current["camera-sensors"] = el;
              }}
              className="space-y-3 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Kamera On-Demand &amp; Sensor Perangkat:
              </h2>
              <ul className="space-y-2.5 pl-6 list-[circle] marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Prinsip Zero Continuous Camera (2 Menit):</strong> Kamera selalu dalam kondisi <strong>OFF</strong> secara default dan tidak meminta izin saat pengguna baru masuk. Kamera baru aktif ketika tombol <strong>Active Break (2 Menit)</strong> ditekan di VisionLab atau Workstation, lalu seluruh analisis kerangka tubuh dijalankan <strong>100% lokal di browser melalui MediaPipe WebGL/WASM</strong>.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Web Push &amp; Akselerometer:</strong> Bersifat opsional sepenuhnya. Pengguna dapat menolak semuanya via tombol <em>Hanya Fitur Dasar</em> saat awal masuk tanpa kehilangan akses dashboard utama.
                </li>
              </ul>
            </section>

            {/* 5. KRS PDF & Screen Time */}
            <section
              ref={(el) => {
                sectionRefs.current["krs-screen"] = el;
              }}
              className="space-y-3 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Pemrosesan KRS PDF &amp; Log Layar OS:
              </h2>
              <ul className="space-y-2.5 pl-6 list-[circle] marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Alur Preview &rarr; Confirm (RAM-Only):</strong> File PDF KRS yang diunggah diekstrak sementara di RAM server dan langsung dibersihkan setelah daftar mata kuliah ditampilkan untuk Anda konfirmasi.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Kendali Endpoint Screen Time:</strong> Bila izin pelacakan OS dimatikan, CampusFlow berhenti mengirim dan menarik log aktivitas dari endpoint OS Event Log (`/api/v1/os-lock/screentime` &amp; `/history`).
                </li>
              </ul>
            </section>

            {/* 6. User Rights */}
            <section
              ref={(el) => {
                sectionRefs.current["user-rights"] = el;
              }}
              className="space-y-3 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Hak Penuh Pengguna:
              </h2>
              <p>
                Mahasiswa berhak meninjau dan mengubah izin opsional kapan saja di halaman <strong>Pengaturan</strong>, serta berhak menghapus seluruh data riwayat aktivitas, check-in, jadwal, dan insight AI secara permanen melalui <code>DELETE /api/v1/users/me/data</code> (tombol <strong>Hapus Semua Data Saya</strong>).
              </p>
            </section>

            {/* 7. Security Measures */}
            <section
              ref={(el) => {
                sectionRefs.current["security-measures"] = el;
              }}
              className="space-y-3 scroll-mt-6"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Langkah Keamanan &amp; Retensi Data:
              </h2>
              <ul className="space-y-2.5 pl-6 list-[circle] marker:text-[#8C948A]">
                <li>
                  <strong className="text-[#2F3A2E]">Autentikasi &amp; Isolasi JWT:</strong> Seluruh permintaan data akun dilindungi JSON Web Token (JWT) dan terisolasi per pengguna.
                </li>
                <li>
                  <strong className="text-[#2F3A2E]">Bukan Alat Diagnosis Medis:</strong> Rekomendasi AI Coach disusun dalam batas intensitas ringan&ndash;sedang untuk pencegahan burnout, bukan sebagai pengganti tenaga medis atau psikolog profesional.
                </li>
              </ul>
            </section>

            {/* 8. Contact Info */}
            <section
              ref={(el) => {
                sectionRefs.current["contact-info"] = el;
              }}
              className="space-y-2.5 scroll-mt-6 pb-2"
            >
              <h2 className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E]">
                Informasi Kontak:
              </h2>
              <p>
                Jika Anda memiliki pertanyaan terkait perlindungan data atau ingin mengajukan klarifikasi privasi, hubungi tim kami melalui <strong>support@campusflow.id</strong>.
              </p>
            </section>
          </article>
        </div>

        {/* Clean Bottom Footer */}
        <footer className="px-6 sm:px-10 py-4 bg-[#FAF6F0] border-t border-[#E8DDCF] flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-[#636B60]">
            CampusFlow &bull; Kebijakan Privasi v{PRIVACY_POLICY_VERSION}
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white hover:bg-[#EFE8DB] text-[#2F3A2E] text-xs font-bold border border-[#E6DFD1] transition-colors cursor-pointer"
            >
              Tutup
            </button>
            {onAcceptPolicy && (
              <button
                type="button"
                onClick={onAcceptPolicy}
                className="px-5 py-2 rounded-xl bg-[#2F3A2E] hover:bg-[#232C22] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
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
