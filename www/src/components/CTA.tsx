import { motion } from "framer-motion";
import BuyNowButton from "./BuyNowButton";
import { trackEvent } from "@/lib/analytics";
import { landingRevealProps } from "@/lib/landingMotion";

const CTA = () => {
  return (
    <section className="section-shell-compact section-divider-top relative overflow-hidden bg-tertiary">
      <div className="container mx-auto max-w-7xl">
        <motion.div
          {...landingRevealProps(0)}
          className="flex flex-col items-center rounded-3xl bg-background/70 p-16 text-center"
          style={{ borderWidth: 0 }}
        >
          <p className="section-eyebrow text-center">
            Ready to test workflow fit in your real tools
          </p>
          <h2 className="section-title section-title-measure mx-auto text-center md:text-5xl">
            Install Press Insert and test Rapid ID precision on live work.
          </h2>

          <p className="section-lead mx-auto max-w-3xl text-center">
            Start with the Free plan, verify speed and accuracy gains with Quick Insert and Combo
            Insert, then upgrade once if you need unlimited libraries.
          </p>

          <div className="mt-12 flex flex-wrap items-center justify-center gap-3">
            {[
              "ID Quick Insert",
              "Combo Insert",
              "Easy library management",
              "One-time Pro option",
            ].map((item) => (
              <span key={item} className="rounded-full bg-background/70 px-4 py-2 text-sm">
                {item}
              </span>
            ))}
          </div>

          <div className="mt-24 flex flex-col justify-center gap-3 sm:flex-row sm:gap-4">
            <a
              href="/download"
              className="button-secondary-large w-full text-center sm:w-auto"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "final_download", location: "final_cta" })
              }
            >
              Free Download
            </a>
            <BuyNowButton className="button-outline-large w-full sm:w-auto" eventSource="final_cta">
              Get Lifetime Pro
            </BuyNowButton>
          </div>

          <p className="mt-3 text-center text-xs font-semibold uppercase tracking-[0.1em] text-foreground/60">
            Try free first, upgrade once when you are ready.
          </p>
        </motion.div>
      </div>
    </section>
  );
};

export default CTA;
