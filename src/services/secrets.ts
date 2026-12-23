import { invoke } from "@tauri-apps/api/core";

export type SecretName = "openai" | "discord" | "anthropic";

export const setSecret = (name: SecretName, value: string) => invoke<void>("secret_set", { name, value });
export const removeSecret = (name: SecretName) => invoke<void>("secret_delete", { name });
export const secretPresent = (name: SecretName) => invoke<boolean>("secret_present", { name });
