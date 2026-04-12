import { motion } from "framer-motion";
import { landingRevealProps } from "@/lib/landingMotion";

const useCases = [
  {
    title: "Customer support teams",
    description: "Handle ticket surges with consistent macros, escalation paths, and troubleshooting instructions.",
    proof: "Typical tasks: canned responses, escalation templates, and policy-safe wording.",
    metric: "High-volume replies",
  },
  {
    title: "Sales and operations",
    description: "Reuse follow-up sequences, qualification responses, and process updates without hunting templates.",
    proof: "Typical tasks: follow-ups, qualification snippets, and handoff templates.",
    metric: "Repeatable outreach",
  },
  {
    title: "Developers and QA",
    description: "Store command snippets, issue templates, and release messages where work already happens.",
    proof: "Typical tasks: issue templates, release notes, and repeated technical responses.",
    metric: "Technical templates",
  },
  {
    title: "Founders and knowledge workers",
    description: "Use reusable text blocks for outreach, proposals, planning prompts, and internal communication.",
    proof: "Typical tasks: proposals, outbound messaging, and recurring internal updates.",
    metric: "Solo operations",
  },
];

const UseCases = () => {
  return (
    <section id="use-cases" className="section-shell section-divider-top relative overflow-hidden bg-background">
      <div className="pointer-events-none absolute bottom-0 right-0 h-80 w-80 rounded-full bg-secondary/20 blur-3xl" />
      <div className="relative z-10 mx-auto max-w-7xl">
        <motion.div
          {...landingRevealProps(0)}
          className="section-intro section-intro-center"
        >
          <p className="section-eyebrow">Use Cases</p>
          <h2 className="section-title section-title-measure mx-auto">
            Snippet manager workflows across support, sales, and engineering.
          </h2>
          <p className="section-lead mx-auto max-w-3xl">
            Start with support workflows, then extend to sales and engineering if your team also depends on repeated
            high-quality responses.
          </p>
        </motion.div>

        <div className="grid gap-4 md:grid-cols-2">
          {useCases.map((item, index) => (
            <motion.article
              key={item.title}
              {...landingRevealProps(index + 1)}
              className="card-soft card-soft-hover flex h-full flex-col p-6"
            >
              <div className="text-sm font-bold uppercase tracking-[0.15em] text-primary">
                Use Case {index + 1}
              </div>
              <h3 className="mt-6 text-xl font-bold text-foreground">{item.title}</h3>
              <p className="mt-2 text-foreground/80">{item.description}</p>
              <div className="mt-6 flex flex-col items-start gap-2 flex-row justify-between">
                <span className="data-flag">
                  {item.metric}
                </span>
                <p className="mt-2 text-xs font-semibold uppercase text-foreground">
                  {item.proof}
                </p>
              </div>

            </motion.article>
          ))}
        </div>

        <motion.div
          {...landingRevealProps(5)}
          className="mt-12 flex flex-wrap items-center justify-center gap-2"
        >
          {["Support-ready", "Sales-ready", "Engineering-ready"].map((item) => (
            <span key={item} className="metric-chip">
              {item}
            </span>
          ))}
        </motion.div>
      </div>
    </section>
  );
};

export default UseCases;
