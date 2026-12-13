export type FileAgent = {
  id: string;
  slug: string;
  name: string;
  ownerUserId: string | null;
  canRun: boolean;
};

export type FileArea = "personal" | "reference" | "skills";
export type BrowserEntry = {
  agentSlug: string;
  name: string;
  path: string;
  type: "file" | "directory";
  area: FileArea;
  /** A virtual root label, translated by the browser. */
  rootLabel?: "personal" | "legacy" | "reference" | "skills";
  size: number | null;
  modifiedAt: string | null;
};

export type BrowseLocation = { agent: string; path: string } | null;
export type FileSort = "modified" | "name" | "size";
export type BrowseRequest = {
  location: BrowseLocation;
  query: string;
  sort: FileSort;
  offset: number;
};
export type BrowseResult = {
  entries: BrowserEntry[];
  total: number;
  nextOffset: number | null;
  partial: boolean;
  checkedAt: string;
  folderNames?: Record<string, string>;
};

export type AgentStorageSummary = {
  agents: Array<{ slug: string; bytes: number }>;
  checkedAt: string;
  partial: boolean;
  stale?: boolean;
  asleep?: boolean;
};
