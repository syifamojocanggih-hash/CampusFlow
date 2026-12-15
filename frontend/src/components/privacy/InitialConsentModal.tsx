import React, { useEffect, useState } from "react";
import {
  Bell,
  Camera,
  Check,
  FileText,
  Monitor,
  ShieldCheck,
  Smartphone,
  Sparkles,
  X,
} from "lucide-react";
import {
  createBasicOnlyConsent,
  createDefaultConsent,
  getNotificationPermissionState,
  requestBrowserNotificationPermission,
  requestMotionSensorPermission,
  type BrowserPermissionState,
  type PrivacyConsentPreferences,
} from "@/utils/privacyConsent";
import { subscribeWebPush } from "@/utils/webPushClient";

export interface InitialConsentModalProps {
  isOpen: boolean;
  initialConsent?: PrivacyConsentPreferences | null;
  onComplete: (preferences: PrivacyConsentPreferences) => void;
  onOpenPrivacyPolicy: () => void;
  allowDismiss?: boolean;
  onDismiss?: () => void;
}

export const InitialConsentModal: React.FC<InitialConsentModalProps> = ({
  isOpen,
  initialConsent,
  onComplete,
  onOpenPrivacyPolicy,
  allowDismiss = false,
  onDismiss,
}) => {
  const [coreAccepted, setCoreAccepted] = useState<boolean>(
    initialConsent?.coreAccepted ?? true
  );
  const [osScreenTimeEnabled, setOsScreenTimeEnabled] = useState<boolean>(
    initialConsent?.osScreenTimeAndSleepEnabled ?? true
  );
  const [motionSensorEnabled, setMotionSensorEnabled] = useState<boolean>(
    initialConsent?.motionSensorEnabled ?? true
  );
  const [pushEnabled, setPushEnabled] = useState<boolean>(
    initialConsent?.pushNotificationsEnabled ?? false
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notifStatus, setNotifStatus] = useState<BrowserPermissionState>(() =>
    getNotificationPermissionState()
  );
  const [motionStatus, setMotionStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCoreAccepted(initialConsent?.coreAccepted ?? true);
    setOsScreenTimeEnabled(initialConsent?.osScreenTimeAndSleepEnabled ?? true);
    setMotionSensorEnabled(initialConsent?.motionSensorEnabled ?? true);
    setPushEnabled(initialConsent?.pushNotificationsEnabled ?? false);
    setErrorMsg(null);
    setMotionStatus(null);
    setNotifStatus(getNotificationPermissionState());
  }, [isOpen, initialConsent]);

  if (!isOpen) return null;

  const requireCoreConsent = (): boolean => {
    if (!coreAccepted) {
      setErrorMsg(
        "Persetujuan fungsi inti & Kebijakan Privasi diperlukan untuk menggunakan fitur utama CampusFlow."
      );
      return false;
    }
    setErrorMsg(null);
    return true;
  };

  const handleSaveCustom = () => {
    if (!requireCoreConsent()) return;
    onComplete(
      createDefaultConsent({
        coreAccepted: true,
        osScreenTimeAndSleepEnabled: osScreenTimeEnabled,
        motionSensorEnabled,
        pushNotificationsEnabled: pushEnabled,
        mode: "custom",
      })
    );
  };

  const handleBasicOnly = () => {
    if (!requireCoreConsent()) return;
    onComplete(createBasicOnlyConsent());
  };

  const handleRequestNotifications = async () => {
    const result = await requestBrowserNotificationPermission();
    setNotifStatus(result);
    if (result === "granted") {
      setPushEnabled(true);
      void subscribeWebPush({ requestPermission: false });
    } else if (result === "denied") {
      setPushEnabled(false);
    }
  };

  const handleRequestMotion = async () => {
    const result = await requestMotionSensorPermission();
    if (result === "granted") {
      setMotionSensorEnabled(true);
      setMotionStatus("Izin sensor gerak siap");
    } else if (result === "denied") {
      setMotionSensorEnabled(false);
      setMotionStatus("Izin sensor ditolak browser");
    } else {
      setMotionStatus("Perangkat desktop memakai sensor alternatif");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="initial-consent-title"
    >
      <div className="bg-[#FDFBF8] border border-[#E8DDCF] rounded-[2rem] max-w-[600px] w-full shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-5 bg-[#FAF6F0] border-b border-[#E8DDCF] flex items-start justify-between gap-3">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-[#2F3A2E] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2
                  id="initial-consent-title"
                  className="font-heading font-extrabold text-lg sm:text-xl text-[#2F3A2E] leading-tight"
                >
                  Persetujuan Privasi &amp; Izin Awal
                </h2>
              </div>
              <p className="text-xs text-[#636B60] mt-1 leading-relaxed">
                Pilih data &amp; sensor perangkat yang ingin Anda aktifkan. Semua fitur opsional dapat diubah kapan saja di Pengaturan.
              </p>
            </div>
          </div>

          {allowDismiss && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Tutup pengaturan izin awal"
              className="w-9 h-9 rounded-full bg-white hover:bg-[#EAE4D7] border border-[#E8DDCF] text-[#2F3A2E] flex items-center justify-center transition-colors cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-3.5 text-xs text-[#2F3A2E]">
          {/* Core Required Consent */}
          <div
            className={`rounded-2xl p-4 space-y-2 border transition-colors ${
              coreAccepted
                ? "bg-white border-[#BCC8AE]"
                : "bg-amber-50/40 border-amber-400"
            }`}
          >
            <div className="flex items-start gap-3">
              <button
                type="button"
                role="checkbox"
                aria-checked={coreAccepted}
                aria-label="Persetujuan Kebijakan Privasi & Fungsi Inti"
                onClick={() => {
                  setCoreAccepted((prev) => !prev);
                  if (errorMsg) setErrorMsg(null);
                }}
                className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  coreAccepted
                    ? "bg-[#2F3A2E] border-[#2F3A2E] text-white"
                    : "bg-white border-[#B9B0A0]"
                }`}
              >
                {coreAccepted && <Check className="w-3.5 h-3.5 stroke-[3]" />}
              </button>
              <div className="flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-heading font-extrabold text-sm text-[#2F3A2E]">
                    Fungsi Inti &amp; Kebijakan Privasi
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-[#FAF6F0] border border-[#E8DDCF] text-[10px] font-bold text-[#2F3A2E]">
                    Wajib untuk fungsi inti
                  </span>
                </div>
                <p className="text-[#526053] leading-relaxed">
                  Menyetujui pengolahan data akademik harian (KRS RAM-only Preview &rarr; Confirm), check-in stres PSS-4, kalkulasi Burnout Risk Index, dan konsultasi AI Coach yang terenkripsi per akun.
                </p>
              </div>
            </div>
          </div>

          {/* Optional Toggles */}
          <div className="space-y-2.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#636B60] px-1">
              Izin Opsional (Dapat Ditolak atau Diubah Kapan Saja)
            </p>

            {/* 1. OS Screen Time & Sleep */}
            <div className="rounded-2xl bg-white border border-[#E8DDCF] p-4 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-[#FAF6F0] border border-[#E8DDCF] flex items-center justify-center text-[#2F3A2E] shrink-0 mt-0.5">
                  <Monitor className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <span className="font-heading font-extrabold text-xs text-[#2F3A2E] block">
                    Pelacakan Layar &amp; Log Daya OS (Screen Time + Tidur Otomatis)
                  </span>
                  <p className="text-[11px] text-[#636B60] leading-relaxed">
                    Membaca timestamp Boot/Wake/Sleep/Idle untuk menghitung durasi layar &amp; estimasi Tidur Semalam. Tidak pernah membaca isi layar, judul app, atau ketukan keyboard.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={osScreenTimeEnabled}
                aria-label="Toggle Pelacakan Aktivitas Layar & Log Daya OS"
                onClick={() => setOsScreenTimeEnabled((prev) => !prev)}
                className={`w-11 h-6 rounded-full p-1 transition-colors flex items-center shrink-0 cursor-pointer ${
                  osScreenTimeEnabled ? "bg-[#2F3A2E] justify-end" : "bg-[#E8DDCF] justify-start"
                }`}
              >
                <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
              </button>
            </div>

            {/* 2. Motion Sensor */}
            <div className="rounded-2xl bg-white border border-[#E8DDCF] p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[#FAF6F0] border border-[#E8DDCF] flex items-center justify-center text-[#2F3A2E] shrink-0 mt-0.5">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <span className="font-heading font-extrabold text-xs text-[#2F3A2E] block">
                      Akses Sensor Gerak / Pedometer
                    </span>
                    <p className="text-[11px] text-[#636B60] leading-relaxed">
                      Menggunakan akselerometer perangkat (<em>DeviceMotionEvent</em>) untuk menghitung langkah, naik tangga, dan MET harian secara akurat.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={motionSensorEnabled}
                  aria-label="Toggle Akses Sensor Gerak dan Pedometer"
                  onClick={() => setMotionSensorEnabled((prev) => !prev)}
                  className={`w-11 h-6 rounded-full p-1 transition-colors flex items-center shrink-0 cursor-pointer ${
                    motionSensorEnabled ? "bg-[#2F3A2E] justify-end" : "bg-[#E8DDCF] justify-start"
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                </button>
              </div>
              <div className="pl-11 flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleRequestMotion()}
                  className="px-3 py-1 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] border border-[#E8DDCF] text-[11px] font-bold text-[#2F3A2E] transition-colors cursor-pointer"
                >
                  Izinkan Sensor Gerak Browser
                </button>
                {motionStatus && (
                  <span className="text-[11px] font-medium text-[#526053]">{motionStatus}</span>
                )}
              </div>
            </div>

            {/* 3. Push Notifications */}
            <div className="rounded-2xl bg-white border border-[#E8DDCF] p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-[#FAF6F0] border border-[#E8DDCF] flex items-center justify-center text-[#2F3A2E] shrink-0 mt-0.5">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div className="space-y-1">
                    <span className="font-heading font-extrabold text-xs text-[#2F3A2E] block">
                      Notifikasi Pengingat Jeda Aktif (Web Push)
                    </span>
                    <p className="text-[11px] text-[#636B60] leading-relaxed">
                      Mengirim pengingat lembut saat batas duduk atau waktunya check-in wellbeing tercapai.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pushEnabled}
                  aria-label="Toggle Notifikasi Pengingat Jeda Aktif"
                  onClick={() => setPushEnabled((prev) => !prev)}
                  className={`w-11 h-6 rounded-full p-1 transition-colors flex items-center shrink-0 cursor-pointer ${
                    pushEnabled ? "bg-[#2F3A2E] justify-end" : "bg-[#E8DDCF] justify-start"
                  }`}
                >
                  <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                </button>
              </div>
              <div className="pl-11 flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void handleRequestNotifications()}
                  className="px-3 py-1 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] border border-[#E8DDCF] text-[11px] font-bold text-[#2F3A2E] transition-colors cursor-pointer"
                >
                  Izinkan Notifikasi Browser
                </button>
                <span className="text-[11px] font-medium text-[#526053]">
                  Status:{" "}
                  {notifStatus === "granted"
                    ? "Diizinkan"
                    : notifStatus === "denied"
                    ? "Ditolak Browser"
                    : notifStatus === "unsupported"
                    ? "Tidak Didukung"
                    : "Belum Diminta"}
                </span>
              </div>
            </div>
          </div>

          {/* Special Camera Note */}
          <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-3.5 flex items-start gap-3">
            <div className="w-8 h-8 rounded-xl bg-[#CFD8C4]/70 text-[#2F3A2E] flex items-center justify-center shrink-0">
              <Camera className="w-4 h-4" />
            </div>
            <div className="space-y-0.5 text-[11px] text-[#526053] leading-relaxed">
              <p className="font-bold text-[#2F3A2E]">
                Catatan Khusus Izin Kamera (Zero Continuous Camera)
              </p>
              <p>
                Izin kamera <strong>tidak</strong> diminta sekarang. Browser baru akan meminta izin kamera ketika Anda menekan tombol <strong>Active Break (2 Menit)</strong> di Workstation &amp; Jeda, dan seluruh frame diproses 100% lokal di perangkat via MediaPipe.
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {errorMsg}
            </div>
          )}

          {/* Read Full Policy Link */}
          <div className="flex items-center justify-between pt-1 px-1">
            <button
              type="button"
              onClick={onOpenPrivacyPolicy}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#2F3A2E] underline underline-offset-2 hover:text-[#365338] cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Baca Kebijakan Privasi Lengkap</span>
            </button>
            <span className="text-[11px] text-[#636B60] flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              Kendali penuh di Pengaturan
            </span>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 bg-white border-t border-[#E8DDCF] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={handleBasicOnly}
            aria-disabled={!coreAccepted}
            className={`px-4 py-2.5 rounded-2xl border text-xs font-bold transition-colors ${
              coreAccepted
                ? "bg-[#FAF6F0] hover:bg-[#EFE8DB] border-[#E8DDCF] text-[#2F3A2E] cursor-pointer"
                : "bg-[#F2F1EE] border-[#E5E2DC] text-[#8E958D] cursor-not-allowed opacity-70"
            }`}
          >
            Hanya Fitur Dasar
          </button>
          <button
            type="button"
            onClick={handleSaveCustom}
            aria-disabled={!coreAccepted}
            className={`px-5 py-2.5 rounded-2xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors shadow-xs ${
              coreAccepted
                ? "bg-[#2F3A2E] hover:bg-[#232C22] text-white cursor-pointer"
                : "bg-[#D5D8D3] text-[#666D65] cursor-not-allowed"
            }`}
          >
            <Check className="w-3.5 h-3.5 stroke-[3]" />
            <span>Simpan Preferensi &amp; Mulai</span>
          </button>
        </div>
      </div>
    </div>
  );
};
