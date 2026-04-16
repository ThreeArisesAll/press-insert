import { CheckIcon } from "@heroicons/react/24/outline";
import { motion } from "framer-motion";
import { useTheme } from "next-themes";
import { Waves } from "./ui/waves-background";
import BuyNowButton from "./BuyNowButton";
import { trackEvent } from "@/lib/analytics";
import { landingRevealProps } from "@/lib/landingMotion";

const freePlanItems = ["No feature limits", "1 custom library only", "Windows and macOS support"];

const proPlanItems = [
  "Unlimited custom libraries",
  "One-time purchase, no recurring subscription",
  "Continuous updates",
  "Priority support and early feature access",
];

const roleUpgradeSignals = [
  {
    role: "Support",
    signal:
      "Upgrade when approved ID coverage stabilizes queue replies and correction load keeps dropping week-over-week.",
  },
  {
    role: "Sales",
    signal:
      "Upgrade when objection-handling combos and follow-up packs are reused consistently across reps.",
  },
  {
    role: "Dev/Ops",
    signal:
      "Upgrade when incident/runbook snippets become a daily path for status updates and handoff notes.",
  },
];

const Pricing = () => {
  const { theme } = useTheme();
  const proPrice = import.meta.env.VITE_PRO_PRICE;
  const proPriceText = proPrice
    ? `$${proPrice} one-time purchase with lifetime access`
    : "One-time purchase with final price shown at checkout";

  return (
    <section
      id="pricing"
      className="section-shell section-divider-top relative overflow-hidden bg-secondary"
    >
      <Waves
        lineColor={theme === "dark" ? "hsl(15, 65%, 25%)" : "hsl(15, 65%, 75%)"}
        backgroundColor="transparent"
        waveSpeedX={0.045}
        waveSpeedY={0.015}
        waveAmpX={25}
        waveAmpY={10}
        xGap={15}
        yGap={40}
        className="pointer-events-none"
      />

      <div className="relative z-10 mx-auto max-w-7xl">
        <motion.div {...landingRevealProps(0)} className="section-intro section-intro-center">
          <p className="mb-6 inline-flex items-center rounded-full bg-background/70 px-4 py-2 font-space-grotesk text-xs font-semibold uppercase tracking-[0.15em] text-foreground">
            Plans and Upgrade
          </p>
          <h2 className="section-title section-title-measure mx-auto">
            Install free, then unlock Pro once if you need unlimited libraries.
          </h2>
          <p className="section-lead mx-auto max-w-3xl">
            Start with the Free plan, validate your workflow, and upgrade only when team scale
            requires it.
          </p>
        </motion.div>

        <div className="mb-6 grid gap-3 md:grid-cols-3">
          {roleUpgradeSignals.map((item, index) => (
            <motion.article
              key={item.role}
              {...landingRevealProps(index + 1)}
              className="rounded-3xl bg-background/70 hover:bg-background/90 transition-colors duration-200 p-6"
              style={{ borderWidth: 0 }}
            >
              <p className="text-sm font-semibold uppercase tracking-[0.15em] text-primary">
                {item.role} signal
              </p>
              <p className="mt-2 text-sm text-foreground/80">{item.signal}</p>
            </motion.article>
          ))}
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <motion.article
            {...landingRevealProps(4)}
            className="rounded-3xl bg-background/70 hover:bg-background transition-colors duration-200 flex h-full flex-col p-8"
            style={{ borderWidth: 0 }}
          >
            <h3 className="text-4xl font-bold text-foreground">Free</h3>
            <p className="mt-4 text-xl font-semibold text-primary">
              Use the core workflow at no cost
            </p>

            <ul className="mt-12 flex-grow space-y-4">
              {freePlanItems.map((feature) => (
                <li key={feature} className="flex items-start">
                  <CheckIcon
                    aria-hidden="true"
                    className="mr-2 mt-0.5 h-6 w-6 flex-shrink-0 text-primary"
                  />
                  <span className="text-2xl text-foreground/80">{feature}</span>
                </li>
              ))}
            </ul>

            <a
              href="/download"
              className="button-outline-large mt-24 block w-full text-center"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "pricing_download", location: "pricing_free" })
              }
            >
              Free Download
            </a>
          </motion.article>

          <motion.article
            {...landingRevealProps(5)}
            className="relative flex h-full flex-col overflow-hidden rounded-3xl bg-background/70 p-8 hover:bg-background transition-colors duration-200"
          >
            <div className="absolute right-4 top-4 rounded-full bg-primary px-3 py-1.5 text-xs font-bold uppercase tracking-[0.1em] text-background">
              One-Time Upgrade
            </div>
            <h3 className="text-4xl font-bold text-foreground">Pro</h3>
            <p className="mt-4 text-xl font-semibold text-primary">{proPriceText}</p>

            <ul className="mt-12 flex-grow space-y-4">
              {proPlanItems.map((feature) => (
                <li key={feature} className="flex items-start">
                  <CheckIcon
                    aria-hidden="true"
                    className="mr-2 mt-0.5 h-6 w-6 flex-shrink-0 text-primary"
                  />
                  <span className="text-2xl text-foreground/80">{feature}</span>
                </li>
              ))}
            </ul>

            <BuyNowButton
              className="button-secondary-large mt-24 block w-full text-center"
              disabled={false}
              eventSource="pricing_pro"
            >
              Get Lifetime Pro
            </BuyNowButton>
          </motion.article>
        </div>

        <motion.div
          {...landingRevealProps(6)}
          className="mt-12 flex flex-wrap items-center justify-center gap-3"
        >
          {["Secure checkout", "One-time upgrade", "No recurring subscription"].map((item) => (
            <span key={item} className="metric-chip border-0" style={{ borderWidth: 0 }}>
              {item}
            </span>
          ))}
        </motion.div>
      </div>
    </section>
  );
};

export default Pricing;
