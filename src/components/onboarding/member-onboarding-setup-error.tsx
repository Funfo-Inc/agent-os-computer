"use client";

import { ArrowRight, RotateCcw } from "lucide-react";

import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";

const COPY = {
  en: {
    failed:
      "Your personal welcome tour could not be prepared yet. Please try again.",
    managers:
      "Your Agent Manager and Project Manager need to belong to you and be private, with no other people or copying allowed. Review their Access settings, then retry. Keep shared work in a separate agent.",
    review: "Review my agents",
    retry: "Try again",
  },
  ja: {
    failed: "個人用ガイドの準備を完了できませんでした。再試行してください。",
    managers:
      "エージェントマネージャーとプロジェクトマネージャーは、あなたが所有し、他の人への共有やコピーを許可しない非公開設定にする必要があります。「アクセス」設定を確認してから再試行してください。共同作業には別のエージェントをお使いください。",
    review: "自分のエージェントを確認",
    retry: "再試行",
  },
  "zh-CN": {
    failed: "个人欢迎导览暂时无法准备完成，请重试。",
    managers:
      "智能体经理和项目经理需要由你拥有，并设为私有，不向其他人共享或允许复制。请检查其访问权限后重试。需要共享工作时，请使用另一个智能体。",
    review: "查看我的智能体",
    retry: "重试",
  },
};

export function MemberOnboardingSetupError({
  code,
  busy,
  onRetry,
}: {
  code: string | null;
  busy: boolean;
  onRetry: () => void;
}) {
  const { locale } = useLocale();
  const c = COPY[locale];
  const slug = useWorkspaceSlug();
  const managersRequired = code === "personal_managers_required";
  return (
    <div className="space-y-3">
      <p
        role="status"
        className="text-sm leading-relaxed text-muted-foreground"
      >
        {managersRequired ? c.managers : c.failed}
      </p>
      <div className="flex flex-wrap gap-2">
        {managersRequired && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => updateShellUrl(buildModuleUrl(slug, "chat", "team"))}
          >
            {c.review}
            <ArrowRight className="size-3.5" />
          </Button>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={onRetry}>
          <RotateCcw className="size-3.5" />
          {c.retry}
        </Button>
      </div>
    </div>
  );
}
