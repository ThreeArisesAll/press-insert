import { useEffect } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { XCircleIcon, ArrowPathIcon } from "@heroicons/react/24/outline";
import { BuyNowButton } from "@/components/BuyNowButton";
import { usePageSeo } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const PaymentFailed = () => {
  const [searchParams] = useSearchParams();

  usePageSeo({
    title: "Payment Failed",
    description: "Press Insert checkout failed. Review the reason and retry your purchase.",
    path: "/payment/failed",
    robots: "noindex, nofollow",
  });

  const errorCode = searchParams.get("error_code");
  const errorMessage = searchParams.get("error_message");
  const checkoutId = searchParams.get("checkout_id");

  useEffect(() => {
    trackEvent("checkout_failed_view", {
      error_code: errorCode ?? "unknown",
      has_checkout_id: Boolean(checkoutId),
    });
  }, [checkoutId, errorCode]);

  const getErrorDetails = (code: string | null) => {
    switch (code) {
      case "card_declined":
        return {
          title: "Card Declined",
          description:
            "Your payment method was declined. Please try a different card or contact your bank.",
          suggestion: "Try using a different payment method or contact your bank for assistance.",
        };
      case "insufficient_funds":
        return {
          title: "Insufficient Funds",
          description: "There are insufficient funds available on your payment method.",
          suggestion: "Please check your account balance or try a different payment method.",
        };
      case "expired_card":
        return {
          title: "Expired Card",
          description: "The payment method you used has expired.",
          suggestion: "Please update your payment method with a valid card.",
        };
      case "processing_error":
        return {
          title: "Processing Error",
          description: "There was a technical issue processing your payment.",
          suggestion:
            "Please try again in a few minutes. If the problem persists, contact support.",
        };
      case "network_error":
        return {
          title: "Network Error",
          description: "There was a connection issue during payment processing.",
          suggestion: "Please check your internet connection and try again.",
        };
      default:
        return {
          title: "Payment Failed",
          description: errorMessage || "An unexpected error occurred during payment processing.",
          suggestion: "Please try again or contact our support team for assistance.",
        };
    }
  };

  const errorDetails = getErrorDetails(errorCode);

  return (
    <div className="card-main">
      <div className="max-w-2xl w-full bg-surface rounded-2xl p-8">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-destructive rounded-full mb-4">
            <XCircleIcon className="w-8 h-8 text-foreground" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-2">{errorDetails.title}</h1>
          <p className="text-foreground-variant">{errorDetails.description}</p>
        </div>

        <div className="bg-surface-variant rounded-xl p-6 mb-6">
          <h3 className="text-lg font-semibold text-foreground mb-3">What happened?</h3>
          <p className="text-foreground-variant mb-4">{errorDetails.suggestion}</p>

          {checkoutId && (
            <div className="text-sm text-foreground-variant">
              <strong>Reference ID:</strong> {checkoutId}
            </div>
          )}

          {errorCode && (
            <div className="text-sm text-foreground-variant mt-1">
              <strong>Error Code:</strong> {errorCode}
            </div>
          )}
        </div>

        <div className="bg-primary rounded-xl p-6 mb-6">
          <h3 className="text-lg font-semibold text-foreground mb-3">How to resolve this</h3>
          <ul className="list-disc list-inside space-y-2 text-foreground-variant">
            <li>Check that your payment details are correct.</li>
            <li>Ensure you have sufficient funds available.</li>
            <li>Try using a different payment method.</li>
            <li>Contact your bank if the issue persists.</li>
            <li>Reach out to support if you need help.</li>
          </ul>
        </div>

        <div className="flex flex-col sm:flex-row gap-4">
          <div className="flex-1">
            <BuyNowButton
              className="w-full bg-tertiary text-foreground py-3 px-6 rounded-lg hover:bg-primary transition-colors duration-200 flex items-center justify-center perfect-flat"
              eventSource="payment_failed"
            >
              <ArrowPathIcon className="w-5 h-5 mr-2" />
              Try Again
            </BuyNowButton>
          </div>
          <Link
            to="/"
            onClick={() =>
              trackEvent("cta_click", {
                cta_id: "payment_failed_back_home",
                location: "payment_failed",
              })
            }
            className="flex-1 bg-surface-variant text-foreground-variant text-center py-3 px-6 rounded-lg hover:bg-surface perfect-flat transition-colors duration-200"
          >
            Back to Home
          </Link>
        </div>

        <div className="mt-8 pt-6 border-t border-border text-center">
          <h4 className="text-lg font-semibold text-foreground mb-3">Need Help?</h4>
          <p className="text-sm text-foreground-variant mb-4">
            Our support team is here to help you complete your purchase.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <a
              href="mailto:support@pressinsert.com"
              onClick={() =>
                trackEvent("outbound_click", {
                  source: "payment_failed",
                  destination_type: "support_email",
                  destination: "mailto:support@pressinsert.com",
                })
              }
              className="text-foreground-variant hover:text-primary transition-colors duration-200 perfect-flat"
            >
              support@pressinsert.com
            </a>
            <span className="hidden sm:inline text-foreground-variant">|</span>
            <a
              href="https://github.com/tritrk/PressInsert/blob/main/docs/USER_GUIDE.md"
              onClick={() =>
                trackEvent("outbound_click", {
                  source: "payment_failed",
                  destination_type: "help_center",
                  destination: "https://github.com/tritrk/PressInsert/blob/main/docs/USER_GUIDE.md",
                })
              }
              className="text-foreground-variant hover:text-primary transition-colors duration-200 perfect-flat"
              target="_blank"
              rel="noopener noreferrer"
            >
              Help Center
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PaymentFailed;
