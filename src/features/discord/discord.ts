import type { Upload } from "../studio/attachments";
import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { persistOptions } from "../../stores/persist";
import { removeSecret } from "../../services/secrets";
import { readConfig, writeConfig } from "../studio/studio";
import { newerId, parseChannels, parseGuilds, parseMessages, type DChannel, type DGuild, type DMessage } from "./discordParse";

const PAGE = 50;

interface DiscordState {
  connected: boolean;
  botName: string;
  /** Bot user id = application id (for the invite link). */
  botId: string;
  botAvatarUrl: string;
  /** Server the dock reads; local, with the studio config as fallback. */
  guildId: string;
  guilds: DGuild[];
  channels: DChannel[];
  messages: Record<string, DMessage[]>;
  loading: boolean;
  error: string | null;
  /** Last page returned fewer than PAGE messages: nothing older. */
  exhausted: Record<string, boolean>;
  /** Last message seen per channel (persisted): a channel with a newer one has unread messages. */
  lastRead: Record<string, string>;
  markRead: (channelId: string, messageId?: string) => void;
  connect: (token: string) => Promise<void>;
  /** Re-validates the token saved in the keyring (never sent to the UI). */
  reconnect: () => Promise<void>;
  loadGuilds: () => Promise<DGuild[]>;
  disconnect: () => Promise<void>;
  /** `quiet`: background refresh (no spinner, errors ignored). */
  loadChannels: (quiet?: boolean) => Promise<void>;
  loadMessages: (channelId: string, before?: string) => Promise<void>;
  sendMessage: (channelId: string, content: string, files?: Upload[]) => Promise<void>;
  poll: (channelId: string) => () => void;
  saveGuildId: (id: string) => Promise<void>;
}

const get_ = (path: string) => invoke<string>("discord_get", { path });

export const useDiscord = create<DiscordState>()(
  persist(
    (set, get) => ({
      connected: false,
      botName: "",
      botId: "",
      botAvatarUrl: "",
      guildId: "",
      guilds: [],
      channels: [],
      messages: {},
      loading: false,
      error: null,
      exhausted: {},
      lastRead: {},
      markRead: (channelId, messageId) => {
        const id = messageId ?? get().channels.find((c) => c.id === channelId)?.lastMessageId;
        if (!id || !newerId(id, get().lastRead[channelId])) return;
        set((s) => ({ lastRead: { ...s.lastRead, [channelId]: id } }));
      },
      sendMessage: async (channelId, content, files) => {
        const reply = await invoke<string>("discord_send_message", { channelId, content, files });
        const [message] = parseMessages(`[${reply}]`);
        if (!message) return;
        set((s) => {
          if (!s.connected) return s;
          const previous = s.messages[channelId] ?? [];
          const next = [...previous.filter((m) => m.id !== message.id), message].sort((a, b) => a.at - b.at);
          return { messages: { ...s.messages, [channelId]: next } };
        });
      },
      connect: async (token) => {
        await invoke<string>("discord_connect", { token });
        await get().reconnect();
      },
      reconnect: async () => {
        const bot = await invoke<{ name: string; id: string; avatar_url: string }>("discord_bot");
        set({ connected: true, botName: bot.name, botId: bot.id, botAvatarUrl: bot.avatar_url, error: null });
        const guilds = await get().loadGuilds();
        const { guildId } = get();
        // One server: pick it; chosen server gone: forget it.
        if ((!guildId || !guilds.some((g) => g.id === guildId)) && guilds.length === 1) await get().saveGuildId(guilds[0]!.id);
        else await get().loadChannels();
      },
      loadGuilds: async () => {
        const guilds = parseGuilds(await get_("/users/@me/guilds"));
        set({ guilds });
        return guilds;
      },
      disconnect: async () => {
        await removeSecret("discord");
        set({ connected: false, botName: "", botId: "", botAvatarUrl: "", guildId: "", guilds: [], channels: [], messages: {}, exhausted: {}, error: null });
      },
      loadChannels: async (quiet) => {
        const guildId = get().guildId || (await readConfig().catch(() => null))?.discord.guildId || "";
        if (!guildId) {
          set({ channels: [], error: null });
          return;
        }
        if (!quiet) set({ loading: true });
        try {
          const channels = parseChannels(await get_(`/guilds/${guildId}/channels`));
          set((s) => {
            // First sight of a channel: what is already there counts as read (only new arrivals light up).
            const lastRead = { ...s.lastRead };
            for (const c of channels) if (c.lastMessageId && !lastRead[c.id]) lastRead[c.id] = c.lastMessageId;
            return { channels, lastRead, ...(quiet ? {} : { error: null }) };
          });
        } catch (e) {
          if (!quiet) set({ error: String(e) });
        } finally {
          if (!quiet) set({ loading: false });
        }
      },
      loadMessages: async (channelId, before) => {
        set({ loading: true });
        try {
          const q = `?limit=${PAGE}${before ? `&before=${before}` : ""}`;
          const page = parseMessages(await get_(`/channels/${channelId}/messages${q}`));
          set((s) => {
            const old = s.messages[channelId] ?? [];
            const seen = new Set(page.map((m) => m.id));
            const merged = [...page, ...old.filter((m) => !seen.has(m.id))].sort((a, b) => a.at - b.at);
            const newest = merged.at(-1)?.id;
            const channels = newest ? s.channels.map((c) => (c.id === channelId && newerId(newest, c.lastMessageId) ? { ...c, lastMessageId: newest } : c)) : s.channels;
            return { channels, messages: { ...s.messages, [channelId]: merged }, exhausted: before ? { ...s.exhausted, [channelId]: page.length < PAGE } : s.exhausted, error: null };
          });
        } catch (e) {
          set({ error: String(e) });
        } finally {
          set({ loading: false });
        }
      },
      // Refreshes the latest page every 30 s, paused while the window is hidden.
      poll: (channelId) => {
        const id = setInterval(() => {
          if (!document.hidden) void get().loadMessages(channelId);
        }, 30_000);
        return () => clearInterval(id);
      },
      saveGuildId: async (guildId) => {
        set({ guildId, channels: [] });
        // Share it with the team when a studio repo is set up (optional).
        try {
          const cfg = await readConfig();
          await writeConfig({ ...cfg, discord: { ...cfg.discord, guildId } });
        } catch { /* no studio: keep it local */ }
        await get().loadChannels();
      },
    }),
    { ...persistOptions, name: "lemon.discord", partialize: (s) => ({ connected: s.connected, botName: s.botName, botId: s.botId, botAvatarUrl: s.botAvatarUrl, guildId: s.guildId, lastRead: s.lastRead }) },
  ),
);

/** Channels with messages newer than the last one seen. */
export const isUnread = (c: DChannel, lastRead: Record<string, string>) => !!lastRead[c.id] && newerId(c.lastMessageId, lastRead[c.id]);

let watching = false;
/** Checks every 30 s (window visible) which channels got new messages, even with the dock closed. */
export function watchChannels() {
  if (watching) return;
  watching = true;
  setInterval(() => {
    const s = useDiscord.getState();
    if (!document.hidden && s.connected && s.guildId) void s.loadChannels(true);
  }, 30_000);
}
