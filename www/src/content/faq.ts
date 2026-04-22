export interface FaqItem {
  question: string;
  answer: string;
}

export const landingFaqs: FaqItem[] = [
  {
    question: "Which platforms does this text expander support?",
    answer: "Press Insert supports Windows and macOS desktop environments.",
  },
  {
    question: "Can Press Insert insert both text snippets and images?",
    answer:
      "Yes. Press Insert supports both text and image content insertion. Combo Insert assembles text items by Rapid ID for fast multi-snippet output.",
  },
  {
    question: "Is Press Insert local-first, and where is my snippet data stored?",
    answer:
      "Your data is stored locally with SQLite, and image assets stay in local app data directories.",
  },
  {
    question: "Can I use Press Insert offline?",
    answer:
      "Yes. Core snippet insertion and library management are local-first. License validation includes a 7-day offline grace period.",
  },
  {
    question: "How do Quick Insert and Combo Insert work?",
    answer:
      "Quick Insert jumps to content by Rapid ID. Combo Insert lets you combine multiple text Rapid IDs in one action, and Direct Insert uses that same retrieval model in flows like *-12+57+309.",
  },
  {
    question: "What is included in Free vs Pro Lifetime?",
    answer:
      "Free includes the core text and image insertion workflow with one custom library. Pro Lifetime unlocks unlimited custom libraries.",
  },
  {
    question: "Is Press Insert a one-time purchase text expander alternative?",
    answer:
      "Yes. Pro Lifetime is a one-time purchase model with no recurring subscription fee, and you can start with the free plan.",
  },
  {
    question: "Can I migrate a license to another device?",
    answer:
      "The current policy is single-device binding. License migration and user-initiated deactivation are not available.",
  },
  {
    question: "Can I import or export my custom libraries?",
    answer:
      "Yes. Press Insert supports JSON import and export for custom libraries, including incremental and overwrite import modes.",
  },
];
