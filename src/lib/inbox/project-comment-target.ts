import { artifactShellPath, isArtifactAnchorKind } from "@/lib/projects/artifact-anchors";

/**
 * Where a `project_comment_created` notification lands. Pure so the inbox
 * route and its test agree on one rule.
 *
 * Discussion lives on the artifacts (docs/plans/artifact-discussion.md): each
 * page / table / app carries its own channel, and the project's ambient
 * conversation — stored as the project's default topic row — is the project
 * channel hosted on the Overview. The topics view is gone, so a comment that
 * isn't on an artifact is by definition in the project channel: it opens the
 * Overview with `?discussion=1`, exactly as an artifact comment opens its
 * artifact with the panel showing.
 */
export type ProjectCommentTarget = {
  anchorKind: string | null;
  anchorRef: string | null;
};

export function projectCommentHref(
  tenantSlug: string,
  projectId: string,
  target: ProjectCommentTarget,
): string {
  const project = `/${tenantSlug}/projects/${encodeURIComponent(projectId)}`;
  if (isArtifactAnchorKind(target.anchorKind) && target.anchorRef) {
    const path = artifactShellPath(target.anchorKind, target.anchorRef)
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
    return `${project}/${path}?discussion=1`;
  }
  // `?discussion=1` is what `useDiscussionUrlParam` reads on arrival.
  return `${project}/overview?discussion=1`;
}
