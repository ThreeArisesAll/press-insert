import { motion } from "framer-motion";
import { useTheme } from "next-themes";
import {
  SparklesIcon,
  HashtagIcon,
  CommandLineIcon,
  FolderIcon,
} from "@heroicons/react/24/outline";
import { Waves } from "./ui/waves-background";
import { trackEvent } from "@/lib/analytics";
import { landingRevealProps } from "@/lib/landingMotion";

const differentiators = [
  {
    icon: HashtagIcon,
    title: "Rapid ID retrieval",
    description:
      "Give each snippet a stable Rapid ID so people can reach the right content without searching long lists.",
  },
  {
    icon: CommandLineIcon,
    title: "Combo Insert speed",
    description: "Assemble multiple snippets in one expression and insert in a single action.",
  },
  {
    icon: FolderIcon,
    title: "Library management foundation",
    description: "Keep content organized and editable so teams can maintain quality at scale.",
  },
];

const heroCommands = [
  { input: "Insert", output: "Invoke Press Insert" },
  { input: "12", output: "Quick Insert content by Rapid ID" },
  { input: "-12+57+309", output: "Combo Insert snippets in one shot" },
  { input: "*-12+57+309", output: "Direct Insert snippets from other apps" },
];

const roleOutcomeSignals = [
  {
    role: "Support",
    metric: "Measure median reply assembly time and policy-correction count per 100 tickets.",
  },
  {
    role: "Sales",
    metric:
      "Measure follow-up turnaround time and approved messaging reuse for core objection responses.",
  },
  {
    role: "Dev/Ops",
    metric:
      "Measure incident update prep time and runbook-step omission corrections after rollout.",
  },
];

const Hero = () => {
  const { theme, resolvedTheme } = useTheme();
  const currentTheme = resolvedTheme ?? theme;
  const heroImageSrc =
    currentTheme === "light"
      ? "/images/press-insert-ui-light.webp"
      : "/images/press-insert-ui.webp";

  return (
    <section
      id="hero"
      className="section-shell section-divider-top section-grid-overlay relative overflow-hidden bg-background"
    >
      <Waves
        lineColor={currentTheme === "dark" ? "hsl(15, 65%, 25%)" : "hsl(15, 65%, 75%)"}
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
        <motion.div
          {...landingRevealProps(0)}
          className="grid items-start gap-12 lg:grid-cols-[1.05fr_0.95fr]"
        >
          <div>
            <div className="space-y-8">
              <div className="mx-auto flex w-fit items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-semibold uppercase tracking-[0.15em] text-foreground md:mx-0">
                <SparklesIcon aria-hidden="true" className="h-4 w-4 text-primary" />
                What is Press Insert for
              </div>

              <h1 className="mx-auto max-w-3xl font-space-grotesk font-bold leading-[1.15] text-center text-foreground text-7xl uppercase md:mx-0 md:text-left">
                <span className="hero-highlight">ID-First</span> text expander and snippet manager
                for <span className="hero-highlight">FAST</span>,{" "}
                <span className="hero-highlight">FLEXIBLE</span> input
              </h1>

              <p className="mx-auto max-w-3xl text-center text-foreground/80 text-lg md:mx-0 md:text-left">
                Rapid IDs give every snippet a stable handle, so Quick Insert, Combo Insert, and
                Direct Insert all start from the same precise retrieval model. Built for high-volume
                typing and repetitive input workflows.
              </p>

              <div className="grid gap-4 md:grid-cols-3">
                {roleOutcomeSignals.map((item) => (
                  <div
                    key={item.role}
                    className="rounded-xl border border-border/20 bg-background/70 p-4 hover:border-secondary/40 transition-colors duration-200"
                  >
                    <p className="text-xs font-semibold uppercase tracking-[0.15em] text-primary">
                      {item.role}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-foreground/80">{item.metric}</p>
                  </div>
                ))}
              </div>

              <div className="space-y-4">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <a
                    href="/download"
                    className="button-secondary-large w-full text-center sm:w-auto"
                    onClick={() =>
                      trackEvent("cta_click", { cta_id: "hero_download", location: "hero" })
                    }
                  >
                    Try for Free
                  </a>
                  <a
                    href="#pricing"
                    className="button-outline-large w-full text-center sm:w-auto"
                    onClick={() =>
                      trackEvent("cta_click", { cta_id: "hero_view_pricing", location: "hero" })
                    }
                  >
                    Get Lifetime Pro
                  </a>
                </div>
              </div>
            </div>

            <div className="mt-8 grid gap-4 sm:grid-cols-1 lg:grid-cols-3">
              {differentiators.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="card-soft card-soft-hover flex h-full flex-col justify-between p-4"
                  >
                    <div>
                      <Icon aria-hidden="true" className="mb-4 h-5 w-5 text-primary" />
                      <h3 className="text-sm font-semibold uppercase tracking-wide text-foreground">
                        {item.title}
                      </h3>
                      <p className="mt-2 text-sm text-foreground/80">{item.description}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-4">
            <div className="card-soft relative overflow-hidden">
              <div className="pointer-events-none absolute right-4 top-8 h-24 w-24 rounded-full bg-primary/20 blur-3xl" />
              <div className="flex items-center justify-between border-b border-border/20 p-6">
                <p className="font-space-grotesk text-sm font-semibold uppercase tracking-[0.15em] text-foreground">
                  Rapid ID Workflow Preview
                </p>
              </div>
              <div className="space-y-4 p-6">
                {heroCommands.map((command, index) => (
                  <div key={command.input}>
                    {index === heroCommands.length - 1 ? (
                      <div className="-mx-6 my-6 border-t border-border/20" />
                    ) : null}
                    <div className="rounded-xl border border-border/20 bg-background/70 p-4 font-mono leading-relaxed text-foreground/80 transition-colors duration-200 hover:border-primary/40">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="inline-flex items-center gap-2">
                          <span className="rounded-sm bg-primary/40 px-2 py-1 text-sm font-semibold tracking-[0.1em] text-foreground">
                            {command.input}
                          </span>
                        </div>
                        <span className="text-left text-foreground/80 sm:text-right">
                          {command.output}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="card-soft overflow-hidden">
              <picture>
                <source srcSet={heroImageSrc} type="image/webp" />
                <img
                  src={heroImageSrc}
                  alt="Press Insert text expander interface with reusable snippets and Quick Insert by Rapid ID"
                  width={1280}
                  height={872}
                  fetchPriority="high"
                  decoding="async"
                  className="h-auto w-full"
                />
              </picture>
            </div>
          </div>
        </motion.div>
      </div>
    </section>
  );
};

export default Hero;
