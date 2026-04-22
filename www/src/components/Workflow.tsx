import { motion } from "framer-motion";
import { landingRevealProps } from "@/lib/landingMotion";

const steps = [
  {
    label: "Step 1",
    title: "Create libraries for your repeated content",
    description: "Organize text snippets and images by team, product line, or workflow context.",
  },
  {
    label: "Step 2",
    title: "Open from any app and locate by Rapid ID",
    description:
      "Use the Insert key and stable Rapid IDs to reach the exact snippet without searching or second-guessing.",
  },
  {
    label: "Step 3",
    title: "Assemble with Combo Insert when needed",
    description: "Chain IDs for longer multi-block outputs and keep responses consistent at scale.",
  },
  {
    label: "Step 4",
    title: "Insert and continue without context switching",
    description:
      "Press Enter to finish insertion and stay in your current tool with minimum interruption.",
  },
];

const Workflow = () => {
  return (
    <section
      id="workflow"
      className="section-shell section-divider-top section-grid-overlay relative overflow-hidden bg-tertiary"
    >
      <div className="relative z-10 mx-auto max-w-7xl">
        <motion.div {...landingRevealProps(0)} className="section-intro">
          <p className="mb-6 inline-flex items-center rounded-full bg-background/70 px-4 py-2 font-space-grotesk text-xs font-semibold uppercase tracking-[0.15em] text-foreground">
            Rapid ID Workflow
          </p>
          <h2 className="section-title section-title-measure mx-auto">
            From install to first accurate insert with a Rapid ID workflow.
          </h2>
          <p className="section-lead mx-auto max-w-3xl">
            This section mirrors the in-product path so you can see how Rapid IDs make retrieval
            predictable before installing.
          </p>
        </motion.div>

        <div className="relative grid gap-6 md:grid-cols-2">
          {steps.map((step, index) => (
            <motion.article
              key={step.title}
              {...landingRevealProps(index + 1)}
              className="rounded-3xl bg-background/70 hover:bg-background/90 transition-colors duration-200 flex h-full flex-col p-6"
              style={{ borderWidth: 0 }}
            >
              <div className="mb-4 flex items-center justify-between">
                <p className="text-sm font-bold uppercase tracking-[0.15em] text-primary">
                  {step.label}
                </p>
                <span className="rounded-full bg-background/70 px-3 py-2 text-xs font-semibold text-foreground">
                  {index + 1}/4
                </span>
              </div>
              <h3 className="text-xl font-bold text-foreground">{step.title}</h3>
              <p className="mt-4 text-foreground/80">{step.description}</p>
            </motion.article>
          ))}
        </div>
      </div>
    </section>
  );
};

export default Workflow;
