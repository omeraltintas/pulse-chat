import type { ChatEvent, ConversationSummary, Peer } from "@chat/protocol";

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`${response.status}: ${await response.text()}`);
  }
  return (await response.json()) as T;
}

export const api = {
  conversations(deviceId: string) {
    return getJson<{ conversations: ConversationSummary[] }>(
      `/api/conversations?device_id=${encodeURIComponent(deviceId)}`,
    );
  },

  messages(deviceId: string, conversationId: string, beforeSeq?: number) {
    const params = new URLSearchParams({ device_id: deviceId });
    if (beforeSeq && beforeSeq > 0) params.set("before_seq", String(beforeSeq));
    return getJson<{ messages: ChatEvent[]; hasMore: boolean }>(
      `/api/conversations/${conversationId}/messages?${params.toString()}`,
    );
  },

  /** Yeniden bağlanınca kaçırılan mesajları tamamlar (resume). */
  messagesAfter(
    deviceId: string,
    conversationId: string,
    afterSeq: number,
    limit = 100,
  ) {
    const params = new URLSearchParams({
      device_id: deviceId,
      after_seq: String(afterSeq),
      limit: String(limit),
    });
    return getJson<{ messages: ChatEvent[]; hasMore: boolean }>(
      `/api/conversations/${conversationId}/messages?${params.toString()}`,
    );
  },

  async startDm(deviceId: string, peerUserId: string) {
    const response = await fetch("/api/dm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ device_id: deviceId, peer_user_id: peerUserId }),
    });
    if (!response.ok) {
      throw new Error(`${response.status}: ${await response.text()}`);
    }
    return (await response.json()) as {
      conversation: ConversationSummary | null;
      peer: Peer;
    };
  },
};
