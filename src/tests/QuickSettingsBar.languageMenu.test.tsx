import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { QuickSettingsBar } from "../components/QuickSettingsBar";
import * as useGlobalKeydown from "../hooks/useGlobalKeydown";

vi.mock("../hooks/useGlobalKeydown", () => ({ useGlobalKeydown: vi.fn(), stopGlobalKeydownDispatch: vi.fn() }));

vi.mock("../store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../store")>();
  return {
    ...actual,
    useTheme: () => "light",
    useWindowBehavior: () => "normal",
    useAutoAppendComboSpace: () => true,
    useContentItemTooltipEnabled: () => true,
    useSoundEnabled: () => true,
    useIsPro: () => false,
    useUIActions: () => ({
      setTheme: vi.fn(),
      setWindowBehavior: vi.fn(),
      setAutoAppendComboSpace: vi.fn(),
      setContentItemTooltipEnabled: vi.fn(),
      setSoundEnabled: vi.fn(),
    }),
  };
});

describe("QuickSettingsBar language menu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens language menu when language button is clicked", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    // All 5 locales should be present (sorted alphabetically by label)
    expect(screen.getByText("English")).toBeInTheDocument();
    expect(screen.getByText("日本語")).toBeInTheDocument();
    expect(screen.getByText("한국어")).toBeInTheDocument();
    expect(screen.getByText("简体中文")).toBeInTheDocument();
    expect(screen.getByText("繁體中文")).toBeInTheDocument();
  });

  it("closes language menu when selecting a language", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.click(screen.getByText("English"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes language menu when pressing Escape", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("focuses first menu item when language menu opens", async () => {
    vi.useFakeTimers();
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    act(() => {
      vi.advanceTimersByTime(0);
    });

    const firstMenuButton = screen.getByText("English").closest("button");
    expect(document.activeElement).toBe(firstMenuButton);
    vi.useRealTimers();
  });

  it("closes language menu when clicking outside", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("highlights current locale in menu", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));

    // Default test locale is "en"
    const enButton = screen.getByText("English").closest("button");
    const zhCNButton = screen.getByText("简体中文").closest("button");

    expect(enButton).toHaveClass("bg-secondary");
    expect(zhCNButton).not.toHaveClass("bg-secondary");
  });

  it("allows switching language by clicking", () => {
    render(<QuickSettingsBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    fireEvent.click(screen.getByText("English"));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
