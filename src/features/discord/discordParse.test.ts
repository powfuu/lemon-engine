import assert from "node:assert";
import { test } from "node:test";
import { parseChannels, parseMessages, inviteUrl, parseGuilds, newerId } from "./discordParse.ts";

// lemon-motor-app-AC-discord
test("parseChannels keeps text/announcement, drops voice and categories, sorts by category", () => {
  const json = JSON.stringify([
    { id: "1", name: "Arte", type: 4, position: 1 },
    { id: "2", name: "Dev", type: 4, position: 0 },
    { id: "10", name: "characters", type: 0, parent_id: "1", position: 1 },
    { id: "11", name: "voz", type: 2, parent_id: "1", position: 0 },
    { id: "12", name: "bugs", type: 0, parent_id: "2", position: 0 },
    { id: "13", name: "news", type: 5, position: 3 },
    { id: "14", name: "sprites", type: 0, parent_id: "1", position: 0 },
  ]);
  const out = parseChannels(json);
  assert.deepEqual(out.map((c) => c.name), ["bugs", "sprites", "characters", "news"]);
  assert.equal(out[0].parentName, "Dev");
  assert.equal(out[3].parentName, undefined);
});

// lemon-motor-app-AC-discord
test("parseMessages orders newest last and classifies attachments", () => {
  const json = JSON.stringify([
    {
      id: "2", content: "", timestamp: "2026-01-02T00:00:00.000Z", author: { id: "9", username: "ana", global_name: "Ana", avatar: "abc" },
      attachments: [], embeds: [{ image: { url: "https://cdn.discordapp.com/e.png" } }],
    },
    {
      id: "1", content: "hola", timestamp: "2026-01-01T00:00:00.000Z", author: { id: "8", username: "bob" },
      attachments: [
        { id: "a", url: "https://cdn.discordapp.com/a.png", filename: "a.png", content_type: "image/png", width: 4, height: 3, size: 10 },
        { id: "b", url: "https://cdn.discordapp.com/b.zip", filename: "b.zip", content_type: "application/zip", size: 2048 },
        { id: "c", url: "https://cdn.discordapp.com/c.JPG", filename: "c.JPG", size: 5 },
        { id: "d", url: "https://cdn.discordapp.com/d.mp4", filename: "d.mp4", content_type: "application/octet-stream", size: 9 },
        { id: "e", url: "https://cdn.discordapp.com/e.mp3", filename: "voice.mp3", size: 9 },
      ],
    },
  ]);
  const out = parseMessages(json);
  assert.deepEqual(out.map((m) => m.id), ["1", "2"]);
  assert.equal(out[0].author, "bob");
  assert.deepEqual(out[0].attachments.map((a) => a.isImage), [true, false, true, false, false]);
  assert.deepEqual(out[0].attachments.map((a) => a.media), ["image", "file", "image", "video", "audio"]);
  assert.equal(out[1].author, "Ana");
  assert.ok(out[1].avatarUrl?.includes("/avatars/9/abc"));
  assert.deepEqual(out[1].embedsImages, ["https://cdn.discordapp.com/e.png"]);
  assert.ok(out[0].at < out[1].at);
});

// lemon-discord-AC-2
test("inviteUrl asks for view, send and read history permissions", () => {
  const u = new URL(inviteUrl("1583441797135335528"));
  assert.equal(u.origin + u.pathname, "https://discord.com/oauth2/authorize");
  assert.equal(u.searchParams.get("client_id"), "1583441797135335528");
  assert.equal(u.searchParams.get("scope"), "bot");
  assert.equal(u.searchParams.get("permissions"), String(1024 + 2048 + 65536));
});

// lemon-discord-AC-2
test("parseGuilds lists the bot's servers", () => {
  assert.deepEqual(parseGuilds('[{"id":"1158244613911265372","name":"PROJECT Lemon","icon":null},{"id":"x","name":"bad"}]'), [{ id: "1158244613911265372", name: "PROJECT Lemon" }]);
  assert.deepEqual(parseGuilds("nope"), []);
});

test("snowflake ids compare without losing precision", () => {
  assert.equal(newerId("1234567890123456790", "1234567890123456789"), true);
  assert.equal(newerId("999999999999999999", "1000000000000000000"), false);
  assert.equal(newerId("5", "5"), false);
  assert.equal(newerId("5", undefined), true);
  assert.equal(newerId(undefined, "5"), false);
});

test("channels keep their last message id", () => {
  const [c] = parseChannels(JSON.stringify([{ id: "1", name: "general", type: 0, last_message_id: "77" }]));
  assert.equal(c!.lastMessageId, "77");
});
