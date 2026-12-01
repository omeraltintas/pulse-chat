import { randomUUID } from "node:crypto";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { createClient } from "redis";
import { WebSocket, WebSocketServer } from "ws";
import { z } from "zod";
import {
  Store,
  type ConversationView,
  type MessageView,
} from "@chat/db";
import {
  PROTOCOL_VERSION,
  clientFrameSchema,
  type ConversationSummary,
  type OnlineUser,
  type Peer,
  type ServerFrame,
} from "@chat/protocol";

const PORT = Number(process.env.PORT ?? 3001);
const INSTANCE_ID = process.env.INSTANCE_ID ?? os.hostname().slice(0, 8);
const GIT_SHA = (process.env.GIT_SHA ?? "dev").slice(0, 12);
const PUBLIC_ORIGIN = process.env.PUBLIC_ORIGIN ?? "";
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS ?? 25_000);
const MAX_BUFFERED_BYTES = Number(process.env.MAX_BUFFERED_BYTES ?? 1_000_000);
const DATABASE_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
const STARTED_AT = new Date().toISOString();

if (!DATABASE_URL) throw new Error("DATABASE_URL tanımlı değil");

const store = new Store(DATABASE_URL);
const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? "info" } });

type Client = {
  socketId: string;
  socket: WebSocket;
  user: Peer | null;
  deviceId: string | null;
  rooms: Set<string>;
  alive: boolean;
};

const clients = new Set<Client>();
const byUser = new Map<string, Set<Client>>();
const rooms = new Map<string, Set<Client>>();

// Diğer instance'ların presence anlık görüntüleri: instance -> son durum.
const remotePresence = new Map<string, { at: number; users: OnlineUser[] }>();

function send(client: Client, frame: ServerFrame): void {
  if (client.socket.readyState !== WebSocket.OPEN) return;
  if (client.socket.bufferedAmount > MAX_BUFFERED_BYTES) {
    app.log.warn(
      { instance: INSTANCE_ID, socket: client.socketId },
      "slow consumer, dropping frame",
    );
    return;
  }
  client.socket.send(JSON.stringify(frame));
}

function broadcast(frame: ServerFrame): void {
  for (const client of clients) send(client, frame);
}

function broadcastToRoom(conversationId: string, frame: ServerFrame): void {
  const room = rooms.get(conversationId);
  if (!room) return;
  for (const client of room) send(client, frame);
}

function onlineUsers(): OnlineUser[] {
  const unique = new Map<string, OnlineUser>();
  for (const client of clients) {
    if (client.user) {
      unique.set(client.user.id, { id: client.user.id, name: client.user.name });
    }
  }
  return [...unique.values()];
}

/** Bu instance + diğer instance'lardaki kullanıcıların birleşimi. */
function mergedOnline(): OnlineUser[] {
  const unique = new Map<string, OnlineUser>();
  for (const user of onlineUsers()) unique.set(user.id, user);
  for (const entry of remotePresence.values()) {
    for (const user of entry.users) unique.set(user.id, user);
  }
  return [...unique.values()];
}

function presenceFrame(): ServerFrame {
  return {
    v: PROTOCOL_VERSION,
    t: "presence",
    online: mergedOnline(),
    at: new Date().toISOString(),
  };
}

function clientsOfUser(userId: string): Client[] {
  return [...(byUser.get(userId) ?? [])];
}

function joinRoom(client: Client, conversationId: string): void {
  client.rooms.add(conversationId);
  let room = rooms.get(conversationId);
  if (!room) {
    room = new Set();
    rooms.set(conversationId, room);
  }
  room.add(client);
}

function leaveAllRooms(client: Client): void {
  for (const conversationId of client.rooms) {
    const room = rooms.get(conversationId);
    room?.delete(client);
    if (room && room.size === 0) rooms.delete(conversationId);
  }
  client.rooms.clear();
}

function toSummary(view: ConversationView): ConversationSummary {
  return {
    id: view.id,
    kind: view.kind,
    title: view.title,
    lastSeq: view.lastSeq,
    unread: view.unread,
    peer: view.peer,
    reads: view.reads,
    lastMessage: view.lastMessage,
  };
}

function toMessageFrame(message: MessageView): ServerFrame {
  return {
    v: PROTOCOL_VERSION,
    t: "msg",
    conversation_id: message.conversationId,
    id: message.id,
    seq: message.seq,
    client_msg_id: message.clientMsgId,
    sender: { id: message.senderId, name: message.senderName },
    body: message.body,
    at: message.createdAt.toISOString(),
  };
}

