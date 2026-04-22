import { usePageSeo, getAbsoluteUrl } from "@/lib/seo";
import { trackEvent } from "@/lib/analytics";

const devBenchmarkPlan = [
  "Pick a repeated workflow (incident update, release note handoff, or support escalation) and compare the old flow vs the Rapid ID workflow.",
  "Track median time from request arrival to first complete response block on at least 30 repeated tasks.",
  "Track missing required sections before/after snippet standardization.",
];

const devErrorExamples = [
  "Missing risk or rollback notes in release updates.",
  "Inconsistent incident status wording across channels.",
  "Omitted escalation or dependency context during handoff.",
];

const devMigrationModel = [
  "Prioritize high-frequency snippets: status updates, runbook steps, and handoff templates.",
  "Assign stable Rapid IDs by workflow domain (incident, release, support escalation).",
  "Pilot with one technical squad and expand after QA confirms repeatable accuracy.",
];

const TextExpanderForDevTeams = () => {
  const articleSchema = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: "Text Expander for Dev Teams: Faster Incident and Handoff Responses",
    description:
      "See how engineering and ops teams use Press Insert to respond faster with consistent runbook and incident language.",
    author: {
      "@type": "Organization",
      name: "Press Insert",
    },
    publisher: {
      "@type": "Organization",
      name: "Press Insert",
    },
    mainEntityOfPage: getAbsoluteUrl("/text-expander-for-dev-teams"),
  };

  usePageSeo({
    title: "Text Expander for Dev Teams | Press Insert",
    description:
      "Use a Rapid ID text expander for dev teams to standardize runbook communication, speed incident updates, and reduce omission errors.",
    path: "/text-expander-for-dev-teams",
    type: "article",
    schema: articleSchema,
  });

  return (
    <div className="min-h-screen bg-background px-4 py-10 sm:px-8">
      <main className="mx-auto max-w-5xl space-y-8">
        <header className="card-soft p-6 sm:p-8">
          <p className="section-eyebrow">Dev/Ops Workflow Guide</p>
          <h1 className="section-title section-title-measure">
            A text expander for dev teams that need faster updates with fewer omissions.
          </h1>
          <p className="section-lead max-w-4xl">
            Engineering and operations workflows slow down when repeated updates are rebuilt from
            scratch. Press Insert uses stable Rapid IDs so teams can insert approved technical
            language quickly and consistently.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "dev_page_download", location: "dev_page" })
              }
            >
              Download Free
            </a>
            <a
              href="/#workflow"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "dev_page_workflow", location: "dev_page" })
              }
            >
              View Workflow
            </a>
          </div>
        </header>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="dev_bottlenecks">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Typical engineering bottlenecks
          </h2>
          <ul className="mt-4 space-y-3 text-foreground/80">
            <li>
              Incident updates and handoff messages are recreated manually under time pressure.
            </li>
            <li>Runbook wording drifts across teams and channels, causing avoidable confusion.</li>
            <li>Context switching between tools breaks flow during live operational events.</li>
          </ul>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="dev_execution">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Rapid ID dev/ops execution
          </h2>
          <ol className="mt-4 space-y-3 text-foreground/80">
            <li>
              Build libraries for incident updates, release notes, escalation, and handoff blocks.
            </li>
            <li>
              Use Quick Insert by Rapid ID to retrieve approved response units without searching
              notes.
            </li>
            <li>Use Combo Insert to assemble multi-part technical responses in one action.</li>
            <li>Use Direct Insert from external tools to stay focused during operational work.</li>
          </ol>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="dev_proof">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Dev/ops proof model for rollout
          </h2>
          <p className="mt-3 text-foreground/80">
            Validate with live-like tasks and hard metrics before making this the default team
            response pattern.
          </p>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Response speed benchmark</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {devBenchmarkPlan.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Error reduction examples</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {devErrorExamples.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Migration effort estimate</h3>
              <ul className="mt-3 space-y-2 text-sm text-foreground/80">
                {devMigrationModel.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </article>
          </div>
        </section>

        <section className="card-soft p-6 sm:p-8" data-analytics-section="dev_adoption_value">
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Why dev/ops teams adopt this model
          </h2>
          <div className="mt-5 grid gap-4 md:grid-cols-3">
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Faster status communication</h3>
              <p className="mt-2 text-foreground/80">
                Pre-approved blocks reduce response delay in recurring incidents.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Higher runbook consistency</h3>
              <p className="mt-2 text-foreground/80">
                Shared Rapid IDs keep critical steps and language consistent across operators.
              </p>
            </article>
            <article className="rounded-2xl border border-border/25 bg-background/70 p-5">
              <h3 className="text-lg font-semibold text-foreground">Lower process drift</h3>
              <p className="mt-2 text-foreground/80">
                Standardized snippets reduce omission risk in handoffs and updates.
              </p>
            </article>
          </div>
        </section>

        <section
          className="card-soft p-6 text-center sm:p-8"
          data-analytics-section="dev_final_cta"
        >
          <h2 className="text-2xl font-semibold text-foreground sm:text-3xl">
            Pilot with one technical workflow this week
          </h2>
          <p className="mt-3 text-foreground/80">
            Validate incident/update throughput and accuracy gains before expanding to other teams.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:justify-center">
            <a
              href="/download"
              className="button-secondary-large text-center"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "dev_page_bottom_download",
                  location: "dev_page",
                })
              }
            >
              Download Free
            </a>
            <a
              href="/text-expander-for-sales-teams"
              className="button-outline-large text-center"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "dev_page_sales_guide", location: "dev_page" })
              }
            >
              Sales Team Guide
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
                trackEvent("cta_click", { cta_id: "dev_page_role_support", location: "dev_page" })
              }
            >
              Support
            </a>{" "}
            |{" "}
            <a
              href="/text-expander-for-sales-teams"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "dev_page_role_sales", location: "dev_page" })
              }
            >
              Sales
            </a>{" "}
            |{" "}
            <a
              href="/text-expander-alternative"
              className="link-underline"
              onClick={() =>
                trackEvent("cta_click", {
                  cta_id: "dev_page_compare_alternatives",
                  location: "dev_page",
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

export default TextExpanderForDevTeams;
