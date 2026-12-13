"use client";

import * as React from "react";
import { LockKeyhole } from "lucide-react";

import { AgentAccess } from "@/components/agents/agent-detail/access";
import type { MentionDirectory } from "@/components/shell/types";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLocale } from "@/lib/i18n";

import type { AgentNeedingGroupSharing } from "./feed-hooks";

const COPY = {
  en: {
    title: "Share the agents before adding this member",
    agentTitle: "This is someone else’s private agent",
    agentBody: "Its owner can add it to this group. You can add it once everyone here has run access to it.",
    body: "These private agents are here without their owner, so everyone in the group needs run access of their own. Review sharing, then try the addition again. The agent’s sharing settings show who can change its access.",
    missing: "Needs run access",
    unnamed: "Group member",
    share: "Review sharing",
    remove: "Remove agent from group",
    retry: "Try adding again",
    cancel: "Cancel addition",
    settings: "Agent sharing",
    settingsBody:
      "Give the listed members run access here. Return to the group and retry when you’re done.",
    removed: "The agent was removed. Retry to add the member.",
    failed: "Could not remove the agent. Please try again.",
    public: "Public groups use agents shared with everyone.",
    private: "Your own private agents can join as they are.",
    privateBody:
      "Everyone in this group can then ask them here, and only here. Someone else’s private agent joins when its owner adds it, or when everyone here already has run access.",
    publicBody:
      "In the agent’s Run access settings, choose Everyone in the agent computer.",
    empty: "No more agents are available to add.",
    fixed:
      "This personal welcome group stays you and your two managers. Create another group to collaborate with more people or agents.",
  },
  ja: {
    title: "メンバーを追加する前にエージェントを共有",
    agentTitle: "ほかの人の非公開エージェントです",
    agentBody: "オーナー本人ならこのグループに追加できます。グループの全員に実行権限があれば、あなたも追加できます。",
    body: "これらの非公開エージェントはオーナーがグループにいないため、グループの全員に実行権限が必要です。共有設定を確認した後、追加を再試行してください。権限を変更できる人は、エージェントの共有設定に表示されます。",
    missing: "実行権限が必要",
    unnamed: "グループメンバー",
    share: "共有設定を確認",
    remove: "グループからエージェントを削除",
    retry: "追加を再試行",
    cancel: "追加をキャンセル",
    settings: "エージェントの共有",
    settingsBody:
      "表示されたメンバーに実行権限を付与してください。設定後、グループに戻って追加を再試行できます。",
    removed:
      "エージェントを削除しました。再試行してメンバーを追加してください。",
    failed: "エージェントを削除できませんでした。再試行してください。",
    public: "公開グループには全員と共有されたエージェントを追加できます。",
    private: "自分の非公開エージェントはそのまま追加できます。",
    privateBody:
      "追加すると、このグループの全員がこのグループ内でだけ依頼できます。ほかの人の非公開エージェントは、オーナー本人が追加するか、全員に実行権限がある場合に追加できます。",
    publicBody:
      "エージェントの実行権限で「エージェントコンピューター内の全員」を選んでください。",
    empty: "追加できるエージェントはありません。",
    fixed:
      "この個人用グループは、あなたと2人のマネージャーのためのものです。他のメンバーやエージェントと協力するには、新しいグループを作成してください。",
  },
  "zh-CN": {
    title: "添加成员前，请先共享智能体",
    agentTitle: "这是其他人的私有智能体",
    agentBody: "它的所有者可以将它添加到这个群组。群组中的每位成员都有运行权限后，你也可以添加。",
    body: "这些私有智能体的所有者不在群组中，因此群组中的每位成员都需要自己的运行权限。检查共享设置后，再次尝试添加。智能体的共享设置会显示谁可以更改权限。",
    missing: "需要运行权限",
    unnamed: "群组成员",
    share: "查看共享设置",
    remove: "从群组移除智能体",
    retry: "重新尝试添加",
    cancel: "取消添加",
    settings: "智能体共享",
    settingsBody:
      "在这里授予列出的成员运行权限。完成后返回群组，重新尝试添加。",
    removed: "智能体已移除。请重试以添加成员。",
    failed: "无法移除智能体，请重试。",
    public: "公开群组使用向所有人共享的智能体。",
    private: "你自己的私有智能体可以直接添加。",
    privateBody: "添加后，群组中的每个人都可以在这个群组内向它提问，仅限这个群组。其他人的私有智能体需要由所有者添加，或者每位成员都已有运行权限。",
    publicBody: "在智能体的运行权限中，选择智能体电脑中的所有人。",
    empty: "没有更多可添加的智能体。",
    fixed:
      "这个个人欢迎群组只有你和两位经理。要与更多成员或智能体协作，请创建另一个群组。",
  },
};

