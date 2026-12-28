import { Channel, invoke } from "@tauri-apps/api/core";

export interface MediaFile { path: string; title: string; duration: number; bytes: number }
export interface PageResult { title: string; text_chars: number; images: string[]; video: boolean }

/** Intelligent Plus ingestion (src-tauri/src/commands/media.rs). */
export const media = {
  download: (url: string, onProgress: (s: string) => void) => {
    const ch = new Channel<string>();
    ch.onmessage = onProgress;
    return invoke<MediaFile>("media_download", { url, onProgress: ch });
  },
  read: (path: string) => invoke<ArrayBuffer>("media_read", { path }),
  page: (root: string, dir: string, url: string, onProgress: (s: string) => void) => {
    const ch = new Channel<string>();
    ch.onmessage = onProgress;
    return invoke<PageResult>("web_page_fetch", { root, dir, url, onProgress: ch });
  },
  keepAwake: (on: boolean) => invoke<void>("keep_awake", { on }).catch(() => undefined),
  openaiKey: () => invoke<boolean>("secret_present", { name: "openai" }).catch(() => false),
};
