import { DocumentPageShell } from "@/components/public/DocumentPageShell";

export const metadata = {
  title: "Privacy Policy",
  description: "How TOPOS collects, uses, and protects your personal data.",
};

export default function PrivacyPage() {
  const sections = [
    {
      title: "Information We Collect",
      content:
        "We collect information you provide when creating an account, including your name, email address, and authentication credentials. We also collect device information, IP addresses, and usage patterns to ensure platform security and improve our services.",
    },
    {
      title: "How We Use Your Information",
      content:
        "Your information is used to provide and maintain your account, authenticate your identity, send security alerts, process password resets, and comply with legal obligations. We do not sell your personal data to third parties.",
    },
    {
      title: "Data Retention",
      content:
        "We retain your account data for as long as your account is active. Activity logs are retained for 90 days. You may request deletion of your account and associated data at any time by contacting our support team.",
    },
    {
      title: "Security Measures",
      content:
        "We implement industry-standard security measures including encryption at rest and in transit, regular security audits, and strict access controls. Passwords are hashed using Argon2id. Session tokens are rotated proactively.",
    },
    {
      title: "Third-Party Services",
      content:
        "We use Google for OAuth authentication. These services receive only the information necessary to verify your identity. We use Redis for session caching and BullMQ for background job processing.",
    },
    {
      title: "Your Rights",
      content:
        "You have the right to access, correct, or delete your personal data. You may export your data at any time. You can manage security settings, active sessions, and linked accounts from your account dashboard.",
    },
    {
      title: "Changes to This Policy",
      content:
        "We may update this policy as our platform evolves. Material changes will be communicated via email. Continued use of the platform after changes constitutes acceptance of the updated policy.",
    },
    {
      title: "Contact",
      content:
        "For privacy-related inquiries, contact the platform administrator. We respond to all requests within 30 days.",
    },
  ];

  return (
    <DocumentPageShell
      eyebrow="Legal"
      title="Privacy Policy"
      lastUpdated="June 9, 2026"
      sections={sections}
    />
  );
}
