import { z } from "zod";

/**
 * Tek bir sayı ile sürümlenen tel protokolü.
 * v alanı ileride geriye uyumlu geçiş için var.
 */
export const PROTOCOL_VERSION = 1 as const;

const base = { v: z.literal(PROTOCOL_VERSION) };

/** İstemciden sunucuya giden frame'ler (runtime doğrulanır). */
export const clientFrameSchema = z.discriminatedUnion("t", [
  z.object({
    ...base,
    t: z.literal("hello"),
    device_id: z.uuid(),
    name: z.string().trim().min(1).max(32),
  }),
  z.object({
    ...base,
    t: z.literal("chat"),
    conversation_id: z.uuid(),
    client_msg_id: z.uuid(),
    body: z.string().trim().min(1).max(4000),
  }),
  z.object({
    ...base,
    t: z.literal("read"),
    conversation_id: z.uuid(),
    seq: z.number().int().nonnegative(),
  }),
  z.object({
    ...base,
    t: z.literal("typing"),
    conversation_id: z.uuid(),
    typing: z.boolean(),
  }),
  z.object({
    ...base,
    t: z.literal("ping"),
  }),
]);

export type ClientFrame = z.infer<typeof clientFrameSchema>;
export type HelloFrame = Extract<ClientFrame, { t: "hello" }>;
export type ChatFrame = Extract<ClientFrame, { t: "chat" }>;
export type ReadFrame = Extract<ClientFrame, { t: "read" }>;

export type ConversationKind = "lobby" | "dm" | "group";

export type Peer = { id: string; name: string };

export type OnlineUser = { id: string; name: string };

/** Bir üyenin okundu işareti: bu kullanıcı `seq`'e kadar okudu. */
export type ReadState = Peer & { seq: number };

export type ConversationSummary = {
  id: string;
  kind: ConversationKind;
  title: string | null;
  lastSeq: number;
  unread: number;
  peer: Peer | null;
  /** Diğer üyelerin son okundu seq'i (kendim hariç). */
  reads: ReadState[];
  lastMessage: { body: string; at: string; senderName: string } | null;
};

/** Sunucudan istemciye giden frame'ler. */
export type ServerFrame =
  | {
      v: typeof PROTOCOL_VERSION;
      t: "ready";
      connection_id: string;
      instance_id: string;
      user: Peer;
      conversations: ConversationSummary[];
      online: OnlineUser[];
      server_time: string;
    }
  | {
      v: typeof PROTOCOL_VERSION;
      t: "presence";
      online: OnlineUser[];
      at: string;
    }
  | {
      v: typeof PROTOCOL_VERSION;
      t: "msg";
      conversation_id: string;
      id: string;
      seq: number;
      client_msg_id: string;
      sender: Peer;
      body: string;
      at: string;
    }
  | {
      v: typeof PROTOCOL_VERSION;
      t: "conversation";
      conversation: ConversationSummary;
    }
  | {
      v: typeof PROTOCOL_VERSION;
      t: "read";
      conversation_id: string;
      user_id: string;
      seq: number;
    }
  | {
      v: typeof PROTOCOL_VERSION;
      t: "typing";
      conversation_id: string;
      user: Peer;
      typing: boolean;
      at: string;
    }
  | { v: typeof PROTOCOL_VERSION; t: "pong"; at: number }
  | { v: typeof PROTOCOL_VERSION; t: "error"; code: string; message: string }
  | {
      v: typeof PROTOCOL_VERSION;
      t: "reconnect";
      reason: string;
      delay_ms: number;
    };

export type ChatEvent = Extract<ServerFrame, { t: "msg" }>;