export function useGroupSharingCopy() {
  const { locale } = useLocale();
  return COPY[locale];
}

/** A rejected roster mutation stays unapplied until the user resolves access and retries. */
export function GroupAgentSharingNotice({
  agents,
  people,
  busy,
  onRetry,
  onCancel,
  onRemove,
}: {
  agents: AgentNeedingGroupSharing[];
  people: MentionDirectory["people"];
  busy: boolean;
  onRetry: () => void;
  onCancel: () => void;
  onRemove?: (agent: AgentNeedingGroupSharing) => Promise<void>;
}) {
  const c = useGroupSharingCopy();
  const [selected, setSelected] =
    React.useState<AgentNeedingGroupSharing | null>(null);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [error, setError] = React.useState(false);
  const [removed, setRemoved] = React.useState(new Set<string>());
  const labels = (agent: AgentNeedingGroupSharing) =>
    agent.missingUserIds
      .map((id) => {
        const person = people.find((person) => person.userId === id);
        return person?.name || person?.email || c.unnamed;
      })
      .join(", ");

  async function remove(agent: AgentNeedingGroupSharing) {
    if (!onRemove) return;
    setRemoving(agent.id);
    setError(false);
    try {
      await onRemove(agent);
      setRemoved((previous) => new Set(previous).add(agent.id));
    } catch {
      setError(true);
    } finally {
      setRemoving(null);
    }
  }

  return (
    <div className="space-y-3 rounded-lg border bg-muted/30 p-3" role="status">
      <div className="flex items-start gap-2">
        <LockKeyhole
          aria-hidden
          className="mt-0.5 size-4 shrink-0 text-muted-foreground"
        />
        <div>
          <p className="text-xs font-medium">
            {onRemove ? c.title : c.agentTitle}
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {onRemove ? c.body : c.agentBody}
          </p>
        </div>
      </div>
      <ul className="space-y-3">
        {agents.map((agent) => (
          <li key={agent.id} className="space-y-1.5 text-xs">
            <p className="font-medium">{agent.name}</p>
            {removed.has(agent.id) ? (
              <p className="text-muted-foreground">{c.removed}</p>
            ) : (
              <>
                <p className="text-muted-foreground">
                  {c.missing}: {labels(agent)}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy || !!removing}
                    onClick={() => setSelected(agent)}
                  >
                    {c.share}
                  </Button>
                  {onRemove && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={busy || !!removing}
                      onClick={() => void remove(agent)}
                    >
                      {c.remove}
                    </Button>
                  )}
                </div>
              </>
            )}
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {c.failed}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={busy || !!removing}
          onClick={onRetry}
        >
          {c.retry}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={busy || !!removing}
          onClick={onCancel}
        >
          {c.cancel}
        </Button>
      </div>
      <Dialog
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {selected?.name} · {c.settings}
            </DialogTitle>
            <DialogDescription>
              {c.settingsBody}
              {selected && (
                <span className="mt-2 block">
                  {c.missing}: {labels(selected)}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="px-6 pb-6">
            {selected && (
              <AgentAccess key={selected.id} agent={{ id: selected.id }} />
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
