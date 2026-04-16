import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import Index from "@/pages/Index";

vi.mock("@/components/Navbar", () => ({ default: () => <div>Navbar</div> }));
vi.mock("@/components/Hero", () => ({ default: () => <div>Hero</div> }));
vi.mock("@/components/PainPoints", () => ({ default: () => <div>PainPoints</div> }));
vi.mock("@/components/Features", () => ({ default: () => <div>Features</div> }));
vi.mock("@/components/Workflow", () => ({ default: () => <div>Workflow</div> }));
vi.mock("@/components/UseCases", () => ({ default: () => <div>UseCases</div> }));
vi.mock("@/components/Pricing", () => ({ default: () => <div>Pricing</div> }));
vi.mock("@/components/FAQ", () => ({ default: () => <div>FAQ</div> }));
vi.mock("@/components/CTA", () => ({ default: () => <div>CTA</div> }));
vi.mock("@/components/ScrollToTop", () => ({ default: () => <div>ScrollToTop</div> }));
vi.mock("@/components/PrivacyPolicyContent", () => ({
  default: () => <div>PrivacyPolicyContent</div>,
}));
vi.mock("@/components/TermsOfServiceContent", () => ({
  default: () => <div>TermsOfServiceContent</div>,
}));
vi.mock("@/components/PolicyModal", () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/Footer", () => ({
  default: ({
    onPrivacyClick,
    onTermsClick,
  }: {
    onPrivacyClick: () => void;
    onTermsClick: () => void;
  }) => (
    <div>
      <button onClick={onPrivacyClick} type="button">
        Privacy
      </button>
      <button onClick={onTermsClick} type="button">
        Terms
      </button>
    </div>
  ),
}));
vi.mock("@/lib/seo", () => ({
  usePageSeo: vi.fn(),
  getAbsoluteUrl: (path: string) => `https://pressinsert.test${path}`,
}));

describe("Index motion override", () => {
  beforeEach(() => {
    document.documentElement.removeAttribute("data-motion");
  });

  it("forces full motion while mounted", () => {
    const { unmount } = render(<Index />);

    expect(document.documentElement).toHaveAttribute("data-motion", "full");

    unmount();

    expect(document.documentElement).not.toHaveAttribute("data-motion");
  });

  it("restores previous motion override on unmount", () => {
    document.documentElement.setAttribute("data-motion", "system");

    const { unmount } = render(<Index />);

    expect(document.documentElement).toHaveAttribute("data-motion", "full");

    unmount();

    expect(document.documentElement).toHaveAttribute("data-motion", "system");
  });
});
