import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_BYTES, prepareAgent, prepareUploads, type Transfer } from "./attachments.ts";

const src = "data:image/png;base64,YWJj";
const image: Transfer = { name: "test.png", image: true, read: async () => src };

test("chat accepts a project reference and a Discord image together", async () => {
  const asset = { ...image, path: "art/test.png" };
  assert.deepEqual(await prepareAgent([asset, image], 2), { text: "res://art/test.png", images: [src, src] });
  await assert.rejects(prepareAgent([asset, image], 3), /4 imágenes/);
});

test("project files and large textures use references without reading their bytes", async () => {
  const file = { ...image, read: async () => { throw new Error("unexpected read"); } };
  const draft = await prepareAgent([{ ...file, path: "main.tscn", image: false }, { ...file, path: "big.png", size: MAX_BYTES + 1 }], 0);
  assert.deepEqual(draft, { text: "res://main.tscn\nres://big.png", images: ["media:file/main.tscn"] });
});

test("videos attach as a preview and do not spend an image slot", async () => {
  const video: Transfer = { name: "clip.mp4", path: "art/clip.mp4", image: false, size: 100, read: async () => { throw new Error("unexpected read"); } };
  assert.deepEqual(await prepareAgent([video], 4), { text: "res://art/clip.mp4", images: ["media:video/art/clip.mp4"] });
  const clip = { name: "clip.mp4", image: false, read: async () => "data:video/mp4;base64,AAAA" };
  assert.deepEqual(await prepareUploads([clip], 0), [{ name: "clip.mp4", base64: "AAAA" }]);
});

test("Discord stages bytes with the original name and rejects incomplete drops", async () => {
  assert.deepEqual(await prepareUploads([image], 0), [{ name: image.name, base64: "YWJj" }]);
  await assert.rejects(prepareUploads([image], 10), /10 archivos/);
  await assert.rejects(prepareUploads([{ ...image, size: MAX_BYTES + 1 }], 0), /10 MB/);
  await assert.rejects(prepareUploads([image, { ...image, read: async () => "" }], 0), /vacío/);
});

test("GIF bytes are preserved by Discord and the agent draft", async () => {
  const gif = { name: "walk.gif", image: true, read: async () => "data:image/gif;base64,R0lGODlh" };
  assert.deepEqual(await prepareUploads([gif], 0), [{ name: "walk.gif", base64: "R0lGODlh" }]);
  assert.deepEqual((await prepareAgent([gif], 0)).images, [await gif.read()]);
});
