import { motion } from "framer-motion";
import { landingRevealProps } from "@/lib/landingMotion";

const useCases = [
  {
    title: "Customer support teams",
    description:
      "Map common replies, escalation paths, and troubleshooting instructions to Rapid IDs so agents can retrieve approved content under load.",
    proof: "Typical tasks: canned responses, escalation templates, and policy-safe wording.",
    metric: "High-volume replies",
  },
  {
    title: "Sales and operations",
    description:
      "Give follow-up sequences, qualification responses, and process updates stable Rapid IDs instead of hunting through saved templates.",
    proof: "Typical tasks: follow-ups, qualification snippets, and handoff templates.",
    metric: "Repeatable outreach",
  },
  {
    title: "Developers and QA",
    description:
      "Keep command snippets, issue templates, and release messages behind predictable Rapid IDs where technical work already happens.",
    proof: "Typical tasks: issue templates, release notes, and repeated technical responses.",
    metric: "Technical templates",
  },
  {
    title: "Founders and knowledge workers",
    description:
      "Use a small set of remembered Rapid IDs for outreach, proposals, planning prompts, and recurring internal communication.",
    proof: "Typical tasks: proposals, outbound messaging, and recurring internal updates.",
    metric: "Solo operations",
  },
];

const UseCases = () => {
  return (
    <section
      id="use-cases"
      className="section-shell section-divider-top relative overflow-hidden bg-background"
    >
      <div className="pointer-events-none absolute bottom-0 right-0 h-80 w-80 rounded-full bg-secondary/20 blur-3xl" />
      <div className="relative z-10 mx-auto max-w-7xl">
        <motion.div {...landingRevealProps(0)} className="section-intro section-intro-center">
          <p className="section-eyebrow">Rapid ID Use Cases</p>
          <h2 className="section-title section-title-measure mx-auto">
            Snippet manager workflows where precise retrieval actually matters.
          </h2>
          <p className="section-lead mx-auto max-w-3xl">
            Start with teams that reuse approved responses all day. Rapid IDs pay off most when
            people need the right block quickly, not just any saved template.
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
              <div className="mt-6 flex flex-row items-start justify-between gap-2">
                <span className="data-flag">{item.metric}</span>
                <p className="mt-2 text-xs font-semibold uppercase text-foreground">{item.proof}</p>
              </div>
            </motion.article>
          ))}
        </div>

        <motion.div
          {...landingRevealProps(5)}
          className="mt-12 flex flex-wrap items-center justify-center gap-2"
        >
          {["Rapid retrieval", "Approved wording", "Cross-app workflow"].map((item) => (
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
