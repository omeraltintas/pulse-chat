import { useEffect } from "react";
import { X } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import type { ChatToast } from "@/hooks/useChat";

type Props = {
  toasts: ChatToast[];
  onOpen: (toast: ChatToast) => void;
  onDismiss: (id: string) => void;
};

function ToastItem({ toast, onOpen, onDismiss }: {
  toast: ChatToast;
  onOpen: (toast: ChatToast) => void;
  onDismiss: (id: string) => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), 5000);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  return (
    <div className="toast-in pointer-events-auto flex w-full items-start gap-3 rounded-xl border border-border bg-card p-3 shadow-lg shadow-slate-900/10">
      <Avatar name={toast.senderName} size="sm" />

      <button
        type="button"
        onClick={() => onOpen(toast)}
        className="min-w-0 flex-1 text-left"
      >
        <div className="flex items-baseline gap-2">
          <p className="truncate text-xs font-semibold">{toast.title}</p>
          <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
            şimdi
          </span>
        </div>
        <p className="truncate text-xs text-foreground/90">
          {toast.senderName}
        </p>
        <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
          {toast.body}
        </p>
      </button>

      <button
        type="button"
        aria-label="Bildirimi kapat"
        onClick={() => onDismiss(toast.id)}
        className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

export function Toasts({ toasts, onOpen, onDismiss }: Props) {
  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-24 right-4 z-[60] flex w-[min(92vw,360px)] flex-col gap-2 lg:bottom-28 lg:right-8">
      {toasts.map((toast) => (
        <ToastItem
          key={toast.id}
          toast={toast}
          onOpen={onOpen}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}
