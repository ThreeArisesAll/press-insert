import { usePageSeo, getAbsoluteUrl } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const salesBenchmarkPlan = [
  "Pick one pipeline stage (discovery follow-up or objection handling) and compare the old flow vs the Rapid ID workflow.",
  "Track median time from lead update to first outbound response across at least 30 repeated actions.",
  "Track approval edits needed before a response can be sent.",
];

const salesErrorExamples = [
  "Outdated pricing or terms copied from old notes.",
  "Inconsistent objection handling language across reps.",
  "Missing next-step CTA in follow-up sequences.",
];

const salesMigrationModel = [
  "Start with the top recurring snippets: follow-ups, objection replies, and proposal handoff blocks.",
  "Assign stable Rapid IDs by funnel stage and enforce ownership of approved wording.",
  "Roll out in one pod first, then scale after quality review on live deals.",
];

const TextExpanderForSalesTeams = () => {
  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: "Text Expander for Sales Teams: Faster Follow-Up with Consistent Messaging",
    description:
      "See how sales teams use Press Insert to speed up repeated outreach while keeping objection handling and follow-up language consistent.",
    author: {
      "@type": "Organization",
      name: "Press Insert",
    },
    publisher: {
      "@type": "Organization",
      name: "Press Insert",
    },
    mainEntityOfPage: getAbsoluteUrl("/text-expander-for-sales-teams"),
  };

  usePageSeo({
    title: "Text Expander for Sales Teams | Press Insert",
    description:
      "Use a Rapid ID text expander for sales teams to standardize follow-up quality, reduce response delays, and keep messaging consistent.",
    path: "/text-expander-for-sales-teams",
    type: "article",
    schema: articleSchema,
  });

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:px-8">
      <main className="mx-auto max-w-5xl space-y-8">
        <header className="card-soft p-6 sm:p-8">
          <p className="section-eyebrow">Sales Workflow Guide</p>
          <h1 className="section-title section-title-measure">
            A text expander for sales teams that need faster follow-up without messaging drift.
          </h1>
          <p className="section-lead max-w-4xl">
            Sales velocity drops when reps hunt old notes, rewrite common objections, and send
            inconsistent follow-ups. Press Insert uses stable Rapid IDs so teams can reuse approved
            language in seconds.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "sales_page_download", location: "sales_page" })
              }
            >
              Download Free
            </a>
            <a
              href="/#workflow"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "sales_page_workflow", location: "sales_page" })
              }
            >
              View Workflow
            </a>
          </div>
        </header>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="sales_bottlenecks">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Typical sales bottlenecks
          </h2>
          <ul className="mt-4 space-y-3 text-foreground/80">
            <li>Reps lose momentum searching documents for reusable follow-up content.</li>
            <li>
              Manual rewrite introduces brand and terms inconsistency across outbound touchpoints.
            </li>
            <li>Pipeline updates stall when repeated responses are recreated from scratch.</li>
          </ul>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="sales_execution">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Rapid ID sales execution
          </h2>
          <ol className="mt-4 space-y-3 text-foreground/80">
            <li>
              Build a sales library for discovery, objection handling, and follow-up sequences.
            </li>
            <li>
              Use Quick Insert by Rapid ID to retrieve approved wording quickly under pipeline
              pressure.
            </li>
            <li>Use Combo Insert for multi-block replies and handoff messages.</li>
            <li>
              Use Direct Insert in CRM/chat/email workflows to stay in context while responding.
            </li>
          </ol>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="sales_proof">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Sales proof model you can run this sprint
          </h2>
          <p className="mt-3 text-foreground/80">
            Run a short pilot and evaluate outcomes with measurable workflow metrics before full
            rollout.
          </p>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Response speed benchmark</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {salesBenchmarkPlan.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Error reduction examples</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {salesErrorExamples.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Migration effort estimate</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {salesMigrationModel.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          </div>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="sales_adoption_value">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Why sales teams adopt this model
          </h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Faster follow-up loops</h3>
              <p className="mt-2 text-foreground/80">
                Rapid ID lookup reduces response delay for repeated deal scenarios.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Higher message consistency</h3>
              <p className="mt-2 text-foreground/80">
                Shared snippets keep objection handling aligned across reps.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Lower rollout friction</h3>
              <p className="mt-2 text-foreground/80">
                Start free, prove outcomes in live pipeline work, then scale.
              </p>
            </article>
          </div>
        </section>

        <section
          className="card-soft p-6 text-center sm:p-8"
          data-analytics-section="sales_final_cta"
        >
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Test with one sales pod this week
          </h2>
          <p className="mt-3 text-foreground/80">
            Validate response speed and quality gains on live opportunities before broader rollout.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "sales_page_bottom_download",
                  location: "sales_page",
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
                  cta_id: "sales_page_support_guide",
                  location: "sales_page",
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
                  cta_id: "sales_page_role_support",
                  location: "sales_page",
                })
              }
            >
              Support
            </a>{" "}
            |{" "}
            <a
              href="/text-expander-for-dev-teams"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "sales_page_role_dev", location: "sales_page" })
              }
            >
              Dev/Ops
            </a>{" "}
            |{" "}
            <a
              href="/text-expander-alternative"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "sales_page_compare_alternatives",
                  location: "sales_page",
                })
              }
            >
              Compare Alternatives
            </a>
          </p>
        </section>
      </main>
    </div>
  );
};

export default TextExpanderForSalesTeams;
