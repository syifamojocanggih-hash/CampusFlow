import React, { useState, useEffect } from "react";
import {
  X,
  ArrowRight,
  Zap,
  Clock,
  Eye,
  EyeOff,
  Check,
} from "lucide-react";
import { CampusFlowMark } from "@/components/BrandLogo";
import { api } from "@/lib/api";
import { PrivacyPolicyModal } from "@/components/privacy/PrivacyPolicyModal";
import type { UserProfileDTO } from "@/types";

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (user: UserProfileDTO) => void;
  defaultTab?: "login" | "register";
}

export const AuthModal: React.FC<AuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  defaultTab = "login",
}) => {
  const [tab, setTab] = useState<"login" | "register" | "forgot">(defaultTab);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);

  // Sync tab state when modal is opened or defaultTab changes
  useEffect(() => {
    if (isOpen) {
      setTab(defaultTab);
      setErrorMessage(null);
      setInfoMessage(null);
      setShowPassword(false);
      setShowPrivacyModal(false);
      setForgotStep("verify");
      setResetToken(null);
      setForgotNim("");
      setNewPassword("");
      setConfirmNewPassword("");
    }
  }, [isOpen, defaultTab]);

  // Form states
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");

  const [forgotStep, setForgotStep] = useState<"verify" | "reset">("verify");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotNim, setForgotNim] = useState("");
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");

  const [regName, setRegName] = useState("");
  const [regNim, setRegNim] = useState("");
  const [regDept, setRegDept] = useState("Teknik Informatika");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");

  if (!isOpen) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
    if (!loginEmail.trim()) {
      setErrorMessage("Silakan masukkan email kampus Anda.");
      return;
    }
    if (!loginPassword) {
      setErrorMessage("Silakan masukkan password.");
      return;
    }
    if (!acceptedPolicy) {
      setErrorMessage("Silakan centang persetujuan Kebijakan Privasi & Izin Perangkat terlebih dahulu.");
      return;
    }

    setIsLoading(true);
    try {
      const res = await api.login(loginEmail.trim(), loginPassword);
      onSuccess(res.data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal masuk ke akun.";
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
    if (!regName.trim() || !regNim.trim() || !regEmail.trim() || !regPassword) {
      setErrorMessage("Mohon lengkapi semua bidang isian formulir.");
      return;
    }
    if (regPassword.length < 6) {
      setErrorMessage("Password minimal terdiri dari 6 karakter.");
      return;
    }
    if (!acceptedPolicy) {
      setErrorMessage("Silakan centang persetujuan Kebijakan Privasi & Izin Perangkat terlebih dahulu.");
      return;
    }

    setIsLoading(true);
    try {
      const res = await api.register({
        name: regName.trim(),
        nim: regNim.trim(),
        department: regDept.trim(),
        email: regEmail.trim(),
        password: regPassword,
      });
      onSuccess(res.data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal mendaftarkan akun.";
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    setInfoMessage(null);
    try {
      const res = await api.loginDemo();
      onSuccess(res.data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal masuk mode demo.";
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
    if (!forgotEmail.trim() || !forgotNim.trim()) {
      setErrorMessage("Masukkan email mahasiswa dan NIM yang terdaftar.");
      return;
    }
    setIsLoading(true);
    try {
      const res = await api.verifyForgotPassword(forgotEmail.trim(), forgotNim.trim());
      setResetToken(res.data.resetToken);
      setForgotStep("reset");
      setInfoMessage("Identitas terverifikasi. Silakan buat password baru Anda.");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal memverifikasi akun.";
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
    if (!resetToken) {
      setForgotStep("verify");
      setErrorMessage("Sesi verifikasi habis. Silakan verifikasi email dan NIM kembali.");
      return;
    }
    if (newPassword.length < 6) {
      setErrorMessage("Password baru minimal terdiri dari 6 karakter.");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setErrorMessage("Konfirmasi password baru tidak sama.");
      return;
    }
    setIsLoading(true);
    try {
      const res = await api.resetPassword(resetToken, newPassword);
      setTab("login");
      setLoginEmail(forgotEmail.trim());
      setLoginPassword("");
      setForgotStep("verify");
      setResetToken(null);
      setForgotNim("");
      setNewPassword("");
      setConfirmNewPassword("");
      setInfoMessage(
        res.data?.message || "Password berhasil diperbarui. Silakan masuk dengan password baru."
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Gagal memperbarui password.";
      setErrorMessage(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const inputClass =
    "w-full px-4 py-2.5 rounded-xl bg-white border border-[#DCE0D8] text-xs sm:text-[13px] text-[#1F2D22] placeholder-[#949B93] focus:outline-none focus:border-[#365338] focus:ring-2 focus:ring-[#365338]/15 transition-all";

  const consentBlock = (
    <div className="flex items-center gap-2 py-0.5">
      <button
        type="button"
        role="checkbox"
        aria-checked={acceptedPolicy}
        onClick={() => {
          setAcceptedPolicy((prev) => !prev);
          if (errorMessage?.includes("Kebijakan Privasi")) {
            setErrorMessage(null);
          }
        }}
        className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${acceptedPolicy
          ? "bg-[#365338] border-[#365338] text-white"
          : "bg-white border-[#B9B0A0] hover:border-[#365338]"
          }`}
        aria-label="Setujui Kebijakan Privasi CampusFlow"
      >
        {acceptedPolicy && <Check className="w-3 h-3 stroke-[3]" />}
      </button>
      <div className="text-[10px] min-[390px]:text-[10.5px] sm:text-[11px] text-[#4C564C] leading-tight whitespace-nowrap min-w-0">
        <span>Saya menyetujui </span>
        <button
          type="button"
          onClick={() => setShowPrivacyModal(true)}
          className="inline font-bold text-[#293E2D] underline underline-offset-2 hover:text-[#365338] cursor-pointer"
        >
          Kebijakan Privasi
        </button>
        <span> CampusFlow.</span>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-xs p-4 sm:p-6 animate-in fade-in duration-200">
      <div className="bg-white rounded-[1.85rem] max-w-[880px] w-full shadow-2xl border border-[#E6E2D8] overflow-hidden grid grid-cols-1 md:grid-cols-12 relative max-h-[92vh] md:h-[640px] overflow-y-auto md:overflow-hidden">
        {/* ========================================================
            LEFT BRAND HERO PANEL (Desktop full column / Mobile compact header)
            ======================================================== */}
        <div className="md:col-span-5 bg-[#293E2D] text-white p-7 sm:p-8 pb-10 md:p-9 flex flex-col justify-between relative overflow-hidden">
          {/* Top Brand + Mobile Close */}
          <div className="relative z-10 space-y-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CampusFlowMark className="w-7 h-7 text-[#FAF6F0] shrink-0" />
                <span className="font-heading font-extrabold text-lg tracking-tight text-white">
                  CampusFlow
                </span>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup modal autentikasi"
                className="md:hidden w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 pt-1">
              <h2 className="font-heading font-extrabold text-2xl sm:text-[1.75rem] leading-[1.18] tracking-tight text-white">
                Taklukkan semester, tanpa burnout.
              </h2>
              <p className="hidden md:block text-xs text-[#C5D1C4] leading-relaxed">
                Academic Strava &amp; Predictive Burnout Management
              </p>
            </div>
          </div>

          {/* Desktop Summit Journey SVG + Floating Pill Cards */}
          <div className="hidden md:block relative mt-4 h-56 select-none pointer-events-none">
            <svg
              viewBox="0 0 320 210"
              className="w-full h-full overflow-visible"
              aria-hidden="true"
            >
              {/* Soft Layered Mountain Peaks */}
              <polygon points="-20,220 95,95 215,220" fill="#344B38" opacity="0.65" />
              <polygon points="85,220 210,72 340,220" fill="#3B5440" opacity="0.85" />
              <polygon points="150,220 250,92 345,220" fill="#314735" opacity="0.7" />

              {/* Golden Sun / Beacon behind Summit */}
              <circle cx="242" cy="56" r="24" fill="#F5C532" opacity="0.22" />
              <circle cx="242" cy="56" r="15" fill="#F5C532" />

              {/* Summit Flag */}
              <line x1="210" y1="72" x2="210" y2="52" stroke="#E5ECE2" strokeWidth="2" />
              <polygon points="210,52 223,57 210,62" fill="#E36350" />

              {/* Curved Winding Trail */}
              <path
                d="M 18 192 C 55 152, 118 175, 138 148 C 155 125, 182 108, 210 74"
                fill="none"
                stroke="#F3EFE4"
                strokeWidth="2.5"
                strokeDasharray="4 6"
                strokeLinecap="round"
              />

              {/* Milestone Glow Nodes */}
              <circle cx="136" cy="148" r="11" fill="#F5C532" opacity="0.28" />
              <circle cx="136" cy="148" r="5" fill="#F5C532" stroke="#FFF9E6" strokeWidth="1.5" />

              <circle cx="186" cy="100" r="10" fill="#F5C532" opacity="0.26" />
              <circle cx="186" cy="100" r="4.5" fill="#F5C532" stroke="#FFF9E6" strokeWidth="1.5" />

              <circle cx="210" cy="72" r="4" fill="#FFF9E6" />
            </svg>

            {/* Floating Pill 1: Mulai dari Sesi fokus / Langkah pertama Buat akunmu */}
            <div className="absolute left-0 top-12 bg-white/95 text-[#1F2D22] rounded-xl px-3 py-2 shadow-md flex items-center gap-2.5 border border-white/80">
              <div className="w-7 h-7 rounded-lg bg-[#FEF3C7] text-[#D97706] flex items-center justify-center shrink-0">
                <Zap className="w-3.5 h-3.5 fill-[#D97706]" />
              </div>
              <div className="leading-tight">
                <span className="text-[10px] text-[#636B60] block">
                  {tab === "login" ? "Mulai dari" : "Langkah pertama"}
                </span>
                <strong className="text-xs font-extrabold text-[#1F2D22]">
                  {tab === "login" ? "Sesi fokus" : "Buat akunmu"}
                </strong>
              </div>
            </div>

            {/* Floating Pill 2: Pengingat Waktunya istirahat */}
            <div className="absolute right-0 bottom-2 bg-white/95 text-[#1F2D22] rounded-xl px-3 py-2 shadow-md flex items-center gap-2.5 border border-white/80">
              <div className="w-7 h-7 rounded-lg bg-[#E4EDE0] text-[#365338] flex items-center justify-center shrink-0">
                <Clock className="w-3.5 h-3.5" />
              </div>
              <div className="leading-tight">
                <span className="text-[10px] text-[#636B60] block">Pengingat</span>
                <strong className="text-xs font-extrabold text-[#1F2D22]">
                  Waktunya istirahat
                </strong>
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================
            RIGHT FORM PANEL (Sama ukuran desktop, lega & rapi)
            ======================================================== */}
        <div className="md:col-span-7 bg-white -mt-5 md:mt-0 rounded-t-3xl md:rounded-none p-5 sm:p-8 md:px-11 md:py-8 relative z-20 flex flex-col md:overflow-y-auto">
          {/* Desktop Close Button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Modal"
            title="Tutup Modal"
            className="hidden md:flex w-9 h-9 rounded-full bg-[#FAF6F0] hover:bg-[#EAE4D7] text-[#2F3A2E] items-center justify-center transition-colors absolute top-6 right-6 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="space-y-4 my-auto md:pr-2">
            {/* Heading */}
            <div>
              <h3 className="font-heading font-extrabold text-xl sm:text-[1.5rem] text-[#1D2B20] leading-tight">
                {tab === "login"
                  ? "Selamat datang kembali"
                  : tab === "register"
                    ? "Daftar Akun Mahasiswa"
                    : "Reset Password Akun"}
              </h3>
              <p className="text-xs text-[#636B60] mt-1.5">
                {tab === "login"
                  ? "Masuk ke CampusFlow untuk lanjut ke dashboard."
                  : tab === "register"
                    ? "Mulai perjalanan semestermu di CampusFlow."
                    : forgotStep === "verify"
                      ? "Verifikasi email dan NIM terdaftar untuk membuat password baru."
                      : "Buat password baru minimal 6 karakter untuk akun Anda."}
              </p>
            </div>

            {/* Error / Info Alerts */}
            {errorMessage && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium leading-relaxed">
                {errorMessage}
              </div>
            )}
            {infoMessage && (
              <div className="p-3 rounded-xl bg-[#F3F6EF] border border-[#CFD8C4] text-[#2F3A2E] text-xs font-medium leading-relaxed">
                {infoMessage}
              </div>
            )}

            {/* 1. TAB LOGIN */}
            {tab === "login" && (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#2F3A2E] block">
                    Email Mahasiswa
                  </label>
                  <input
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="nama@mahasiswa.kampus.ac.id"
                    className={inputClass}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      Password
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setErrorMessage(null);
                        setInfoMessage(null);
                        setForgotEmail(loginEmail);
                        setForgotStep("verify");
                        setResetToken(null);
                        setTab("forgot");
                      }}
                      className="text-[11px] font-semibold text-[#5E6D5F] hover:text-[#2F3A2E] underline cursor-pointer"
                    >
                      Lupa password?
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      placeholder="Masukkan password"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[#636B60] hover:text-[#2F3A2E] absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
                      title={showPassword ? "Sembunyikan password" : "Lihat password"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {consentBlock}

                <button
                  type="submit"
                  disabled={isLoading}
                  className={`w-full py-3 rounded-xl font-bold text-xs sm:text-[13px] transition-colors shadow-xs flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-50 ${acceptedPolicy
                    ? "bg-[#365338] hover:bg-[#2B432D] text-white cursor-pointer"
                    : "bg-[#D5D8D3] hover:bg-[#C8CCC6] text-[#666D65] cursor-not-allowed"
                    }`}
                >
                  <span>{isLoading ? "Memproses Masuk..." : "Masuk ke Dashboard"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                {/* Divider "atau" */}
                <div className="relative flex items-center justify-center py-1">
                  <div className="w-full border-t border-[#E6E2D8]" />
                  <span className="bg-white px-3 text-[11px] text-[#8C948A] shrink-0">
                    atau
                  </span>
                  <div className="w-full border-t border-[#E6E2D8]" />
                </div>

                {/* Quick Demo Login */}
                <button
                  type="button"
                  onClick={handleDemoLogin}
                  disabled={isLoading}
                  className="w-full py-3 px-4 rounded-xl text-xs sm:text-[13px] font-bold transition-colors border flex items-center justify-center gap-2 shadow-2xs active:scale-[0.99] disabled:opacity-50 bg-[#FEF7DE] hover:bg-[#FCEEBF] text-[#2F3A2E] border-[#EBD89B] cursor-pointer"
                >
                  <Zap className="w-4 h-4 text-[#D97706] fill-[#D97706]" />
                  <span>Masuk Cepat (Akun Demo Mahasiswa)</span>
                </button>

                <p className="text-xs text-center text-[#636B60] pt-1">
                  Belum memiliki akun?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setTab("register");
                      setErrorMessage(null);
                      setInfoMessage(null);
                    }}
                    className="font-bold text-[#1D2B20] underline underline-offset-2 hover:text-[#365338] cursor-pointer"
                  >
                    Daftar di sini
                  </button>
                </p>
              </form>
            )}

            {/* 3. TAB FORGOT PASSWORD */}
            {tab === "forgot" && (
              forgotStep === "verify" ? (
                <form onSubmit={handleVerifyForgot} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      Email Mahasiswa Terdaftar
                    </label>
                    <input
                      type="email"
                      value={forgotEmail}
                      onChange={(e) => setForgotEmail(e.target.value)}
                      placeholder="nama@mahasiswa.kampus.ac.id"
                      className={inputClass}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      NIM Mahasiswa
                    </label>
                    <input
                      type="text"
                      value={forgotNim}
                      onChange={(e) => setForgotNim(e.target.value)}
                      placeholder="Masukkan NIM saat mendaftar"
                      className={inputClass}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-3 rounded-xl font-bold text-xs sm:text-[13px] transition-colors shadow-xs flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-50 bg-[#365338] hover:bg-[#2B432D] text-white cursor-pointer"
                  >
                    <span>{isLoading ? "Memverifikasi..." : "Verifikasi Identitas"}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <p className="text-xs text-center text-[#636B60] pt-1">
                    Ingat password Anda?{" "}
                    <button
                      type="button"
                      onClick={() => {
                        setTab("login");
                        setErrorMessage(null);
                        setInfoMessage(null);
                      }}
                      className="font-bold text-[#1D2B20] underline underline-offset-2 hover:text-[#365338] cursor-pointer"
                    >
                      Kembali ke halaman Masuk
                    </button>
                  </p>
                </form>
              ) : (
                <form onSubmit={handleResetPassword} className="space-y-4">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      Password Baru
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? "text" : "password"}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Minimal 6 karakter"
                        className={`${inputClass} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#636B60] hover:text-[#2F3A2E] absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
                        title={showPassword ? "Sembunyikan password" : "Lihat password"}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      Konfirmasi Password Baru
                    </label>
                    <input
                      type={showPassword ? "text" : "password"}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Ulangi password baru"
                      className={inputClass}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isLoading}
                    className="w-full py-3 rounded-xl font-bold text-xs sm:text-[13px] transition-colors shadow-xs flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-50 bg-[#365338] hover:bg-[#2B432D] text-white cursor-pointer"
                  >
                    <span>{isLoading ? "Menyimpan..." : "Simpan Password Baru"}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <p className="text-xs text-center text-[#636B60] pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setTab("login");
                        setForgotStep("verify");
                        setResetToken(null);
                        setErrorMessage(null);
                        setInfoMessage(null);
                      }}
                      className="font-bold text-[#1D2B20] underline underline-offset-2 hover:text-[#365338] cursor-pointer"
                    >
                      Batal &amp; kembali ke Masuk
                    </button>
                  </p>
                </form>
              )
            )}

            {/* 2. TAB REGISTER */}
            {tab === "register" && (
              <form onSubmit={handleRegister} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#2F3A2E] block">
                    Nama Lengkap
                  </label>
                  <input
                    type="text"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Mutiara Dewanda"
                    className={inputClass}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      NIM Mahasiswa
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={regNim}
                      onChange={(e) => setRegNim(e.target.value.replace(/[^0-9]/g, ""))}
                      placeholder="43324001"
                      className={inputClass}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-[#2F3A2E] block">
                      Program Studi
                    </label>
                    <input
                      type="text"
                      value={regDept}
                      onChange={(e) => setRegDept(e.target.value)}
                      placeholder="Teknik Informatika"
                      className={inputClass}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#2F3A2E] block">
                    Email Kampus
                  </label>
                  <input
                    type="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="tiara@mahasiswa.kampus.ac.id"
                    className={inputClass}
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[#2F3A2E] block">
                    Buat Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      placeholder="Minimal 6 karakter"
                      className={`${inputClass} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[#636B60] hover:text-[#2F3A2E] absolute right-1.5 top-1/2 -translate-y-1/2 transition-colors cursor-pointer"
                      title={showPassword ? "Sembunyikan password" : "Lihat password"}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {consentBlock}

                <button
                  type="submit"
                  disabled={isLoading}
                  className={`w-full mt-1 py-3 rounded-xl font-bold text-xs sm:text-[13px] transition-colors shadow-xs flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-50 ${acceptedPolicy
                    ? "bg-[#365338] hover:bg-[#2B432D] text-white cursor-pointer"
                    : "bg-[#D5D8D3] hover:bg-[#C8CCC6] text-[#666D65] cursor-not-allowed"
                    }`}
                >
                  <span>{isLoading ? "Mendaftarkan Akun..." : "Daftar Akun Baru"}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <p className="text-xs text-center text-[#636B60] pt-1">
                  Sudah memiliki akun mahasiswa?{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setTab("login");
                      setErrorMessage(null);
                      setInfoMessage(null);
                    }}
                    className="font-bold text-[#1D2B20] underline underline-offset-2 hover:text-[#365338] cursor-pointer"
                  >
                    Masuk di sini
                  </button>
                </p>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Modal Detail Kebijakan Privasi & Transparansi Data */}
      <PrivacyPolicyModal
        isOpen={showPrivacyModal}
        onClose={() => setShowPrivacyModal(false)}
        onAcceptPolicy={() => {
          setAcceptedPolicy(true);
          if (errorMessage?.includes("Kebijakan Privasi")) {
            setErrorMessage(null);
          }
          setShowPrivacyModal(false);
        }}
      />
    </div>
  );
};