function errorFrame(code: string, message: string): ServerFrame {
  return { v: PROTOCOL_VERSION, t: "error", code, message };
}

// ---------- Redis ----------

const pub = createClient({ url: REDIS_URL });
const sub = pub.duplicate();

pub.on("error", (error) =>
  app.log.error({ err: error, instance: INSTANCE_ID }, "redis publisher error"),
);
sub.on("error", (error) =>
  app.log.error({ err: error, instance: INSTANCE_ID }, "redis subscriber error"),
);

await Promise.all([pub.connect(), sub.connect()]);

function parseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function publish(channel: string, payload: unknown): Promise<void> {
  try {
    await pub.publish(channel, JSON.stringify(payload));
  } catch (error) {
    app.log.error({ err: error, channel }, "redis publish failed");
    throw error;
  }
}

async function publishPresence(): Promise<void> {
  try {
    await publish("chat:presence", {
      instance: INSTANCE_ID,
      users: onlineUsers(),
      at: Date.now(),
    });
  } catch {
    // publish zaten logladı; presence kritik değil.
  }
}

let presenceTimer: NodeJS.Timeout | null = null;

/** Presence değişimlerini 120 ms'de birleştirip yayınlar. */
function schedulePresence(): void {
  if (presenceTimer) return;
  presenceTimer = setTimeout(() => {
    presenceTimer = null;
    void publishPresence();
  }, 120);
  presenceTimer.unref();
}

// ---------- HTTP ----------

app.get("/healthz", async (_request, reply) => {
  const status = { db: "ok", redis: "ok" };

  try {
    await store.pool.query("select 1");
  } catch (error) {
    status.db = "down";
    app.log.error({ err: error }, "database health check failed");
  }

  try {
    await pub.ping();
  } catch (error) {
    status.redis = "down";
    app.log.error({ err: error }, "redis health check failed");
  }

  if (status.db !== "ok" || status.redis !== "ok") {
    return reply.code(503).send({ status: "degraded", ...status, instance: INSTANCE_ID });
  }

  return {
    status: "ok",
    instance: INSTANCE_ID,
    uptime_s: Math.round(process.uptime()),
    connections: clients.size,
    ...status,
  };
});

app.get("/version", async () => ({
  sha: GIT_SHA,
  instance: INSTANCE_ID,
  started_at: STARTED_AT,
  node: process.version,
}));

const deviceQuery = z.object({ device_id: z.uuid() });

app.get("/api/conversations", async (request, reply) => {
  const parsed = deviceQuery.safeParse(request.query);
  if (!parsed.success) {
    return reply.code(400).send({ error: "device_id gerekli" });
  }

  const user = await store.getUserByDeviceId(parsed.data.device_id);
  if (!user) return reply.code(404).send({ error: "kullanıcı bulunamadı" });

  const conversations = await store.listConversations(user.id);
  return { conversations: conversations.map(toSummary) };
});

const messagesParams = z.object({ id: z.uuid() });
const messagesQuery = z.object({
  device_id: z.uuid(),
  before_seq: z.coerce.number().int().positive().optional(),
  after_seq: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

app.get("/api/conversations/:id/messages", async (request, reply) => {
  const params = messagesParams.safeParse(request.params);
  const query = messagesQuery.safeParse(request.query);
  if (!params.success || !query.success) {
    return reply.code(400).send({ error: "geçersiz istek" });
  }

  const user = await store.getUserByDeviceId(query.data.device_id);
  if (!user) return reply.code(404).send({ error: "kullanıcı bulunamadı" });

  const member = await store.isMember(user.id, params.data.id);
  if (!member) return reply.code(403).send({ error: "bu konuşmanın üyesi değil" });

  const limit = query.data.limit ?? 50;
  const rows = await store.listMessages(params.data.id, {
    beforeSeq: query.data.before_seq,
    afterSeq: query.data.after_seq,
    limit,
  });

  return {
    messages: rows.map(toMessageFrame),
    hasMore: rows.length === limit,
  };
});

const dmBody = z.object({
  device_id: z.uuid(),
  peer_user_id: z.uuid(),
});

app.post("/api/dm", async (request, reply) => {
  const parsed = dmBody.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: "device_id ve peer_user_id gerekli" });
  }

  const user = await store.getUserByDeviceId(parsed.data.device_id);
  if (!user) return reply.code(404).send({ error: "kullanıcı bulunamadı" });

  const result = await store.getOrCreateDm(user.id, parsed.data.peer_user_id);
  if (!result) {
    return reply
      .code(404)
      .send({ error: "karşı taraf bulunamadı veya kendinle DM açamazsın" });
  }

  const [mine, theirs] = await Promise.all([
    store.getConversationForUser(user.id, result.conversationId),
    store.getConversationForUser(result.peer.id, result.conversationId),
  ]);

  // Hangi instance'a bağlı olurlarsa olsunlar haberdar olsunlar.
  if (mine) {
    await publish(`chat:user:${user.id}`, {
      frame: {
        v: PROTOCOL_VERSION,
        t: "conversation",
        conversation: mine,
      },
    });
  }

  if (theirs) {
    await publish(`chat:user:${result.peer.id}`, {
      frame: {
        v: PROTOCOL_VERSION,
        t: "conversation",
        conversation: theirs,
      },
    });
  }

  return { conversation: mine, peer: result.peer };
});

