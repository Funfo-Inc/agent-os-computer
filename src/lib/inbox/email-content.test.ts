import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  emailPreheader,
  inboxEmailActorUserId,
  inboxEmailContent,
  inboxEmailNameRefs,
  renderInboxNotificationEmail,
  workspaceNotificationsUrl,
} from "./email-content";

describe("inboxEmailContent", () => {
  it("names the agent for a Drive file", () => {
    const copy = inboxEmailContent(
      "drive_object_created",
      { filename: "report.pdf", agentName: "Reconciler" },
      null,
      "en",
    );
    assert.equal(copy.subject, "Reconciler added a file to your Drive");
    assert.equal(copy.detail, "report.pdf");
  });

  it("names the sharer for a shared folder, falling back when unknown", () => {
    assert.equal(
      inboxEmailContent("drive_folder_shared", { folderName: "Q3" }, "Wei", "en").subject,
      "Wei shared a folder with you",
    );
    assert.equal(
      inboxEmailContent("drive_folder_shared", { folderName: "Q3" }, null, "en").subject,
      "A teammate shared a folder with you",
    );
  });

  it("says why a discussion message reached you: answer, mention, thread reply or comment", () => {
    const base = { ticketTitle: "Fix billing", preview: "please look", authorUserId: "u1" };
    const subject = (extra: Record<string, unknown>) =>
      inboxEmailContent("task_comment_created", { ...base, ...extra } as never, "Wei", "en").subject;
    assert.equal(
      subject({ mentioned: true, answered: true }),
      'Wei replied to you in the task "Fix billing"',
    );
    assert.equal(subject({ mentioned: true }), 'Wei mentioned you in the task "Fix billing"');
    assert.equal(subject({ parentId: "c1" }), 'Wei replied in the task "Fix billing"');
    assert.equal(subject({}), 'Wei commented in the task "Fix billing"');
  });

  it("names an agent author, falling back to the generic agent", () => {
    const payload = { projectName: "Launch", agentId: "a1", preview: "done" };
    assert.equal(
      inboxEmailContent("project_comment_created", payload, null, "en", {
        agents: new Map([["a1", "Project Manager"]]),
      }).subject,
      "Project Manager commented in Launch",
    );
    assert.equal(
      inboxEmailContent("project_comment_created", payload, null, "en").subject,
      "An agent commented in Launch",
    );
  });

  it("names a group by its name, never its ASCII-only slug", () => {
    const payload = {
      channelSlug: "2",
      channelName: "群组2 仅成员",
      agentId: "a1",
      mentioned: true,
      answered: true,
      preview: "目前还没有连接 GitHub。",
    };
    const names = { agents: new Map([["a1", "Claude Code Cody"]]) };
    assert.equal(
      inboxEmailContent("feed_message_created", payload, null, "en", names).subject,
      "Claude Code Cody replied to you in #群组2 仅成员",
    );
    assert.equal(
      inboxEmailContent("feed_message_created", payload, null, "ja", names).subject,
      "Claude Code Codyが #群组2 仅成员 であなたに返信しました",
    );
    assert.equal(
      inboxEmailContent("feed_message_created", payload, null, "zh-CN", names).subject,
      "Claude Code Cody 在 #群组2 仅成员 中回复了你",
    );
    // Rows written before the name was stored still say something.
    assert.equal(
      inboxEmailContent("feed_message_created", { channelSlug: "launch" }, null, "en").subject,
      "A teammate commented in #launch",
    );
  });

  it("keeps the message's line breaks and turns list markers into bullets", () => {
    const copy = inboxEmailContent(
      "project_comment_created",
      {
        projectName: "Lark Daily Digesting",
        preview:
          "There are 3 agents in the project now:\n- **Project Manager** — project coordination\n- Image Iris — images\n\nIncluding you, that's 4.",
      },
      null,
      "en",
    );
    assert.equal(
      copy.detail,
      "There are 3 agents in the project now:\n• Project Manager — project coordination\n• Image Iris — images\n\nIncluding you, that's 4.",
    );
  });

  it("quotes the message a reply answers, labelled by who wrote it", () => {
    const payload = (replyTo: Record<string, unknown>) =>
      ({ channelName: "launch", agentId: "a1", preview: "Sure.", replyTo }) as never;
    const names = {
      users: new Map([["u2", "Aki"]]),
      agents: new Map([["a2", "Leader"]]),
      recipientUserId: "u1",
    };
    const context = (replyTo: Record<string, unknown>, locale: "en" | "ja" = "en") =>
      inboxEmailContent("feed_message_created", payload(replyTo), null, locale, names).context;

    assert.deepEqual(context({ messageId: "m", authorUserId: "u1", preview: "Can you help?" }), {
      label: "You wrote:",
      text: "Can you help?",
    });
    assert.equal(context({ messageId: "m", authorUserId: "u2", preview: "x" })?.label, "Aki wrote:");
    assert.equal(context({ messageId: "m", agentId: "a2", preview: "x" })?.label, "Leader wrote:");
    assert.equal(context({ messageId: "m", authorUserId: "u9", preview: "x" })?.label, "In reply to:");
    assert.equal(
      context({ messageId: "m", authorUserId: "u2", preview: "x" }, "ja")?.label,
      "Aki さんのメッセージ:",
    );
    // A long question is cut short so the reply still leads.
    assert.equal(
      context({ messageId: "m", authorUserId: "u1", preview: "1\n2\n3\n4\n5\n6" })?.text,
      "1\n2\n3\n4 …",
    );
    assert.equal(context({ messageId: "m", authorUserId: "u1", preview: "" }), null);
    assert.equal(
      inboxEmailContent("feed_message_created", { channelName: "launch" }, null, "en").context,
      null,
    );
  });

  it("names a task the same way whether or not it once sat in a Project", () => {
    const cases = [
      {
        locale: "en",
        mentioned: "Wei gave you a task",
        completed: "Wei finished a task you asked for",
        commented: "A teammate commented in a task",
        finished: 'Sam finished the task "Daily review"',
        failed: 'Sam could not finish the task "Daily review"',
        cancelled: 'A run of the task "Daily review" was cancelled',
      },
      {
        locale: "ja",
        mentioned: "Wei さんからタスクが届きました",
        completed: "Wei さんがあなたの依頼したタスクを完了しました",
        commented: "チームメイトが「タスク」にコメントしました",
        finished: "Samが「Daily review」を完了しました",
        failed: "Samが「Daily review」を完了できませんでした",
        cancelled: "「Daily review」の実行がキャンセルされました",
      },
      {
        locale: "zh-CN",
        mentioned: "Wei 给你分配了一个任务",
        completed: "Wei 完成了你交代的任务",
        commented: "一位同事 在「任务」中发表了评论",
        finished: "Sam 完成了「Daily review」",
        failed: "Sam 未能完成「Daily review」",
        cancelled: "「Daily review」的运行已取消",
      },
    ] as const;

    for (const entry of cases) {
      // `projectId` is on notifications from before 2026-12, when a task could
      // sit in a Project: it changes nothing now.
      for (const projectId of [null, "project-1"]) {
        const payload = { projectId };
        assert.equal(
          inboxEmailContent("task_mentioned", payload, "Wei", entry.locale).subject,
          entry.mentioned,
        );
        assert.equal(
          inboxEmailContent("task_comment_created", payload, null, entry.locale).subject,
          entry.commented,
        );
      }
      assert.equal(
        inboxEmailContent("task_mentioned", {}, "Wei", entry.locale).subject,
        entry.mentioned,
      );
      const done = inboxEmailContent("task_completed", { ticketTitle: "Send the quote" }, "Wei", entry.locale);
      assert.equal(done.subject, entry.completed);
      assert.equal(done.detail, "Send the quote");
      // A run that ended is news about the task, not a comment on it.
      const run = { ticketTitle: "Daily review", agentId: "a1", agentName: "Sam" };
      for (const [runStatus, subject] of [
        ["succeeded", entry.finished],
        ["failed", entry.failed],
        ["cancelled", entry.cancelled],
      ] as const) {
        assert.equal(
          inboxEmailContent("task_comment_created", { ...run, runStatus }, null, entry.locale).subject,
          subject,
        );
      }
    }
  });

  it("places a project comment in the project, or in project / artifact", () => {
    // The project channel is just the project — never "/ General", even for a
    // row stamped with the retired topic label.
    const channel = inboxEmailContent(
      "project_comment_created",
      { projectName: "Launch", topicId: "t1", topicName: "general", preview: "hi", mentioned: false },
      null,
      "en",
    );
    assert.equal(channel.subject, "A teammate commented in Launch");
    assert.equal(channel.detail, "hi");
    const page = inboxEmailContent(
      "project_comment_created",
      { projectName: "Launch", anchorKind: "page", anchorName: "Roadmap", preview: "hi", mentioned: true },
      null,
      "en",
    );
    assert.equal(page.subject, "A teammate mentioned you in Launch / Roadmap");
  });

  it("flattens a comment preview's Markdown to its prose, clipped links included", () => {
    const copy = inboxEmailContent(
      "project_comment_created",
      {
        projectName: "Guide",
        preview:
          "Created the page. See [Overview](projects/p1/pages/overview.md) and [Lark guide](https://www.agent-os.sh/projects/6b7a...",
      },
      null,
      "en",
    );
    assert.equal(copy.detail, "Created the page. See Overview and Lark guide…");
  });

  it("carries the whole message when the notifier hands it over, not the clipped preview", () => {
    const whole =
      'Agent run failed: {"type":"error","error":{"code":"server_is_overloaded","message":"Our servers are currently overloaded. Please try again later."}}. Next run scheduled for 2026-10-30T02:30:00Z.';
    const payload = { ticketTitle: "FS 催促", preview: `${whole.slice(0, 120)}...` };
    assert.equal(
      inboxEmailContent("task_comment_created", payload, null, "en", {}, whole).detail,
      whole,
    );
    // A row on its own (no message handed over) still has its preview.
    assert.equal(
      inboxEmailContent("task_comment_created", payload, null, "en").detail,
      `${whole.slice(0, 120)}...`,
    );
  });

  it("caps a huge message, leaving the rest to the button", () => {
    const copy = inboxEmailContent(
      "feed_message_created",
      { channelName: "launch", preview: "x" },
      null,
      "en",
      {},
      "word ".repeat(5_000),
    );
    assert.ok(copy.detail!.length <= 10_003, `detail is ${copy.detail!.length} chars`);
    assert.ok(copy.detail!.endsWith("..."));
  });

  it("covers agent questions and specialist updates", () => {
    assert.equal(
      inboxEmailContent(
        "agent_question",
        { agentName: "Leader", preview: "Which store?" },
        null,
        "en",
      ).subject,
      "Leader asked you a question",
    );
    assert.equal(
      inboxEmailContent("specialist_updated", { agentName: "Lark", toVersion: "1.2.0" }, null, "en")
        .subject,
      "Lark was updated to version 1.2.0",
    );
  });

  it("names the agent and the metered model in a fallback alert", () => {
    const copy = inboxEmailContent(
      "model_fallback_engaged",
      {
        agentName: "Lark スペシャリスト",
        primaryModel: "codex/gpt-5.6-terra",
        fallbackModel: "openai/gpt-5.6-terra",
      },
      null,
      "en",
    );
    assert.equal(
      copy.subject,
      "Lark スペシャリスト switched to the fallback model — the ChatGPT subscription hit its usage limit",
    );
    // The model id is the actionable half: it names what is being billed.
    assert.match(copy.detail ?? "", /openai\/gpt-5\.6-terra/);
  });

  it("drops the fallback detail line when the payload has no model", () => {
    const copy = inboxEmailContent("model_fallback_engaged", { agentName: "Lark" }, null, "en");
    assert.equal(copy.detail, null);
  });

  it("names the agent and the person for an ended Lark sign-in, and says how it ended", () => {
    const removed = inboxEmailContent(
      "lark_signin_ended",
      { agentSlug: "leo", agentName: "Lark Leo", userOpenId: "ou_1", userName: "Wei", reason: "removed" },
      null,
      "en",
    );
    assert.equal(removed.subject, "Lark Leo is signed out of Wei's Lark account");
    assert.equal(
      removed.detail,
      "Lark refused to renew the sign-in, so it was removed. Open a chat with Lark Leo and ask it to sign in to Lark again.",
    );

    const expired = inboxEmailContent(
      "lark_signin_ended",
      { agentSlug: "leo", agentName: "Lark Leo", userOpenId: "ou_1", userName: "", reason: "expired" },
      null,
      "en",
    );
    // Lark doesn't always give a name; the subject still reads as a sentence.
    assert.equal(expired.subject, "Lark Leo is signed out of a personal Lark account");
    assert.equal(
      expired.detail,
      "Lark ends a sign-in that goes 7 days without use. Open a chat with Lark Leo and ask it to sign in to Lark again.",
    );
  });

  it("writes the ended Lark sign-in in Japanese and Chinese", () => {
    const payload = {
      agentSlug: "leo",
      agentName: "Lark Leo",
      userOpenId: "ou_1",
      userName: "Wei",
      reason: "expired",
    };
    const ja = inboxEmailContent("lark_signin_ended", payload, null, "ja");
    assert.equal(ja.subject, "Lark Leo が Wei さんの Lark アカウントからサインアウトしました");
    assert.equal(
      ja.detail,
      "Lark は、7 日間使われなかったサインインを終了します。Lark Leo とのチャットを開き、もう一度 Lark にサインインするよう依頼してください。",
    );
    const zh = inboxEmailContent("lark_signin_ended", { ...payload, reason: "removed" }, null, "zh-CN");
    assert.equal(zh.subject, "Lark Leo 已退出 Wei 的 Lark 账号");
    assert.equal(
      zh.detail,
      "Lark 拒绝为该登录续期，登录已被移除。请打开与 Lark Leo 的聊天，让它重新登录 Lark。",
    );
  });

  it("names the agent for an interrupted run and always explains the loss", () => {
    const copy = inboxEmailContent(
      "agent_run_interrupted",
      { runId: "run-1", agentName: "Claude Code スペシャリスト", threadTitle: "furusato" },
      null,
      "en",
    );
    assert.equal(copy.subject, "Claude Code スペシャリスト was interrupted before it could reply");
    // The detail is unconditional on purpose: unlike other kinds, there is no
    // partial result to fall back on, so "resend it" is the whole point.
    assert.match(copy.detail ?? "", /Send your message again/);
  });

  it("still explains an interrupted run when the agent name is missing", () => {
    const copy = inboxEmailContent("agent_run_interrupted", { runId: "run-1" }, null, "en");
    assert.equal(copy.subject, "An agent was interrupted before it could reply");
    assert.notEqual(copy.detail, null);
  });

  it("localizes the interrupted-run alert in every locale", () => {
    for (const locale of ["en", "ja", "zh-CN"] as const) {
      const copy = inboxEmailContent(
        "agent_run_interrupted",
        { runId: "run-1", agentName: "Claude Code" },
        null,
        locale,
      );
      assert.match(copy.subject, /Claude Code/, locale);
      assert.ok((copy.detail ?? "").length > 0, locale);
    }
  });

  it("lists what a teammate changed on your agent, one line per field", () => {
    const copy = inboxEmailContent(
      "agent_config_edited",
      {
        agentName: "プロジェクトマネージャー",
        editedBy: "u1",
        changes: [
          { field: "model", before: "codex/gpt-5.6-terra", after: "codex/gpt-6.1-sol" },
          { field: "instructions", linesAdded: 3, linesRemoved: 1 },
        ],
      },
      "Wei",
      "ja",
    );
    assert.equal(copy.subject, "Wei さんがあなたのエージェント「プロジェクトマネージャー」を変更しました");
    assert.equal(
      copy.detail,
      "モデル：GPT-5.6 Terra (Codex) → GPT-6.1 Sol (Codex)\n指示：編集（+3 / −1 行）",
    );
    // Rows written before the change list existed keep the bare subject.
    assert.equal(
      inboxEmailContent("agent_config_edited", { agentName: "PM", editedBy: "u1" }, "Wei", "en")
        .detail,
      null,
    );
  });

  it("falls back to a generic subject for unknown kinds", () => {
    assert.equal(
      inboxEmailContent("some_future_kind", {}, null, "en").subject,
      "You have a new notification",
    );
  });

  it("writes Japanese copy for a ja recipient", () => {
    const base = { ticketTitle: "請求修正", preview: "確認お願いします", authorUserId: "u1" };
    assert.equal(
      inboxEmailContent("task_comment_created", { ...base, mentioned: false }, "Wei", "ja").subject,
      "Wei さんが「請求修正」にコメントしました",
    );
    assert.equal(
      inboxEmailContent("task_comment_created", { ...base, mentioned: true }, "Wei", "ja").subject,
      "Wei さんが「請求修正」であなたをメンションしました",
    );
    assert.equal(
      inboxEmailContent(
        "project_comment_created",
        { projectName: "Lark Daily Digesting", agentId: "a1" },
        null,
        "ja",
        { agents: new Map([["a1", "Project Manager"]]) },
      ).subject,
      "Project Managerが Lark Daily Digesting にコメントしました",
    );
    assert.equal(
      inboxEmailContent("drive_folder_shared", { folderName: "Q3" }, "Wei", "ja").subject,
      "Wei さんがフォルダを共有しました",
    );
    assert.equal(
      inboxEmailContent("drive_folder_shared", { folderName: "Q3" }, null, "ja").subject,
      "チームメイトがフォルダを共有しました",
    );
    assert.equal(
      inboxEmailContent("agent_question", { agentName: "管理者" }, null, "ja").subject,
      "管理者 から質問があります",
    );
    assert.equal(inboxEmailContent("some_future_kind", {}, null, "ja").subject, "新しい通知があります");
  });

  it("writes Simplified Chinese copy for a zh-CN recipient", () => {
    assert.equal(
      inboxEmailContent(
        "task_comment_created",
        { ticketTitle: "修复账单", mentioned: false, authorUserId: "u1" },
        "Wei",
        "zh-CN",
      ).subject,
      "Wei 在「修复账单」中发表了评论",
    );
    assert.equal(
      inboxEmailContent("drive_folder_shared", { folderName: "Q3" }, "Wei", "zh-CN").subject,
      "Wei 与你共享了一个文件夹",
    );
    assert.equal(
      inboxEmailContent("agent_cloned", { agentName: "Leader" }, "Wei", "zh-CN").subject,
      "Wei 克隆了你的智能体「Leader」",
    );
  });
});

