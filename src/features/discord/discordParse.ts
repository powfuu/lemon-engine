import { mediaKind, type MediaKind } from "../studio/media.ts";

export interface DChannel { id: string; name: string; parentName?: string; position: number; lastMessageId?: string }
export interface DAttachment { id: string; url: string; filename: string; contentType?: string; width?: number; height?: number; size: number; isImage: boolean; media: MediaKind }
export interface DMessage { id: string; author: string; avatarUrl?: string; content: string; at: number; attachments: DAttachment[]; embedsImages: string[] }

/** Text (0) and announcement (5) channels, ordered by category position then channel position. */
export function parseChannels(json: string): DChannel[] {
  const all = JSON.parse(json) as { id: string; name: string; type: number; parent_id?: string | null; position?: number; last_message_id?: string | null }[];
  const cats = new Map(all.filter((c) => c.type === 4).map((c) => [c.id, c]));
  return all
    .filter((c) => c.type === 0 || c.type === 5)
    .map((c) => ({ c, cat: c.parent_id ? cats.get(c.parent_id) : undefined }))
    .sort((a, b) => (a.cat?.position ?? 1e9) - (b.cat?.position ?? 1e9) || (a.c.position ?? 0) - (b.c.position ?? 0))
    .map(({ c, cat }) => ({ id: c.id, name: c.name, parentName: cat?.name, position: c.position ?? 0, ...(c.last_message_id ? { lastMessageId: c.last_message_id } : {}) }));
}

/** Discord ids (snowflakes) grow with time: compares them without losing precision. */
export function newerId(a: string | undefined, b: string | undefined): boolean {
  if (!a) return false;
  if (!b) return true;
  return a.length !== b.length ? a.length > b.length : a > b;
}

/** Discord returns newest first; the result is oldest first (newest last). */
export function parseMessages(json: string): DMessage[] {
  const all = JSON.parse(json) as any[];
  return all
    .map((m): DMessage => ({
      id: m.id,
      author: m.author?.global_name || m.author?.username || "?",
      avatarUrl: m.author?.avatar ? `https://cdn.discordapp.com/avatars/${m.author.id}/${m.author.avatar}.png?size=64` : undefined,
      content: m.content ?? "",
      at: Date.parse(m.timestamp) || 0,
      attachments: (m.attachments ?? []).map((a: any): DAttachment => {
        const media = mediaKind(a.filename ?? "", a.content_type ?? "");
        return {
          id: a.id, url: a.url, filename: a.filename, contentType: a.content_type, width: a.width, height: a.height, size: a.size ?? 0,
          isImage: media === "image", media,
        };
      }),
      embedsImages: (m.embeds ?? []).map((e: any) => e.image?.url ?? e.thumbnail?.url).filter(Boolean),
    }))
    .sort((a, b) => a.at - b.at);
}

/** Invite with View Channel, Send Messages and Read Message History. */
export const inviteUrl = (botId: string) =>
  `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(botId)}&scope=bot&permissions=${1024 + 2048 + 65536}`;

export interface DGuild { id: string; name: string }

/** Servers the bot has been invited to (`GET /users/@me/guilds`). */
export function parseGuilds(json: string): DGuild[] {
  try {
    const v = JSON.parse(json) as { id?: unknown; name?: unknown }[];
    return Array.isArray(v) ? v.filter((g) => typeof g.id === "string" && /^\d{5,25}$/.test(g.id)).map((g) => ({ id: g.id as string, name: String(g.name ?? "Servidor") })) : [];
  } catch {
    return [];
  }
}
