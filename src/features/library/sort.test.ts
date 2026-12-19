import { test } from "node:test";
import assert from "node:assert/strict";
import { addRoot, hideCopies, sortLibrary } from "./sort.ts";

const it = (path: string, name: string, modified: number) => ({ path, name, icon: null, version: "4.3", created: 1, modified, branch: null });

// lemon-motor-redesign-AC-3
test("sorts by recency (opened wins over modified) and by name, deduped", () => {
  const items = [it("/a", "Zeta", 10), it("/b", "alfa", 30), it("/c", "Beta", 20), it("/a", "Zeta", 10)];
  assert.deepEqual(sortLibrary(items, "recent").map((i) => i.path), ["/b", "/c", "/a"]);
  assert.deepEqual(sortLibrary(items, "recent", { "/a": 99 }).map((i) => i.path), ["/a", "/b", "/c"]);
  assert.deepEqual(sortLibrary(items, "name").map((i) => i.name), ["alfa", "Beta", "Zeta"]);
});

// lemon-motor-redesign-AC-3
test("addRoot ignores duplicates and nested folders, absorbs children", () => {
  assert.deepEqual(addRoot(["/g"], "/g/"), ["/g"]);
  assert.deepEqual(addRoot(["/g"], "/g/sub"), ["/g"]);
  assert.deepEqual(addRoot(["/g/a", "/x"], "/g"), ["/x", "/g"]);
});

// lemon-motor-redesign-AC-3
test("hideCopies keeps the real project over work/test copies and counts them", () => {
  const items = [it("/c/work/rig/test", "Vigilia", 50), it("/c/outputs/VigiliaGodot", "Vigilia", 10), it("/c/work/mini", "vigilia", 40), it("/c/work/x/test", "Test", 5)];
  assert.deepEqual(hideCopies(items).map((x) => [x.item.path, x.copies]), [["/c/outputs/VigiliaGodot", 2], ["/c/work/x/test", 0]]);
});