describe("emailPreheader", () => {
  it("is the detail on one line", () => {
    assert.equal(emailPreheader("Line one\nLine two"), "Line one Line two");
    assert.equal(emailPreheader("Summary:\n\n• one\n• two"), "Summary: • one • two");
  });

  it("clips a long message and marks the cut", () => {
    const text = "エージェント実行に失敗しました。".repeat(30);
    const preheader = emailPreheader(text);
    assert.equal(preheader, `${text.slice(0, 240)}…`);
  });

  it("never splits an emoji", () => {
    const preheader = emailPreheader(`${"x".repeat(239)}${"🙂".repeat(100)}`);
    assert.equal(preheader, `${"x".repeat(239)}…`);
  });
});

describe("inboxEmailActorUserId", () => {
  it("finds the actor per kind", () => {
    assert.equal(inboxEmailActorUserId("chat_session_shared", { sharedBy: "u1" }), "u1");
    assert.equal(inboxEmailActorUserId("agent_cloned", { clonedBy: "u2" }), "u2");
    assert.equal(inboxEmailActorUserId("agent_cloned", { sharedBy: "u3" }), "u3");
    assert.equal(inboxEmailActorUserId("task_mentioned", { mentionedBy: "u4" }), "u4");
    assert.equal(inboxEmailActorUserId("task_completed", { completedBy: "u5" }), "u5");
    assert.equal(inboxEmailActorUserId("task_comment_created", { authorUserId: "u5" }), "u5");
    assert.equal(inboxEmailActorUserId("drive_object_created", { agentName: "x" }), null);
  });
});

