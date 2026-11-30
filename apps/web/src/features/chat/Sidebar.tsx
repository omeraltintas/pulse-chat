import { useMemo, useState } from "react";
import {
  ArrowLeft,
  Hash,
  MessageSquare,
  Pencil,
  Search,
  Users,
  X,
} from "lucide-react";
import type { ConversationSummary, OnlineUser, Peer } from "@chat/protocol";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type Props = {
  conversations: ConversationSummary[];
  activeId: string | null;
  unread: Record<string, number>;
  online: OnlineUser[];
  me: Peer | null;
  nick: string;
  className?: string;
  onSelect: (conversationId: string) => void;
  onStartDm: (userId: string) => void;
  onNickChange: (value: string) => void;
  onNavigate?: () => void;
  onClose?: () => void;
};

export function conversationTitle(conversation: ConversationSummary): string {
  if (conversation.kind === "lobby") return "lobby";
  if (conversation.peer) return conversation.peer.name;
  return conversation.title ?? "konuşma";
}

function listTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("tr-TR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Dün";

  return date.toLocaleDateString("tr-TR", {
    day: "2-digit",
    month: "2-digit",
  });
}

function previewText(conversation: ConversationSummary): string {
  if (!conversation.lastMessage) return "Henüz mesaj yok";
  const who =
    conversation.kind === "lobby" ? conversation.lastMessage.senderName : null;
  return who
    ? `${who}: ${conversation.lastMessage.body}`
    : conversation.lastMessage.body;
}

