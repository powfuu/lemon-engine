import { Paperclip } from "lucide-react";
import { useRef, type ClipboardEvent } from "react";
import { toast } from "../../stores/toastStore";

type Accept = (files: File[]) => Promise<void>;

function submit(files: File[], accept: Accept) {
  if (files.length) void accept(files).catch((err) => toast({ kind: "error", title: "No se pudo adjuntar", detail: String(err) }));
}

export function pasteFiles(e: ClipboardEvent, accept: Accept) {
  if (!e.clipboardData.files.length) return;
  e.preventDefault();
  submit(Array.from(e.clipboardData.files), accept);
}

export function AttachButton({ accept, disabled, label = "Adjuntar archivos" }: { accept: Accept; disabled?: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input hidden multiple type="file" ref={input} onChange={(e) => {
      const files = Array.from(e.target.files ?? []);
      e.target.value = "";
      submit(files, accept);
    }} />
    <button type="button" aria-label={label} disabled={disabled} onClick={() => input.current?.click()}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-40">
      <Paperclip size={16} />
    </button>
  </>;
}
