import type { CSSProperties } from "react";

import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import styles from "./talent-avatar.module.css";

/** The same agent mark and corner service badge used in the Talent pool. */
export function TalentAgentAvatar({ slug, logo, px, idPrefix }: {
  slug: string;
  logo?: string | null;
  px: number;
  idPrefix: string;
}) {
  return (
    <span className={styles.mark} style={{ "--badge-size": `${px > 40 ? 24 : 18}px` } as CSSProperties} aria-hidden="true">
      <SpecialistAvatar slug={slug} px={px} tight idPrefix={idPrefix} />
      {/* eslint-disable-next-line @next/next/no-img-element -- the Talent pool's small static service marks */}
      {logo && <img className={styles.badge} src={logo} alt="" width={px > 40 ? 24 : 18} height={px > 40 ? 24 : 18} decoding="async" />}
    </span>
  );
}
