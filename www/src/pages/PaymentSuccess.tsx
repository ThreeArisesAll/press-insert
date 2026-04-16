import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { CheckCircleIcon, ClipboardDocumentIcon } from "@heroicons/react/24/outline";
import { useClaimLicense } from "@/hooks/useClaimLicense";
import type { ClaimLicenseResponse } from "@/lib/checkout-api";
import { usePageSeo } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

type ClaimedLicense = NonNullable<ClaimLicenseResponse["license"]>;

const PaymentSuccess = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [copied, setCopied] = useState(false);
  const [claimedLicense, setClaimedLicense] = useState<ClaimedLicense | null>(null);

  usePageSeo({
    title: "Payment Successful",
    description: "Payment succeeded and your Press Insert license key is being generated.",
    path: "/payment/success",
    robots: "noindex, nofollow",
  });

  const claimToken = searchParams.get("claim_token");
  const tokenPreview = claimToken ? `${claimToken.slice(0, 8)}...${claimToken.slice(-6)}` : "N/A";

  const {
    data: license,
    isLoading,
    isError,
    error,
    failureCount,
  } = useClaimLicense(claimToken, Boolean(claimToken), {
    maxRetries: 20,
    pendingRetryDelayMs: 1000,
    errorRetryDelayMs: 2500,
  });
  const displayedLicense = claimedLicense ?? license;

  useEffect(() => {
    if (!license?.licenseKey) {
      return;
    }

    setClaimedLicense(license);
  }, [license]);

  useEffect(() => {
    if (!license?.licenseKey || !claimToken) {
      return;
    }

    const nextSearchParams = new URLSearchParams(searchParams);
    nextSearchParams.delete("claim_token");
    setSearchParams(nextSearchParams, { replace: true });
  }, [claimToken, license, searchParams, setSearchParams]);

  useEffect(() => {
    if (!displayedLicense?.licenseKey) {
      return;
    }

    trackEvent("checkout_success", {
      has_email: Boolean(displayedLicense.email),
      seats: displayedLicense.seats ?? 1,
    });
  }, [displayedLicense]);

  const copyLicenseKey = async () => {
    if (!displayedLicense?.licenseKey) return;

    try {
      await navigator.clipboard.writeText(displayedLicense.licenseKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error("Failed to copy license key:", err);
      const textArea = document.createElement("textarea");
      textArea.value = displayedLicense.licenseKey;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="card-main">
      <div className="max-w-2xl w-full bg-surface rounded-2xl p-8">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-primary rounded-full mb-4">
            <CheckCircleIcon className="w-8 h-8 text-foreground" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-2">Payment Successful!</h1>
          <p className="text-foreground-variant">
            Thank you for purchasing Press Insert. Your license is being prepared.
          </p>
        </div>

        <div className="bg-surface-variant rounded-xl p-6 mb-6">
          {!displayedLicense && !claimToken && (
            <div className="text-center py-8">
              <p className="text-destructive mb-2">Missing claim token in callback URL.</p>
              <p className="text-sm text-foreground-variant">
                Please contact support and provide your order email.
              </p>
            </div>
          )}

          {!displayedLicense && claimToken && isLoading && (
            <div className="text-center py-8">
              <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500"></div>
              <p className="mt-2 text-foreground-variant">Generating your license...</p>
              <p className="mt-2 text-sm text-foreground-variant">Attempt: {failureCount + 1}</p>
            </div>
          )}

          {!displayedLicense && claimToken && isError && error && (
            <div className="text-center py-8">
              <p className="text-destructive mb-4">
                There was an issue retrieving your license. Please contact support.
              </p>
              <div className="text-sm text-foreground-variant space-y-1">
                <p>Reference Token: {tokenPreview}</p>
                <p>Error: {error.message}</p>
              </div>
              <div className="mt-4">
                <button
                  onClick={() => {
                    trackEvent("cta_click", {
                      cta_id: "payment_success_retry_claim",
                      location: "payment_success",
                    });
                    window.location.reload();
                  }}
                  className="inline-flex items-center px-4 py-2 border border-border rounded-md text-sm text-foreground bg-foreground hover:bg-gray-100 focus:outline-none"
                >
                  Try Again
                </button>
              </div>
            </div>
          )}

          {displayedLicense && (
            <div>
              <h2 className="text-lg font-semibold text-foreground mb-4">Your License Key</h2>

              <div className="bg-foreground border-2 border-dashed border-border rounded-lg p-4 mb-4">
                <div className="flex items-center justify-between">
                  <code className="text-sm font-mono text-foreground break-all flex-1 mr-4">
                    {displayedLicense.licenseKey}
                  </code>
                  <button
                    onClick={copyLicenseKey}
                    className="flex-shrink-0 inline-flex items-center px-3 py-2 border border-border rounded-md text-sm text-foreground bg-foreground hover:bg-primary perfect-flat"
                    title="Copy license key"
                  >
                    <ClipboardDocumentIcon className="w-4 h-4 mr-1" />
                    {copied ? "Copied!" : "Copy"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 text-sm">
                <div>
                  <span className="text-foreground-variant">E-mail:</span>
                  <span className="ml-2 text-foreground-variant">
                    {displayedLicense.email || "N/A"}
                  </span>
                </div>
                <div>
                  <span className="text-foreground-variant">License Type:</span>
                  <span className="ml-2 text-foreground-variant">Lifetime License</span>
                </div>
                <div>
                  <span className="text-foreground-variant">Seats:</span>
                  <span className="ml-2 text-foreground-variant">
                    {displayedLicense.seats ?? 1} Device
                  </span>
                </div>
                <div>
                  <span className="text-foreground-variant">Status:</span>
                  <span className="ml-2 text-foreground-variant">
                    {displayedLicense.status ?? "active"}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="bg-primary rounded-xl p-6 mb-6">
          <h3 className="text-lg font-semibold text-foreground mb-3">Next Steps</h3>
          <ol className="list-decimal list-inside space-y-2 text-foreground-variant">
            <li>Copy your license key above</li>
            <li>Download and install Press Insert software</li>
            <li>Enter your license key in the app activation dialog</li>
            <li>Use the app on this device (single-device lifetime license)</li>
          </ol>
        </div>

        <div className="flex flex-col sm:flex-row gap-4">
          <Link
            to="/download"
            onClick={() =>
              trackEvent("cta_click", {
                cta_id: "payment_success_download",
                location: "payment_success",
              })
            }
            className="flex-1 bg-tertiary text-foreground text-center py-3 px-6 rounded-lg hover:bg-primary transition-colors duration-200 perfect-flat"
          >
            Download Press Insert
          </Link>
          <Link
            to="/"
            onClick={() =>
              trackEvent("cta_click", {
                cta_id: "payment_success_back_home",
                location: "payment_success",
              })
            }
            className="flex-1 bg-surface-variant text-foreground-variant text-center py-3 px-6 rounded-lg hover:bg-surface perfect-flat transition-colors duration-200"
          >
            Back to Home
          </Link>
        </div>

        <div className="mt-8 pt-6 border-t border-border text-center">
          <p className="text-sm text-foreground-variant">
            Need help? Contact us at{" "}
            <a
              href="mailto:support@pressinsert.com"
              onClick={() =>
                trackEvent("outbound_click", {
                  source: "payment_success",
                  destination_type: "support_email",
                  destination: "mailto:support@pressinsert.com",
                })
              }
              className="text-foreground-variant hover:text-primary transition-colors duration-200 perfect-flat"
            >
              support@pressinsert.com
            </a>
          </p>
        </div>
      </div>
    </div>
  );
};

export default PaymentSuccess;
