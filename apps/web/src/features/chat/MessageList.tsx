import { useEffect, useRef } from "react";
import { MessageSquare } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { ChatMessage } from "@/hooks/useChat";
import { cn } from "@/lib/utils";

function timeOf(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function dayKey(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toDateString();
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";

  const now = new Date();
  if (date.toDateString() === now.toDateString()) return "Bugün";

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "Dün";

  return date.toLocaleDateString("tr-TR", {
    day: "numeric",
    month: "long",
  });
}

function shouldGroup(
  previous: ChatMessage | undefined,
  current: ChatMessage,
): boolean {
  if (!previous) return false;
  if (previous.sender.id !== current.sender.id) return false;
  if (dayKey(previous.at) !== dayKey(current.at)) return false;
  const delta = new Date(current.at).getTime() - new Date(previous.at).getTime();
  return delta < 5 * 60 * 1000;
}

type Props = {
  messages: ChatMessage[];
  meId: string | null;
  hasMore: boolean;
  onLoadOlder: () => void;
  reads: Record<string, number>;
  isDm: boolean;
};

export function MessageList({
  messages,
  meId,
  hasMore,
  onLoadOlder,
  reads,
  isDm,
}: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const lastOwnKey = [...messages]
    .reverse()
    .find((message) => message.sender.id === meId && !message.pending)?.key;

  function readLabel(seq: number | undefined): string {
    if (!seq) return "iletildi";
    const count = Object.values(reads).filter((read) => read >= seq).length;
    if (count === 0) return "iletildi";
    return isDm ? "okundu" : `${count} kişi okundu`;
  }

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const distanceFromBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight;
    if (distanceFromBottom < 200) {
      element.scrollTop = element.scrollHeight;
    }
  }, [messages.length]);

  if (messages.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center bg-secondary/25 px-6">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <div className="grid size-16 place-items-center rounded-2xl bg-card text-primary shadow-sm ring-1 ring-border">
            <MessageSquare className="size-7" />
          </div>
          <div>
            <p className="text-sm font-semibold">Henüz mesaj yok</p>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              İlk mesajı sen yaz. Mesajlar Postgres'e kaydedilir, sayfayı
              yenilesen de kaybolmaz.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="scrollbar-thin flex-1 overflow-y-auto overscroll-contain bg-secondary/25 px-3 py-5 sm:px-7"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col">
        {hasMore ? (
          <div className="mb-4 flex justify-center">
            <Button
              variant="outline"
              size="sm"
              className="rounded-full bg-card"
              onClick={onLoadOlder}
            >
              daha eski mesajlar
            </Button>
          </div>
        ) : null}

        {messages.map((message, index) => {
          const previous = messages[index - 1];
          const grouped = shouldGroup(previous, message);
          const mine = message.sender.id === meId;
          const newDay = !previous || dayKey(previous.at) !== dayKey(message.at);

          return (
            <div key={message.key}>
              {newDay ? (
                <div className="my-4 flex items-center gap-3 first:mt-0">
                  <span className="h-px flex-1 bg-border" />
                  <span className="rounded-full bg-card px-3 py-0.5 text-[11px] font-medium text-muted-foreground ring-1 ring-border">
                    {dayLabel(message.at)}
                  </span>
                  <span className="h-px flex-1 bg-border" />
                </div>
              ) : null}

              <div
                className={cn(
                  "message-in flex gap-2.5",
                  mine ? "flex-row-reverse" : "flex-row",
                  grouped ? "mt-0.5" : "mt-3",
                )}
              >
                {!mine ? (
                  grouped ? (
                    <div className="size-8 shrink-0" />
                  ) : (
                    <Avatar
                      name={message.sender.name}
                      size="sm"
                      className="mt-0.5"
                    />
                  )
                ) : null}

                <div
                  className={cn(
                    "flex min-w-0 max-w-[82%] flex-col sm:max-w-[72%]",
                    mine ? "items-end" : "items-start",
                  )}
                >
                  {!grouped ? (
                    <div className="mb-1 flex items-baseline gap-2 px-1">
                      <span className="text-xs font-medium">
                        {mine ? "Sen" : message.sender.name}
                      </span>
                      {mine ? null : (
                        <span className="text-[10px] text-muted-foreground">
                          {timeOf(message.at)}
                        </span>
                      )}
                    </div>
                  ) : null}

                  <div
                    className={cn(
                      "whitespace-pre-wrap break-words px-3.5 py-2 text-sm leading-relaxed transition-opacity",
                      mine
                        ? "rounded-2xl rounded-br-md bg-primary text-primary-foreground shadow-sm shadow-primary/20"
                        : "rounded-2xl rounded-bl-md border border-border bg-card text-card-foreground shadow-sm",
                      message.pending && "opacity-60",
                    )}
                  >
                    {message.body}
                  </div>

                  {mine ? (
                    <span className="mt-0.5 px-1 text-[10px] text-muted-foreground">
                      {message.pending ? (
                        "gönderiliyor…"
                      ) : (
                        <>
                          {timeOf(message.at)}
                          {message.key === lastOwnKey ? (
                            <span className="text-muted-foreground/80">
                              {" · "}
                              {readLabel(message.seq)}
                            </span>
                          ) : null}
                        </>
                      )}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
