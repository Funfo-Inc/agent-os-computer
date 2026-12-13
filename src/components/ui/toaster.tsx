"use client";

import { Check, Info, LoaderCircle, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import toast, { Toaster as HotToaster, resolveValue, type Toast, type ToasterProps } from "react-hot-toast";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const icons = { success: Check, error: TriangleAlert, loading: LoaderCircle, blank: Info, custom: null };

/** For notices where the caller has both a summary and an explanation. */
export function ToastDetails({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <strong className="agent-os-toast-title">{title}</strong>
      <span className="agent-os-toast-detail">{children}</span>
    </>
  );
}

function ToastIcon({ notice }: { notice: Toast }) {
  if (notice.icon !== undefined) return notice.icon;
  const Icon = icons[notice.type];
  if (!Icon) return null;
  return (
    <Icon
      size={16}
      strokeWidth={notice.type === "success" ? 2.6 : 2}
      className={notice.type === "loading" ? "motion-safe:animate-spin" : undefined}
    />
  );
}

export function Toaster({ position = "top-right", toasterId = "default", children, ...props }: ToasterProps) {
  const t = useT();
  return (
    <HotToaster {...props} toasterId={toasterId} position={position}>
      {children ?? ((notice) => (
        <div
          className={cn("agent-os-toast", notice.className)}
          data-kind={notice.type}
          data-edge={(notice.position ?? position).startsWith("top") ? "top" : "bottom"}
          data-visible={notice.visible}
          inert={!notice.visible}
          style={notice.style}
        >
          {notice.icon !== null && (
            <span className="agent-os-toast-mark" aria-hidden={notice.icon === undefined}>
              <ToastIcon notice={notice} />
            </span>
          )}
          <div {...notice.ariaProps} className="agent-os-toast-message">
            {resolveValue(notice.message, notice)}
          </div>
          {notice.type === "error" && (
            <button
              type="button"
              className="agent-os-toast-dismiss"
              aria-label={t("Dismiss notification")}
              onClick={() => toast.dismiss(notice.id, toasterId)}
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      ))}
    </HotToaster>
  );
}
