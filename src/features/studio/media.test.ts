import { test } from "node:test";
import assert from "node:assert/strict";
import { isModelImage, mediaKind, mediaUrl, mimeFor, parseMediaUrl } from "./media.ts";

test("mediaKind trusts the mime and otherwise the extension", () => {
  assert.equal(mediaKind("a.png", "image/png"), "image");
  assert.equal(mediaKind("c.JPG"), "image");
  assert.equal(mediaKind("walk.gif", "application/octet-stream"), "image");
  assert.equal(mediaKind("clip.mp4"), "video");
  assert.equal(mediaKind("x.bin", "video/webm"), "video");
  assert.equal(mediaKind("jump.ogg"), "audio");
  assert.equal(mediaKind("b.zip", "application/zip"), "file");
  assert.equal(mediaKind("notes.pdf"), "file");
});

test("chat previews point at the project file and images stay model-visible", () => {
  const url = mediaUrl("video", ".godot/lemon-attachments/clip.mp4");
  assert.deepEqual(parseMediaUrl(url), { kind: "video", path: ".godot/lemon-attachments/clip.mp4" });
  assert.equal(parseMediaUrl("data:image/png;base64,YQ=="), null);
  assert.equal(isModelImage("data:image/gif;base64,R0lG"), true);
  assert.equal(isModelImage(url), false);
  assert.equal(mimeFor("art/clip.mp4"), "video/mp4");
  assert.equal(mimeFor("notes.pdf"), "application/pdf");
});
