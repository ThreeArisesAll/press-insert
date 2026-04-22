import { usePageSeo, getAbsoluteUrl } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const supportBenchmarkPlan = [
  "Use one recurring queue category and compare the old retrieval flow vs the Rapid ID workflow.",
  "Track median time-to-first-draft and median time-to-final-send per ticket batch.",
  "Track first-pass acceptance rate from QA/reviewer feedback.",
];

const supportErrorExamples = [
  "Policy mismatch (refund/eligibility wording no longer current).",
  "Tone variance that triggers avoidable follow-up messages.",
  "Missing escalation block or compliance sentence in high-risk replies.",
];

const supportMigrationModel = [
  "Prioritize top recurring intents first (refund, shipping, account access, escalation).",
  "Assign stable Rapid IDs and enforce approved snippet ownership.",
  "Run a pilot with a small agent group, then roll out to wider teams.",
];

const TextExpanderForSupportTeams = () => {
  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: "Text Expander for Support Teams: Faster Replies with Fewer Mistakes",
    description:
      "See how support teams use Press Insert to reduce repetitive typing, improve consistency, and speed up queue handling.",
    author: {
      "@type": "Organization",
      name: "Press Insert",
    },
    publisher: {
      "@type": "Organization",
      name: "Press Insert",
    },
    mainEntityOfPage: getAbsoluteUrl("/text-expander-for-support-teams"),
  };

  usePageSeo({
    title: "Text Expander for Support Teams | Press Insert",
    description:
      "Use a Rapid ID text expander for support teams to handle high-volume replies with consistent wording, faster retrieval, and less context switching.",
    path: "/text-expander-for-support-teams",
    type: "article",
    schema: articleSchema,
  });

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:px-8">
      <main className="mx-auto max-w-5xl space-y-8">
        <header className="card-soft p-6 sm:p-8">
          <p className="section-eyebrow">Support Workflow Guide</p>
          <h1 className="section-title section-title-measure">
            A text expander for support teams that need speed without sacrificing accuracy.
          </h1>
          <p className="section-lead max-w-4xl">
            Support operations break when agents search too much, copy manually, and send
            inconsistent wording. Press Insert uses stable Rapid IDs so teams can retrieve approved
            content in seconds.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "support_page_download",
                  location: "support_page",
                })
              }
            >
              Download Free
            </a>
            <a
              href="/#workflow"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "support_page_workflow",
                  location: "support_page",
                })
              }
            >
              View Workflow
            </a>
          </div>
        </header>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="support_bottlenecks">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Typical support bottlenecks
          </h2>
          <ul className="mt-4 space-y-3 text-foreground/80">
            <li>Agents spend time hunting templates instead of solving tickets.</li>
            <li>Manual copy/paste introduces policy and tone inconsistencies.</li>
            <li>Queue pressure amplifies small wording mistakes into rework.</li>
          </ul>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="support_execution">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Rapid ID support execution
          </h2>
          <ol className="mt-4 space-y-3 text-foreground/80">
            <li>Build a support-focused library with approved snippets and escalation blocks.</li>
            <li>Use Quick Insert by Rapid ID for rapid, deterministic retrieval.</li>
            <li>Use Combo Insert to assemble multi-part replies in one action.</li>
            <li>Use Direct Insert in other tools to keep agents in-flow during live handling.</li>
          </ol>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="support_proof">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Support proof model you can run this week
          </h2>
          <p className="mt-3 text-foreground/80">
            Use this as an execution checklist so adoption is measured by outcomes, not only by
            installation count.
          </p>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Queue benchmark</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {supportBenchmarkPlan.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Error reduction cases</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {supportErrorExamples.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Migration effort estimate</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {supportMigrationModel.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          </div>
          <p className="mt-5 text-sm text-foreground/75">
            Directional target setting from the 2026-02-25 growth audit: stronger role narrative can
            lift qualified checkout starts by +10% to +25% when paired with clean funnel execution.
          </p>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="support_adoption_value">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Why teams adopt this model
          </h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Lower retrieval time</h3>
              <p className="mt-2 text-foreground/80">
                Rapid IDs remove repeated searching under ticket load.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Higher consistency</h3>
              <p className="mt-2 text-foreground/80">
                Shared snippets keep policy and tone aligned across agents.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Simple rollout</h3>
              <p className="mt-2 text-foreground/80">
                Start free, train on real queues, upgrade once when needed.
              </p>
            </article>
          </div>
        </section>

        <section
          className="card-soft p-6 text-center sm:p-8"
          data-analytics-section="support_final_cta"
        >
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Test with your queue this week
          </h2>
          <p className="mt-3 text-foreground/80">
            Validate workflow fit on live support tasks before making any purchase decision.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "support_page_bottom_download",
                  location: "support_page",
                })
              }
            >
              Download Free
            </a>
            <a
              href="/text-expander-alternative"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "support_page_compare_alternatives",
                  location: "support_page",
                })
              }
            >
              Compare Alternatives
            </a>
            <a href="/" className="button-outline-large text-center">
              Back to Home
            </a>
          </div>
          <p className="mt-4 text-sm text-foreground/75">
            Role guides:{" "}
            <a
              href="/text-expander-for-sales-teams"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "support_page_role_sales",
                  location: "support_page",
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
                  cta_id: "support_page_role_dev",
                  location: "support_page",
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

export default TextExpanderForSupportTeams;