// ---------- WebSocket ----------

const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

app.server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname !== "/ws") {
    socket.destroy();
    return;
  }

  const origin = req.headers.origin;
  if (PUBLIC_ORIGIN && origin && origin !== PUBLIC_ORIGIN) {
    app.log.warn({ origin, expected: PUBLIC_ORIGIN }, "ws origin rejected");
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws) => {
  const client: Client = {
    socketId: randomUUID(),
    socket: ws,
    user: null,
    deviceId: null,
    rooms: new Set(),
    alive: true,
  };
  clients.add(client);

  app.log.info(
    { instance: INSTANCE_ID, socket: client.socketId },
    "ws connected",
  );

  ws.on("pong", () => {
    client.alive = true;
  });

  ws.on("message", (raw) => {
    void handleMessage(client, raw.toString()).catch((error) => {
      app.log.error({ err: error, socket: client.socketId }, "message failed");
      send(client, errorFrame("internal", "beklenmeyen bir hata oluştu"));
    });
  });

  ws.on("close", () => {
    clients.delete(client);
    if (client.user) {
      const set = byUser.get(client.user.id);
      set?.delete(client);
      if (set && set.size === 0) byUser.delete(client.user.id);
    }
    leaveAllRooms(client);
    app.log.info(
      { socket: client.socketId, user: client.user?.id ?? null },
      "ws closed",
    );
    broadcast(presenceFrame());
    schedulePresence();
  });

  ws.on("error", (err) =>
    app.log.warn({ err, socket: client.socketId }, "ws error"),
  );
});

async function handleMessage(client: Client, raw: string): Promise<void> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    send(client, errorFrame("invalid_json", "Frame geçerli JSON değil"));
    return;
  }

  const parsed = clientFrameSchema.safeParse(json);
  if (!parsed.success) {
    send(
      client,
      errorFrame(
        "invalid_frame",
        parsed.error.issues[0]?.message ?? "Geçersiz frame",
      ),
    );
    return;
  }

  const frame = parsed.data;

  if (frame.t === "ping") {
    send(client, { v: PROTOCOL_VERSION, t: "pong", at: Date.now() });
    return;
  }

  if (frame.t === "hello") {
    const user = await store.upsertUser(frame.device_id, frame.name);
    await store.joinLobby(user.id);

    // Yeniden hello (isim değişikliği) durumunda eski oda kayıtlarını temizle.
    leaveAllRooms(client);

    client.user = { id: user.id, name: user.displayName };
    client.deviceId = user.deviceId;

    let set = byUser.get(user.id);
    if (!set) {
      set = new Set();
      byUser.set(user.id, set);
    }
    set.add(client);

    const conversationIds = await store.listConversationIds(user.id);
    for (const conversationId of conversationIds) {
      joinRoom(client, conversationId);
    }

    const conversations = await store.listConversations(user.id);

    send(client, {
      v: PROTOCOL_VERSION,
      t: "ready",
      connection_id: client.socketId,
      instance_id: INSTANCE_ID,
      user: { id: user.id, name: user.displayName },
      conversations: conversations.map(toSummary),
      online: mergedOnline(),
      server_time: new Date().toISOString(),
    });

    broadcast(presenceFrame());
    schedulePresence();
    app.log.info(
      { socket: client.socketId, user: user.id, conversations: conversations.length },
      "hello",
    );
    return;
  }

  if (!client.user) {
    send(client, errorFrame("hello_required", "Önce hello gönder"));
    return;
  }

  if (frame.t === "chat") {
    if (!client.rooms.has(frame.conversation_id)) {
      send(client, errorFrame("forbidden", "Bu konuşmanın üyesi değilsin"));
      return;
    }

    const { duplicate, message } = await store.appendMessage({
      conversationId: frame.conversation_id,
      senderId: client.user.id,
      clientMsgId: frame.client_msg_id,
      body: frame.body,
    });

    const out = toMessageFrame(message);
    if (duplicate) {
      // Retry edilen mesaj: yalnızca gönderene gerçek seq'i bildir.
      send(client, out);
    } else {
      // Fanout: kendi instance dahil her instance odasına dağıtır.
      await publish(`chat:conv:${frame.conversation_id}`, out);
    }
    return;
  }

  if (frame.t === "read") {
    if (!client.rooms.has(frame.conversation_id)) {
      send(client, errorFrame("forbidden", "Bu konuşmanın üyesi değilsin"));
      return;
    }

    await store.markRead(client.user.id, frame.conversation_id, frame.seq);
    await publish(`chat:conv:${frame.conversation_id}`, {
      v: PROTOCOL_VERSION,
      t: "read",
      conversation_id: frame.conversation_id,
      user_id: client.user.id,
      seq: frame.seq,
    });
    return;
  }

  if (frame.t === "typing") {
    if (!client.rooms.has(frame.conversation_id)) return;

    await publish(`chat:conv:${frame.conversation_id}`, {
      v: PROTOCOL_VERSION,
      t: "typing",
      conversation_id: frame.conversation_id,
      user: { id: client.user.id, name: client.user.name },
      typing: frame.typing,
      at: new Date().toISOString(),
    });
  }
}

