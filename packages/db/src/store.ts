import { and, asc, desc, eq, gt, lt, sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";
import {
  conversationMembers,
  conversations,
  messages,
  users,
} from "./schema.js";

type Schema = typeof schema;

export type DbUser = {
  id: string;
  deviceId: string;
  displayName: string;
};

export type ConversationKind = "lobby" | "dm" | "group";

export type ConversationView = {
  id: string;
  kind: ConversationKind;
  title: string | null;
  lastSeq: number;
  lastReadSeq: number;
  unread: number;
  peer: { id: string; name: string } | null;
  /** Kendim hariç diğer üyelerin son okundu seq'i. */
  reads: { id: string; name: string; seq: number }[];
  lastMessage: { body: string; at: string; senderName: string } | null;
};

export type MessageView = {
  id: string;
  conversationId: string;
  seq: number;
  senderId: string;
  senderName: string;
  clientMsgId: string;
  body: string;
  createdAt: Date;
};

export class Store {
  readonly pool: Pool;
  private readonly db: NodePgDatabase<Schema>;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10 });
    this.db = drizzle(this.pool, { schema });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async upsertUser(deviceId: string, displayName: string): Promise<DbUser> {
    const [row] = await this.db
      .insert(users)
      .values({ deviceId, displayName })
      .onConflictDoUpdate({
        target: users.deviceId,
        set: { displayName, lastSeenAt: new Date() },
      })
      .returning({
        id: users.id,
        deviceId: users.deviceId,
        displayName: users.displayName,
      });

    if (!row) throw new Error("upsertUser returned no row");
    return row;
  }

  async getLobby(): Promise<{ id: string; lastSeq: number }> {
    const [row] = await this.db
      .select({ id: conversations.id, lastSeq: conversations.lastSeq })
      .from(conversations)
      .where(eq(conversations.kind, "lobby"))
      .limit(1);

    if (!row) throw new Error("lobby conversation missing");
    return row;
  }

  async joinLobby(userId: string): Promise<void> {
    const lobby = await this.getLobby();
    // Yeni üye geçmişi okunmamış saymasın: mevcut seq'ten başlat.
    await this.db
      .insert(conversationMembers)
      .values({
        conversationId: lobby.id,
        userId,
        lastReadSeq: lobby.lastSeq,
      })
      .onConflictDoNothing();
  }

  async getUserByDeviceId(deviceId: string): Promise<DbUser | null> {
    const [row] = await this.db
      .select({
        id: users.id,
        deviceId: users.deviceId,
        displayName: users.displayName,
      })
      .from(users)
      .where(eq(users.deviceId, deviceId))
      .limit(1);

    return row ?? null;
  }

  async listConversationIds(userId: string): Promise<string[]> {    const rows = await this.db
      .select({ id: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(eq(conversationMembers.userId, userId));

    return rows.map((row) => row.id);
  }

  async listConversations(userId: string): Promise<ConversationView[]> {
    const rows = await this.db
      .select({
        id: conversations.id,
        kind: conversations.kind,
        title: conversations.title,
        lastSeq: conversations.lastSeq,
        lastReadSeq: conversationMembers.lastReadSeq,
        createdAt: conversations.createdAt,
      })
      .from(conversationMembers)
      .innerJoin(
        conversations,
        eq(conversations.id, conversationMembers.conversationId),
      )
      .where(eq(conversationMembers.userId, userId));

    if (rows.length === 0) return [];

    const ids = rows.map((row) => row.id);

    const lastMessages = await this.pool.query<{
      conversation_id: string;
      body: string;
      created_at: Date;
      display_name: string;
    }>(
      `select distinct on (m.conversation_id)
              m.conversation_id, m.body, m.created_at, u.display_name
         from messages m
         join users u on u.id = m.sender_id
        where m.conversation_id = any($1::uuid[])
        order by m.conversation_id, m.seq desc`,
      [ids],
    );

    const peers = await this.pool.query<{
      conversation_id: string;
      id: string;
      display_name: string;
      last_read_seq: string;
    }>(
      `select cm.conversation_id, u.id, u.display_name, cm.last_read_seq
         from conversation_members cm
         join users u on u.id = cm.user_id
        where cm.conversation_id = any($1::uuid[])
          and cm.user_id <> $2`,
      [ids, userId],
    );

    const lastByConversation = new Map(
      lastMessages.rows.map((row) => [row.conversation_id, row]),
    );
    const peerByConversation = new Map(
      peers.rows.map((row) => [row.conversation_id, row]),
    );
    const readsByConversation = new Map<
      string,
      { id: string; name: string; seq: number }[]
    >();
    for (const row of peers.rows) {
      const list = readsByConversation.get(row.conversation_id) ?? [];
      list.push({
        id: row.id,
        name: row.display_name,
        seq: Number(row.last_read_seq),
      });
      readsByConversation.set(row.conversation_id, list);
    }

    const views: ConversationView[] = rows.map((row) => {
      const last = lastByConversation.get(row.id);
      const peer = peerByConversation.get(row.id);

      return {
        id: row.id,
        kind: row.kind as ConversationKind,
        title: row.title,
        lastSeq: row.lastSeq,
        lastReadSeq: row.lastReadSeq,
        unread: Math.max(0, row.lastSeq - row.lastReadSeq),
        peer: peer ? { id: peer.id, name: peer.display_name } : null,
        reads: readsByConversation.get(row.id) ?? [],
        lastMessage: last
          ? {
              body: last.body,
              at: last.created_at.toISOString(),
              senderName: last.display_name,
            }
          : null,
      };
    });

    views.sort((a, b) => {
      if (a.kind === "lobby" && b.kind !== "lobby") return -1;
      if (b.kind === "lobby" && a.kind !== "lobby") return 1;
      const aAt = a.lastMessage ? Date.parse(a.lastMessage.at) : 0;
      const bAt = b.lastMessage ? Date.parse(b.lastMessage.at) : 0;
      return bAt - aAt;
    });

    return views;
  }

  async getConversationForUser(
    userId: string,
    conversationId: string,
  ): Promise<ConversationView | null> {
    const all = await this.listConversations(userId);
    return all.find((conversation) => conversation.id === conversationId) ?? null;
  }

  async isMember(userId: string, conversationId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ conversationId: conversationMembers.conversationId })
      .from(conversationMembers)
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      )
      .limit(1);

    return Boolean(row);
  }

  async listMessages(
    conversationId: string,
    options: { beforeSeq?: number; afterSeq?: number; limit?: number } = {},
  ): Promise<MessageView[]> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    // afterSeq: yeniden bağlanan istemci için "eksik olanları" artan sırada getir.
    const resuming = typeof options.afterSeq === "number" && options.afterSeq >= 0;
    const conditions = [eq(messages.conversationId, conversationId)];
    if (resuming) {
      conditions.push(gt(messages.seq, options.afterSeq!));
    } else if (options.beforeSeq && options.beforeSeq > 0) {
      conditions.push(lt(messages.seq, options.beforeSeq));
    }

    const rows = await this.db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        seq: messages.seq,
        senderId: messages.senderId,
        senderName: users.displayName,
        clientMsgId: messages.clientMsgId,
        body: messages.body,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoin(users, eq(users.id, messages.senderId))
      .where(and(...conditions))
      .orderBy(resuming ? asc(messages.seq) : desc(messages.seq))
      .limit(limit);

    return resuming ? rows : rows.reverse();
  }

  async appendMessage(input: {
    conversationId: string;
    senderId: string;
    clientMsgId: string;
    body: string;
  }): Promise<{ duplicate: boolean; message: MessageView }> {
    try {
      return await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          seq: messages.seq,
          senderId: messages.senderId,
          senderName: users.displayName,
          clientMsgId: messages.clientMsgId,
          body: messages.body,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .innerJoin(users, eq(users.id, messages.senderId))
        .where(
          and(
            eq(messages.conversationId, input.conversationId),
            eq(messages.clientMsgId, input.clientMsgId),
          ),
        )
        .limit(1);

      if (existing) {
        return { duplicate: true, message: existing };
      }

      const [conversation] = await tx
        .update(conversations)
        .set({ lastSeq: sql<number>`${conversations.lastSeq} + 1` })
        .where(eq(conversations.id, input.conversationId))
        .returning({ seq: conversations.lastSeq });

      if (!conversation) throw new Error("conversation not found");

      const [row] = await tx
        .insert(messages)
        .values({
          conversationId: input.conversationId,
          seq: conversation.seq,
          senderId: input.senderId,
          clientMsgId: input.clientMsgId,
          body: input.body,
        })
        .returning({
          id: messages.id,
          conversationId: messages.conversationId,
          seq: messages.seq,
          senderId: messages.senderId,
          clientMsgId: messages.clientMsgId,
          body: messages.body,
          createdAt: messages.createdAt,
        });

      if (!row) throw new Error("message insert returned no row");

      const [sender] = await tx
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, input.senderId))
        .limit(1);

      // Gönderen kendi mesajını okumuş sayılır.
      await tx
        .update(conversationMembers)
        .set({ lastReadSeq: conversation.seq })
        .where(
          and(
            eq(conversationMembers.conversationId, input.conversationId),
            eq(conversationMembers.userId, input.senderId),
          ),
        );

      return {
        duplicate: false,
        message: { ...row, senderName: sender?.displayName ?? "bilinmeyen" },
      };
      });
    } catch (error) {
      // Aynı client_msg_id eşzamanlı iki kez gelirse unique index 23505 verir.
      // Kazanan transaction commit ettiği için mevcut satırı okuyup dönebiliriz.
      if ((error as { code?: string }).code === "23505") {
        const [existing] = await this.db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            seq: messages.seq,
            senderId: messages.senderId,
            senderName: users.displayName,
            clientMsgId: messages.clientMsgId,
            body: messages.body,
            createdAt: messages.createdAt,
          })
          .from(messages)
          .innerJoin(users, eq(users.id, messages.senderId))
          .where(
            and(
              eq(messages.conversationId, input.conversationId),
              eq(messages.clientMsgId, input.clientMsgId),
            ),
          )
          .limit(1);

        if (existing) return { duplicate: true, message: existing };
      }
      throw error;
    }
  }

  async markRead(
    userId: string,
    conversationId: string,
    seq: number,
  ): Promise<void> {
    await this.db
      .update(conversationMembers)
      .set({
        lastReadSeq: sql<number>`greatest(${conversationMembers.lastReadSeq}, ${seq})`,
      })
      .where(
        and(
          eq(conversationMembers.conversationId, conversationId),
          eq(conversationMembers.userId, userId),
        ),
      );
  }

  async getOrCreateDm(
    userId: string,
    peerUserId: string,
  ): Promise<{ conversationId: string; peer: DbUser } | null> {
    if (peerUserId === userId) return null;

    const [peer] = await this.db
      .select({
        id: users.id,
        deviceId: users.deviceId,
        displayName: users.displayName,
      })
      .from(users)
      .where(eq(users.id, peerUserId))
      .limit(1);

    if (!peer) return null;

    const existing = await this.pool.query<{ id: string }>(
      `select c.id
         from conversations c
         join conversation_members a
           on a.conversation_id = c.id and a.user_id = $1
         join conversation_members b
           on b.conversation_id = c.id and b.user_id = $2
        where c.kind = 'dm'
        limit 1`,
      [userId, peer.id],
    );

    const existingId = existing.rows[0]?.id;
    if (existingId) return { conversationId: existingId, peer };

    const created = await this.db.transaction(async (tx) => {
      const [conversation] = await tx
        .insert(conversations)
        .values({ kind: "dm" })
        .returning({ id: conversations.id });

      if (!conversation) throw new Error("dm insert returned no row");

      await tx.insert(conversationMembers).values([
        { conversationId: conversation.id, userId },
        { conversationId: conversation.id, userId: peer.id },
      ]);

      return conversation.id;
    });

    return { conversationId: created, peer };
  }

  async conversationMemberIds(conversationId: string): Promise<string[]> {
    const rows = await this.db
      .select({ userId: conversationMembers.userId })
      .from(conversationMembers)
      .where(eq(conversationMembers.conversationId, conversationId));

    return rows.map((row) => row.userId);
  }

  async getMessageById(id: string): Promise<MessageView | null> {
    const [row] = await this.db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        seq: messages.seq,
        senderId: messages.senderId,
        senderName: users.displayName,
        clientMsgId: messages.clientMsgId,
        body: messages.body,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoin(users, eq(users.id, messages.senderId))
      .where(eq(messages.id, id))
      .limit(1);

    return row ?? null;
  }
}
