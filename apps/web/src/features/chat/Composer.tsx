import { useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type Props = {
  onSend: (body: string) => void;
  onTyping?: () => void;
  disabled?: boolean;
  offline?: boolean;
  queued?: number;
};

export function Composer({
  onSend,
  onTyping,
  disabled,
  offline,
  queued = 0,
}: Props) {
  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const canSend = value.trim().length > 0 && !disabled;

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "0px";
    element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  }, [value]);

  function submit() {
    if (!canSend) return;
    onSend(value);
    setValue("");
    inputRef.current?.focus();
  }

  return (
    <div className="border-t border-border bg-card px-3 py-3 sm:px-5">
      <div className="mx-auto w-full max-w-3xl">
        <div className="flex items-end gap-2 rounded-2xl border border-input bg-background px-2 py-1.5 shadow-sm transition-all focus-within:border-primary/40 focus-within:ring-4 focus-within:ring-primary/10">
          <textarea
            ref={inputRef}
            value={value}
            rows={1}
            maxLength={4000}
            onChange={(event) => {
              setValue(event.target.value);
              if (event.target.value.trim()) onTyping?.();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                submit();
              }
            }}
            placeholder="Bir mesaj yaz…"
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm leading-relaxed outline-none placeholder:text-muted-foreground/70"
          />

          <Button
            size="icon"
            onClick={submit}
            disabled={!canSend}
            aria-label="Gönder"
            className={cn(
              "size-9 shrink-0 rounded-xl transition-all",
              !canSend && "opacity-40",
            )}
          >
            <Send className="size-4" />
          </Button>
        </div>

        <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-muted-foreground">
          <span>
            {disabled
              ? "önce bir sohbet seç"
              : offline
                ? "çevrimdışı · mesaj bağlantı gelince gönderilecek"
                : "Enter gönderir · Shift+Enter yeni satır"}
          </span>
          <span className="flex items-center gap-2 font-mono">
            {queued > 0 ? (
              <span className="rounded-full bg-amber-500/10 px-2 py-0.5 font-sans text-amber-700">
                {queued} kuyrukta
              </span>
            ) : null}
            <span>
              {value.length}/4000
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
