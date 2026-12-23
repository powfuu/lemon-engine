import { Channel, invoke } from "@tauri-apps/api/core";

/** Streamed events from src-tauri/src/commands/openai.rs. */
export type ChatEvent =
  | { event: "delta"; data: string }
  | { event: "toolCall"; data: { call_id: string; name: string; arguments: string } }
  | { event: "done"; data: { response_id: string } }
  | { event: "error"; data: string };

export interface ChatRequest {
  threadId: string;
  model: string;
  effort?: string; fast?: boolean;
  instructions: string;
  input: unknown;
  previousResponseId?: string | null;
  tools: unknown[];
  format?: unknown;
}

export interface ChatResult {
  text: string;
  toolCalls: { callId: string; name: string; arguments: string }[];
  responseId: string | null;
  error: string | null;
}

export const openai = {
  models: () => invoke<string[]>("openai_models"),
  cancel: (threadId: string) => invoke<void>("openai_cancel", { threadId }),
  image: (model: string, prompt: string, size: string, references: string[] = []) => invoke<string>("openai_image", { model, prompt, size, references }),

  /** Runs one Responses API round; resolves once the stream ends with `done` or `error`. */
  async chat(req: ChatRequest, onDelta: (text: string) => void, onToolCall?: (c: { callId: string; name: string; arguments: string }) => void): Promise<ChatResult> {
    const out: ChatResult = { text: "", toolCalls: [], responseId: null, error: null };
    let finish!: () => void;
    const ended = new Promise<void>((r) => (finish = r));
    const channel = new Channel<ChatEvent>();
    channel.onmessage = (e) => {
      if (e.event === "delta") {
        out.text += e.data;
        onDelta(e.data);
      } else if (e.event === "toolCall") {
        const c = { callId: e.data.call_id, name: e.data.name, arguments: e.data.arguments };
        out.toolCalls.push(c);
        onToolCall?.(c);
      } else if (e.event === "done") {
        out.responseId = e.data.response_id;
        finish();
      } else {
        out.error = e.data;
        finish();
      }
    };
    try {
      await invoke<void>("openai_chat", { req, onEvent: channel });
    } catch (e) {
      out.error = String(e);
      finish();
    }
    // The command can resolve just before the last channel message is delivered.
    await Promise.race([ended, new Promise<void>((r) => setTimeout(r, 2000))]);
    if (!out.responseId && !out.error) out.error = "La conexión con OpenAI se cerró sin respuesta";
    return out;
  },
};
