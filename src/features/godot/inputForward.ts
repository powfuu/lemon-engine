/** Maps a DOM KeyboardEvent.code to the key name Godot's OS.find_keycode_from_string() understands. */
export function godotKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return `Kp ${code.slice(6)}`;
  const MAP: Record<string, string> = {
    Space: "Space", Enter: "Enter", NumpadEnter: "Kp Enter", Escape: "Escape", Tab: "Tab", Backspace: "Backspace", Delete: "Delete",
    ArrowLeft: "Left", ArrowRight: "Right", ArrowUp: "Up", ArrowDown: "Down",
    ShiftLeft: "Shift", ShiftRight: "Shift", ControlLeft: "Ctrl", ControlRight: "Ctrl", AltLeft: "Alt", AltRight: "Alt", MetaLeft: "Meta", MetaRight: "Meta",
    Home: "Home", End: "End", PageUp: "PageUp", PageDown: "PageDown", Insert: "Insert", CapsLock: "CapsLock",
    Minus: "Minus", Equal: "Equal", BracketLeft: "BracketLeft", BracketRight: "BracketRight", Semicolon: "Semicolon",
    Quote: "Apostrophe", Backquote: "QuoteLeft", Backslash: "BackSlash", Comma: "Comma", Period: "Period", Slash: "Slash",
  };
  return MAP[code] ?? null;
}

/** DOM mouse button (0 left, 1 middle, 2 right) → Godot MouseButton index. */
export const godotButton = (b: number) => (b === 1 ? 3 : b === 2 ? 2 : 1);
