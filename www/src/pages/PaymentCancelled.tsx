import { useEffect } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { XMarkIcon, ShoppingCartIcon } from "@heroicons/react/24/outline";
import { BuyNowButton } from "@/components/BuyNowButton";
import { usePageSeo } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const PaymentCancelled = () => {
  const [searchParams] = useSearchParams();

  usePageSeo({
    title: "Payment Cancelled",
    description:
      "Checkout was cancelled. No charge was made and you can restart purchase any time.",
    path: "/payment/cancelled",
    robots: "noindex, nofollow",
  });

  const checkoutId = searchParams.get("checkout_id");

  useEffect(() => {
    trackEvent("checkout_cancelled_view", {
      has_checkout_id: Boolean(checkoutId),
    });
  }, [checkoutId]);

  return (
    <div className="card-main">
      <div className="max-w-2xl w-full bg-surface rounded-2xl p-8">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-destructive rounded-full mb-4">
            <XMarkIcon className="w-8 h-8 text-foreground" />
          </div>
          <h1 className="text-3xl font-bold text-foreground mb-2">Payment Cancelled</h1>
          <p className="text-foreground-variant">
            You cancelled the checkout process. No charge was made.
          </p>
        </div>

        <div className="bg-surface-variant rounded-xl p-6 mb-6">
          <h3 className="text-lg font-semibold text-foreground mb-3">What happened?</h3>
          <p className="text-foreground-variant mb-4">
            You cancelled payment before completion. If this was a mistake, you can restart checkout
            now.
          </p>

          {checkoutId && (
            <div className="text-sm text-foreground-variant">
              <strong>Session ID:</strong> {checkoutId}
            </div>
          )}
        </div>

        <div className="bg-primary rounded-xl p-6 mb-6">
          <h3 className="text-lg font-semibold text-foreground mb-3">Changed your mind?</h3>
          <p className="text-foreground-variant mb-4">
            Press Insert offers a one-time purchase with lifetime access and future updates.
          </p>
          <ul className="list-disc list-inside space-y-2 text-foreground-variant">
            <li>One-time payment and no subscription.</li>
            <li>Lifetime access to all features.</li>
            <li>Instant license key delivery.</li>
          </ul>
        </div>

        <div className="flex flex-col sm:flex-row gap-4">
          <div className="flex-1">
            <BuyNowButton
              className="w-full bg-tertiary text-foreground py-3 px-6 rounded-lg hover:bg-primary transition-colors duration-200 flex items-center justify-center perfect-flat"
              eventSource="payment_cancelled"
            >
              <ShoppingCartIcon className="w-5 h-5 mr-2" />
              Try Purchase Again
            </BuyNowButton>
          </div>
          <Link
            to="/"
            onClick={() =>
              trackEvent("cta_click", {
                cta_id: "payment_cancelled_back_home",
                location: "payment_cancelled",
              })
            }
            className="flex-1 bg-surface-variant text-foreground-variant text-center py-3 px-6 rounded-lg hover:bg-surface perfect-flat transition-colors duration-200"
          >
            Back to Home
          </Link>
        </div>

        <div className="mt-8 pt-6 border-t border-border text-center">
          <h4 className="text-lg font-semibold text-foreground mb-3">Need help?</h4>
          <p className="text-sm text-foreground-variant mb-4">
            Our support team is here to help with any questions.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <a
              href="mailto:support@pressinsert.com"
              onClick={() =>
                trackEvent("outbound_click", {
                  source: "payment_cancelled",
                  destination_type: "support_email",
                  destination: "mailto:support@pressinsert.com",
                })
              }
              className="text-foreground hover:text-primary transition-colors duration-200 perfect-flat"
            >
              support@pressinsert.com
            </a>
            <span className="hidden sm:inline text-foreground-variant">|</span>
            <a
              href="https://github.com/tritrk/PressInsert/blob/main/docs/USER_GUIDE.md"
              onClick={() =>
                trackEvent("outbound_click", {
                  source: "payment_cancelled",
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

export default PaymentCancelled;
