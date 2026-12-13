/** A branching commit graph inside a rounded Git diamond. */
export function GitRepositoryIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="16" height="16" className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="3.1" transform="rotate(45 12 12)" fill="#DF542E" />
      <path d="M9.5 7.7v8.6m0-3.2c3.9 0 5.9-1.8 5.9-3.9" fill="none" stroke="white" strokeWidth="1.9" />
      <g fill="white">
        <circle cx="9.5" cy="7.7" r="1.65" />
        <circle cx="9.5" cy="16.3" r="1.65" />
        <circle cx="15.4" cy="9.2" r="1.65" />
      </g>
    </svg>
  );
}
