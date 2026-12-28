import type {
  DeletionStatusData,
  ExportJob,
  PrivacySettings,
  StartDeletionRequest,
  UpdatePrivacySettingsRequest,
} from "@lector/contracts";
import { useEffect, useState } from "react";
import { DeleteAccountPanel } from "./DeleteAccountPanel.js";
import { ExportPanel } from "./ExportPanel.js";
import { PrivacyPanel } from "./PrivacyPanel.js";
import type { SettingsApiClient } from "./settings-api.js";

const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  personalizedHome: true,
  includeAiHistoryInExport: false,
  minimalDiagnosticsOnly: true,
  shareAnonymousCrashReports: false,
};

export interface SettingsViewProps {
  readonly api: SettingsApiClient;
  readonly initialPrivacy?: PrivacySettings;
  readonly initialExportJobs?: readonly ExportJob[];
  readonly initialDeletionStatus?: DeletionStatusData | null;
  readonly initialDeletionResumeToken?: string;
  readonly loadError?: string | null;
  readonly onRetryLoad?: () => void;
  readonly onClearLocalData?: () => void;
}

export function SettingsView(props: SettingsViewProps) {
  const {
    api,
    initialPrivacy,
    initialExportJobs,
    initialDeletionStatus,
    initialDeletionResumeToken,
    loadError = null,
    onRetryLoad,
    onClearLocalData,
  } = props;

  const [privacy, setPrivacy] = useState<PrivacySettings>(
    initialPrivacy ?? DEFAULT_PRIVACY_SETTINGS,
  );
  const [privacySaving, setPrivacySaving] = useState(false);
  const [privacyError, setPrivacyError] = useState<string | null>(null);

  const [exportJobs, setExportJobs] = useState<readonly ExportJob[]>(initialExportJobs ?? []);
  const [downloading, setDownloading] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastJobId, setLastJobId] = useState<string | undefined>(undefined);

  const [deletionStatus, setDeletionStatus] = useState<DeletionStatusData | null>(
    initialDeletionStatus ?? null,
  );
  const [resumeToken, setResumeToken] = useState<string | undefined>(initialDeletionResumeToken);
  const [deletionBusy, setDeletionBusy] = useState(false);
  const [deletionError, setDeletionError] = useState<string | null>(null);

  useEffect(() => {
    if (initialPrivacy !== undefined) {
      setPrivacy(initialPrivacy);
    }
  }, [initialPrivacy]);

  useEffect(() => {
    if (initialExportJobs !== undefined) {
      setExportJobs(initialExportJobs);
    }
  }, [initialExportJobs]);

  useEffect(() => {
    if (initialDeletionStatus !== undefined) {
      setDeletionStatus(initialDeletionStatus);
    }
  }, [initialDeletionStatus]);

  async function handleSavePrivacy(patch: UpdatePrivacySettingsRequest) {
    setPrivacySaving(true);
    setPrivacyError(null);
    try {
      const updated = await api.updatePrivacySettings(patch);
      setPrivacy(updated);
    } catch (err) {
      setPrivacyError(err instanceof Error ? err.message : "Failed to save privacy settings.");
    } finally {
      setPrivacySaving(false);
    }
  }

  async function handleDownloadExport() {
    setDownloading(true);
    setExportError(null);
    try {
      const result = await api.downloadExportZip({
        includeAiHistory: privacy.includeAiHistoryInExport,
      });
      setLastJobId(result.jobId);
      if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
        const objectUrl = URL.createObjectURL(result.blob);
        try {
          const anchor = document.createElement("a");
          anchor.href = objectUrl;
          anchor.download = result.filename ?? "lector-export.zip";
          anchor.click();
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      }
      const jobs = await api.listExportJobs();
      setExportJobs(jobs);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Failed to download data export.");
    } finally {
      setDownloading(false);
    }
  }

  async function handleStartDeletion(input: StartDeletionRequest) {
    setDeletionBusy(true);
    setDeletionError(null);
    try {
      const started = await api.startAccountDeletion(input);
      setResumeToken(started.deletionResumeToken);
      setDeletionStatus({
        job: started.job,
        backupRetentionDisclosure: started.backupRetentionDisclosure,
        localCleanupInstructions: started.localCleanupInstructions,
      });
    } catch (err) {
      setDeletionError(err instanceof Error ? err.message : "Failed to start account deletion.");
    } finally {
      setDeletionBusy(false);
    }
  }

  async function handleResumeDeletion(token?: string) {
    setDeletionBusy(true);
    setDeletionError(null);
    try {
      const resumed = await api.resumeAccountDeletion(token ?? resumeToken);
      if (resumed.deletionResumeToken) {
        setResumeToken(resumed.deletionResumeToken);
      }
      setDeletionStatus({
        job: resumed.job,
        backupRetentionDisclosure: resumed.backupRetentionDisclosure,
        localCleanupInstructions: resumed.localCleanupInstructions,
      });
    } catch (err) {
      setDeletionError(err instanceof Error ? err.message : "Failed to resume account deletion.");
    } finally {
      setDeletionBusy(false);
    }
  }

  return (
    <section aria-labelledby="settings-heading">
      <h2 id="settings-heading">Settings</h2>
      {loadError && (
        <div role="alert">
          <p>{loadError}</p>
          {onRetryLoad && (
            <button type="button" onClick={onRetryLoad}>
              Retry
            </button>
          )}
        </div>
      )}
      <PrivacyPanel
        settings={privacy}
        saving={privacySaving}
        error={privacyError}
        onSave={handleSavePrivacy}
      />
      <ExportPanel
        jobs={exportJobs}
        downloading={downloading}
        error={exportError}
        lastJobId={lastJobId}
        onDownload={handleDownloadExport}
      />
      <DeleteAccountPanel
        status={deletionStatus}
        deletionResumeToken={resumeToken}
        busy={deletionBusy}
        error={deletionError}
        onStartDeletion={handleStartDeletion}
        onResumeDeletion={handleResumeDeletion}
        {...(onClearLocalData ? { onClearLocalData } : {})}
      />
    </section>
  );
}
