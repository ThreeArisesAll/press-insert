import { act, fireEvent, render, screen, waitFor } from "./testUtils";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { NavBar } from "../components/NavBar";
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

describe("NavBar language menu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens language menu when language button is clicked", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByText("English")).toBeInTheDocument();
    expect(screen.getByText("中文")).toBeInTheDocument();
  });

  it("closes language menu when selecting a language", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.click(screen.getByText("English"));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes language menu when pressing Escape", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("focuses first menu item when language menu opens", async () => {
    vi.useFakeTimers();
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    act(() => {
      vi.advanceTimersByTime(0);
    });

    const firstMenuButton = screen.getByText("English").closest("button");
    expect(document.activeElement).toBe(firstMenuButton);
    vi.useRealTimers();
  });

  it("closes language menu when clicking outside", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("highlights current locale in menu", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));

    const englishButton = screen.getByText("English").closest("button");
    const chineseButton = screen.getByText("中文").closest("button");

    expect(englishButton).toHaveClass("bg-secondary");
    expect(chineseButton).not.toHaveClass("bg-secondary");
  });

  it("allows switching language by clicking", () => {
    render(<NavBar onUserGuideClick={vi.fn()} onLicenseClick={vi.fn()} onOpenSettings={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Switch Language" }));
    fireEvent.click(screen.getByText("中文"));

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
