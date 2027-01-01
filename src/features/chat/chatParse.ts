/** Parses a tool call's JSON arguments; null when not a JSON object. */
export function parseToolArgs(json: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(json);
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Responses API input that answers tool calls, in call order. */
export function toolOutputsInput(results: { callId: string; output: string; see?: string }[]): unknown[] {
  return results.map((r) => ({ type: "function_call_output", call_id: r.callId, output: r.see ? [{ type: "input_text", text: r.output }, { type: "input_image", image_url: r.see }] : r.output }));
}
