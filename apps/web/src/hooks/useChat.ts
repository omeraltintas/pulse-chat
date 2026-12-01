import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChatEvent,
  ConversationSummary,
  OnlineUser,
  Peer,
  ServerFrame,
} from "@chat/protocol";
import { ChatSocket, type ConnectionState } from "@/lib/ws";
import { api } from "@/lib/api";
import { getDeviceId } from "@/lib/device";
import { uuid } from "@/lib/utils";

export type ChatMessage = {
  key: string;
  id?: string;
  seq?: number;
  clientId?: string;
  sender: Peer;
  body: string;
  at: string;
  pending?: boolean;
};

export type ChatToast = {
  id: string;
  conversationId: string;
  title: string;
  senderName: string;
  body: string;
};

type TypingEntry = { name: string; until: number };

const NICK_KEY = "chat.nick";
const OUTBOX_KEY = "chat.outbox";
const MAX_RESUME_PAGES = 10;
const deviceId = getDeviceId();

/** Onaylanmamış (ack gelmemiş) giden mesajlar. Yeniden bağlanınca tekrar gönderilir. */
type OutboxItem = {
  conversationId: string;
  clientId: string;
  body: string;
  at: string;
};

function loadOutbox(): OutboxItem[] {
  try {
    const raw = localStorage.getItem(OUTBOX_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OutboxItem =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as OutboxItem).conversationId === "string" &&
        typeof (item as OutboxItem).clientId === "string" &&
        typeof (item as OutboxItem).body === "string" &&
        typeof (item as OutboxItem).at === "string",
    );
  } catch {
    return [];
  }
}

function persistOutbox(items: OutboxItem[]): void {
  try {
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  } catch {
    // localStorage kapalıysa kuyruk yalnızca bellekte kalır.
  }
}

function randomNick(): string {
  return `Misafir-${Math.floor(1000 + Math.random() * 9000)}`;
}

function readNick(): string {
  try {
    return localStorage.getItem(NICK_KEY) ?? randomNick();
  } catch {
    return randomNick();
  }
}

function mapEvent(event: ChatEvent): ChatMessage {
  return {
    key: event.id,
    id: event.id,
    seq: event.seq,
    clientId: event.client_msg_id,
    sender: event.sender,
    body: event.body,
    at: event.at,
  };
}

function mergeMessages(
  base: ChatMessage[],
  incoming: ChatMessage[],
): ChatMessage[] {
  const incomingClientIds = new Set(
    incoming.map((message) => message.clientId).filter(Boolean),
  );

  const filtered = base.filter(
    (message) =>
      !(
        message.pending &&
        message.clientId &&
        incomingClientIds.has(message.clientId)
      ),
  );

  const byKey = new Map(filtered.map((message) => [message.key, message]));
  for (const message of incoming) byKey.set(message.key, message);

  return [...byKey.values()].sort(
    (a, b) => (a.seq ?? Number.MAX_SAFE_INTEGER) - (b.seq ?? Number.MAX_SAFE_INTEGER),
  );
}

function upsertConversation(
  list: ConversationSummary[],
  conversation: ConversationSummary,
): ConversationSummary[] {
  const next = list.some((item) => item.id === conversation.id)
    ? list.map((item) => (item.id === conversation.id ? conversation : item))
    : [...list, conversation];

  return next.sort((a, b) => {
    if (a.kind === "lobby" && b.kind !== "lobby") return -1;
    if (b.kind === "lobby" && a.kind !== "lobby") return 1;
    const aAt = a.lastMessage ? Date.parse(a.lastMessage.at) : 0;
    const bAt = b.lastMessage ? Date.parse(b.lastMessage.at) : 0;
    return bAt - aAt;
  });
}

