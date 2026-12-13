// The newest release notes, for a release's list (local/mac/release.sh).
//
// A Mac that is offered an update does not have that release's code yet, so
// it cannot read these from its own copy: the list carries their titles, and
// the web app shows the ones it does not know as "What's new".
//
//   node --import tsx local/mac/release-notes.mts <agent computer version>
import { agentOsReleaseHistory } from "../../src/lib/release-notes";

const version = process.argv[2];
if (!version) {
  console.error("usage: release-notes.mts <agent computer version>");
  process.exit(2);
}
const notes = agentOsReleaseHistory(`agent-os-runtime:${version}-local`)
  .slice(0, 20)
  .map((entry) => ({
    id: entry.id,
    date: entry.date,
    title: { en: entry.copy.en.title, ja: entry.copy.ja.title, "zh-CN": entry.copy["zh-CN"].title },
  }));
process.stdout.write(`${JSON.stringify(notes)}\n`);
