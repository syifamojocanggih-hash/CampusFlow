import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AuthModal } from "./AuthModal";
import { api } from "@/lib/api";

vi.mock("@/lib/api", () => ({
  api: {
    login: vi.fn(),
    register: vi.fn(),
    loginDemo: vi.fn(),
    verifyForgotPassword: vi.fn(),
    resetPassword: vi.fn(),
  },
}));

describe("AuthModal — Split Redesign & Aktivasi Akun Demo", () => {
  const mockedApi = vi.mocked(api);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("merender tampilan split Masuk & menjalankan Masuk Cepat (Akun Demo Mahasiswa)", async () => {
    const onSuccess = vi.fn();
    mockedApi.loginDemo.mockResolvedValueOnce({
      data: {
        id: "demo-1",
        name: "Mahasiswa Demo CampusFlow",
        nim: "DEMO-001",
        email: "demo+abc@campusflow.id",
        department: "Teknik Informatika",
        weeklyMetsTarget: 1500,
        currentStreakDays: 5,
        xpPoints: 120,
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    const user = userEvent.setup();
    render(<AuthModal isOpen={true} onClose={vi.fn()} onSuccess={onSuccess} defaultTab="login" />);

    expect(screen.getByText(/Taklukkan semester, tanpa burnout\./i)).toBeInTheDocument();
    expect(screen.getByText("Selamat datang kembali")).toBeInTheDocument();

    const demoBtn = screen.getByRole("button", { name: /Masuk Cepat \(Akun Demo Mahasiswa\)/i });
    await user.click(demoBtn);

    await waitFor(() => {
      expect(mockedApi.loginDemo).toHaveBeenCalledTimes(1);
      expect(onSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "demo-1",
          name: "Mahasiswa Demo CampusFlow",
        })
      );
    });
  });

  it("berpindah ke form Daftar Akun Mahasiswa dan memanggil api.register", async () => {
    const onSuccess = vi.fn();
    mockedApi.register.mockResolvedValueOnce({
      data: {
        id: "reg-1",
        name: "Mutiara Dewanda",
        nim: "3125521032",
        email: "tiara@mahasiswa.kampus.ac.id",
        department: "Teknik Informatika",
        weeklyMetsTarget: 1500,
        currentStreakDays: 0,
        xpPoints: 0,
      },
      meta: { timestamp: new Date().toISOString(), version: "v1.0" },
    } as never);

    const user = userEvent.setup();
    render(<AuthModal isOpen={true} onClose={vi.fn()} onSuccess={onSuccess} defaultTab="login" />);

    await user.click(screen.getByRole("button", { name: /Daftar di sini/i }));
    expect(screen.getByText("Daftar Akun Mahasiswa")).toBeInTheDocument();
    expect(screen.getByText("Buat akunmu")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Mutiara Dewanda"), "Mutiara Dewanda");
    await user.type(screen.getByPlaceholderText("43324001"), "3125521032");
    await user.type(
      screen.getByPlaceholderText("tiara@mahasiswa.kampus.ac.id"),
      "tiara@mahasiswa.kampus.ac.id"
    );
    await user.type(screen.getByPlaceholderText("Minimal 6 karakter"), "rahasia123");
    await user.click(screen.getByRole("checkbox", { name: /Setujui Kebijakan Privasi CampusFlow/i }));

    await user.click(screen.getByRole("button", { name: /Daftar Akun Baru/i }));

    await waitFor(() => {
      expect(mockedApi.register).toHaveBeenCalledWith({
        name: "Mutiara Dewanda",
        nim: "3125521032",
        department: "Teknik Informatika",
        email: "tiara@mahasiswa.kampus.ac.id",
        password: "rahasia123",
      });
      expect(onSuccess).toHaveBeenCalled();
    });
  });

  it("menjalankan alur Lupa password (verifikasi Email + NIM lalu simpan password baru)", async () => {
    mockedApi.verifyForgotPassword.mockResolvedValueOnce({
      data: { verified: true, resetToken: "reset-tok-123", email: "tiara@mahasiswa.kampus.ac.id" },
    });
    mockedApi.resetPassword.mockResolvedValueOnce({
      data: { reset: true, message: "Password berhasil diperbarui. Silakan masuk dengan password baru." },
    });

    const user = userEvent.setup();
    render(<AuthModal isOpen={true} onClose={vi.fn()} onSuccess={vi.fn()} defaultTab="login" />);

    await user.click(screen.getByRole("button", { name: /Lupa password\?/i }));
    expect(screen.getByText("Reset Password Akun")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("nama@mahasiswa.kampus.ac.id"), "tiara@mahasiswa.kampus.ac.id");
    await user.type(screen.getByPlaceholderText("Masukkan NIM saat mendaftar"), "3125521032");
    await user.click(screen.getByRole("button", { name: /Verifikasi Identitas/i }));

    expect(await screen.findByPlaceholderText("Ulangi password baru")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Minimal 6 karakter"), "baru1234");
    await user.type(screen.getByPlaceholderText("Ulangi password baru"), "baru1234");
    await user.click(screen.getByRole("button", { name: /Simpan Password Baru/i }));

    await waitFor(() => {
      expect(mockedApi.verifyForgotPassword).toHaveBeenCalledWith("tiara@mahasiswa.kampus.ac.id", "3125521032");
      expect(mockedApi.resetPassword).toHaveBeenCalledWith("reset-tok-123", "baru1234");
      expect(screen.getByText("Selamat datang kembali")).toBeInTheDocument();
    });
  });
});
