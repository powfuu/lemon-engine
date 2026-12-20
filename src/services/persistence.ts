import { invoke } from "@tauri-apps/api/core";
import { createJSONStorage, type PersistStorage, type StateStorage } from "zustand/middleware";
import { isTauri } from "../lib/platform";
import { toast } from "../stores/toastStore";

/**
 * Zustand storage backed by JSON files in the app data dir (src-tauri/src/persistence).
 * Writes are debounced per key. Falls back to localStorage in a plain browser.
 * Reads migrate data saved by earlier builds in localStorage.
 */
const timers = new Map<string, number>();
const pending = new Map<string, () => string>();

// Keep writes ordered per file while Rust syncs them off the UI thread.
const writing = new Map<string, Promise<void>>();
function flush(key: string) {
  const value = pending.get(key);
  pending.delete(key);
  window.clearTimeout(timers.get(key));
  timers.delete(key);
  if (!value) return writing.get(key);
  const save = () => invoke<void>("state_save", { key, value: value() });
  const prior = writing.get(key);
  const job = (prior ? prior.then(save) : save()).catch((e) => {
    console.error(`Failed to save ${key}`, e);
    toast({ kind: "error", title: "No se pudo guardar el estado del editor", detail: String(e) });
  }).finally(() => {
    if (writing.get(key) === job) writing.delete(key);
  });
  writing.set(key, job);
  return job;
}

const fileStorage: StateStorage = {
  async getItem(key) {
    const value = await invoke<string | null>("state_load", { key }).catch((e) => {
      console.error(`Failed to load ${key}`, e);
      return null;
    });
    return value ?? localStorage.getItem(key);
  },
  setItem(key, value) {
    pending.set(key, () => value);
    window.clearTimeout(timers.get(key));
    timers.set(key, window.setTimeout(() => flush(key), 250));
  },
  async removeItem(key) {
    pending.delete(key);
    await writing.get(key);
    await invoke("state_remove", { key });
  },
};

export const appStorage: StateStorage = isTauri ? fileStorage : localStorage;

/** Persist any queued writes immediately (e.g. before the window closes). */
export function flushPendingWrites(): Promise<unknown> {
  return Promise.all([...new Set([...pending.keys(), ...writing.keys()])].map(flush));
}

// Delay serialization itself, not just the disk write. Large chat histories
// can contain several MB of inline images and change on every stream event.
export function deferredStorage<T>(): PersistStorage<T> {
  const storage = createJSONStorage<T>(() => appStorage)!;
  if (!isTauri) return storage;
  let previous: T | undefined;
  return {
    ...storage,
    setItem(key, value) {
      if (value.state === previous) return;
      previous = value.state;
      pending.set(key, () => JSON.stringify(value));
      window.clearTimeout(timers.get(key));
      timers.set(key, window.setTimeout(() => void flush(key), 500));
    },
  };
}
