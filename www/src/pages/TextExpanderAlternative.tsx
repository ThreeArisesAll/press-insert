import { usePageSeo, getAbsoluteUrl } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const benchmarkChecklist = [
  "Run the same queue scenario with the same operator for both workflows.",
  "Measure median time from trigger to completed insertion on at least 30 repeated tasks.",
  "Track how often users leave the active app to search for content before inserting.",
];

const consistencyChecks = [
  "Count policy wording edits required after first draft.",
  "Count reopen or clarification loops tied to snippet inconsistency.",
  "Review whether approved wording is reused by Rapid ID instead of ad-hoc copy.",
];

const migrationEstimateModel = [
  "Content prep: remove outdated snippets and define approved wording.",
  "ID mapping: assign stable Rapid IDs for top repeated replies first.",
  "QA and enablement: test in live-like tasks and train teams on quick lookup patterns.",
];

const TextExpanderAlternative = () => {
  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: "Text Expander Alternative: Why Rapid ID Workflows Beat Search-and-Paste",
    description:
      "Press Insert is a text expander alternative for teams that need fast, accurate insertion without subscription lock-in.",
    author: {
      "@type": "Organization",
      name: "Press Insert",
    },
    publisher: {
      "@type": "Organization",
      name: "Press Insert",
    },
    mainEntityOfPage: getAbsoluteUrl("/text-expander-alternative"),
  };

  usePageSeo({
    title: "Text Expander Alternative for Fast, Accurate Insertion | Press Insert",
    description:
      "Looking for a text expander alternative? Compare Rapid ID retrieval, one-time Pro upgrade, and local-first workflow benefits for support-heavy teams.",
    path: "/text-expander-alternative",
    type: "article",
    schema: articleSchema,
  });

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:px-8">
      <main className="mx-auto max-w-5xl space-y-8">
        <header className="card-soft p-6 sm:p-8">
          <p className="section-eyebrow">Comparison Guide</p>
          <h1 className="section-title section-title-measure">
            A practical text expander alternative for teams that care about speed and consistency.
          </h1>
          <p className="section-lead max-w-4xl">
            Most text expansion tools optimize for broad automation suites. Press Insert focuses on
            one mission: getting the right content into the right place fast, using stable Rapid IDs
            and minimal context switching.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_download",
                  location: "alternative_page",
                })
              }
            >
              Download Free
            </a>
            <a
              href="/#pricing"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_pricing",
                  location: "alternative_page",
                })
              }
            >
              View Lifetime Pro
            </a>
          </div>
        </header>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="alternative_friction">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Where common alternatives create friction
          </h2>
          <ul className="mt-4 space-y-3 text-foreground/80">
            <li>Search-heavy UI flows slow operators during high-volume queues.</li>
            <li>Subscription-first pricing adds long-term cost pressure for small teams.</li>
            <li>
              Complex feature sets increase onboarding time when teams only need reliable insertion.
            </li>
          </ul>
        </section>

        <section
          className="card-soft p-6 sm:p-8"
          data-analytics-section="alternative_differentiators"
        >
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            How Press Insert differs
          </h2>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Rapid ID retrieval</h3>
              <p className="mt-2 text-foreground/80">
                Quick Insert, Combo Insert, and Direct Insert share the same Rapid ID model. Teams
                learn one retrieval model and reuse it reliably.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">One-time Pro option</h3>
              <p className="mt-2 text-foreground/80">
                Start free, then upgrade once when scale demands unlimited libraries. No recurring
                subscription lock-in.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Local-first workflow</h3>
              <p className="mt-2 text-foreground/80">
                Core snippet insertion and library operations are designed to work fast with local
                data and low friction.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Cross-platform desktop</h3>
              <p className="mt-2 text-foreground/80">
                Windows and macOS support keeps teams aligned across the two desktop platforms we
                actively ship.
              </p>
            </article>
          </div>
        </section>

        <section
          className="card-soft p-6 sm:p-8"
          data-analytics-section="alternative_proof_framework"
        >
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Proof framework: benchmark before full migration
          </h2>
          <p className="mt-3 text-foreground/80">
            This page is strongest when paired with your own measurements. Use a short pilot and
            compare the old flow vs the Rapid ID workflow on real tasks.
          </p>

          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Speed benchmark</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {benchmarkChecklist.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>

            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Error reduction examples</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {consistencyChecks.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>

            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Migration effort estimate</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {migrationEstimateModel.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          </div>

          <p className="mt-5 text-sm text-foreground/75">
            Directional planning ranges in the 2026-02-25 growth audit: install-start uplift +8% to
            +20%, qualified checkout-start lift +10% to +25% after stronger role messaging and
            funnel execution.
          </p>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="alternative_references">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Reference points for market comparison
          </h2>
          <p className="mt-3 text-foreground/80">
            Review current pricing and market signal pages directly when evaluating alternatives:
          </p>
          <ul className="mt-4 space-y-2 text-foreground/80">
            <li>
              <a
                href="https://textexpander.com/pricing/"
                target="_blank"
                rel="noopener noreferrer"
                className="link-underline"
                onClick={() =>
                  trackEvent("outbound_click", {
                    source: "alternative_page",
                    destination_type: "competitor_reference",
                    destination: "https://textexpander.com/pricing/",
                  })
                }
              >
                TextExpander pricing
              </a>
            </li>
            <li>
              <a
                href="https://blaze.today/pricing"
                target="_blank"
                rel="noopener noreferrer"
                className="link-underline"
                onClick={() =>
                  trackEvent("outbound_click", {
                    source: "alternative_page",
                    destination_type: "competitor_reference",
                    destination: "https://blaze.today/pricing",
                  })
                }
              >
                Text Blaze pricing
              </a>
            </li>
            <li>
              <a
                href="https://www.phraseexpress.com/text-expander-alternative/"
                target="_blank"
                rel="noopener noreferrer"
                className="link-underline"
                onClick={() =>
                  trackEvent("outbound_click", {
                    source: "alternative_page",
                    destination_type: "competitor_reference",
                    destination: "https://www.phraseexpress.com/text-expander-alternative/",
                  })
                }
              >
                PhraseExpress comparison page
              </a>
            </li>
          </ul>
        </section>

        <section
          className="card-soft p-6 text-center sm:p-8"
          data-analytics-section="alternative_final_cta"
        >
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Evaluate fit with your real workflow
          </h2>
          <p className="mt-3 text-foreground/80">
            Install first, test with production-like tasks, and only upgrade when the workflow
            proves value.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_bottom_download",
                  location: "alternative_page",
                })
              }
            >
              Download Free
            </a>
            <a
              href="/text-expander-for-support-teams"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_support_guide",
                  location: "alternative_page",
                })
              }
            >
              Support Team Guide
            </a>
            <a href="/" className="button-outline-large text-center">
              Back to Home
            </a>
          </div>
          <p className="mt-4 text-sm text-foreground/75">
            Role guides:{" "}
            <a
              href="/text-expander-for-support-teams"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_role_support",
                  location: "alternative_page",
                })
              }
            >
              Support
            </a>{" "}
            |{" "}
            <a
              href="/text-expander-for-sales-teams"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_role_sales",
                  location: "alternative_page",
                })
              }
            >
              Sales
            </a>{" "}
            |{" "}
            <a
              href="/text-expander-for-dev-teams"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "alt_page_role_dev",
                  location: "alternative_page",
                })
              }
            >
              Dev/Ops
            </a>
          </p>
        </section>
      </main>
    </div>
  );
};

export default TextExpanderAlternative;
