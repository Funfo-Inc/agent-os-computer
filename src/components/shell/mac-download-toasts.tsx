"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";

import { Toaster, ToastDetails } from "@/components/ui/toaster";
import { useT } from "@/lib/i18n";
import { MAC_DOWNLOAD_EVENT, macDownloadsAvailable, readMacDownload, showMacDownload } from "@/lib/mac-app";

/**
 * A toaster of its own: most pages mount none (a toast there would be
 * dropped), and a page that mounts one must not show these twice.
 */
const TOASTER = "mac-downloads";

/**
 * A toast for each file the Mac app's window saves (`MAC_DOWNLOAD_EVENT`):
 * "Downloading…" while it comes, then where it went with "Show in Finder".
 * The window saves a file by itself, so without this nothing on the page said
 * that the Download button had done anything. Mounted once, for every page, in
 * the root layout; outside the Mac app it draws nothing.
 */
export function MacDownloadToasts() {
  const t = useT();
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!macDownloadsAvailable()) return;
    setAvailable(true);
    const heard = (event: Event) => {
      const download = readMacDownload((event as CustomEvent<unknown>).detail);
      if (!download) return;
      const id = `mac-download-${download.id}`;
      if (download.state === "started") {
        toast.loading(t("Downloading {name}…", { name: download.name }), { id, toasterId: TOASTER });
      } else if (download.state === "failed") {
        // The window says why in an alert of its own.
        toast.remove(id, TOASTER);
      } else {
        toast.success(
          <div
            className="agent-os-toast-row"
            // A click here is not a click outside an open dialog: the preview
            // the file was downloaded from stays open.
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div>
              <ToastDetails title={t("Saved to Downloads")}>{download.name}</ToastDetails>
            </div>
            <button
              type="button"
              className="agent-os-toast-action"
              onClick={() => {
                showMacDownload(download.id);
                toast.dismiss(id, TOASTER);
              }}
            >
              {t("Show in Finder")}
            </button>
          </div>,
          { id, toasterId: TOASTER, duration: 8000 },
        );
      }
    };
    window.addEventListener(MAC_DOWNLOAD_EVENT, heard);
    return () => window.removeEventListener(MAC_DOWNLOAD_EVENT, heard);
  }, [t]);

  return available ? <Toaster toasterId={TOASTER} /> : null;
}
