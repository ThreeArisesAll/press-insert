import { useState } from 'react';
import { createCheckoutSession } from '@/lib/checkout-api';
import { trackEvent } from '@/lib/analytics';

interface BuyNowButtonProps {
  className?: string;
  disabled?: boolean;
  children?: React.ReactNode;
  email?: string;
  eventSource?: string;
}

export function BuyNowButton({
  className = 'button-secondary-large w-full',
  disabled = false,
  children = 'Get Lifetime Pro',
  email,
  eventSource = 'unknown',
}: BuyNowButtonProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string>();

  const handlePurchase = async () => {
    if (isLoading) {
      return;
    }

    setError(undefined);
    setIsLoading(true);
    trackEvent('checkout_start', {
      source: eventSource,
      has_email: Boolean(email),
    });

    try {
      const result = await createCheckoutSession({ email });
      if (!result.success || !result.checkoutUrl) {
        const failureReason = result.error ?? 'Failed to initialize checkout';
        setError(failureReason);
        trackEvent('checkout_start_failed', {
          source: eventSource,
          reason: failureReason,
        });
        return;
      }

      trackEvent('checkout_redirect', {
        source: eventSource,
      });
      window.location.assign(result.checkoutUrl);
    } catch (err) {
      console.error('[BuyNowButton] failed to open checkout', err);
      setError('Failed to open payment form');
      trackEvent('checkout_start_failed', {
        source: eventSource,
        reason: 'Failed to open payment form',
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (error) {
    return (
      <>
        <button
          type="button"
          className={`${className} opacity-50 cursor-not-allowed`}
          disabled
          title={error}
        >
          Payment Unavailable
        </button>
        <p className="sr-only" aria-live="polite">
          Checkout unavailable: {error}
        </p>
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handlePurchase}
        disabled={disabled || isLoading}
        className={className}
        title={isLoading ? "Redirecting to secure checkout\u2026" : "Purchase Press Insert License"}
      >
        {isLoading ? "Redirecting\u2026" : children}
      </button>
      <p className="sr-only" aria-live="polite">
        {isLoading ? "Redirecting to secure checkout\u2026" : ""}
      </p>
    </>
  );
}

export default BuyNowButton;
