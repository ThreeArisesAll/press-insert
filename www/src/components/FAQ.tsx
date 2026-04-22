import { motion } from "framer-motion";
import { landingFaqs } from "@/content/faq";
import { trackEvent } from "@/lib/analytics";
import { landingRevealProps } from "@/lib/landingMotion";

const FAQ = () => {
  return (
    <section id="faq" className="section-shell section-divider-top bg-background">
      <div className="mx-auto max-w-6xl">
        <motion.div {...landingRevealProps(0)} className="section-intro section-intro-center">
          <p className="section-eyebrow">Rapid ID Questions Before You Install</p>
          <h2 className="section-title section-title-measure mx-auto">
            Rapid ID FAQ: Download, Platforms, Pricing, Offline, and Licensing.
          </h2>
          <p className="section-lead mx-auto max-w-3xl">
            Straight answers to the most common blockers before installation or purchase, including
            how Rapid ID retrieval fits the workflow.
          </p>
        </motion.div>

        <div className="grid gap-4 md:grid-cols-2">
          {landingFaqs.map((item, index) => (
            <motion.article
              key={item.question}
              {...landingRevealProps(index + 1)}
              className="card-soft card-soft-hover h-full p-6"
            >
              <span className="mb-4 inline-flex rounded-full border border-border/20 bg-background/70 px-2 py-1 text-xs font-semibold uppercase tracking-[0.1em] text-foreground">
                Q{String(index + 1).padStart(2, "0")}
              </span>
              <h3 className="text-xl font-bold text-foreground">{item.question}</h3>
              <p className="mt-4 border-t border-border/20 pt-4 text-foreground/80">
                {item.answer}
              </p>
            </motion.article>
          ))}
        </div>

        <motion.div
          {...landingRevealProps(7)}
          className="card-soft card-soft-hover mt-12 flex flex-col gap-4 p-6 md:flex-row md:items-center md:justify-between"
        >
          <p className="text-sm text-foreground">
            Still evaluating fit for your workflow and platform?
          </p>
          <a
            href="/download"
            className="button-outline text-center"
            onClick={() => trackEvent("cta_click", { cta_id: "faq_download", location: "faq" })}
          >
            Free Download
          </a>
        </motion.div>
      </div>
    </section>
  );
};

export default FAQ;
