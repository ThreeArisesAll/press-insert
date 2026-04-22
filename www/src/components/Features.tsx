import { motion } from "framer-motion";
import {
  CursorArrowRaysIcon,
  HashtagIcon,
  PlusCircleIcon,
  SparklesIcon,
  FolderIcon,
  ArrowPathRoundedSquareIcon,
} from "@heroicons/react/24/outline";
import { landingRevealProps } from "@/lib/landingMotion";

const features = [
  {
    icon: CursorArrowRaysIcon,
    title: "Global Open",
    description:
      "Press Insert in any app, pick content, and insert instantly without changing your working context.",
    focus: "Speed",
    impact: "Minimize interruptions",
  },
  {
    icon: HashtagIcon,
    title: "Quick Insert by Rapid ID",
    description:
      "Jump directly to snippet IDs instead of scrolling, ideal for high-volume support and operations queues.",
    focus: "Precision",
    impact: "Reduce retrieval time",
  },
  {
    icon: PlusCircleIcon,
    title: "Combo Insert",
    description:
      "Chain multiple IDs into one composed output for structured replies and repeatable multi-block responses.",
    focus: "Composition",
    impact: "Standardize long-form replies",
  },
  {
    icon: SparklesIcon,
    title: "Direct Insert",
    description:
      "Type *-12 or *-12+57+309 in another app and let Press Insert expand the content automatically.",
    focus: "Automation",
    impact: "Keep flow inside current app",
  },
  {
    icon: FolderIcon,
    title: "Library Management",
    description:
      "Keep snippets organized by team, topic, or workflow with starring, sorting, and content movement.",
    focus: "Structure",
    impact: "Scale across teams",
  },
  {
    icon: ArrowPathRoundedSquareIcon,
    title: "Library Import / Export",
    description:
      "Migrate and back up custom libraries via JSON for safe handoff and long-term maintainability.",
    focus: "Portability",
    impact: "Safe migration and backups",
  },
];

const Features = () => {
  return (
    <section
      id="features"
      className="section-shell section-divider-top relative overflow-hidden bg-background"
    >
      <div className="relative z-10 mx-auto max-w-7xl">
        <motion.div {...landingRevealProps(0)} className="section-intro">
          <div className="max-w-3xl">
            <p className="section-eyebrow">Core Features</p>
            <h2 className="section-title section-title-measure mx-auto">
              Core text expander features for fast, accurate insertion.
            </h2>
            <p className="section-lead mx-auto max-w-3xl">
              Press Insert focuses on one job: getting the right snippet into the right place with
              minimum delay and fewer mistakes. Rapid IDs anchor retrieval, and every feature builds
              on that same workflow.
            </p>
          </div>
        </motion.div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {features.map((feature, index) => {
            const Icon = feature.icon;

            return (
              <motion.div
                key={feature.title}
                {...landingRevealProps(index + 1)}
                className="group card-soft card-soft-hover flex h-full flex-col transition-colors duration-200 p-6"
              >
                <div className="mb-4 flex items-center justify-between">
                  <span className="rounded-full border border-border/20 px-3 py-2 text-xs font-semibold uppercase text-foreground">
                    F{index + 1}
                  </span>
                  <div className="inline-flex rounded-xl bg-primary/20 p-2 transition-colors duration-200 group-hover:bg-primary/40">
                    <Icon aria-hidden="true" className="h-6 w-6 text-primary" />
                  </div>
                </div>
                <h3 className="text-xl font-bold text-foreground">{feature.title}</h3>
                <p className="mt-4 text-foreground/80">{feature.description}</p>
                <div className="mt-6 flex flex-row items-start justify-between gap-2">
                  <span className="data-flag">{feature.focus}</span>
                  <span className="mt-2 text-xs font-semibold uppercase text-foreground">
                    {feature.impact}
                  </span>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default Features;
