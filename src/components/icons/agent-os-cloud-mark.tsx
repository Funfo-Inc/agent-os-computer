import Image from "next/image";

/** Used beside the Agent OS Cloud name or an action that already labels it. */
export function AgentOsCloudMark({ className }: { className: string }) {
  return <Image src="/images/agent-os-cloud.svg" alt="" width={64} height={64} unoptimized className={className} />;
}
