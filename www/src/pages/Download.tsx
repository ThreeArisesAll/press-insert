import { Link } from "react-router-dom";
import { ArrowDownTrayIcon, LifebuoyIcon } from "@heroicons/react/24/outline";
import { BuyNowButton } from "@/components/BuyNowButton";
import { usePageSeo } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const releaseFallbackUrl = "https://github.com/tritrk/PressInsert/releases/latest";

const platformDownloads = [
  {
    platform: "windows",
    label: "Windows (.exe)",
    description: "Download the latest Windows installer",
    href: import.meta.env.VITE_DOWNLOAD_URL_WINDOWS,
  },
  {
    platform: "macos",
    label: "macOS (.dmg)",
    description: "Download the latest macOS build",
    href: import.meta.env.VITE_DOWNLOAD_URL_MACOS,
  },
];

const Download = () => {
  const hasAllDirectAssetLinks = platformDownloads.every((item) => Boolean(item.href));

  usePageSeo({
    title: "Download Text Expander for Windows and macOS | Press Insert",
    description:
      "Download Press Insert for Windows and macOS. Install first, start using Rapid ID retrieval immediately, and upgrade to Pro later if needed.",
    path: "/download",
  });

  return (
    <div className="card-main">
      <div className="max-w-2xl w-full bg-surface rounded-2xl p-8">
        <div className="text-center mb-8">
          <div className="flex justify-center mb-6">
            <img src="/icon.png" alt="Press Insert icon" className="w-20 h-20 rounded-2xl" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-2">Download Press Insert</h1>
          <p className="text-foreground-variant">
            Install first and start using Rapid ID retrieval immediately. No checkout is required
            for installation.
          </p>
        </div>

        <div className="bg-surface-variant rounded-xl p-6 mb-6 text-foreground-variant">
          <h2 className="text-lg font-semibold text-foreground mb-3">Choose your platform</h2>
          <div className="grid gap-3">
            {platformDownloads.map((item) =>
              item.href ? (
                <a
                  key={item.label}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() =>
                    trackEvent("download_click", {
                      source: "download_page",
                      platform: item.platform,
                      direct_asset: true,
                    })
                  }
                  className="flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left transition-colors duration-200 hover:bg-surface-variant"
                >
                  <span>
                    <span className="block font-semibold text-foreground">{item.label}</span>
                    <span className="block text-sm text-foreground-variant">
                      {item.description}
                    </span>
                  </span>
                  <ArrowDownTrayIcon className="h-5 w-5 text-foreground-variant" />
                </a>
              ) : (
                <button
                  key={item.label}
                  type="button"
                  disabled
                  className="flex items-center justify-between rounded-lg border border-border bg-surface px-4 py-3 text-left opacity-70 cursor-not-allowed"
                >
                  <span>
                    <span className="block font-semibold text-foreground">{item.label}</span>
                    <span className="block text-sm text-foreground-variant">
                      Installer link not configured yet.
                    </span>
                  </span>
                  <span className="text-xs font-medium uppercase tracking-wide text-foreground-variant">
                    Unavailable
                  </span>
                </button>
              )
            )}
          </div>
          <p className="mt-3 text-sm text-foreground-variant">
            {hasAllDirectAssetLinks
              ? "Both platform buttons open direct installer files."
              : "Some direct installer links are still being prepared."}
          </p>
          <p className="mt-2 text-sm text-foreground-variant">
            After install, you can test Quick Insert, Combo Insert, and Direct Insert on the Free
            plan before deciding whether you need unlimited libraries.
          </p>
          <a
            href={releaseFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => {
              trackEvent("download_click", {
                source: "download_page",
                platform: "release_assets",
                direct_asset: false,
              });
              trackEvent("outbound_click", {
                source: "download_page",
                destination_type: "release_assets",
                destination: releaseFallbackUrl,
              });
            }}
            className="mt-2 inline-flex text-sm link-underline text-foreground"
          >
            Browse latest release assets on GitHub
          </a>
        </div>

        <div className="flex flex-col sm:flex-row gap-4 mb-6">
          <a
            href="mailto:support@pressinsert.com?subject=Press%20Insert%20Download%20Link"
            onClick={() => {
              trackEvent("support_click", { source: "download_page" });
              trackEvent("outbound_click", {
                source: "download_page",
                destination_type: "support_email",
                destination: "mailto:support@pressinsert.com",
              });
            }}
            className="flex-1 bg-tertiary text-foreground text-center py-3 px-6 rounded-lg hover:bg-primary transition-colors duration-200 perfect-flat inline-flex items-center justify-center"
          >
            <LifebuoyIcon className="w-5 h-5 mr-2" />
            Need Help Installing
          </a>
          <Link
            to="/"
            className="flex-1 bg-surface-variant text-foreground-variant text-center py-3 px-6 rounded-lg hover:bg-surface perfect-flat transition-colors duration-200"
          >
            Back to Home
          </Link>
        </div>

        <div className="border-t border-border pt-6">
          <p className="text-sm text-foreground-variant mb-4 text-center">
            Need unlimited libraries after validating the Rapid ID workflow? Upgrade once to Pro.
          </p>
          <BuyNowButton
            className="w-full bg-tertiary text-foreground py-3 px-6 rounded-lg hover:bg-primary transition-colors duration-200 perfect-flat"
            eventSource="download_page"
          />
        </div>
      </div>
    </div>
  );
};

export default Download;
