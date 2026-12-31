import { Shield } from "lucide-react";
import { LegalDocumentLayout, type LegalDocumentSection } from "./LegalDocumentLayout.js";

export interface TermsOfServiceViewProps {
  readonly onBack?: () => void;
}

const SECTIONS: readonly LegalDocumentSection[] = [
  {
    title: "Acceptance of these terms",
    body: "By signing in to or using Lector, you agree to these terms. If you do not agree, please discontinue use and remove any local files or connected permissions.",
  },
  {
    title: "Your account",
    body: "Access is authenticated via Google OAuth. You are responsible for keeping your Google account secure and for activity carried out under your session.",
  },
  {
    title: "Your books & content",
    body: "You bring your own books and documents to Lector. You retain ownership of everything you import, annotate, or write, and you are responsible for ensuring you have the right to use those files.",
  },
  {
    title: "Optional Google Drive integration",
    body: "If you choose to connect Google Drive, Lector uses only the drive.file scope to manage files created by Lector or explicitly selected by you. You may disconnect Drive at any time.",
  },
  {
    title: "Acceptable use",
    body: "Please use Lector respectfully. Do not attempt to abuse service limits, bypass access controls, disrupt availability for others, or upload unlawful content.",
  },
  {
    title: "Export, deletion & changes",
    body: "You can export your reading data or delete your account at any time. Lector is provided as-is, and these terms may be updated from time to time.",
  },
];

export function TermsOfServiceView({ onBack }: TermsOfServiceViewProps) {
  return (
    <LegalDocumentLayout
      title="Terms of Service"
      updatedLabel="Last updated December 2026"
      sections={SECTIONS}
      alternateRoute="privacy"
      alternateLabel="Privacy Policy"
      alternateIcon={<Shield className="size-4" strokeWidth={1.75} />}
      menuIdPrefix="legal-terms"
      onBack={onBack}
    />
  );
}
