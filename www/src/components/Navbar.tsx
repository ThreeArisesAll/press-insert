import { useEffect, useState } from "react";
import { Bars3Icon, MoonIcon, SunIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useTheme } from "next-themes";
import { cn } from "@/lib/utils";
import { trackEvent } from "@/lib/analytics";

const navLinks = [
  { href: "#hero", label: "Overview" },
  { href: "#value", label: "Workflow" },
  { href: "#features", label: "Features" },
  { href: "#use-cases", label: "Use Cases" },
  { href: "#pricing", label: "Pricing" },
  { href: "#faq", label: "FAQ" },
];

const NAV_PANEL_ID = "site-mobile-menu";

const Navbar = () => {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const { theme, setTheme } = useTheme();

  useEffect(() => {
    const onScroll = () => setIsScrolled(window.scrollY > 18);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth >= 768) {
        setIsMobileMenuOpen(false);
      }
    };

    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) {
      document.body.style.overflow = "";
      return;
    }

    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMobileMenuOpen(false);
      }
    };

    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onEscape);

    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onEscape);
    };
  }, [isMobileMenuOpen]);

  const toggleTheme = () => setTheme(theme === "dark" ? "light" : "dark");
  const handleLinkClick = () => setIsMobileMenuOpen(false);

  return (
    <nav
      className={cn(
        "fixed left-0 right-0 top-0 z-50 transition-colors duration-200 px-8",
        isMobileMenuOpen
          ? "bg-background backdrop-blur-none"
          : isScrolled
          ? "bg-background/70 backdrop-blur-xl"
          : "bg-background/70"
      )}
      aria-label="Navbar"
    >
      <div className="mx-auto flex w-full max-w-7xl items-center justify-between py-6 transition-colors duration-200">
        <a
          href="/"
          aria-label="Press Insert homepage"
          className="group inline-flex items-center gap-3"
        >
          <img src="/icon.png" alt="Press Insert icon" width={40} height={40} className="h-8 w-8" />
          <span className="flex flex-col leading-tight font-space-grotesk text-xl font-semibold uppercase tracking-[0.1em] text-foreground">
            Press Insert
          </span>
        </a>

        <div className="hidden items-center gap-2 md:flex">
          {navLinks.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="inline-flex items-center rounded-md px-3 py-2 text-sm font-semibold transition-colors duration-200 text-foreground hover:bg-secondary perfect-flat"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="hidden items-center gap-3 md:flex">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            className="inline-flex min-h-[48px] min-w-[48px] cursor-pointer items-center justify-center rounded-xl border border-border/20 text-foreground transition-colors duration-200 hover:border-secondary hover:text-secondary perfect-flat"
          >
            {theme === "dark" ? (
              <SunIcon aria-hidden="true" className="h-5 w-5" />
            ) : (
              <MoonIcon aria-hidden="true" className="h-5 w-5" />
            )}
          </button>
          <a
            href="/download"
            className="button-secondary whitespace-nowrap items-center justify-center font-semibold"
            onClick={() =>
              trackEvent("cta_click", { cta_id: "navbar_download", location: "navbar_desktop" })
            }
          >
            Free Download
          </a>
        </div>

        <button
          type="button"
          aria-label="Toggle navigation menu"
          aria-expanded={isMobileMenuOpen}
          aria-controls={NAV_PANEL_ID}
          onClick={() => setIsMobileMenuOpen((open) => !open)}
          className="inline-flex min-h-[48px] min-w-[48px] cursor-pointer items-center justify-center rounded-xl border border-border/20 bg-background/70 text-foreground transition-colors duration-200 hover:border-secondary hover:text-secondary perfect-flat md:hidden"
        >
          {isMobileMenuOpen ? (
            <XMarkIcon aria-hidden="true" className="h-6 w-6" />
          ) : (
            <Bars3Icon aria-hidden="true" className="h-6 w-6" />
          )}
        </button>
      </div>

      {isMobileMenuOpen && (
        <div className="md:hidden">
          <button
            type="button"
            aria-label="Close mobile menu"
            onClick={() => setIsMobileMenuOpen(false)}
            className={cn("fixed inset-0 z-40 w-full cursor-pointer")}
          />
          <div
            id={NAV_PANEL_ID}
            className="relative z-50 w-full overflow-hidden pb-8 bg-background/70"
          >
            <div className="grid gap-1">
              {navLinks.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={handleLinkClick}
                  className="inline-flex items-center rounded-xl py-2 text-sm font-semibold transition-colors duration-200 text-foreground hover:text-secondary"
                >
                  {link.label}
                </a>
              ))}
            </div>
            <div className="mt-4 grid grid-cols-[auto_1fr] items-center gap-3">
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                className="inline-flex min-h-[48px] min-w-[48px] cursor-pointer items-center justify-center rounded-xl border border-border/20 text-foreground transition-colors duration-200 hover:border-secondary hover:text-secondary perfect-flat"
              >
                {theme === "dark" ? (
                  <SunIcon aria-hidden="true" className="h-5 w-5" />
                ) : (
                  <MoonIcon aria-hidden="true" className="h-5 w-5" />
                )}
              </button>
              <a
                href="/download"
                onClick={() => {
                  trackEvent("cta_click", { cta_id: "navbar_download", location: "navbar_mobile" });
                  handleLinkClick();
                }}
                className="button-secondary w-full text-center font-semibold"
              >
                Free Download
              </a>
            </div>
          </div>
        </div>
      )}
    </nav>
  );
};

export default Navbar;