export function useChat() {
  const [status, setStatus] = useState<ConnectionState>("connecting");
  const [me, setMe] = useState<Peer | null>(null);
  const [instanceId, setInstanceId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [online, setOnline] = useState<OnlineUser[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messagesByConv, setMessagesByConv] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [hasMore, setHasMore] = useState<Record<string, boolean>>({});
  const [nick, setNickState] = useState(readNick);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(() => loadOutbox().length);
  const [reads, setReads] = useState<Record<string, Record<string, number>>>({});
  const [typing, setTyping] = useState<
    Record<string, Record<string, TypingEntry>>
  >({});
  const [toasts, setToasts] = useState<ChatToast[]>([]);

  const socketRef = useRef<ChatSocket | null>(null);
  const nickRef = useRef(nick);
  const activeRef = useRef<string | null>(null);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  const loadedRef = useRef<Record<string, boolean>>({});
  const messagesRef = useRef<Record<string, ChatMessage[]>>({});
  const outboxRef = useRef<OutboxItem[]>(loadOutbox());
  const meRef = useRef<Peer | null>(null);
  const lastTypingRef = useRef<{ conversationId: string; at: number }>({
    conversationId: "",
    at: 0,
  });
  const typingStopTimerRef = useRef<number | null>(null);

  useEffect(() => {
    nickRef.current = nick;
  }, [nick]);

  useEffect(() => {
    activeRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    messagesRef.current = messagesByConv;
  }, [messagesByConv]);

  useEffect(() => {
    meRef.current = me;
  }, [me]);

  const updateOutbox = useCallback((items: OutboxItem[]) => {
    outboxRef.current = items;
    persistOutbox(items);
    setQueued(items.length);
  }, []);

  /** Bağlantı kurulduktan sonra onay bekleyen tüm mesajları yeniden gönder. */
  const flushOutbox = useCallback(() => {
    for (const item of outboxRef.current) {
      socketRef.current?.send({
        v: 1,
        t: "chat",
        conversation_id: item.conversationId,
        client_msg_id: item.clientId,
        body: item.body,
      });
    }
  }, []);

  /** Yeniden bağlanınca, bellekte yüklü konuşmalar için eksik seq aralığını çeker. */
  const resumeConversation = useCallback(
    async (conversationId: string, serverLastSeq: number) => {
      const local = messagesRef.current[conversationId] ?? [];
      let known = 0;
      for (const message of local) {
        if (message.seq && message.seq > known) known = message.seq;
      }
      if (!known || serverLastSeq <= known) return;

      let cursor = known;
      try {
        for (let page = 0; page < MAX_RESUME_PAGES; page += 1) {
          const data = await api.messagesAfter(deviceId, conversationId, cursor);
          if (data.messages.length === 0) break;

          const incoming = data.messages.map(mapEvent);
          setMessagesByConv((previous) => ({
            ...previous,
            [conversationId]: mergeMessages(
              previous[conversationId] ?? [],
              incoming,
            ),
          }));

          const next = incoming.reduce(
            (max, message) => Math.max(max, message.seq ?? 0),
            cursor,
          );
          if (next <= cursor) break;
          cursor = next;
          if (!data.hasMore) break;
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "eksik mesajlar alınamadı");
      }
    },
    [],
  );

  const sendRead = useCallback((conversationId: string, seq: number) => {
    if (seq <= 0) return;
    socketRef.current?.send({
      v: 1,
      t: "read",
      conversation_id: conversationId,
      seq,
    });
  }, []);

  const sendTypingState = useCallback((isTyping: boolean) => {
    const conversationId = activeRef.current;
    if (!conversationId) return;
    socketRef.current?.send({
      v: 1,
      t: "typing",
      conversation_id: conversationId,
      typing: isTyping,
    });
  }, []);

  /** Yazma olayını en fazla 1.5 sn'de bir gönder; 3 sn sessizlikte "dur" yayınla. */
  const notifyTyping = useCallback(() => {
    const conversationId = activeRef.current;
    if (!conversationId) return;

    const now = Date.now();
    if (
      lastTypingRef.current.conversationId === conversationId &&
      now - lastTypingRef.current.at < 1500
    ) {
      return;
    }

    lastTypingRef.current = { conversationId, at: now };
    sendTypingState(true);

    if (typingStopTimerRef.current !== null) {
      window.clearTimeout(typingStopTimerRef.current);
    }
    typingStopTimerRef.current = window.setTimeout(() => {
      typingStopTimerRef.current = null;
      sendTypingState(false);
    }, 3000);
  }, [sendTypingState]);

  // Süresi dolan "yazıyor…" kayıtlarını temizle.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTyping((previous) => {
        const now = Date.now();
        let changed = false;
        const next: typeof previous = {};

        for (const [conversationId, entries] of Object.entries(previous)) {
          const kept: Record<string, TypingEntry> = {};
          for (const [userId, entry] of Object.entries(entries)) {
            if (entry.until > now) kept[userId] = entry;
            else changed = true;
          }
          if (Object.keys(kept).length > 0) next[conversationId] = kept;
        }

        return changed ? next : previous;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((previous) => previous.filter((toast) => toast.id !== id));
  }, []);

  const ensureHistory = useCallback(
    async (conversationId: string) => {
      if (loadedRef.current[conversationId]) return;
      loadedRef.current[conversationId] = true;

      try {
        const data = await api.messages(deviceId, conversationId);
        setMessagesByConv((previous) => ({
          ...previous,
          [conversationId]: mergeMessages(
            previous[conversationId] ?? [],
            data.messages.map(mapEvent),
          ),
        }));
        setHasMore((previous) => ({
          ...previous,
          [conversationId]: data.hasMore,
        }));
      } catch (caught) {
        loadedRef.current[conversationId] = false;
        setError(caught instanceof Error ? caught.message : "geçmiş yüklenemedi");
      }
    },
    [],
  );

  const selectConversation = useCallback(
    (conversationId: string) => {
      setActiveId(conversationId);
      setUnread((previous) => ({ ...previous, [conversationId]: 0 }));
      setError(null);
      void ensureHistory(conversationId);

      const conversation = conversationsRef.current.find(
        (item) => item.id === conversationId,
      );
      if (conversation) sendRead(conversationId, conversation.lastSeq);
    },
    [ensureHistory, sendRead],
  );

  useEffect(() => {
    const socket = new ChatSocket({
      onState: setStatus,
      onFrame: (frame: ServerFrame) => {
        switch (frame.t) {
          case "ready": {
            setMe(frame.user);
            setInstanceId(frame.instance_id);
            setConversations(frame.conversations);
            setOnline(frame.online);
            setReads(
              Object.fromEntries(
                frame.conversations.map((conversation) => [
                  conversation.id,
                  Object.fromEntries(
                    conversation.reads.map((read) => [read.id, read.seq]),
                  ),
                ]),
              ),
            );

            const preferred =
              frame.conversations.find((item) => item.kind === "lobby") ??
              frame.conversations[0];
            const activeIdNow = activeRef.current ?? preferred?.id ?? null;

            setUnread(
              Object.fromEntries(
                frame.conversations.map((conversation) => [
                  conversation.id,
                  conversation.id === activeIdNow ? 0 : conversation.unread,
                ]),
              ),
            );

            // Sayfa yenilenmişse kuyrukta bekleyen mesajları yeniden göster.
            if (outboxRef.current.length > 0) {
              setMessagesByConv((previous) => {
                const next = { ...previous };
                for (const item of outboxRef.current) {
                  const list = next[item.conversationId] ?? [];
                  if (list.some((message) => message.clientId === item.clientId)) {
                    continue;
                  }
                  next[item.conversationId] = [
                    ...list,
                    {
                      key: `pending:${item.clientId}`,
                      clientId: item.clientId,
                      sender: frame.user,
                      body: item.body,
                      at: item.at,
                      pending: true,
                    },
                  ];
                }
                return next;
              });
            }

            if (activeIdNow) {
              setActiveId((current) => current ?? activeIdNow);
              void ensureHistory(activeIdNow);
            }

            // Resume: bağlantı yokken kaçan mesajları tamamla.
            for (const conversation of frame.conversations) {
              void resumeConversation(conversation.id, conversation.lastSeq);
            }
            if (activeIdNow) {
              const activeConversation = frame.conversations.find(
                (conversation) => conversation.id === activeIdNow,
              );
              if (activeConversation) {
                sendRead(activeIdNow, activeConversation.lastSeq);
              }
            }

            // Onay bekleyen giden mesajları gönder (sunucu client_msg_id ile dedupe eder).
            flushOutbox();
            break;
          }

          case "presence":
            setOnline(frame.online);
            break;

          case "msg": {
            const message = mapEvent(frame);
            const conversationId = frame.conversation_id;

            // Ack: kuyrukta bekleyen aynı client_msg_id varsa düş.
            if (
              outboxRef.current.some(
                (item) => item.clientId === frame.client_msg_id,
              )
            ) {
              updateOutbox(
                outboxRef.current.filter(
                  (item) => item.clientId !== frame.client_msg_id,
                ),
              );
            }

            setMessagesByConv((previous) => ({
              ...previous,
              [conversationId]: mergeMessages(
                previous[conversationId] ?? [],
                [message],
              ),
            }));

            setConversations((previous) =>
              previous.map((conversation) =>
                conversation.id === conversationId
                  ? {
                      ...conversation,
                      lastSeq: Math.max(conversation.lastSeq, frame.seq),
                      lastMessage: {
                        body: frame.body,
                        at: frame.at,
                        senderName: frame.sender.name,
                      },
                    }
                  : conversation,
              ),
            );

            if (activeRef.current === conversationId) {
              sendRead(conversationId, frame.seq);
            } else {
              setUnread((previous) => ({
                ...previous,
                [conversationId]: (previous[conversationId] ?? 0) + 1,
              }));

              const conversation = conversationsRef.current.find(
                (item) => item.id === conversationId,
              );
              const title =
                conversation?.kind === "lobby"
                  ? "# lobby"
                  : conversation?.peer?.name ??
                    conversation?.title ??
                    "Yeni mesaj";

              setToasts((previous) =>
                [
                  ...previous,
                  {
                    id: uuid(),
                    conversationId,
                    title,
                    senderName: frame.sender.name,
                    body: frame.body,
                  },
                ].slice(-3),
              );
            }
            break;
          }

          case "read": {
            if (frame.user_id === meRef.current?.id) break;
            setReads((previous) => {
              const current = previous[frame.conversation_id] ?? {};
              if ((current[frame.user_id] ?? 0) >= frame.seq) return previous;
              return {
                ...previous,
                [frame.conversation_id]: {
                  ...current,
                  [frame.user_id]: frame.seq,
                },
              };
            });
            break;
          }

          case "typing": {
            if (frame.user.id === meRef.current?.id) break;
            setTyping((previous) => {
              const current = { ...(previous[frame.conversation_id] ?? {}) };
              if (frame.typing) {
                current[frame.user.id] = {
                  name: frame.user.name,
                  until: Date.now() + 5000,
                };
              } else if (current[frame.user.id]) {
                delete current[frame.user.id];
              } else {
                return previous;
              }

              const next = { ...previous };
              if (Object.keys(current).length > 0) {
                next[frame.conversation_id] = current;
              } else {
                delete next[frame.conversation_id];
              }
              return next;
            });
            break;
          }

          case "conversation": {
            setConversations((previous) =>
              upsertConversation(previous, frame.conversation),
            );
            setReads((previous) => ({
              ...previous,
              [frame.conversation.id]: Object.fromEntries(
                frame.conversation.reads.map((read) => [read.id, read.seq]),
              ),
            }));
            break;
          }

          case "reconnect":
            setStatus("reconnecting");
            break;

          default:
            break;
        }
      },
    });

    socketRef.current = socket;
    socket.connect();

    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [ensureHistory, sendRead, resumeConversation, flushOutbox, updateOutbox]);

  // Bağlantı kurulunca kimliğimizi bildir.
  useEffect(() => {
    if (status !== "online" || !socketRef.current) return;
    socketRef.current.send({
      v: 1,
      t: "hello",
      device_id: deviceId,
      name: nickRef.current,
    });
  }, [status]);

  const setNick = useCallback((value: string) => {
    const clean = value.slice(0, 32);
    setNickState(clean);
    try {
      localStorage.setItem(NICK_KEY, clean);
    } catch {
      // yoksay
    }
    if (clean.trim()) {
      socketRef.current?.send({
        v: 1,
        t: "hello",
        device_id: deviceId,
        name: clean.trim(),
      });
    }
  }, []);

  const send = useCallback(
    (body: string) => {
      const text = body.trim();
      const conversationId = activeRef.current;
      if (!text || !conversationId || !me) return;

      const clientId = uuid();
      const at = new Date().toISOString();
      const optimistic: ChatMessage = {
        key: `pending:${clientId}`,
        clientId,
        sender: me,
        body: text,
        at,
        pending: true,
      };

      setMessagesByConv((previous) => ({
        ...previous,
        [conversationId]: [...(previous[conversationId] ?? []), optimistic],
      }));

      // Ack gelene kadar kuyrukta tut. Bağlantı yoksa bir sonraki ready'de gider.
      const nextOutbox = [
        ...outboxRef.current,
        { conversationId, clientId, body: text, at },
      ].slice(-100);
      updateOutbox(nextOutbox);

      socketRef.current?.send({
        v: 1,
        t: "chat",
        conversation_id: conversationId,
        client_msg_id: clientId,
        body: text,
      });

      if (typingStopTimerRef.current !== null) {
        window.clearTimeout(typingStopTimerRef.current);
        typingStopTimerRef.current = null;
      }
      sendTypingState(false);
    },
    [me, updateOutbox, sendTypingState],
  );

  const startDm = useCallback(
    async (peerUserId: string) => {
      try {
        setError(null);
        const result = await api.startDm(deviceId, peerUserId);
        if (result.conversation) {
          setConversations((previous) =>
            upsertConversation(previous, result.conversation!),
          );
          selectConversation(result.conversation.id);
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "DM açılamadı");
      }
    },
    [selectConversation],
  );

  const loadOlder = useCallback(async () => {
    const conversationId = activeRef.current;
    if (!conversationId) return;

    const current = messagesByConv[conversationId] ?? [];
    const oldestSeq = current.find((message) => message.seq)?.seq;
    if (!oldestSeq) return;

    try {
      const data = await api.messages(deviceId, conversationId, oldestSeq);
      setMessagesByConv((previous) => ({
        ...previous,
        [conversationId]: mergeMessages(
          previous[conversationId] ?? [],
          data.messages.map(mapEvent),
        ),
      }));
      setHasMore((previous) => ({
        ...previous,
        [conversationId]: data.hasMore,
      }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "geçmiş yüklenemedi");
    }
  }, [messagesByConv]);

  const messages = activeId ? (messagesByConv[activeId] ?? []) : [];
  const activeConversation =
    conversations.find((conversation) => conversation.id === activeId) ?? null;

  const typingUsers = activeId
    ? Object.values(typing[activeId] ?? {})
        .filter((entry) => entry.until > Date.now())
        .map((entry) => entry.name)
    : [];

  const totalUnread = Object.values(unread).reduce(
    (sum, count) => sum + count,
    0,
  );

  useEffect(() => {
    document.title = totalUnread > 0 ? `(${totalUnread}) Pulse` : "Pulse";
  }, [totalUnread]);

  return {
    status,
    me,
    instanceId,
    conversations,
    online,
    activeId,
    activeConversation,
    messages,
    unread,
    hasMore: activeId ? Boolean(hasMore[activeId]) : false,
    queued,
    nick,
    setNick,
    selectConversation,
    send,
    startDm,
    loadOlder,
    error,
    reads: activeId ? (reads[activeId] ?? {}) : {},
    typingUsers,
    notifyTyping,
    toasts,
    dismissToast,
  };
}
