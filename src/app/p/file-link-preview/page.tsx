import { notFound } from "next/navigation";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { FileLinkExpired, FileLinkView, MemberFileLinkNoAccess } from "@/components/workspace-preview/public-file-view";
import { googleMapsConfig } from "@/lib/maps/google-maps-config";

export const metadata = {
  title: "Member page link design · Agent OS",
  robots: { index: false, follow: false },
};

/** A long answer as an agent would write it for a chat channel (docs/channels/file-links.md). */
const SAMPLE_PAGE = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:15px/1.7 system-ui,sans-serif;max-width:760px;margin:0 auto;padding:32px 20px;color:#1f2328}h1{font-size:24px;margin:0 0 4px}p.sub{color:#59636e;margin:0 0 24px}
table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border-bottom:1px solid #d1d9e0;padding:8px 10px;text-align:left}th{background:#f6f8fa}td.n{text-align:right;font-variant-numeric:tabular-nums}
@media (prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}th{background:#161b22}th,td{border-color:#30363d}p.sub{color:#9198a1}}</style></head>
<body><h1>10月の店舗別売上レポート</h1><p class="sub">2026年10月1日〜31日 · サンプルデータ</p>
<h2>まとめ</h2><p>全店合計は前月比 +6.2%。渋谷店が伸びを牽引し、梅田店はランチ帯の客数減で -3.1% でした。</p>
<table><thead><tr><th>店舗</th><th>売上</th><th>前月比</th></tr></thead><tbody>
<tr><td>渋谷店</td><td class="n">¥12,480,000</td><td class="n">+11.4%</td></tr>
<tr><td>新宿店</td><td class="n">¥9,870,000</td><td class="n">+4.0%</td></tr>
<tr><td>梅田店</td><td class="n">¥7,210,000</td><td class="n">-3.1%</td></tr></tbody></table>
<h2>次の一手</h2><ol><li>梅田店のランチセットを11月第2週に見直す</li><li>渋谷店の夜帯の人員を1名増やす</li></ol></body></html>`;

/**
 * Dev-only. `?view=no-access`: a signed-in non-member on a members-only link.
 * `?view=public`: a member on a page the agent made public. `?view=outsider`:
 * anyone else on a public page (no sharing control, no agent computer name).
 * `?view=file`: a member on a downloadable file's link (expiry, sharing
 * control). `?view=file-outsider`: anyone else once it is public.
 * `?view=expired`: a file link past its 30 days.
 */
export default async function FileLinkPreviewPage({ searchParams }: { searchParams: Promise<{ view?: string; maps?: string }> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { view, maps } = await searchParams;
  if (view === "no-access") return <MemberFileLinkNoAccess />;
  if (view === "expired") return <FileLinkExpired />;
  if (view === "file" || view === "file-outsider") {
    const csv = "店舗,売上,前月比\n渋谷店,12480000,11.4%\n新宿店,9870000,4.0%\n梅田店,7210000,-3.1%\n";
    const outsider = view === "file-outsider";
    return (
      <FileLinkView
        key={view}
        visibility={outsider ? "public" : "members"}
        member={!outsider}
        madePublicByAgent={false}
        linkId={"x".repeat(32)}
        name="october-sales.csv"
        title={null}
        size={Buffer.byteLength(csv)}
        contentType="text/csv"
        createdAt="2026-11-04T01:00:00.000Z"
        expiresAt="2026-12-04T01:00:00.000Z"
        agentName="売上アナリスト"
        computerName={outsider ? null : "Acme"}
        contentUrl={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}
      />
    );
  }
  const sample = view === "maps" ? await readFile(path.join(process.cwd(), "apps/mastra-runtime/default-skills/html-design/assets/editorial-places.html"), "utf8") : SAMPLE_PAGE;
  const isPublic = view === "public" || view === "outsider";
  return (
    <FileLinkView
      key={view ?? "members"}
      visibility={isPublic ? "public" : "members"}
      member={view !== "outsider"}
      madePublicByAgent={view === "public"}
      linkId={"x".repeat(32)}
      name={view === "maps" ? "kyoto-places.html" : "october-sales.html"}
      title={view === "maps" ? "京都、お茶と喫茶の三つの寄り道" : "10月の店舗別売上レポート"}
      size={Buffer.byteLength(sample)}
      contentType="text/html; charset=utf-8"
      createdAt="2026-11-02T01:00:00.000Z"
      agentName="売上アナリスト"
      computerName={view === "outsider" ? null : "Acme"}
      contentUrl={`data:text/html;charset=utf-8,${encodeURIComponent(sample)}`}
      mapsConfig={maps === "off" ? null : googleMapsConfig()}
    />
  );
}
