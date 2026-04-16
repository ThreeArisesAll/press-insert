import React from "react";
import { motion } from "framer-motion";
import { ShieldCheckIcon, DocumentTextIcon } from "@heroicons/react/24/solid";
import { SiGithub } from "react-icons/si";
import { trackEvent } from "@/lib/analytics";
import { landingRevealProps } from "@/lib/landingMotion";

interface FooterProps {
  onPrivacyClick: () => void;
  onTermsClick: () => void;
}

const Footer: React.FC<FooterProps> = ({ onPrivacyClick, onTermsClick }) => {
  return (
    <footer className="section-shell-compact section-divider-top bg-tertiary">
      <div className="container mx-auto max-w-7xl">
        <div className="rounded-3xl bg-background/70 border-0 p-8" style={{ borderWidth: 0 }}>
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <motion.div {...landingRevealProps(0)}>
              <a
                href="/"
                aria-label="Press Insert homepage"
                className="group inline-flex items-center gap-3"
              >
                <img
                  src="/icon.png"
                  alt="Press Insert icon"
                  width={40}
                  height={40}
                  className="h-8 w-8"
                />
                <span className="flex flex-col leading-tight font-space-grotesk text-xl font-semibold uppercase tracking-[0.1em] text-foreground">
                  Press Insert
                </span>
              </a>
              <p className="mt-2 text-sm text-foreground/80">
                ID-First text expander and snippet manager for FAST, FLEXIBLE input
              </p>
            </motion.div>

            <motion.div {...landingRevealProps(1)} className="flex items-center gap-3">
              <a
                href="https://github.com/tritrk/PressInsert"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-background/70 text-foreground transition-colors duration-200 hover:text-secondary"
                aria-label="Github"
                onClick={() =>
                  trackEvent("outbound_click", {
                    source: "footer",
                    destination_type: "github_repository",
                    destination: "https://github.com/tritrk/PressInsert",
                  })
                }
              >
                <SiGithub aria-hidden="true" className="h-6 w-6" />
              </a>
              <button
                onClick={onPrivacyClick}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-background/70 text-foreground transition-colors duration-200 hover:text-secondary"
                aria-label="Privacy Policy"
              >
                <ShieldCheckIcon aria-hidden="true" className="h-6 w-6" />
              </button>
              <button
                onClick={onTermsClick}
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-background/70 text-foreground transition-colors duration-200 hover:text-secondary"
                aria-label="Terms of Service"
              >
                <DocumentTextIcon aria-hidden="true" className="h-6 w-6" />
              </button>
            </motion.div>
          </div>

          <motion.nav
            {...landingRevealProps(2)}
            aria-label="Footer links"
            className="mt-6 flex flex-wrap items-center justify-start gap-4 border-t border-border/20 pt-6 text-left text-sm"
          >
            <a
              href="#workflow"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
            >
              Workflow
            </a>
            <a
              href="#features"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
            >
              Features
            </a>
            <a
              href="#use-cases"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
            >
              Use Cases
            </a>
            <a
              href="#pricing"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
            >
              Pricing
            </a>
            <a
              href="#faq"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
            >
              FAQ
            </a>
            <a
              href="/download"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "footer_download", location: "footer" })
              }
            >
              Download
            </a>
            <a
              href="/text-expander-alternative"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "footer_alternative", location: "footer" })
              }
            >
              Alternatives
            </a>
            <a
              href="/text-expander-for-support-teams"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "footer_support", location: "footer" })
              }
            >
              Support Teams
            </a>
            <a
              href="/text-expander-for-sales-teams"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
              onClick={() =>
                trackEvent("cta_click", { cta_id: "footer_sales", location: "footer" })
              }
            >
              Sales Teams
            </a>
            <a
              href="/text-expander-for-dev-teams"
              className="link-underline text-foreground transition-colors duration-200 hover:text-secondary"
              onClick={() => trackEvent("cta_click", { cta_id: "footer_dev", location: "footer" })}
            >
              Dev Teams
            </a>
            <span className="w-full text-left text-foreground md:ml-auto md:w-auto md:text-right">
              Copyright &copy; {new Date().getFullYear()} ThreeAA. All rights reserved.
            </span>
          </motion.nav>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
