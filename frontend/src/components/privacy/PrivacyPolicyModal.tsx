import React from "react";
import {
  Bell,
  Camera,
  Check,
  Database,
  FileText,
  Lock,
  Monitor,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import { PRIVACY_POLICY_VERSION } from "@/utils/privacyConsent";

export interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAcceptPolicy?: () => void;
  acceptLabel?: string;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
  onAcceptPolicy,
  acceptLabel = "Saya Mengerti & Setuju",
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-policy-modal-title"
    >
      <div className="bg-[#FDFBF8] border border-[#E6DFD1] rounded-[1.85rem] max-w-2xl w-full max-h-[88vh] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-[#FAF6F0] border-b border-[#E8DDCF] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#2F3A2E] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3
                  id="privacy-policy-modal-title"
                  className="font-heading font-extrabold text-base sm:text-lg text-[#2F3A2E] leading-tight"
                >
                  Kebijakan Privasi &amp; Transparansi Data CampusFlow
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-[#CFD8C4] text-[#2F3A2E] text-[10px] font-bold">
                  v{PRIVACY_POLICY_VERSION}
                </span>
              </div>
              <p className="text-[11px] text-[#636B60] mt-0.5">
                Dirancang dengan prinsip privasi edge, minimalisasi data, dan kendali penuh di tangan mahasiswa.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Kebijakan Privasi"
            className="w-9 h-9 rounded-full bg-white hover:bg-[#EAE4D7] border border-[#E8DDCF] text-[#2F3A2E] flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-3.5 text-xs text-[#2F3A2E] leading-relaxed">
          {/* Summary Box: What is collected vs NEVER collected */}
          <div className="rounded-2xl bg-white border border-[#E8DDCF] p-4 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <p className="font-heading font-extrabold text-[#2F3A2E] flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5 text-[#365338]" />
                <span>Data yang Dikumpulkan</span>
              </p>
              <ul className="space-y-1 text-[#526053] list-disc pl-4">
                <li>Identitas akun (nama, NIM, prodi, email kampus).</li>
                <li>Jadwal kuliah / SKS &amp; tanggal ujian yang Anda konfirmasi.</li>
                <li>Check-in harian (durasi tidur, skor stres PSS-4, aktivitas fisik).</li>
                <li>Riwayat konsultasi AI Coach &amp; status penyelesaian jeda aktif.</li>
              </ul>
            </div>

            <div className="space-y-1.5 sm:border-l sm:border-[#E8DDCF] sm:pl-3.5">
              <p className="font-heading font-extrabold text-[#2F3A2E] flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-[#365338]" />
                <span>Yang TIDAK Pernah Disimpan</span>
              </p>
              <ul className="space-y-1 text-[#526053] list-disc pl-4">
                <li><strong>Tanpa screenshot</strong>, isi layar, atau judul tab/aplikasi.</li>
                <li><strong>Tanpa keylogger</strong> / pembacaan ketukan keyboard Anda.</li>
                <li><strong>Tanpa upload video/foto</strong> kamera ke server mana pun.</li>
                <li><strong>Tanpa simpan file PDF KRS</strong> di disk penyimpanan server.</li>
              </ul>
            </div>
          </div>

          {/* 1. Screen Time & OS Event Log */}
          <div className="bg-white rounded-2xl p-4 border border-[#E8DDCF] space-y-1.5">
            <div className="flex items-center gap-2 font-heading font-extrabold text-[#2F3A2E]">
              <Monitor className="w-4 h-4 text-[#365338]" />
              <span>1. Pelacakan Screen Time Pasif &amp; Log Daya OS (Opsional)</span>
            </div>
            <p className="text-[#526053]">
              Jika diaktifkan, CampusFlow membaca timestamp event daya sistem (Boot, Wake, Sleep, Shutdown, dan status idle input) serta <em>Page Visibility API</em> untuk menghitung durasi penggunaan layar lintas aplikasi dan mengestimasi durasi <strong>Tidur Semalam</strong> dari jeda mati/tidur malam ke bangun pagi. Fitur ini <strong>tidak pernah membaca konten layar, judul jendela aplikasi, ataupun keystroke</strong>.
            </p>
          </div>

          {/* 2. On-Demand Camera */}
          <div className="bg-white rounded-2xl p-4 border border-[#E8DDCF] space-y-1.5">
            <div className="flex items-center gap-2 font-heading font-extrabold text-[#2F3A2E]">
              <Camera className="w-4 h-4 text-[#365338]" />
              <span>2. Kamera On-Demand 2 Menit — Prinsip Zero Continuous Camera</span>
            </div>
            <p className="text-[#526053]">
              Secara bawaan kamera selalu <strong>OFF</strong> dan izinnya tidak diminta saat membuka aplikasi. Kamera baru diminta oleh browser saat Anda menekan tombol <strong>Active Break (2 Menit)</strong> di VisionLab atau Workstation. Seluruh deteksi kerangka tubuh diproses <strong>100% lokal di browser melalui MediaPipe WebGL/WASM</strong>; tidak ada video maupun gambar wajah yang dikirim ke server.
            </p>
          </div>

          {/* 3. KRS PDF RAM-only */}
          <div className="bg-white rounded-2xl p-4 border border-[#E8DDCF] space-y-1.5">
            <div className="flex items-center gap-2 font-heading font-extrabold text-[#2F3A2E]">
              <FileText className="w-4 h-4 text-[#365338]" />
              <span>3. Upload PDF KRS (Pemrosesan RAM Sementara: Preview &rarr; Confirm)</span>
            </div>
            <p className="text-[#526053]">
              Saat Anda mengunggah KRS PDF, berkas hanya dibaca di memori kerja (RAM) sementara untuk mengekstrak daftar mata kuliah dan tidak pernah disimpan ke hard disk server. Hanya jadwal terstruktur yang Anda tinjau dan konfirmasi yang masuk ke akun Anda.
            </p>
          </div>

          {/* 4. Pedometer & Push */}
          <div className="bg-white rounded-2xl p-4 border border-[#E8DDCF] space-y-1.5">
            <div className="flex items-center gap-2 font-heading font-extrabold text-[#2F3A2E]">
              <Smartphone className="w-4 h-4 text-[#365338]" />
              <span>4. Sensor Gerak (Pedometer) &amp; Notifikasi Web Push (Opsional)</span>
            </div>
            <p className="text-[#526053]">
              Akses akselerometer perangkat (<em>DeviceMotionEvent</em>) hanya digunakan saat pelacak langkah/aktivitas dinyalakan dan dilengkapi validasi batas biomekanik wajar. Izin notifikasi <Bell className="w-3 h-3 inline text-[#365338]" /> Web Push semata-mata dipakai untuk pengingat jeda peregangan &amp; check-in bila Anda mengizinkannya.
            </p>
          </div>

          {/* 5. AI Coach, Security, Retention & Deletion */}
          <div className="bg-white rounded-2xl p-4 border border-[#E8DDCF] space-y-1.5">
            <div className="flex items-center gap-2 font-heading font-extrabold text-[#2F3A2E]">
              <Trash2 className="w-4 h-4 text-[#365338]" />
              <span>5. AI Coach, Keamanan JWT, Retensi &amp; Hak Hapus Data Penuh</span>
            </div>
            <p className="text-[#526053]">
              Sesi Anda diamankan dengan token <strong>JWT terenkripsi per akun</strong> agar data antar mahasiswa tetap terisolasi. Data konsultasi AI Coach tidak digunakan sebagai alat diagnosis medis atau psikologis. Anda berhak mencabut izin opsional maupun menghapus seluruh riwayat aktivitas, check-in, jadwal, dan insight AI kapan saja lewat <strong>Pengaturan &rarr; Hapus Semua Data Saya</strong> (<code>DELETE /api/v1/users/me/data</code>).
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-white border-t border-[#E8DDCF] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#FAF6F0] hover:bg-[#EFE8DB] text-[#2F3A2E] text-xs font-bold border border-[#E6DFD1] transition-colors cursor-pointer"
          >
            Tutup
          </button>
          {onAcceptPolicy && (
            <button
              type="button"
              onClick={onAcceptPolicy}
              className="px-5 py-2 rounded-xl bg-[#2F3A2E] hover:bg-[#232C22] text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Check className="w-3.5 h-3.5 stroke-[3]" />
              <span>{acceptLabel}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
