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

  it("renders transparent CampusFlow privacy guarantees and callbacks accurately", () => {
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
      screen.getByText(/Kebijakan Privasi & Transparansi Data CampusFlow/i)
    ).toBeTruthy();
    expect(screen.getByText(/Tanpa screenshot/i)).toBeTruthy();
    expect(screen.getByText(/MediaPipe WebGL\/WASM/i)).toBeTruthy();
    expect(screen.getByText(/DELETE \/api\/v1\/users\/me\/data/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Saya Mengerti & Setuju/i }));
    expect(onAccept).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Tutup Kebijakan Privasi/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