// ---------- Pub/Sub abonelikleri ----------

await sub.pSubscribe("chat:conv:*", (message, channel) => {
  const conversationId = channel.slice("chat:conv:".length);
  const frame = parseJson<ServerFrame>(message);
  if (!frame || frame.t === "error" || frame.t === "ready") return;
  if (frame.t === "msg" && frame.conversation_id !== conversationId) return;
  broadcastToRoom(conversationId, frame);
});

await sub.pSubscribe("chat:user:*", (message, channel) => {
  const userId = channel.slice("chat:user:".length);
  const payload = parseJson<{ frame: ServerFrame }>(message);
  if (!payload?.frame) return;

  for (const client of clientsOfUser(userId)) {
    if (payload.frame.t === "conversation") {
      joinRoom(client, payload.frame.conversation.id);
    }
    send(client, payload.frame);
  }
});

await sub.subscribe("chat:presence", (message) => {
  const payload = parseJson<{
    instance: string;
    users: OnlineUser[];
    at: number;
  }>(message);
  if (!payload || payload.instance === INSTANCE_ID) return;

  remotePresence.set(payload.instance, {
    at: Date.now(),
    users: Array.isArray(payload.users) ? payload.users : [],
  });
  broadcast(presenceFrame());
});

// ---------- Zamanlayıcılar ----------

const heartbeat = setInterval(() => {
  for (const client of clients) {
    if (!client.alive) {
      app.log.warn({ socket: client.socketId }, "heartbeat timeout");
      client.socket.terminate();
      clients.delete(client);
      continue;
    }
    client.alive = false;
    client.socket.ping();
  }
}, HEARTBEAT_MS);
heartbeat.unref();

const presenceInterval = setInterval(() => {
  void publishPresence();

  const cutoff = Date.now() - 35_000;
  let changed = false;
  for (const [instance, snapshot] of remotePresence) {
    if (snapshot.at < cutoff) {
      remotePresence.delete(instance);
      changed = true;
    }
  }
  if (changed) broadcast(presenceFrame());
}, 10_000);
presenceInterval.unref();

await app.listen({ port: PORT, host: "0.0.0.0" });
app.log.info(
  { port: PORT, instance: INSTANCE_ID, sha: GIT_SHA, redis: REDIS_URL },
  "gateway listening",
);

void publishPresence();

let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal, connections: clients.size }, "shutting down");

  clearInterval(heartbeat);
  clearInterval(presenceInterval);
  if (presenceTimer) clearTimeout(presenceTimer);

  for (const client of clients) {
    send(client, {
      v: PROTOCOL_VERSION,
      t: "reconnect",
      reason: "deploy",
      delay_ms: 1500,
    });
    client.socket.close(1001, "server shutting down");
  }

  // Diğer instance'lar presence'ımızı hemen düşürsün.
  try {
    await publish("chat:presence", {
      instance: INSTANCE_ID,
      users: [],
      at: Date.now(),
    });
  } catch {
    // yoksay
  }

  await delay(300);
  wss.close();
  await app.close();
  await Promise.allSettled([sub.quit(), pub.quit()]);
  await store.close();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
