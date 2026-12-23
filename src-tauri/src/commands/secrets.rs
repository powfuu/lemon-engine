//! OS-keychain secret store. Values never cross to the frontend: only set/delete/present.
use keyring::Entry;

const SERVICE: &str = "studio.teamlemon.motor";
const MAX_LEN: usize = 512;

fn valid(name: &str) -> bool {
    matches!(name, "openai" | "discord" | "anthropic")
}

fn entry(name: &str) -> Result<Entry, String> {
    if !valid(name) {
        return Err(format!("Secreto desconocido: {name}"));
    }
    Entry::new(SERVICE, name).map_err(|e| e.to_string())
}

fn clean(value: &str) -> Result<&str, String> {
    let v = value.trim();
    if v.is_empty() {
        return Err("El valor no puede estar vacío".into());
    }
    if v.len() > MAX_LEN {
        return Err("El valor es demasiado largo".into());
    }
    Ok(v)
}

/// Rust-only accessor (not a command): used by the OpenAI/Discord clients.
pub(crate) fn secret_get(name: &str) -> Option<String> {
    entry(name).ok()?.get_password().ok()
}

#[tauri::command]
pub fn secret_set(name: String, value: String) -> Result<(), String> {
    let v = clean(&value)?;
    entry(&name)?.set_password(v).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn secret_delete(name: String) -> Result<(), String> {
    match entry(&name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
pub fn secret_present(name: String) -> bool {
    secret_get(&name).is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-motor-app-AC-2
    #[test]
    fn valid_names() {
        assert!(valid("openai"));
        assert!(valid("discord"));
        assert!(!valid(""));
        assert!(!valid("OpenAI"));
        assert!(!valid("github"));
    }

    // lemon-motor-app-AC-2
    #[test]
    fn clean_trims_and_bounds() {
        assert_eq!(clean("  sk-abc \n").unwrap(), "sk-abc");
        assert!(clean("   ").is_err());
        assert!(clean(&"a".repeat(513)).is_err());
        assert!(clean(&"a".repeat(512)).is_ok());
    }

    // lemon-motor-app-AC-2
    #[test]
    fn unknown_name_rejected_without_keychain() {
        assert!(secret_set("nope".into(), "x".into()).is_err());
        assert!(secret_delete("nope".into()).is_err());
        assert!(!secret_present("nope".into()));
        assert!(secret_get("nope").is_none());
    }
}
