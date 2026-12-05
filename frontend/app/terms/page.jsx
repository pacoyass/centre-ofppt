import { DocumentPageShell } from "@/components/public/DocumentPageShell";

export const metadata = {
  title: "Terms of Service",
  description: "Terms and conditions governing the use of TOPOS.",
};

export default function TermsPage() {
  const sections = [
    {
      title: "Acceptance of Terms",
      content:
        "By accessing or using TOPOS, you agree to be bound by these Terms of Service. If you do not agree, you may not use the platform. We reserve the right to update these terms at any time with notice to registered users.",
    },
    {
      title: "Account Registration",
      content:
        "You must provide accurate and complete information when creating an account. You are responsible for maintaining the confidentiality of your credentials and for all activities under your account. You must notify us immediately of any unauthorized access.",
    },
    {
      title: "Acceptable Use",
      content:
        "You agree to use TOPOS only for lawful purposes. You may not use the platform to distribute malware, engage in phishing, violate others' privacy, or circumvent security measures. Automated scraping or unauthorized API access is prohibited.",
    },
    {
      title: "Security Responsibilities",
      content:
        "You are responsible for enabling multi-factor authentication, maintaining strong passwords, and keeping your recovery codes secure. We are not liable for breaches resulting from failure to follow security best practices.",
    },
    {
      title: "Service Availability",
      content:
        "We strive for 99.9% uptime but do not guarantee uninterrupted service. Planned maintenance will be announced in advance. We are not liable for damages arising from service interruptions beyond our reasonable control.",
    },
    {
      title: "Intellectual Property",
      content:
        "The TOPOS platform, including its code, design, and documentation, is proprietary. This license does not grant you any ownership rights. You may not reverse-engineer, copy, or redistribute the platform without written permission.",
    },
    {
      title: "Limitation of Liability",
      content:
        "TOPOS is provided 'as is' without warranties of any kind. We are not liable for indirect, incidental, or consequential damages arising from your use of the platform. Our total liability is limited to the fees paid in the 12 months preceding a claim.",
    },
    {
      title: "Termination",
      content:
        "We may suspend or terminate accounts for violations of these terms, extended inactivity, or at your request. Upon termination, your access ceases and data is retained per our Privacy Policy. You may export your data before account deletion.",
    },
    {
      title: "Governing Law",
      content:
        "These terms are governed by the laws of the State of California. Any disputes shall be resolved through binding arbitration in San Francisco, CA. You waive the right to participate in class-action lawsuits.",
    },
  ];

  return (
    <DocumentPageShell
      eyebrow="Legal"
      title="Terms of Service"
      lastUpdated="June 9, 2026"
      sections={sections}
    />
  );
}
