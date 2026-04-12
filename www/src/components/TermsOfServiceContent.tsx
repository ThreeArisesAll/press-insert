import React from "react";

const TermsOfServiceContent: React.FC = () => {
  return (
    <div className="prose prose-foreground max-w-none text-foreground">
      <p className="text-secondary mb-6">
        <strong>Effective Date:</strong> 01/25/2026
      </p>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">1. Acceptance of Terms</h2>
        <p className="text-foreground leading-relaxed mb-4">
          By accessing and using Press Insert ("the Service"), you accept and agree to be bound by
          the terms and provision of this agreement. If you do not agree to abide by the above,
          please do not use this service.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">2. Description of Service</h2>
        <p className="text-foreground leading-relaxed mb-4">
          Press Insert is a productivity tool designed to help developers and content creators
          streamline their workflow through intelligent text insertion and automation features. The
          Service includes various tools and features that may be updated from time to time.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">3. User Accounts</h2>
        <p className="text-foreground leading-relaxed mb-4">
          To access certain features of the Service, you may be required to create an account. You
          are responsible for:
        </p>
        <ul className="list-disc pl-6 text-foreground space-y-2">
          <li>Maintaining the confidentiality of your account credentials</li>
          <li>All activities that occur under your account</li>
          <li>Notifying us immediately of any unauthorized use of your account</li>
          <li>Ensuring that your account information is accurate and up-to-date</li>
        </ul>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">4. Acceptable Use</h2>
        <p className="text-foreground leading-relaxed mb-4">
          You agree to use the Service only for lawful purposes and in accordance with these Terms.
          You agree not to use the Service:
        </p>
        <ul className="list-disc pl-6 text-foreground space-y-2">
          <li>
            In any way that violates any applicable federal, state, local, or international law or
            regulation
          </li>
          <li>
            To transmit, or procure the sending of, any advertising or promotional material, or any
            other form of similar solicitation ("spam")
          </li>
          <li>
            To impersonate or attempt to impersonate the Company, a Company employee, another user,
            or any other person or entity
          </li>
          <li>
            To engage in any other conduct that restricts or inhibits anyone's use or enjoyment of
            the Service
          </li>
        </ul>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">
          5. Intellectual Property Rights
        </h2>
        <p className="text-foreground leading-relaxed mb-4">
          The Service and its original content, features, and functionality are and will remain the
          exclusive property of Press Insert and its licensors. The Service is protected by
          copyright, trademark, and other laws. Our trademarks and trade dress may not be used in
          connection with any product or service without our prior written consent.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">6. User Content</h2>
        <p className="text-foreground leading-relaxed mb-4">
          Our Service may allow you to post, link, store, share and otherwise make available certain
          information, text, graphics, videos, or other material ("Content"). You are responsible
          for the Content that you post to the Service, including its legality, reliability, and
          appropriateness.
        </p>
        <p className="text-foreground leading-relaxed mb-4">
          By posting Content to the Service, you grant us the right and license to use, modify,
          publicly perform, publicly display, reproduce, and distribute such Content on and through
          the Service.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">7. Privacy Policy</h2>
        <p className="text-foreground leading-relaxed mb-4">
          Your privacy is important to us. Please review our Privacy Policy, which also governs your
          use of the Service, to understand our practices.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">8. Termination</h2>
        <p className="text-foreground leading-relaxed mb-4">
          We may terminate or suspend your account immediately, without prior notice or liability,
          for any reason whatsoever, including without limitation if you breach the Terms. Upon
          termination, your right to use the Service will cease immediately.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">9. Disclaimer</h2>
        <p className="text-foreground leading-relaxed mb-4">
          The information on this Service is provided on an "as is" basis. To the fullest extent
          permitted by law, this Company excludes all representations, warranties, conditions and
          terms whether express or implied, statutory or otherwise.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">10. Limitation of Liability</h2>
        <p className="text-foreground leading-relaxed mb-4">
          In no event shall Press Insert, nor its directors, employees, partners, agents, suppliers,
          or affiliates, be liable for any indirect, incidental, special, consequential, or punitive
          damages, including without limitation, loss of profits, data, use, goodwill, or other
          intangible losses.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="text-2xl font-semibold text-foreground mb-4">11. Governing Law</h2>
        <p className="text-foreground leading-relaxed mb-4">
          These Terms shall be interpreted and governed by the laws of the jurisdiction in which our
          company is established, without regard to its conflict of law provisions.
        </p>
      </section>

      <section>
        <h2 className="text-2xl font-semibold text-foreground mb-4">12. Changes to Terms</h2>
        <p className="text-foreground leading-relaxed">
          We reserve the right, at our sole discretion, to modify or replace these Terms at any
          time. If a revision is material, we will try to provide at least 30 days notice prior to
          any new terms taking effect.
        </p>
      </section>
    </div>
  );
};

export default TermsOfServiceContent;
