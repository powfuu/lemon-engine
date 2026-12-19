import { test } from "node:test";
import assert from "node:assert/strict";
import { explainError } from "./errors.ts";

test("explains OpenAI account/billing, auth, quota and network errors with an action", () => {
  const billing = explainError("Your account is not active, please check your billing details on our website.");
  assert.equal(billing.title, "Tu cuenta de OpenAI no tiene la facturación activa");
  assert.equal(billing.action?.url, "https://platform.openai.com/settings/organization/billing/overview");
  assert.equal(explainError("Incorrect API key provided: sk-...").action?.kind, "settings");
  assert.match(explainError("You exceeded your current quota").title, /saldo/);
  assert.match(explainError("Rate limit reached for gpt").title, /límite de velocidad/i);
  assert.match(explainError("error sending request: connection refused").title, /conexión/);
  assert.match(explainError("You've hit your usage limit. Try again in 3h").title, /límite de tu plan/);
  assert.match(explainError("The 'x' model is not supported when using Codex with a ChatGPT account.").title, /modelo/);
  assert.match(explainError("Not logged in. Run codex login").title, /sesión/);
  const other = explainError("boom");
  assert.equal(other.title, "Algo falló");
  assert.equal(other.detail, "boom");
});
