import { useState } from "react";
import { useChat } from "@/hooks/useChat";
import { Sidebar } from "@/features/chat/Sidebar";
import { ChatHeader } from "@/features/chat/ChatHeader";
import { MessageList } from "@/features/chat/MessageList";
import { Composer } from "@/features/chat/Composer";
import { Toasts } from "@/features/chat/Toasts";

export default function App() {
  const chat = useChat();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const sidebarProps = {
    conversations: chat.conversations,
    activeId: chat.activeId,
    unread: chat.unread,
    online: chat.online,
    me: chat.me,
    nick: chat.nick,
    onSelect: chat.selectConversation,
    onStartDm: (userId: string) => void chat.startDm(userId),
    onNickChange: chat.setNick,
  };

  return (
    <div className="h-dvh w-full bg-background lg:p-4">
      <div className="mx-auto flex h-full w-full max-w-[1460px] overflow-hidden border-border bg-card lg:rounded-2xl lg:border lg:shadow-[0_24px_60px_-24px_rgba(15,23,42,0.25)]">
        <Sidebar {...sidebarProps} className="hidden lg:flex" />

        <main className="flex min-w-0 flex-1 flex-col bg-card">
          <ChatHeader
            conversation={chat.activeConversation}
            status={chat.status}
            online={chat.online}
            instanceId={chat.instanceId}
            typing={chat.typingUsers}
            onOpenSidebar={() => setDrawerOpen(true)}
          />

          {chat.error ? (
            <div className="border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive sm:px-6">
              {chat.error}
            </div>
          ) : null}

          <MessageList
            messages={chat.messages}
            meId={chat.me?.id ?? null}
            hasMore={chat.hasMore}
            onLoadOlder={() => void chat.loadOlder()}
            reads={chat.reads}
            isDm={chat.activeConversation?.kind === "dm"}
          />

          <Composer
            onSend={chat.send}
            onTyping={chat.notifyTyping}
            disabled={!chat.activeId || !chat.me}
            offline={chat.status !== "online"}
            queued={chat.queued}
          />
        </main>
      </div>

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Kapat"
            className="fade-in absolute inset-0 bg-slate-900/30 backdrop-blur-[2px]"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="fade-in absolute inset-y-0 left-0 flex w-[86%] max-w-sm shadow-2xl">
            <Sidebar
              {...sidebarProps}
              onNavigate={() => setDrawerOpen(false)}
              onClose={() => setDrawerOpen(false)}
            />
          </div>
        </div>
      ) : null}

      <Toasts
        toasts={chat.toasts}
        onOpen={(toast) => {
          chat.selectConversation(toast.conversationId);
          chat.dismissToast(toast.id);
        }}
        onDismiss={chat.dismissToast}
      />
    </div>
  );
}
