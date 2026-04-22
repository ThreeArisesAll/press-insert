import { useLayoutEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import Navbar from "@/components/Navbar";
import Hero from "@/components/Hero";
import PainPoints from "@/components/PainPoints";
import Features from "@/components/Features";
import Workflow from "@/components/Workflow";
import UseCases from "@/components/UseCases";
import Pricing from "@/components/Pricing";
import FAQ from "@/components/FAQ";
import CTA from "@/components/CTA";
import Footer from "@/components/Footer";
import ScrollToTop from "@/components/ScrollToTop";
import PolicyModal from "@/components/PolicyModal";
import PrivacyPolicyContent from "@/components/PrivacyPolicyContent";
import TermsOfServiceContent from "@/components/TermsOfServiceContent";
import { usePageSeo, getAbsoluteUrl } from "@/lib/seo";
import { landingFaqs } from "@/content/faq";

const Index = () => {
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [isTermsModalOpen, setIsTermsModalOpen] = useState(false);
  const proPrice = import.meta.env.VITE_PRO_PRICE;
  const softwareVersion = import.meta.env.VITE_APP_VERSION || import.meta.env.VITE_DESKTOP_VERSION;
  const featureList = [
    "Quick Insert by Rapid ID",
    "Combo Insert multi-snippet composition",
    "Direct Insert from other apps",
    "Text and image snippet libraries",
    "Library JSON import and export",
    "Desktop support for Windows and macOS",
  ];

  const softwareOffers: Array<Record<string, unknown>> = [
    {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
      name: "Free Plan",
      category: "FreePlan",
      url: getAbsoluteUrl("/download"),
      seller: {
        "@type": "Organization",
        name: "Press Insert",
      },
      description: "Install and use the core workflow at no cost.",
    },
  ];

  if (proPrice) {
    softwareOffers.push({
      "@type": "Offer",
      price: String(proPrice),
      priceCurrency: "USD",
      availability: "https://schema.org/InStock",
      name: "Pro Lifetime (One-time purchase)",
      category: "OneTimePurchase",
      url: getAbsoluteUrl("/#pricing"),
      seller: {
        "@type": "Organization",
        name: "Press Insert",
      },
      priceSpecification: {
        "@type": "PriceSpecification",
        price: String(proPrice),
        priceCurrency: "USD",
      },
      description: "One-time upgrade for unlimited libraries with lifetime access.",
    });
  }

  useLayoutEffect(() => {
    const html = document.documentElement;
    const previousMotionOverride = html.getAttribute("data-motion");
    html.setAttribute("data-motion", "full");

    return () => {
      if (previousMotionOverride === null) {
        html.removeAttribute("data-motion");
        return;
      }

      html.setAttribute("data-motion", previousMotionOverride);
    };
  }, []);

  const softwareSchema = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Press Insert",
    applicationCategory: "ProductivityApplication",
    operatingSystem: "Windows, macOS",
    featureList,
    downloadUrl: getAbsoluteUrl("/download"),
    softwareHelp: "https://github.com/tritrk/PressInsert/blob/main/docs/USER_GUIDE.md",
    description:
      "Press Insert is an ID-First text expander and snippet manager for fast, accurate insertion. Use stable Rapid IDs for Quick Insert, Combo Insert, and organized library workflows across Windows and macOS.",
    url: getAbsoluteUrl("/"),
    image: getAbsoluteUrl("/og-image.png"),
    offers: softwareOffers,
    ...(softwareVersion ? { softwareVersion } : {}),
  };

  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: landingFaqs.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  usePageSeo({
    title: "ID-First Text Expander for Windows and macOS | Press Insert",
    description:
      "ID-First text expander and snippet manager for fast, accurate insertion on Windows and macOS. Quick Insert by Rapid ID, Combo Insert, easy library management, and an optional one-time Pro upgrade.",
    path: "/",
    schema: [softwareSchema, faqSchema],
  });

  return (
    <MotionConfig reducedMotion="never">
      <div className="landing-page min-h-screen overflow-hidden bg-background">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <div className="pointer-events-none absolute left-1/2 top-0 h-[520px] w-[980px] -translate-x-1/2 bg-gradient-to-b from-primary/12 via-secondary/7 to-transparent blur-3xl" />
        <div className="pointer-events-none absolute -left-20 top-1/3 h-64 w-64 rounded-full bg-primary/10 blur-[120px]" />
        <div className="pointer-events-none absolute -right-24 bottom-16 h-72 w-72 rounded-full bg-secondary/10 blur-[130px]" />

        <div className="relative z-10">
          <Navbar />

          <main id="main-content" tabIndex={-1} className="pt-[96px]">
            <Hero />
            <PainPoints />
            <Workflow />
            <Features />
            <UseCases />
            <Pricing />
            <FAQ />
            <CTA />
          </main>

          <Footer
            onPrivacyClick={() => setIsPrivacyModalOpen(true)}
            onTermsClick={() => setIsTermsModalOpen(true)}
          />
        </div>

        <ScrollToTop />

        <PolicyModal
          isOpen={isPrivacyModalOpen}
          onClose={() => setIsPrivacyModalOpen(false)}
          title="Privacy Policy"
        >
          <PrivacyPolicyContent />
        </PolicyModal>

        <PolicyModal
          isOpen={isTermsModalOpen}
          onClose={() => setIsTermsModalOpen(false)}
          title="Terms of Service"
        >
          <TermsOfServiceContent />
        </PolicyModal>
      </div>
    </MotionConfig>
  );
};

export default Index;
