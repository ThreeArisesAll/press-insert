import { motion } from "framer-motion";
import {
  ClockIcon,
  ExclamationTriangleIcon,
  ArrowsRightLeftIcon,
} from "@heroicons/react/24/outline";
import { landingRevealProps } from "@/lib/landingMotion";

const painCards = [
  {
    icon: ClockIcon,
    title: "Typing the same text every day",
    description:
      "Replies, templates, and instructions keep stealing focus from actual work, especially when teams must keep locating the same approved blocks.",
    signal: "Impact: queue handling slows down under load",
  },
  {
    icon: ExclamationTriangleIcon,
    title: "Inconsistent messaging and mistakes",
    description:
      "Manual copy/paste and last-used memory cause wording drift and wrong content under time pressure.",
    signal: "Impact: brand and policy inconsistency",
  },
  {
    icon: ArrowsRightLeftIcon,
    title: "Too much app switching",
    description:
      "Searching notes and docs breaks momentum in support, sales, and operations workflows.",
    signal: "Impact: expensive context switching",
  },
];

const audienceTags = [
  "Support teams",
  "Sales and operations",
  "Developers and QA",
  "Solo operators",
];

const PainPoints = () => {
  return (
    <section
      id="value"
      className="section-shell section-divider-top relative overflow-hidden bg-secondary"
    >
      <div className="relative z-10 mx-auto max-w-7xl">
        <motion.div {...landingRevealProps(0)} className="section-intro section-intro-center">
          <p className="mb-6 inline-flex items-center rounded-full bg-background/70 px-4 py-2 font-space-grotesk text-xs font-semibold uppercase tracking-[0.15em] text-foreground">
            Rapid ID Workflow Fit
          </p>
          <h2 className="section-title section-title-measure mx-auto">
            Built for support-heavy teams that type at high volume and cannot afford errors.
          </h2>
          <p className="section-lead mx-auto max-w-3xl">
            The product is strongest when teams send repeated, high-stakes messages all day and need
            both speed and consistency. That is where stable Rapid IDs matter: they turn retrieval
            into a repeatable step instead of a search habit.
          </p>
        </motion.div>

        <div className="grid gap-4 md:grid-cols-3">
          {painCards.map((item, index) => {
            const Icon = item.icon;
            return (
              <motion.div
                key={item.title}
                {...landingRevealProps(index + 1)}
                className="group rounded-3xl bg-background/70 hover:bg-background/90 transition-colors duration-200 flex h-full flex-col p-6"
                style={{ borderWidth: 0 }}
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="rounded-full bg-background/60 px-3 py-2 text-xs font-semibold uppercase tracking-[0.1em] text-foreground">
                    0{index + 1}
                  </span>
                  <div className="inline-flex rounded-xl bg-primary/20 p-2 transition-colors duration-200 group-hover:bg-primary/40">
                    <Icon aria-hidden="true" className="h-6 w-6 text-primary" />
                  </div>
                </div>
                <h3 className="text-xl font-bold text-foreground">{item.title}</h3>
                <p className="mt-2 text-foreground/80">{item.description}</p>
                <div className="card-meta-line">{item.signal}</div>
              </motion.div>
            );
          })}
        </div>

        <motion.div
          {...landingRevealProps(4)}
          className="mt-12 flex flex-wrap items-center justify-center gap-2"
          style={{ borderWidth: 0 }}
        >
          <div className="flex flex-wrap items-center justify-center gap-2">
            {audienceTags.map((tag) => (
              <span
                key={tag}
                className="rounded-full bg-background/70 px-4 py-2 text-sm text-foreground"
              >
                {tag}
              </span>
            ))}
          </div>
        </motion.div>
      </div>
    </section>
  );
};

export default PainPoints;
