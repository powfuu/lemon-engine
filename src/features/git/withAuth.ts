import { invoke } from "@tauri-apps/api/core";
import { remoteService } from "../../services/git";
import { toast } from "../../stores/toastStore";
import { askCredentials } from "../../components/git/CredentialsDialog";

/** Aborts an action without an error toast (the user is already being told what happens). */
export class SilentError extends Error {}

const AUTH = /could not read (password|username)|terminal prompts disabled|authentication failed|invalid username or password|access denied/i;

/**
 * Runs a git network operation; if it fails for lack of credentials, asks for them (in-app),
 * saves them in the keychain via git's credential helper and tries once more.
 */
export async function withAuth<T>(repo: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!AUTH.test(String(e))) throw e;
    const remotes = await remoteService.list(repo).catch(() => []);
    const remote = remotes.find((r) => r.name === "origin" && /^https?:\/\//.test(r.url)) ?? remotes.find((r) => /^https?:\/\//.test(r.url));
    if (!remote) throw e;
    const authority = remote.url.replace(/^https?:\/\//, "").split("/")[0] ?? "";
    const host = authority.split("@").pop() ?? authority;
    const user = authority.includes("@") ? authority.split("@")[0]!.split(":")[0]! : "";
    const creds = await askCredentials(host, user);
    if (creds === "installing") throw new SilentError();
    if (!creds) throw new Error("Inicio de sesión cancelado.");
    if (creds === "browser") {
      toast({ kind: "info", title: `Inicia sesión en ${host} en tu navegador`, detail: "Lemon Studio continúa cuando termines." });
      await invoke("git_browser_login", { repo, remote: remote.name });
    } else {
      await remoteService.storeCredential(repo, remote.url, creds.username, creds.password);
    }
    return await fn();
  }
}
