import { Hash, Menu, Users } from "lucide-react";
import type { ConversationSummary, OnlineUser } from "@chat/protocol";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { ConnectionState } from "@/lib/ws";
import { cn } from "@/lib/utils";
import { conversationTitle } from "./Sidebar";

const dot: Record<ConnectionState, string> = {
  online: "bg-emerald-500",
  connecting: "bg-amber-500 animate-pulse",
  reconnecting: "bg-amber-500 animate-pulse",
  offline: "bg-red-500",
};

const label: Record<ConnectionState, string> = {
  online: "bağlı",
  connecting: "bağlanıyor",
  reconnecting: "yeniden bağlanıyor",
  offline: "bağlantı yok",
};

type Props = {
  conversation: ConversationSummary | null;
  status: ConnectionState;
  online: OnlineUser[];
  instanceId: string | null;
  typing: string[];
  onOpenSidebar: () => void;
};

export function ChatHeader({
  conversation,
  status,
  online,
  instanceId,
  typing,
  onOpenSidebar,
}: Props) {
  const isLobby = !conversation || conversation.kind === "lobby";
  const title = conversation ? conversationTitle(conversation) : "Pulse";

  const peerOnline = conversation?.peer
    ? online.some((user) => user.id === conversation.peer?.id)
    : false;

  const typingLabel =
    typing.length > 0
      ? `${typing.slice(0, 2).join(", ")}${
          typing.length > 2 ? ` +${typing.length - 2}` : ""
        } yazıyor…`
      : null;

  const subtitle =
    typingLabel ??
    (isLobby
      ? `${online.length} kişi çevrimiçi`
      : peerOnline
        ? "çevrimiçi"
        : "çevrimdışı · mesajlar kaydedilir");

  return (
    <header className="flex items-center gap-2 border-b border-border bg-card px-3 py-2.5 sm:gap-3 sm:px-5">
      <Button
        variant="ghost"
        size="icon"
        className="size-9 lg:hidden"
        onClick={onOpenSidebar}
        aria-label="Sohbet listesini aç"
      >
        <Menu className="size-5" />
      </Button>

      {isLobby ? (
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
          <Hash className="size-[18px]" />
        </span>
      ) : conversation?.peer ? (
        <span className="relative">
          <Avatar name={conversation.peer.name} size="lg" />
          {peerOnline ? (
            <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full bg-emerald-500 ring-2 ring-card" />
          ) : null}
        </span>
      ) : (
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-secondary text-muted-foreground">
          <Users className="size-[18px]" />
        </span>
      )}

      <div className="min-w-0">
        <h1 className="truncate text-[15px] font-semibold leading-tight tracking-tight">
          {isLobby ? "# lobby" : title}
        </h1>
        <p
          className={cn(
            "truncate text-xs",
            typingLabel
              ? "text-primary"
              : !isLobby && peerOnline
                ? "text-emerald-600"
                : "text-muted-foreground",
          )}
        >
          {subtitle}
        </p>
      </div>

      <div className="ml-auto flex items-center gap-2">
        {instanceId ? (
          <span
            className="hidden items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-1 font-mono text-[10px] text-muted-foreground md:inline-flex"
            title="Bu bağlantıyı tutan gateway instance'ı (Redis Pub/Sub fanout)"
          >
            <span className="size-1.5 rounded-full bg-primary" />
            {instanceId}
          </span>
        ) : null}

        <span
          className={cn(
            "flex items-center gap-1.5 rounded-full border border-border bg-secondary/60 px-2.5 py-1 text-[11px] font-medium",
            status === "online" ? "text-emerald-600" : "text-amber-600",
          )}
        >
          <span className={cn("size-1.5 rounded-full", dot[status])} />
          <span className="hidden sm:inline">{label[status]}</span>
        </span>
      </div>
    </header>
  );
}
