"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Search, X } from "lucide-react";
import { useT } from "@/lib/i18n";

const EMOJI = [
  ["👍", "thumbs up yes good いいね 赞"],
  ["👎", "thumbs down no よくない 踩"],
  ["❤️", "heart love ハート 爱心"],
  ["😊", "smile happy 笑顔 微笑"],
  ["😂", "laugh joy 笑 大笑"],
  ["🎉", "party celebrate お祝い 庆祝"],
  ["🙏", "thanks please ありがとう 谢谢"],
  ["✅", "done check 完了 完成"],
  ["👀", "eyes looking 確認 看看"],
  ["🚀", "rocket launch ロケット 火箭"],
  ["🔥", "fire hot 炎 火"],
  ["💯", "hundred perfect 満点 满分"],
  ["🙌", "raised hands hooray 万歳 欢呼"],
  ["👏", "clap 拍手 鼓掌"],
  ["🤔", "thinking 考える 思考"],
  ["😅", "sweat smile 汗 尴尬"],
  ["😢", "cry sad 涙 难过"],
  ["😮", "surprised 驚き 惊讶"],
  ["😎", "cool サングラス 酷"],
  ["😍", "love eyes 大好き 喜欢"],
  ["🤣", "laugh 笑い 大笑"],
  ["🥳", "party celebration パーティー 派对"],
  ["💪", "strong muscle 筋肉 加油"],
  ["🤝", "handshake agreement 握手 合作"],
  ["👋", "wave hello 手 挥手"],
  ["👌", "okay ok 了解 好"],
  ["⭐", "star 星"],
  ["✨", "sparkles キラキラ 闪光"],
  ["💡", "idea bulb アイデア 想法"],
  ["📌", "pin ピン 图钉"],
  ["📎", "paperclip attachment 添付 附件"],
  ["📝", "memo note メモ 记录"],
  ["📣", "announcement お知らせ 通知"],
  ["❓", "question 質問 问题"],
  ["⚠️", "warning 注意 警告"],
  ["❌", "cross error 失敗 错误"],
  ["🔍", "search 検索 搜索"],
  ["⏳", "waiting 待機 等待"],
  ["💬", "chat message 会話 消息"],
  ["🤖", "robot agent エージェント 智能体"],
  ["☕", "coffee コーヒー 咖啡"],
  ["🌸", "cherry blossom 桜 樱花"],
  ["🌞", "sun morning 太陽 太阳"],
  ["🎂", "birthday cake 誕生日 生日"],
  ["💚", "green heart 緑 绿心"],
  ["💙", "blue heart 青 蓝心"],
  ["💜", "purple heart 紫 紫心"],
  ["🧡", "orange heart オレンジ 橙心"],
  ["🎯", "target goal 目標 目标"],
  ["🏆", "trophy win 優勝 奖杯"],
] as const;

export function EmojiPicker({
  onSelect,
  onClose,
  anchor,
}: {
  onSelect: (emoji: string) => void;
  onClose: () => void;
  anchor?: HTMLElement | null;
}) {
  const t = useT();
  const [query, setQuery] = React.useState("");
  const ref = React.useRef<HTMLDivElement>(null);
  const [position, setPosition] = React.useState({ left: 8, top: 8 });
  React.useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const height = ref.current?.offsetHeight ?? 260;
      setPosition({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - 264)),
        top: Math.max(
          8,
          Math.min(
            rect.top > height + 12 ? rect.top - height - 8 : rect.bottom + 8,
            window.innerHeight - height - 8,
          ),
        ),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, query]);
  React.useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [onClose]);
  const items = EMOJI.filter(([emoji, words]) =>
    `${emoji} ${words}`.includes(query.toLowerCase().trim()),
  );
  const picker = (
    <div
      ref={ref}
      style={anchor ? { position: "fixed", ...position } : undefined}
      role="dialog"
      aria-label={t("Choose an emoji")}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onClose();
          anchor?.focus();
        }
      }}
      className={`${anchor ? "" : "absolute bottom-full left-0 mb-2"} z-[100] w-64 rounded-xl border bg-popover p-2 text-popover-foreground shadow-lg`}
    >
      <div className="mb-2 flex items-center gap-2 rounded-md border px-2">
        <Search className="size-3.5 text-muted-foreground" />
        <input
          autoFocus
          aria-label={t("Search emoji")}
          placeholder={t("Search emoji")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none"
        />
        <button type="button" aria-label={t("Close")} onClick={onClose}>
          <X className="size-3.5" />
        </button>
      </div>
      <div className="grid max-h-48 grid-cols-7 gap-0.5 overflow-y-auto">
        {items.map(([emoji, words]) => (
          <button
            key={emoji}
            type="button"
            title={words.split(/ [\u3000-\u9fff]/)[0]}
            aria-label={emoji}
            onClick={() => onSelect(emoji)}
            className="rounded-md p-1.5 text-lg leading-none hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            {emoji}
          </button>
        ))}
      </div>
      {items.length === 0 && (
        <p className="p-2 text-xs text-muted-foreground">{t("No results")}</p>
      )}
    </div>
  );
  return anchor ? createPortal(picker, document.body) : picker;
}
