import { isArtifactAnchorKind, validArtifactAnchorRef, artifactShellPath } from "./artifact-anchors";

export type ProjectChat = {
  project_id: string;
  project_name: string;
  anchor_kind: string;
  anchor_ref: string;
  title: string;
  last_message_at: string;
  preview: string;
};

export function validProjectChatAnchor(kind: string, ref: string): boolean {
  return kind === "topic"
    ? /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref)
    : isArtifactAnchorKind(kind) && validArtifactAnchorRef(kind, ref);
}

export function projectChatKey(chat: Pick<ProjectChat, "project_id" | "anchor_kind" | "anchor_ref">): string {
  return JSON.stringify([chat.project_id, chat.anchor_kind, chat.anchor_ref]);
}

export function projectChatUrl(workspaceSlug: string | null, projectId?: string, kind?: string, ref?: string): string {
  const params = new URLSearchParams();
  if (projectId) params.set("project", projectId);
  if (kind && ref) { params.set("kind", kind); params.set("ref", ref); }
  return `${workspaceSlug ? `/${workspaceSlug}` : ""}/hq/project-chats${params.size ? `?${params}` : ""}`;
}

export function projectChatSourceUrl(workspaceSlug: string | null, projectId: string, kind: string, ref: string): string {
  const path = isArtifactAnchorKind(kind) ? artifactShellPath(kind, ref) : "overview";
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${workspaceSlug ? `/${workspaceSlug}` : ""}/projects/${encodeURIComponent(projectId)}/${encoded}?discussion=1`;
}
