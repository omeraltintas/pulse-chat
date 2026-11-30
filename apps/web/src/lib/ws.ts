import type { ClientFrame, ServerFrame } from "@chat/protocol";

export type ConnectionState =
  | "connecting"
  | "online"
  | "reconnecting"
  | "offline";

type Handlers = {
  onFrame: (frame: ServerFrame) => void;
  onState: (state: ConnectionState) => void;
};

const MAX_BACKOFF_MS = 15_000;
const PING_INTERVAL_MS = 20_000;

/**
 * React ağacının dışında yaşayan, otomatik yeniden bağlanan WS istemcisi.
 * M3'te buraya `resume` (last_seq) mantığı eklenecek.
 */
export class ChatSocket {
  private socket: WebSocket | null = null;
  private attempt = 0;
  private closedByUser = false;
  private retryTimer: number | null = null;
  private pingTimer: number | null = null;
  private serverDelayMs = 0;
  private readonly url: string;

  constructor(private readonly handlers: Handlers) {
    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    this.url = `${scheme}://${window.location.host}/ws`;
  }

  connect(): void {
    this.closedByUser = false;
    this.open();
  }

  private open(): void {
    this.handlers.onState(this.attempt === 0 ? "connecting" : "reconnecting");

    const socket = new WebSocket(this.url);
    this.socket = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.handlers.onState("online");
      this.startPing();
    };

    socket.onmessage = (event) => {
      try {
        const frame = JSON.parse(String(event.data)) as ServerFrame;
        // Sunucu "şu kadar sonra tekrar dene" derse ona uy.
        if (frame.t === "reconnect") {
          this.serverDelayMs = Math.min(
            Math.max(frame.delay_ms, 0),
            MAX_BACKOFF_MS,
          );
        }
        this.handlers.onFrame(frame);
      } catch {
        // Bozuk frame'i sessizce yut; sunucu zaten şema doğruluyor.
      }
    };

    socket.onclose = () => {
      this.stopPing();
      if (this.closedByUser) return;

      this.handlers.onState("reconnecting");
      const backoff = Math.min(1000 * 2 ** this.attempt, MAX_BACKOFF_MS);
      const jitter = Math.random() * 400;
      const delay = Math.max(backoff, this.serverDelayMs);
      this.serverDelayMs = 0;
      this.attempt += 1;
      this.retryTimer = window.setTimeout(() => this.open(), delay + jitter);
    };

    socket.onerror = () => socket.close();
  }

  send(frame: ClientFrame): boolean {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(frame));
    return true;
  }

  close(): void {
    this.closedByUser = true;
    if (this.retryTimer !== null) window.clearTimeout(this.retryTimer);
    this.stopPing();
    this.socket?.close();
    this.handlers.onState("offline");
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(
      () => this.send({ v: 1, t: "ping" }),
      PING_INTERVAL_MS,
    );
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }
}
