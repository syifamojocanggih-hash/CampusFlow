import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { PrivacyPolicyModal } from "./PrivacyPolicyModal";

describe("PrivacyPolicyModal", () => {
  it("does not render when isOpen is false", () => {
    const { container } = render(
      <PrivacyPolicyModal isOpen={false} onClose={() => {}} />
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders editorial hero, interactive table of contents, and privacy guarantees", () => {
    const onClose = vi.fn();
    const onAccept = vi.fn();

    render(
      <PrivacyPolicyModal
        isOpen={true}
        onClose={onClose}
        onAcceptPolicy={onAccept}
      />
    );

    expect(
      screen.getByRole("heading", { level: 1, name: /Kebijakan Privasi/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("navigation", { name: /Daftar Isi Kebijakan Privasi/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/Tanpa screenshot/i)).toBeInTheDocument();
    expect(screen.getByText(/MediaPipe WebGL\/WASM/i)).toBeInTheDocument();
    expect(screen.getByText(/DELETE \/api\/v1\/users\/me\/data/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /Pendahuluan/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /Retensi Data/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: /Perubahan Kebijakan Privasi/i })).toBeInTheDocument();

    // Clicking a TOC item highlights it with active dark style
    const cookiesTocBtn = screen.getByRole("button", { name: /Cookies & Pelacakan/i });
    fireEvent.click(cookiesTocBtn);
    expect(cookiesTocBtn.className).toContain("bg-[#2F3A2E]");

    const acceptButtons = screen.getAllByRole("button", {
      name: /Saya Mengerti & Setuju/i,
    });
    fireEvent.click(acceptButtons[0]);
    expect(onAccept).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Tutup Kebijakan Privasi/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
