import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv, toCsv } from "./csv.ts";

test("parses a Godot translation table", () => {
  const grid = parseCsv("keys,es,en\nNPC_SALUDO,Hola,Hello\n");
  assert.deepEqual(grid, [["keys", "es", "en"], ["NPC_SALUDO", "Hola", "Hello"]]);
});

test("handles commas, quotes and newlines inside quoted cells", () => {
  const grid = parseCsv('keys,es\nK,"Hola, ""mundo""\ncon salto"\n');
  assert.deepEqual(grid, [["keys", "es"], ["K", 'Hola, "mundo"\ncon salto']]);
});

test("round-trips: toCsv(parseCsv(x)) is stable and quotes only when needed", () => {
  const rows = [["keys", "es", "en"], ["A", "uno", "one"], ["B", "con, coma", 'con "comillas"']];
  const text = toCsv(rows);
  assert.equal(text, 'keys,es,en\nA,uno,one\nB,"con, coma","con ""comillas"""\n');
  assert.deepEqual(parseCsv(text), rows);
});

test("tolerates CRLF line endings", () => {
  assert.deepEqual(parseCsv("keys,es\r\nK,Hola\r\n"), [["keys", "es"], ["K", "Hola"]]);
});
