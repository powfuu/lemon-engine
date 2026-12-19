import assert from "node:assert";
import { test } from "node:test";
import { parseToolArgs, toolOutputsInput } from "./chatParse.ts";

// lemon-motor-app-AC-chat lemon-motor-app-AC-4
test("parseToolArgs accepts objects only", () => {
  assert.deepEqual(parseToolArgs('{"path":"a.gd"}'), { path: "a.gd" });
  assert.equal(parseToolArgs("{nope"), null);
  assert.equal(parseToolArgs("[1]"), null);
  assert.equal(parseToolArgs("null"), null);
  assert.equal(parseToolArgs('"x"'), null);
});

// lemon-motor-app-AC-chat lemon-motor-app-AC-4
test("toolOutputsInput keeps call order and shape", () => {
  assert.deepEqual(
    toolOutputsInput([{ callId: "b", output: "1" }, { callId: "a", output: "2" }]),
    [
      { type: "function_call_output", call_id: "b", output: "1" },
      { type: "function_call_output", call_id: "a", output: "2" },
    ],
  );
});
