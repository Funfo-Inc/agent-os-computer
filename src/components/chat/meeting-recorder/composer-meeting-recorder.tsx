"use client";

import { Upload } from "lucide-react";
import * as React from "react";

import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { RecordingMeta } from "@/lib/meeting-recorder/store";

import { useMeetingRecorder, type CollectedRecording } from "./meeting-recorder-provider";

/** How the composer reports the end of a recording's upload. */
export type RecordingUpload = { onUploaded: () => void; onAbandoned: () => void };
import { MeetingRecorderBar, MeetingRecorderDialog, MeetingRecoveryBanner } from "./meeting-recorder-ui";
import { MeetingRecorderSetup } from "./meeting-recorder-setup";

/**
 * The meeting recorder inside one agent's composer: the bar while this agent's
 * recording runs, the banner for a recording this browser kept for it, and the
 * welcome-screen setup or the dialog the toolbar opens. Renders nothing outside
 * the app shell (an embed has no recorder) or for other agents' recordings.
 */
export function ComposerMeetingRecorder({
  agentSlug,
  dialogOpen,
  onDialogOpenChange,
  onRecorded,
  welcome = false,
  onUpload,
}: {
  agentSlug: string | null;
  dialogOpen: boolean;
  onDialogOpenChange: (open: boolean) => void;
  /**
   * The finished recording's files, to attach to this composer's draft. The
   * browser keeps the recording until `upload` hears the files are uploaded;
   * if the composer lets them go first, the recording is offered again.
   */
  onRecorded: (files: File[], upload: RecordingUpload) => void;
  welcome?: boolean;
  onUpload?: () => void;
}) {
  const t = useT();
  const recorder = useMeetingRecorder();
  const workspaceSlug = useWorkspaceSlug();
  const [error, setError] = React.useState<string | null>(null);
  const settle = async (collect: () => Promise<CollectedRecording>) => {
    if (!recorder) return;
    setError(null);
    try {
      const { id, files } = await collect();
      onRecorded(files, {
        onUploaded: () => void recorder.recordingUploaded(id),
        onAbandoned: () => recorder.recordingNotAttached(id),
      });
    } catch (cause) {
      console.warn("[meeting-recorder] collect_failed", cause);
      setError("The recording couldn't be read back from this browser.");
    }
  };

  const attachRequested = React.useEffectEvent(() => {
    if (!recorder || !agentSlug || !workspaceSlug) return;
    const requested = recorder.pendingFor(workspaceSlug, agentSlug).find((meta) => recorder.takeAttachmentRequest(meta.id));
    if (requested) void settle(() => recorder.collectPending(requested));
  });
  React.useEffect(() => { attachRequested(); }, [recorder, workspaceSlug, agentSlug]);
  if (!recorder || !agentSlug || !workspaceSlug) return null;

  const mine =
    recorder.snapshot?.agentSlug === agentSlug && recorder.snapshot.workspaceSlug === workspaceSlug
      ? recorder.snapshot
      : null;
  const pending = mine ? [] : recorder.pendingFor(workspaceSlug, agentSlug);

  return (
    <>
      {mine ? <MeetingRecorderBar snapshot={mine} onStop={() => void settle(recorder.stopAndCollect)} /> : null}
      {welcome && !mine ? <SetupWithKeyStatus key={`${workspaceSlug}:${agentSlug}`} agentSlug={agentSlug} workspaceSlug={workspaceSlug} /> : null}
      {welcome ? (
        <div className="mt-4 text-center">
          <button type="button" onClick={onUpload} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-3 text-xs text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <Upload className="size-4" aria-hidden="true" />
            {t("Upload an audio or video file")}
          </button>
        </div>
      ) : null}
      {pending[0] ? (
        <MeetingRecoveryBanner
          meta={pending[0]}
          onAttach={(meta: RecordingMeta) => void settle(() => recorder.collectPending(meta))}
        />
      ) : null}
      {error ? <RecorderError message={error} /> : null}
      {dialogOpen ? (
        <DialogWithKeyStatus
          key={`${workspaceSlug}:${agentSlug}`}
          agentSlug={agentSlug}
          workspaceSlug={workspaceSlug}
          onOpenChange={onDialogOpenChange}
        />
      ) : null}
    </>
  );
}

/** Only meeting-capable welcome screens read the key status eagerly. */
function SetupWithKeyStatus({ agentSlug, workspaceSlug }: { agentSlug: string; workspaceSlug: string }) {
  const { keys, ready } = useRuntimeSecretStatus();
  return <MeetingRecorderSetup agentSlug={agentSlug} workspaceSlug={workspaceSlug} keyMissing={ready && keys !== null && !keys.has("ELEVENLABS_API_KEY")} />;
}

function RecorderError({ message }: { message: string }) {
  const t = useT();
  return <p role="alert" className="px-3 pb-1 text-xs text-destructive">{t(message)}</p>;
}

/** Mounted only while the dialog is open, so composers don't all read the Keychain status. */
function DialogWithKeyStatus({
  agentSlug,
  workspaceSlug,
  onOpenChange,
}: {
  agentSlug: string;
  workspaceSlug: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { keys, ready } = useRuntimeSecretStatus();
  return (
    <MeetingRecorderDialog
      open
      onOpenChange={onOpenChange}
      agentSlug={agentSlug}
      workspaceSlug={workspaceSlug}
      keyMissing={ready && keys !== null && !keys.has("ELEVENLABS_API_KEY")}
    />
  );
}
