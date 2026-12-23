import { test } from "node:test";
import assert from "node:assert/strict";
import { startUsagePolling, USAGE_POLL_MS, USAGE_SPIN_MS } from "./usagePoll.ts";

// usage-web-fps-AC-1
test("el uso se refresca continuamente sin cargas solapadas", async () => {
  assert.ok(USAGE_POLL_MS <= 5000);
  assert.ok(USAGE_SPIN_MS > 0);
  let active = 0;
  let maxActive = 0;
  let loads = 0;
  const flags: boolean[] = [];
  const data: number[] = [];
  const poll = startUsagePolling({
    load: async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      loads++;
      await new Promise((r) => setTimeout(r, 20));
      active--;
      return loads;
    },
    onData: (n) => data.push(n),
    onRefreshing: (b) => flags.push(b),
    intervalMs: 10,
    spinMs: 0,
  });
  await new Promise((r) => setTimeout(r, 75));
  await poll.refresh();
  poll.stop();
  assert.equal(maxActive, 1);
  assert.ok(loads >= 3, `solo ${loads} cargas`);
  assert.equal(data.at(-1), loads);
  assert.ok(flags.filter(Boolean).length >= 3, "el icono debe activarse en cada carga");
  assert.equal(flags.at(-1), false);
});
