import React, { useState } from "react";
import {
  Bell,
  Camera,
  Check,
  FileText,
  Monitor,
  Settings,
  Shield,
  Sliders,
  Smartphone,
  Trash2,
  User,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  createDefaultConsent,
  getNotificationPermissionState,
  privacyConsentManager,
  requestMotionSensorPermission,
  usePrivacyConsent,
  type BrowserPermissionState,
} from "@/utils/privacyConsent";
import { subscribeWebPush, unsubscribeWebPush } from "@/utils/webPushClient";
import { PrivacyPolicyModal } from "@/components/privacy/PrivacyPolicyModal";

interface SettingsViewProps {
  onNavigateToProfile?: () => void;
  onOpenPrivacyPolicy?: () => void;
  onOpenInitialConsent?: () => void;
  onDataDeleted?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onNavigateToProfile,
  onOpenPrivacyPolicy,
  onOpenInitialConsent,
  onDataDeleted,
}) => {
  const [demoMode, setDemoMode] = useState(
    import.meta.env.VITE_DEMO_MODE === "true" || localStorage.getItem("cf_demo_mode") === "true"
  );
  const [saved, setSaved] = useState(false);
  const [localPrivacyOpen, setLocalPrivacyOpen] = useState(false);
  const [consentSavedNotice, setConsentSavedNotice] = useState(false);
  const [notifPermission, setNotifPermission] = useState<BrowserPermissionState>(() =>
    getNotificationPermissionState()
  );
  const [motionFeedback, setMotionFeedback] = useState<string | null>(null);
  const [pushFeedback, setPushFeedback] = useState<string | null>(null);
  const [isTestingPush, setIsTestingPush] = useState(false);
  const [isDeletingData, setIsDeletingData] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState<string | null>(null);

  const consent = usePrivacyConsent() ?? createDefaultConsent();

  const toggleDemoMode = () => {
    const next = !demoMode;
    setDemoMode(next);
    localStorage.setItem("cf_demo_mode", String(next));
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const updateConsentField = async (
    patch: Partial<{
      osScreenTimeAndSleepEnabled: boolean;
      motionSensorEnabled: boolean;
      pushNotificationsEnabled: boolean;
    }>
  ) => {
    await privacyConsentManager.savePreferences({
      ...consent,
      ...patch,
      coreAccepted: true,
      mode: "custom",
      updatedAt: new Date().toISOString(),
    });
    setConsentSavedNotice(true);
    setTimeout(() => setConsentSavedNotice(false), 2000);
  };

  const handleRequestNotifications = async () => {
    setPushFeedback(null);
    const subRes = await subscribeWebPush({ requestPermission: true });
    const permission = getNotificationPermissionState();
    setNotifPermission(permission);
    setPushFeedback(subRes.message);
    await updateConsentField({
      pushNotificationsEnabled: subRes.ok || permission === "granted",
    });
  };

  const handleTogglePushNotifications = async () => {
    const nextEnabled = !consent.pushNotificationsEnabled;
    setPushFeedback(null);
    await updateConsentField({ pushNotificationsEnabled: nextEnabled });
    if (nextEnabled) {
      const subRes = await subscribeWebPush({ requestPermission: true });
      setNotifPermission(getNotificationPermissionState());
      setPushFeedback(subRes.message);
    } else {
      await unsubscribeWebPush();
      setPushFeedback("Langganan Web Push dihentikan untuk perangkat ini.");
    }
  };

  const handleSendTestPush = async () => {
    setIsTestingPush(true);
    setPushFeedback(null);
    try {
      const subRes = await subscribeWebPush({ requestPermission: true });
      setNotifPermission(getNotificationPermissionState());
      if (!subRes.ok) {
        setPushFeedback(subRes.message);
        return;
      }
      const res = await api.sendTestNotification();
      if (res.sent) {
        setPushFeedback("Notifikasi tes berhasil dikirim! Cek panel notifikasi perangkat Anda.");
      } else {
        setPushFeedback(res.reason || "Gagal mengirim tes notifikasi.");
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal mengirim tes notifikasi ke perangkat.";
      setPushFeedback(msg);
    } finally {
      setIsTestingPush(false);
    }
  };

  const handleRequestMotionSensor = async () => {
    const res = await requestMotionSensorPermission();
    if (res === "granted") {
      setMotionFeedback("Sensor gerak diizinkan & aktif.");
      await updateConsentField({ motionSensorEnabled: true });
    } else if (res === "denied") {
      setMotionFeedback("Izin sensor gerak ditolak oleh browser.");
      await updateConsentField({ motionSensorEnabled: false });
    } else {
      setMotionFeedback("Browser desktop ini memakai simulasi / log manual.");
    }
  };

  const handleDeleteAllData = async () => {
    const confirmed = window.confirm(
      "Yakin ingin menghapus seluruh data aktivitas, jadwal KRS, check-in, dan konsultasi AI Coach dari akun Anda?"
    );
    if (!confirmed) return;
    setIsDeletingData(true);
    setDeleteFeedback(null);
    try {
      await api.deleteMyData();
      setDeleteFeedback("Seluruh data riwayat akun telah dihapus.");
      onDataDeleted?.();
    } catch {
      setDeleteFeedback("Gagal menghapus data di server. Coba lagi saat koneksi tersedia.");
    } finally {
      setIsDeletingData(false);
    }
  };

  const openPrivacyModal = () => {
    if (onOpenPrivacyPolicy) {
      onOpenPrivacyPolicy();
    } else {
      setLocalPrivacyOpen(true);
    }
  };

  return (
    <div className="space-y-6 w-full pb-10">
      {/* Header Banner */}
      <div className="learnova-card p-6 border-[#E8DDCF] flex items-center justify-between">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#E8DDCF] text-[#2F3A2E] flex items-center justify-center shrink-0 shadow-xs">
            <Settings className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-heading font-extrabold text-xl text-[#2F3A2E]">
              Pengaturan &amp; Privasi Perangkat
            </h2>
            <p className="text-xs text-[#636B60] mt-0.5">
              Kelola izin sensor, kebijakan privasi, mode demo 15 detik, dan kontrol data akun Anda.
            </p>
          </div>
        </div>
      </div>

      {/* User Profile Navigation Shortcut */}
      {onNavigateToProfile && (
        <div className="learnova-card p-5 border-[#E8DDCF] flex items-center justify-between gap-4 bg-white hover:border-[#CFD8C4] transition-colors">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-2xl bg-[#E8DDCF] text-[#636B60] flex items-center justify-center shrink-0 shadow-xs font-bold">
              <User className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-heading font-extrabold text-sm text-[#2F3A2E]">
                Profil &amp; Target Wellbeing
              </h3>
              <p className="text-xs text-[#636B60]">
                Kelola data profil, avatar, dan target aktivitas fisik mingguan Anda.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onNavigateToProfile}
            className="px-4 py-2 rounded-xl text-xs font-bold text-[#2F3A2E] bg-[#E8DDCF] hover:bg-[#CFD8C4] active:bg-[#CFD8C4] transition-all border border-[#E8DDCF] shadow-xs shrink-0 cursor-pointer"
          >
            Atur Profil &rarr;
          </button>
        </div>
      )}

      {/* Granular Privacy & Permissions Control Card */}
      <div className="learnova-card p-6 border-[#E8DDCF] bg-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[#E8DDCF]">
          <div className="flex items-center gap-2.5">
            <Shield className="w-5 h-5 text-[#2F3A2E]" />
            <div>
              <h3 className="font-heading font-extrabold text-sm text-[#2F3A2E]">
                Persetujuan &amp; Izin Fitur Opsional
              </h3>
              <p className="text-xs text-[#636B60]">
                Ubah izin pelacakan OS, sensor gerak, atau notifikasi browser kapan saja.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={openPrivacyModal}
              className="px-3.5 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] border border-[#E8DDCF] text-xs font-bold text-[#2F3A2E] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Kebijakan Privasi</span>
            </button>
            {onOpenInitialConsent && (
              <button
                type="button"
                onClick={onOpenInitialConsent}
                className="px-3.5 py-1.5 rounded-full bg-[#FAF6F0] hover:bg-[#CFD8C4] border border-[#E8DDCF] text-xs font-bold text-[#2F3A2E] transition-colors cursor-pointer"
              >
                Tinjau Izin Awal
              </button>
            )}
          </div>
        </div>

        {/* 1. OS Event Log & Screen Time Toggle */}
        <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-4 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Monitor className="w-4 h-4 text-[#2F3A2E] mt-0.5 shrink-0" />
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-xs text-[#2F3A2E]">
                  Pelacakan Screen Time &amp; Log Daya OS
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    consent.osScreenTimeAndSleepEnabled
                      ? "bg-[#CFD8C4] text-[#2F3A2E]"
                      : "bg-[#E8DDCF] text-[#636B60]"
                  }`}
                >
                  {consent.osScreenTimeAndSleepEnabled ? "Aktif" : "Nonaktif"}
                </span>
              </div>
              <p className="text-[11px] text-[#636B60] leading-relaxed">
                Jika dimatikan, CampusFlow berhenti membaca log daya OS (`Boot/Wake/Sleep`) dan tidak memanggil endpoint pelacakan screen time server.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={consent.osScreenTimeAndSleepEnabled}
            aria-label="Toggle Izin Pelacakan Screen Time & Log OS"
            onClick={() =>
              void updateConsentField({
                osScreenTimeAndSleepEnabled: !consent.osScreenTimeAndSleepEnabled,
              })
            }
            className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 cursor-pointer ${
              consent.osScreenTimeAndSleepEnabled
                ? "bg-[#2F3A2E] justify-end"
                : "bg-[#E8DDCF] justify-start"
            }`}
          >
            <div className="w-4 h-4 rounded-full bg-white shadow-xs" />
          </button>
        </div>

        {/* 2. Motion Sensor Permission */}
        <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Smartphone className="w-4 h-4 text-[#2F3A2E] mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-xs text-[#2F3A2E]">
                    Sensor Gerak / Pedometer (`DeviceMotionEvent`)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      consent.motionSensorEnabled
                        ? "bg-[#CFD8C4] text-[#2F3A2E]"
                        : "bg-[#E8DDCF] text-[#636B60]"
                    }`}
                  >
                    {consent.motionSensorEnabled ? "Diizinkan" : "Nonaktif"}
                  </span>
                </div>
                <p className="text-[11px] text-[#636B60] leading-relaxed">
                  Browser mobile (iOS Safari &amp; Chrome Android) memerlukan HTTPS (`$env:VITE_HTTPS=&quot;true&quot;`) untuk menguji akselerometer secara langsung.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={consent.motionSensorEnabled}
              aria-label="Toggle Izin Sensor Gerak Pedometer"
              onClick={() =>
                void updateConsentField({
                  motionSensorEnabled: !consent.motionSensorEnabled,
                })
              }
              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 cursor-pointer ${
                consent.motionSensorEnabled
                  ? "bg-[#2F3A2E] justify-end"
                  : "bg-[#E8DDCF] justify-start"
              }`}
            >
              <div className="w-4 h-4 rounded-full bg-white shadow-xs" />
            </button>
          </div>
          <div className="pl-7 flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => void handleRequestMotionSensor()}
              className="px-3 py-1.5 rounded-full bg-white hover:bg-[#CFD8C4] border border-[#E8DDCF] text-[11px] font-bold text-[#2F3A2E] transition-colors cursor-pointer"
            >
              Uji &amp; Aktifkan Sensor Gerak Browser
            </button>
            {motionFeedback && (
              <span className="text-[11px] text-[#526053] font-medium">{motionFeedback}</span>
            )}
          </div>
        </div>

        {/* 3. Push Notification Permission */}
        <div className="rounded-2xl bg-[#FAF6F0] border border-[#E8DDCF] p-4 space-y-2.5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Bell className="w-4 h-4 text-[#2F3A2E] mt-0.5 shrink-0" />
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-xs text-[#2F3A2E]">
                    Notifikasi Pengingat Jeda Aktif (Web Push)
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      consent.pushNotificationsEnabled && notifPermission === "granted"
                        ? "bg-[#CFD8C4] text-[#2F3A2E]"
                        : "bg-[#E8DDCF] text-[#636B60]"
                    }`}
                  >
                    {notifPermission === "granted"
                      ? "Browser Mengizinkan"
                      : notifPermission === "denied"
                      ? "Ditolak Browser"
                      : notifPermission === "unsupported"
                      ? "Tidak Didukung"
                      : "Belum Diminta"}
                  </span>
                </div>
                <p className="text-[11px] text-[#636B60] leading-relaxed">
                  Pengingat jeda sehat ketika waktu fokus panjang selesai atau check-in belum diisi.
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={consent.pushNotificationsEnabled}
              aria-label="Toggle Izin Notifikasi Web Push"
              onClick={() => void handleTogglePushNotifications()}
              className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 cursor-pointer ${
                consent.pushNotificationsEnabled
                  ? "bg-[#2F3A2E] justify-end"
                  : "bg-[#E8DDCF] justify-start"
              }`}
            >
              <div className="w-4 h-4 rounded-full bg-white shadow-xs" />
            </button>
          </div>
          <div className="pl-7 flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => void handleRequestNotifications()}
              className="px-3 py-1.5 rounded-full bg-white hover:bg-[#CFD8C4] border border-[#E8DDCF] text-[11px] font-bold text-[#2F3A2E] transition-colors cursor-pointer"
            >
              Minta Izin &amp; Daftarkan Perangkat
            </button>
            <button
              type="button"
              disabled={isTestingPush}
              onClick={() => void handleSendTestPush()}
              className="px-3 py-1.5 rounded-full bg-[#CFD8C4] hover:bg-[#BCC8AE] disabled:opacity-60 border border-[#BCC8AE] text-[11px] font-bold text-[#2F3A2E] transition-colors cursor-pointer"
            >
              {isTestingPush ? "Mengirim Tes..." : "Kirim Tes Notifikasi ke Perangkat"}
            </button>
            {pushFeedback && (
              <span className="text-[11px] font-semibold text-[#2F3A2E] w-full">{pushFeedback}</span>
            )}
          </div>
        </div>

        {/* Camera Guarantee Notice */}
        <div className="rounded-2xl bg-white border border-[#E8DDCF] p-4 flex items-start gap-3">
          <Camera className="w-4 h-4 text-[#2F3A2E] mt-0.5 shrink-0" />
          <div className="space-y-1 text-xs">
            <span className="font-bold text-[#2F3A2E] block">
              Kamera On-Demand 2 Menit (Zero Continuous Camera)
            </span>
            <p className="text-[11px] text-[#636B60] leading-relaxed">
              Kamera selalu <strong>OFF</strong> secara default dan baru meminta izin browser saat Anda menekan tombol <strong>Active Break</strong>. Seluruh deteksi pose berjalan lokal melalui MediaPipe WebGL/WASM tanpa upload foto/video.
            </p>
          </div>
        </div>

        {consentSavedNotice && (
          <p className="text-xs text-[#2F3A2E] font-extrabold flex items-center gap-1">
            <Check className="w-4 h-4 text-[#2F3A2E]" /> Preferensi privasi berhasil disimpan!
          </p>
        )}
      </div>

      {/* Demo Mode Toggle */}
      <div className="learnova-card p-6 bg-[#E8DDCF]/40 border-[#E7DCCF] space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#2F3A2E]" />
              <h3 className="font-heading font-extrabold text-sm text-[#2F3A2E] uppercase tracking-wide">
                Mode Uji Coba Cepat (15 Detik)
              </h3>
            </div>
            <p className="text-xs text-[#2F3A2E]/80 mt-1 leading-relaxed">
              Mempercepat waktu batas duduk dari <strong>50 menit</strong> menjadi <strong>15 detik</strong> untuk keperluan demonstrasi jeda istirahat aktif di depan penguji.
            </p>
          </div>

          <button
            type="button"
            onClick={toggleDemoMode}
            aria-label="Toggle Mode Uji Coba Cepat"
            className={`w-12 h-6 flex items-center rounded-full p-1 transition-colors shrink-0 cursor-pointer ${
              demoMode ? "bg-[#CFD8C4] justify-end" : "bg-[#E8DDCF] justify-start"
            }`}
          >
            <div className="w-4 h-4 rounded-full bg-white shadow-xs" />
          </button>
        </div>

        {saved && (
          <p className="text-xs text-[#2F3A2E] font-extrabold flex items-center gap-1 pt-1">
            <Check className="w-4 h-4 text-[#2F3A2E]" /> Preferensi berhasil diperbarui!
          </p>
        )}
      </div>

      {/* Data Deletion Right */}
      <div className="learnova-card p-6 border-[#E8DDCF] bg-white space-y-3">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="space-y-1 max-w-xl">
            <div className="flex items-center gap-2 text-xs font-bold text-[#2F3A2E]">
              <Trash2 className="w-4 h-4 text-[#2F3A2E]" />
              <span>Hak Penghapusan Data Penuh</span>
            </div>
            <p className="text-xs text-[#636B60] leading-relaxed">
              Anda dapat menghapus seluruh riwayat check-in, jadwal kuliah, sesi peregangan, dan konsultasi AI Coach secara permanen dari akun Anda kapan saja.
            </p>
          </div>
          <button
            type="button"
            disabled={isDeletingData}
            onClick={() => void handleDeleteAllData()}
            className="px-4 py-2 rounded-xl bg-[#FAF6F0] hover:bg-rose-50 border border-[#E8DDCF] hover:border-rose-200 text-xs font-bold text-[#2F3A2E] hover:text-rose-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            {isDeletingData ? "Menghapus..." : "Hapus Semua Data Saya"}
          </button>
        </div>
        {deleteFeedback && (
          <p className="text-xs font-bold text-[#2F3A2E]">{deleteFeedback}</p>
        )}
      </div>

      {!onOpenPrivacyPolicy && (
        <PrivacyPolicyModal
          isOpen={localPrivacyOpen}
          onClose={() => setLocalPrivacyOpen(false)}
        />
      )}
    </div>
  );
};
