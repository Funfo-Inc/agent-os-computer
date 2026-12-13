import type { FileSort } from "../files/browser-types";

export type WorkspaceBrowseInput = {
  agents: string[];
  segments: string[];
  agent?: string;
  path?: string;
  query: string;
  sort: FileSort;
  offset: number;
};

/** One read-only exec for the whole browser, including recent files across
 * agents. Arguments are base64 data, never shell source. No file contents,
 * credentials, private sibling folders, or symlinks enter the result. */
export function workspaceBrowseScript(input: WorkspaceBrowseInput): string {
  const data = Buffer.from(JSON.stringify(input)).toString("base64");
  return `node - '${data}' <<'AGENT_FILES_NODE'\n${BROWSE_SOURCE}\nAGENT_FILES_NODE`;
}

const BROWSE_SOURCE = String.raw`
const fs = require('node:fs/promises');
const path = require('node:path');
const input = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8'));
const root = path.resolve(process.env.MASTRA_ROOT || '/home/mastra', 'agents');
const safeSegment = value => typeof value === 'string' && /^[a-zA-Z0-9._-]+$/.test(value) && value !== '.' && value !== '..';
const agents = [...new Set(input.agents)];
if (!agents.every(safeSegment) || !input.segments.every(safeSegment)) throw new Error('Invalid file scope');
const skip = new Set(['node_modules', '.git', '.DS_Store']);
const deadline = Date.now() + 20000;
const entries = [];
let partial = false;
let remaining = 100000;
const maxPerAgent = Math.max(1000, Math.floor(remaining / Math.max(1, agents.length)));
const query = input.query.toLocaleLowerCase();

// Check every ancestor with lstat. Never traverse a link, including one in an
// otherwise authorized user's directory that points at someone else's files.
async function safeStat(slug, relative) {
  if (!agents.includes(slug) || relative.includes('\\') || relative.includes('\0')) return null;
  const parts = relative.split('/').filter(Boolean);
  if (parts.some(p => p === '.' || p === '..')) return null;
  let current = root;
  for (const part of [slug, ...parts]) {
    current = path.join(current, part);
    try { const s = await fs.lstat(current); if (s.isSymbolicLink()) return null; }
    catch (error) { if (error.code !== 'ENOENT') partial = true; return null; }
  }
  try { return await fs.lstat(current); } catch { partial = true; return null; }
}

function roots() {
  return [
    ...input.segments.map((seg, index) => ({ path: 'users/' + seg + '/workspace', area: 'personal', rootLabel: index === 0 ? 'personal' : 'legacy' })),
    { path: 'reference', area: 'reference', rootLabel: 'reference' },
    { path: 'skills', area: 'skills', rootLabel: 'skills' },
  ];
}
function add(slug, rel, info, area, rootLabel) {
  const name = path.basename(rel);
  if (!info.isFile() && !info.isDirectory()) return;
  if (query && !name.toLocaleLowerCase().includes(query)) return;
  entries.push({ agentSlug: slug, name, path: rel, type: info.isDirectory() ? 'directory' : 'file',
    area, rootLabel, size: info.isFile() ? info.size : null, modifiedAt: info.mtime.toISOString() });
}
async function walk(slug, rel, area, recursive, budget, depth = 0) {
  if (depth > 32 || Date.now() > deadline || remaining <= 0 || budget.left <= 0) { partial = true; return; }
  const dirInfo = await safeStat(slug, rel);
  if (!dirInfo || !dirInfo.isDirectory()) return;
  let dir;
  try { dir = await fs.opendir(path.join(root, slug, rel)); } catch { partial = true; return; }
  for await (const child of dir) {
    if (Date.now() > deadline || remaining-- <= 0 || budget.left-- <= 0) { partial = true; break; }
    if (skip.has(child.name) || child.isSymbolicLink() || (child.isDirectory() && child.name.startsWith('.'))) continue;
    const childPath = rel + '/' + child.name;
    const info = await safeStat(slug, childPath);
    if (!info) continue;
    if (!recursive || info.isFile()) add(slug, childPath, info, area);
    if (recursive && info.isDirectory()) await walk(slug, childPath, area, true, budget, depth + 1);
  }
}
(async () => {
  if (input.agent) {
    if (!agents.includes(input.agent)) throw new Error('Invalid file scope');
    const rel = input.path || '';
    if (rel) {
      const scope = roots().find(r => rel === r.path || rel.startsWith(r.path + '/'));
      if (!scope || rel.split('/').some(p => p === '.' || p === '..') || rel.includes('\\') || rel.includes('\0')) throw new Error('Invalid file scope');
      await walk(input.agent, rel, scope.area, false, { left: remaining });
    } else {
      for (const scope of roots()) {
        const info = await safeStat(input.agent, scope.path);
        if (info && info.isDirectory()) add(input.agent, scope.path, info, scope.area, scope.rootLabel);
      }
    }
  } else {
    for (const slug of agents) {
      const budget = { left: maxPerAgent };
      // Recent output and filename search cover the caller's own files and
      // shared reference material. Skills remain browsable under each agent.
      for (const scope of roots().filter(r => r.area !== 'skills')) await walk(slug, scope.path, scope.area, true, budget);
    }
  }
  entries.sort((a, b) => {
    const folders = Number(b.type === 'directory') - Number(a.type === 'directory');
    if (folders) return folders;
    const order = input.sort === 'name' ? a.name.localeCompare(b.name) : input.sort === 'size'
      ? (b.size || 0) - (a.size || 0) : Date.parse(b.modifiedAt) - Date.parse(a.modifiedAt);
    return order || a.agentSlug.localeCompare(b.agentSlug) || a.path.localeCompare(b.path);
  });
  const offset = Math.max(0, Math.min(100000, input.offset || 0));
  const page = entries.slice(offset, offset + 100);
  console.log('AGENT_FILES_JSON:' + JSON.stringify({ entries: page, total: entries.length,
    nextOffset: offset + page.length < entries.length ? offset + page.length : null,
    partial, checkedAt: new Date().toISOString() }));
})().catch(() => { console.error('Could not list agent files'); process.exitCode = 1; });
`;
