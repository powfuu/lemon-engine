import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultModel, modelOptions } from "./models.ts";

const IDS = ["gpt-5.2", "gpt-4o", "text-embedding-3-large", "whisper-1", "tts-1", "gpt-image-1", "dall-e-3", "o4-mini", "astra-6.3", "gpt-4o-realtime-preview", "babbage-002"];

// lemon-motor-redesign-AC-5
test("chat roles get OpenAI chat models (Astra first), sprites get image models", () => {
  assert.deepEqual(modelOptions(IDS, "general"), ["astra-6.3", "o4-mini", "gpt-5.2", "gpt-4o"]);
  assert.deepEqual(modelOptions(IDS, "sprites"), ["astra-6.3", "gpt-image-1", "dall-e-3"]);
});

// lemon-motor-redesign-AC-5
test("default keeps a valid saved choice, else Astra, else first", () => {
  assert.equal(defaultModel(["gpt-4o", "astra-6.3"], "gpt-4o"), "gpt-4o");
  assert.equal(defaultModel(["gpt-4o", "astra-6.3"], "Astra"), "astra-6.3");
  assert.equal(defaultModel(["gpt-5.2", "gpt-4o"], "Astra"), "gpt-5.2");
  assert.equal(defaultModel([], "Astra"), "Astra");
});
