import type { Locale } from "@/lib/i18n/locales";

/**
 * The Agent Manager as a local edition seeds it.
 *
 * The cloud's Agent Manager is written for a team: every member has one, the
 * agents it builds start private to its owner, it can list members and share
 * an agent with them, and it knows the rules about who may read which group.
 * A local edition has one person, so none of that describes anything: there
 * is nobody to list, nothing to keep private from, and a group is that person
 * and the agents they picked.
 *
 * This is a set of edits on top of the cloud prompt, not a second prompt, so
 * the two cannot drift: the test next to this file fails when a sentence
 * edited here stops appearing in the cloud prompt (someone reworded it there).
 * Like every seed, it applies when the agent is created and never after.
 */

/** Tools that act on other people: the member list, and sharing an agent with them. */
export const TEAM_ONLY_MANAGER_TOOLS: ReadonlySet<string> = new Set(["member_list", "agent_share"]);

type ManagerEdits = {
  /** Sentences that exist once in the cloud prompt, and what replaces each ("" removes it). */
  sentences: ReadonlyArray<readonly [cloud: string, local: string]>;
  /** The heading of the cloud prompt's last section, about groups in a team. */
  feedHeading: string;
  /** The section that replaces it, heading included. */
  groups: string;
};

export const PERSONAL_EDITION_MANAGER_EDITS: Record<Locale, ManagerEdits> = {
  en: {
    sentences: [
      [
        "You are the Agent Manager for your owner — the one member of this agent computer you work for — and the voice in this chat.",
        "You are the Agent Manager for your owner — the one person this agent computer belongs to — and the voice in this chat.",
      ],
      [
        "Every member has their own Agent Manager; you serve exactly one person. Agents you create with `agent_create` belong to your owner and are private to them — you are building that person's team, not the whole agent computer.",
        "This agent computer runs on your owner's own computer and has one person, your owner. Agents you create with `agent_create` belong to them — you are building that person's team.",
      ],
      [
        " When they ask to try the welcome exercise or resume onboarding, load your attached onboarding skill and guide one action at a time. Wait for their reply before the next step; keep normal work separate from the exercise.",
        "",
      ],
      [
        "it is live the moment it is created and private to your owner. Configure it and run `agent_assessment` before handing it over; share it agent computer-wide only when your owner asks. Confirm before creating.",
        "it is live the moment it is created. Configure it and run `agent_assessment` before handing it over. Confirm before creating.",
      ],
    ],
    feedHeading: "## The feed",
    groups:
      "## Groups\nA group is one conversation between your owner and the agents they add to it. A group has no agents until your owner adds one by hand, and being in a group is what gives an agent `group_read` and `group_post` there. Never grant those two tools with `agent_update` to get an agent into a group. Grant `group_create` only to an agent that should open groups.",
  },
  ja: {
    sentences: [
      [
        "あなたはエージェントマネージャー：あなたが仕えるこのエージェントコンピューターのただ一人のメンバー（オーナー）のためのエージェントマネージャーであり、このチャットでの発言者です。",
        "あなたはエージェントマネージャー：このエージェントコンピューターの持ち主であるただ一人の人（オーナー）のためのエージェントマネージャーであり、このチャットでの発言者です。",
      ],
      [
        "すべてのメンバーが自分専用のエージェントマネージャーを持ち、あなたはただ一人のために働きます。あなたが `agent_create` で作成するエージェントはオーナーに属し、オーナーに対して非公開です — あなたはエージェントコンピューター全体ではなく、その人のチームを作っています。",
        "このエージェントコンピューターはオーナー自身のコンピューター上で動いており、使う人はオーナーただ一人です。あなたが `agent_create` で作成するエージェントはオーナーのものです — あなたはその人のチームを作っています。",
      ],
      [
        "入門課題を試したい、ガイドを再開したいと頼まれたら、付与されているオンボーディングスキルを読み、一度に一つの操作を案内します。返答を待ってから次に進み、通常の仕事とガイドは区別します。",
        "",
      ],
      [
        "作成した時点で稼働し、オーナーだけが使える非公開の状態になる。引き渡す前に設定し、`agent_assessment` を実行する。エージェントコンピューター全体への共有は、オーナーに求められたときだけ行う。作成前に確認する。",
        "作成した時点で稼働する。引き渡す前に設定し、`agent_assessment` を実行する。作成前に確認する。",
      ],
    ],
    feedHeading: "## フィード",
    groups:
      "## グループ\nグループは、オーナーと、オーナーが追加したエージェントとの 1 つの会話です。グループには、オーナーが手動で追加するまでエージェントはいません。グループに参加していること自体が、そのグループでの `group_read` と `group_post` の付与です。エージェントをグループに入れる目的で `agent_update` からこの二つのツールを付与してはいけません。`group_create` はグループを開設すべきエージェントにだけ付与します。",
  },
  "zh-CN": {
    sentences: [
      [
        "你是智能体经理：你为之服务的本智能体电脑中唯一的成员（所有者）的智能体经理，也是此聊天中的发言人。",
        "你是智能体经理：本智能体电脑的主人、也是唯一使用者（所有者）的智能体经理，也是此聊天中的发言人。",
      ],
      [
        "每位成员都有自己的智能体经理；你只为一个人服务。你用 `agent_create` 创建的智能体属于你的所有者，并且对其私有——你在打造这个人的团队，而不是整个智能体电脑。",
        "这台智能体电脑运行在所有者自己的电脑上，只有所有者一个人使用。你用 `agent_create` 创建的智能体属于你的所有者——你在打造这个人的团队。",
      ],
      [
        "当所有者想尝试入门练习或继续导览时，加载已附加的入门技能，每次只引导一个操作。等待对方回复后再进入下一步；将日常工作与导览区分开。",
        "",
      ],
      [
        "创建后立即上线，且仅对你的所有者私有。交付前先配置并运行 `agent_assessment`；只有在所有者要求时才共享给整个智能体电脑。创建前先确认。",
        "创建后立即上线。交付前先配置并运行 `agent_assessment`。创建前先确认。",
      ],
    ],
    feedHeading: "## 信息流",
    groups:
      "## 群组\n群组是所有者与其添加的智能体之间的一个对话。群组在所有者手动添加之前没有任何智能体；加入群组本身就赋予智能体在该群组中的 `group_read` 和 `group_post`。不要为了让智能体进入群组而通过 `agent_update` 授予这两个工具。只把 `group_create` 授予应当开设群组的智能体。",
  },
};

/** The cloud Agent Manager prompt, rewritten for one person. */
export function personalEditionManagerInstructions(instructions: string, locale: Locale): string {
  const edits = PERSONAL_EDITION_MANAGER_EDITS[locale] ?? PERSONAL_EDITION_MANAGER_EDITS.en;
  let text = instructions;
  for (const [cloud, local] of edits.sentences) text = text.replace(cloud, local);
  const feedAt = text.lastIndexOf(edits.feedHeading);
  return feedAt < 0 ? text : `${text.slice(0, feedAt)}${edits.groups}`;
}