export function Sidebar({
  conversations,
  activeId,
  unread,
  online,
  me,
  nick,
  className,
  onSelect,
  onStartDm,
  onNickChange,
  onNavigate,
  onClose,
}: Props) {
  const [tab, setTab] = useState<"chats" | "people">("chats");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(false);

  const term = query.trim().toLocaleLowerCase("tr");

  const ordered = useMemo(() => {
    const lobby = conversations.filter((item) => item.kind === "lobby");
    const dms = conversations
      .filter((item) => item.kind !== "lobby")
      .sort((a, b) => {
        const aAt = a.lastMessage ? Date.parse(a.lastMessage.at) : 0;
        const bAt = b.lastMessage ? Date.parse(b.lastMessage.at) : 0;
        return bAt - aAt;
      });
    return [...lobby, ...dms];
  }, [conversations]);

  const chats = ordered.filter((conversation) =>
    conversationTitle(conversation).toLocaleLowerCase("tr").includes(term),
  );

  const others = online
    .filter((user) => user.id !== me?.id)
    .filter((user) => user.name.toLocaleLowerCase("tr").includes(term));

  function select(conversationId: string) {
    onSelect(conversationId);
    onNavigate?.();
  }

  function startDm(userId: string) {
    onStartDm(userId);
    setTab("chats");
    onNavigate?.();
  }

  return (
    <aside
      className={cn(
        "flex h-full w-full flex-col border-r border-border bg-card lg:w-[340px] lg:shrink-0",
        className,
      )}
    >
      <div className="flex items-center gap-3 px-4 pb-3 pt-4">
        <div className="grid size-9 place-items-center rounded-xl bg-primary text-primary-foreground shadow-sm shadow-primary/25">
          <MessageSquare className="size-[18px]" />
        </div>
        <div className="min-w-0">
          <p className="text-[15px] font-semibold leading-tight tracking-tight">
            Pulse
          </p>
          <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            gerçek zamanlı sohbet
          </p>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <Avatar name={me?.name ?? nick} size="md" />
          {onClose ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              onClick={onClose}
              aria-label="Listeyi kapat"
            >
              <X className="size-4" />
            </Button>
          ) : null}
        </div>
      </div>

      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Sohbet veya kişi ara"
            className="h-9 rounded-xl border-transparent bg-secondary/80 pl-9 shadow-none focus-visible:bg-card"
            aria-label="Ara"
          />
        </div>
      </div>

      <div className="mx-3 mb-2 grid grid-cols-2 gap-1 rounded-xl bg-secondary/80 p-1">
        <button
          type="button"
          onClick={() => setTab("chats")}
          className={cn(
            "rounded-lg py-1.5 text-xs font-medium transition-all",
            tab === "chats"
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Sohbetler
          <span className="ml-1.5 text-[10px] text-muted-foreground">
            {conversations.length}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab("people")}
          className={cn(
            "rounded-lg py-1.5 text-xs font-medium transition-all",
            tab === "people"
              ? "bg-card text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          Kişiler
          <span className="ml-1.5 text-[10px] text-muted-foreground">
            {others.length}
          </span>
        </button>
      </div>

      <div className="scrollbar-thin flex-1 overflow-y-auto px-2 pb-3">
        {tab === "chats" ? (
          chats.length === 0 ? (
            <p className="px-3 py-6 text-center text-xs text-muted-foreground">
              {term ? "Eşleşen sohbet yok" : "Henüz sohbet yok"}
            </p>
          ) : (
            <div className="space-y-0.5">
              {chats.map((conversation) => {
                const title = conversationTitle(conversation);
                const count = unread[conversation.id] ?? 0;
                const active = activeId === conversation.id;
                const isLobby = conversation.kind === "lobby";

                return (
                  <button
                    key={conversation.id}
                    type="button"
                    onClick={() => select(conversation.id)}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors",
                      active ? "bg-accent" : "hover:bg-secondary/70",
                    )}
                  >
                    {isLobby ? (
                      <span
                        className={cn(
                          "grid size-10 shrink-0 place-items-center rounded-full",
                          active
                            ? "bg-primary text-primary-foreground"
                            : "bg-secondary text-muted-foreground",
                        )}
                      >
                        <Hash className="size-[18px]" />
                      </span>
                    ) : (
                      <Avatar name={title} size="lg" />
                    )}

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span
                          className={cn(
                            "truncate text-sm",
                            count > 0 ? "font-semibold" : "font-medium",
                          )}
                        >
                          {isLobby ? "# lobby" : title}
                        </span>
                        <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
                          {listTime(conversation.lastMessage?.at)}
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-2">
                        <span className="truncate text-xs text-muted-foreground">
                          {previewText(conversation)}
                        </span>
                        {count > 0 ? (
                          <span className="ml-auto grid min-w-[18px] shrink-0 place-items-center rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-semibold leading-none text-primary-foreground">
                            {count > 99 ? "99+" : count}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <div>
            <p className="px-3 pb-1.5 pt-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Çevrimiçi
            </p>
            {others.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-muted-foreground">
                {term
                  ? "Eşleşen kişi yok"
                  : "Şu an başka kimse çevrimiçi değil. İkinci bir sekme açıp dene."}
              </p>
            ) : (
              <div className="space-y-0.5">
                {others.map((user) => (
                  <button
                    key={user.id}
                    type="button"
                    onClick={() => startDm(user.id)}
                    className="group flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-secondary/70"
                  >
                    <span className="relative">
                      <Avatar name={user.name} size="lg" />
                      <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full bg-emerald-500 ring-2 ring-card" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {user.name}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        çevrimiçi
                      </span>
                    </span>
                    <span className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100">
                      DM
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="border-t border-border p-3">
        <div className="flex items-center gap-3 rounded-xl bg-secondary/70 p-2">
          <Avatar name={me?.name ?? nick} size="md" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">
              {me?.name ?? nick ?? "Misafir"}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              cihaz kimliği ile bağlı
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            onClick={() => setEditing((value) => !value)}
            aria-label="Görünen adı değiştir"
          >
            {editing ? (
              <ArrowLeft className="size-4" />
            ) : (
              <Pencil className="size-3.5" />
            )}
          </Button>
        </div>

        {editing ? (
          <div className="fade-in mt-2">
            <Input
              autoFocus
              value={nick}
              maxLength={32}
              onChange={(event) => onNickChange(event.target.value)}
              placeholder="Görünen ad"
              className="h-9"
            />
            <p className="mt-1 px-1 text-[10px] text-muted-foreground">
              Enter değil; yazdıkça kaydedilir.
            </p>
          </div>
        ) : null}

        <p className="mt-2 flex items-center justify-center gap-1.5 text-[10px] text-muted-foreground/80">
          <Users className="size-3" />
          {online.length} kişi çevrimiçi
        </p>
      </div>
    </aside>
  );
}