describe("inboxEmailNameRefs", () => {
  it("lists the discussion author and the quoted message's author", () => {
    assert.deepEqual(
      inboxEmailNameRefs("feed_message_created", {
        authorUserId: null,
        agentId: "a1",
        replyTo: { messageId: "m1", authorUserId: "u2", agentId: null, preview: "?" },
      }),
      { userIds: ["u2"], agentIds: ["a1"] },
    );
    assert.deepEqual(inboxEmailNameRefs("drive_folder_shared", { sharedBy: "u1" }), {
      userIds: ["u1"],
      agentIds: [],
    });
  });
});

describe("renderInboxNotificationEmail", () => {
  it("quotes the answered message above the reply and names the agent computer", () => {
    const { html, text } = renderInboxNotificationEmail({
      subject: "Cody replied to you in #launch",
      detail: "Line one\nLine two",
      context: { label: "You wrote:", text: "Can you <help>?" },
      notificationsUrl: "https://app.example.com/acme/inbox/notifications",
      workspaceName: "Acme HQ",
      locale: "en",
    });
    // The message keeps its line break as a <br />, under the message it answers.
    assert.ok(html.includes("Line one<br />\nLine two</div>"));
    assert.ok(html.indexOf("You wrote:") < html.indexOf("Line one<br />"));
    assert.ok(html.includes("Can you &lt;help&gt;?"));
    assert.ok(html.includes('Sent from the agent computer &quot;Acme HQ&quot;'));
    // The preheader is the inbox list's one line.
    assert.ok(html.includes(">Line one Line two</div>"));
    assert.ok(
      text.startsWith("Cody replied to you in #launch\n\nYou wrote:\n> Can you <help>?\n\nLine one\nLine two"),
    );
    assert.ok(text.endsWith('Sent from the agent computer "Acme HQ"'));
  });

  it("shows a long message whole, with nothing to open", () => {
    const lines = Array.from({ length: 12 }, (_, i) => `Point ${i + 1}: something worth saying here`);
    const { html, text } = renderInboxNotificationEmail({
      subject: "Cody replied to you in #launch",
      detail: lines.join("\n"),
      notificationsUrl: null,
      locale: "ja",
    });
    // Every point, each on its own line whatever the mail app does to whitespace.
    assert.ok(html.includes(`${lines.join("<br />\n")}</div>`));
    assert.ok(!html.includes("white-space"));
    // No fold: opening one broke the mail's scrolling in a phone's mail app.
    assert.ok(!html.includes("<details") && !html.includes("<summary"));
    assert.ok(!html.includes("続きを表示"));
    // The preheader is the start only; the plain-text part has everything.
    assert.ok(/display:none[^>]*>Point 1: [^<]*…<\/div>/.test(html));
    assert.ok(!/display:none[^>]*>[^<]*Point 12:/.test(html));
    assert.ok(text.includes(lines.join("\n")));
  });

  it("escapes HTML and includes the CTA link", () => {
    const { html, text } = renderInboxNotificationEmail({
      subject: 'New comment on "<script>"',
      detail: "a & b",
      notificationsUrl: "https://app.example.com/inbox/notifications",
      locale: "en",
    });
    assert.ok(html.includes("New comment on &quot;&lt;script&gt;&quot;"));
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("a &amp; b"));
    assert.ok(html.includes('href="https://app.example.com/inbox/notifications"'));
    assert.ok(html.includes("Open in Agent OS"));
    assert.ok(text.includes("https://app.example.com/inbox/notifications"));
    assert.ok(text.startsWith('New comment on "<script>"'));
  });

  it("localizes the CTA button and keeps the raw link to the plain-text part", () => {
    const url = "https://app.example.com/inbox/notifications";
    const { html, text } = renderInboxNotificationEmail({
      subject: "件名",
      detail: null,
      notificationsUrl: url,
      locale: "ja",
    });
    assert.ok(html.includes('lang="ja"'));
    assert.ok(html.includes("Agent OS で開く"));
    assert.equal(html.split(url).length - 1, 1, "the HTML links the URL from the button only");
    assert.ok(text.includes("Agent OS で開く:"));
    assert.ok(text.includes(url));
  });

  it("labels the button for a discussion message as opening the message", () => {
    const copy = inboxEmailContent("feed_message_created", { channelName: "launch" }, null, "ja");
    assert.equal(copy.opensMessage, true);
    const { html } = renderInboxNotificationEmail({
      ...copy,
      notificationsUrl: "https://app.example.com/acme/inbox/notifications?open=n1",
      locale: "ja",
    });
    assert.ok(html.includes("メッセージを開く"));
    assert.equal(inboxEmailContent("drive_folder_shared", {}, null, "en").opensMessage, undefined);
  });

  it("omits the CTA when no app URL is configured", () => {
    const { html, text } = renderInboxNotificationEmail({
      subject: "Hello",
      detail: null,
      notificationsUrl: null,
      locale: "en",
    });
    assert.ok(!html.includes("href="));
    assert.ok(!text.includes("http"));
  });
});

