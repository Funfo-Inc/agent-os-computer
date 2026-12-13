import type * as React from "react";

/** The agent computer: a rounded monitor with the Agent OS pair of eyes. */
export function AgentComputerIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="24"
      height="24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <rect x="3" y="3" width="18" height="15" rx="2.5" />
      <path d="M9 9v3m6-3v3M12 18v3m-4 0h8" />
    </svg>
  );
}
