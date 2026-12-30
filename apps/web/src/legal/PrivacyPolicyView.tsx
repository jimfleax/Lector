import { FileText } from "lucide-react";
import { LegalDocumentLayout, type LegalDocumentSection } from "./LegalDocumentLayout.js";

export interface PrivacyPolicyViewProps {
  readonly onBack?: () => void;
}

const SECTIONS: readonly LegalDocumentSection[] = [
  {
    title: "Local-first design",
    body: "Lector is built around a quiet, local-first reading desk. Your imported books, reading progress, highlights, notes, and vocabulary entries are stored on your device first so you can keep reading offline.",
  },
  {
    title: "Sign-in & account data",
    body: "When you sign in with Google OAuth, Lector receives basic profile details—such as your name, email address, and profile picture—solely to identify your account and keep your workspace consistent across sessions.",
  },
  {
    title: "Optional Google Drive sync",
    body: "Connecting Google Drive is optional. Lector requests only the narrow drive.file scope, which limits access to files created by Lector or files you explicitly choose to open. You can disconnect or revoke Drive access at any time in your Google Account settings.",
  },
  {
    title: "No third-party ad tracking",
    body: "Lector contains no advertising SDKs, no third-party ad tracking, and no data-broker integrations. We do not sell, rent, or profile your reading habits for advertisers.",
  },
  {
    title: "Export & account deletion",
    body: "Your library belongs to you. You control when to export your reading data and can request full account deletion directly from Lector settings whenever you choose to leave.",
  },
];

export function PrivacyPolicyView({ onBack }: PrivacyPolicyViewProps) {
  return (
    <LegalDocumentLayout
      title="Privacy Policy"
      updatedLabel="Last updated December 2026"
      sections={SECTIONS}
      alternateRoute="terms"
      alternateLabel="Terms of Service"
      alternateIcon={<FileText className="size-4" strokeWidth={1.75} />}
      menuIdPrefix="legal-privacy"
      onBack={onBack}
    />
  );
}