describe("workspaceNotificationsUrl", () => {
  it("scopes the CTA to the notification's agent computer", () => {
    assert.equal(
      workspaceNotificationsUrl("https://app.example.com", "acme-hq"),
      "https://app.example.com/acme-hq/inbox/notifications",
    );
  });

  it("names the notification so the inbox can open it and mark it read", () => {
    assert.equal(
      workspaceNotificationsUrl("https://app.example.com", "acme-hq", "0b7c9a52-3f0e-4d52-9a57-2d0b7f1a6c11"),
      "https://app.example.com/acme-hq/inbox/notifications?open=0b7c9a52-3f0e-4d52-9a57-2d0b7f1a6c11",
    );
  });

  it("falls back to the slugless path when the slug is unknown", () => {
    // The app re-roots this under the recipient's last-active workspace, which
    // lands correctly for the single-workspace case.
    assert.equal(
      workspaceNotificationsUrl("https://app.example.com", null),
      "https://app.example.com/inbox/notifications",
    );
  });

  it("omits the CTA when no app URL is configured", () => {
    assert.equal(workspaceNotificationsUrl(null, "acme-hq"), null);
    assert.equal(workspaceNotificationsUrl(undefined, "acme-hq"), null);
    assert.equal(workspaceNotificationsUrl("", "acme-hq"), null);
  });

  it("encodes the slug so it cannot rewrite the path", () => {
    assert.equal(
      workspaceNotificationsUrl("https://app.example.com", "a/../b"),
      "https://app.example.com/a%2F..%2Fb/inbox/notifications",
    );
  });
});
