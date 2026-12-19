//! Minimal Godot 4 Variant codec + remote-debugger framing, enough to host an `--embedded` game:
//! nil, bool, int, float, String, Vector2i, StringName, Array. Other types fail to decode and the
//! caller skips that message (frames are length-prefixed, so the stream stays in sync).

#[derive(Debug, Clone, PartialEq)]
pub enum V {
    Nil,
    Bool(bool),
    Int(i64),
    Float(f64),
    Str(String),
    V2i(i32, i32),
    Arr(Vec<V>),
    Bytes(Vec<u8>),
}

const FLAG_64: u32 = 1 << 16;

pub fn encode(v: &V, out: &mut Vec<u8>) {
    let u32le = |out: &mut Vec<u8>, n: u32| out.extend(n.to_le_bytes());
    match v {
        V::Nil => u32le(out, 0),
        V::Bool(b) => { u32le(out, 1); u32le(out, *b as u32) }
        V::Int(i) => {
            if i32::try_from(*i).is_ok() { u32le(out, 2); out.extend((*i as i32).to_le_bytes()) }
            else { u32le(out, 2 | FLAG_64); out.extend(i.to_le_bytes()) }
        }
        V::Float(f) => { u32le(out, 3 | FLAG_64); out.extend(f.to_le_bytes()) }
        V::Str(s) => {
            u32le(out, 4);
            u32le(out, s.len() as u32);
            out.extend(s.as_bytes());
            out.resize(out.len() + (4 - s.len() % 4) % 4, 0);
        }
        V::V2i(x, y) => { u32le(out, 6); out.extend(x.to_le_bytes()); out.extend(y.to_le_bytes()) }
        V::Bytes(b) => {
            u32le(out, 29);
            u32le(out, b.len() as u32);
            out.extend(b);
            out.resize(out.len() + (4 - b.len() % 4) % 4, 0);
        }
        V::Arr(a) => {
            u32le(out, 28);
            u32le(out, a.len() as u32);
            a.iter().for_each(|e| encode(e, out));
        }
    }
}

/// Decodes one Variant at `b[*i..]`, advancing `i`.
pub fn decode(b: &[u8], i: &mut usize) -> Result<V, String> {
    let mut take = |n: usize| -> Result<&[u8], String> {
        let s = b.get(*i..*i + n).ok_or("variant truncada")?;
        *i += n;
        Ok(s)
    };
    let u32at = |s: &[u8]| u32::from_le_bytes([s[0], s[1], s[2], s[3]]);
    let header = u32at(take(4)?);
    let wide = header & FLAG_64 != 0;
    Ok(match header & 0xFF {
        0 => V::Nil,
        1 => V::Bool(u32at(take(4)?) != 0),
        2 if wide => V::Int(i64::from_le_bytes(take(8)?.try_into().unwrap())),
        2 => V::Int(i32::from_le_bytes(take(4)?.try_into().unwrap()) as i64),
        3 if wide => V::Float(f64::from_le_bytes(take(8)?.try_into().unwrap())),
        3 => V::Float(f32::from_le_bytes(take(4)?.try_into().unwrap()) as f64),
        4 | 21 => {
            let n = u32at(take(4)?) as usize;
            let s = String::from_utf8_lossy(take(n)?).into_owned();
            take((4 - n % 4) % 4)?;
            V::Str(s)
        }
        29 => {
            let n = u32at(take(4)?) as usize;
            let v = take(n)?.to_vec();
            take((4 - n % 4) % 4)?;
            V::Bytes(v)
        }
        6 => { let s = take(8)?; V::V2i(i32::from_le_bytes(s[0..4].try_into().unwrap()), i32::from_le_bytes(s[4..8].try_into().unwrap())) }
        28 => {
            if header >> 16 & 0b11 != 0 { return Err("array tipado no soportado".into()) }
            let n = (u32at(take(4)?) & 0x7FFF_FFFF) as usize;
            let mut a = Vec::with_capacity(n.min(1024));
            for _ in 0..n { a.push(decode(b, i)?) }
            V::Arr(a)
        }
        t => return Err(format!("tipo Variant {t} no soportado")),
    })
}

/// One debugger message `[name, thread_id, data]` as a length-prefixed frame.
pub fn frame(name: &str, thread: i64, data: Vec<V>) -> Vec<u8> {
    let mut body = Vec::new();
    encode(&V::Arr(vec![V::Str(name.into()), V::Int(thread), V::Arr(data)]), &mut body);
    let mut out = (body.len() as u32).to_le_bytes().to_vec();
    out.extend(body);
    out
}

/// Parses a frame body into (name, thread, data); None for shapes we don't understand.
pub fn parse_message(body: &[u8]) -> Option<(String, i64, Vec<V>)> {
    match decode(body, &mut 0).ok()? {
        V::Arr(mut a) if a.len() == 3 => {
            let (V::Str(n), V::Int(t), V::Arr(d)) = (a.remove(0), a.remove(0), a.remove(0)) else { return None };
            Some((n, t, d))
        }
        _ => None,
    }
}

/// `embed:ds_state` payload (DisplayServerEmbeddedState::serialize): the host screen's real scale,
/// so the game sizes its layer right on non-Retina screens (it assumes 2× otherwise).
pub fn ds_state(scale: f32) -> V {
    let mut b = Vec::with_capacity(16);
    b.extend(scale.to_le_bytes());
    b.extend((96.0 * scale).to_le_bytes());
    b.extend(scale.to_le_bytes());
    b.extend(u32::MAX.to_le_bytes());
    V::Bytes(b)
}

/// What the host does with one game message.
#[derive(Debug, PartialEq)]
pub enum Action {
    /// Show the game's CAContext.
    Context(u32),
    /// Script error break: reply `continue` so the game keeps running (errors still reach the console).
    Continue,
    Ignore,
}

pub fn action(name: &str, data: &[V]) -> Action {
    match (name, data.first()) {
        ("game_view:set_context_id", Some(V::Int(id))) => Action::Context(*id as u32),
        ("debug_enter", _) => Action::Continue,
        _ => Action::Ignore,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // lemon-game-studio-AC-6
    #[test]
    fn roundtrips_supported_variants() {
        let v = V::Arr(vec![V::Nil, V::Bool(true), V::Int(-7), V::Int(1 << 40), V::Float(1.5), V::Str("héllo".into()), V::V2i(1280, 720), V::Arr(vec![]), V::Bytes(vec![1, 2, 3])]);
        let mut b = Vec::new();
        encode(&v, &mut b);
        assert_eq!(b.len() % 4, 0);
        assert_eq!(decode(&b, &mut 0).unwrap(), v);
    }

    // lemon-game-studio-AC-6
    #[test]
    fn frames_messages_like_godot() {
        let f = frame("embed:window_size", 1, vec![V::V2i(640, 360)]);
        assert_eq!(u32::from_le_bytes(f[..4].try_into().unwrap()) as usize, f.len() - 4);
        // Godot: Array header 28, 3 elements, then String "embed:window_size" (17 bytes + 3 pad).
        assert_eq!(&f[4..12], &[28, 0, 0, 0, 3, 0, 0, 0]);
        assert_eq!(&f[12..20], &[4, 0, 0, 0, 17, 0, 0, 0]);
        let (n, t, d) = parse_message(&f[4..]).unwrap();
        assert_eq!((n.as_str(), t, d), ("embed:window_size", 1, vec![V::V2i(640, 360)]));
    }

    // lemon-game-studio-AC-6
    #[test]
    fn ds_state_matches_godot_layout() {
        let V::Bytes(b) = ds_state(1.0) else { panic!() };
        assert_eq!(b.len(), 16);
        assert_eq!(f32::from_le_bytes(b[0..4].try_into().unwrap()), 1.0);
        assert_eq!(f32::from_le_bytes(b[4..8].try_into().unwrap()), 96.0);
        assert_eq!(f32::from_le_bytes(b[8..12].try_into().unwrap()), 1.0);
    }

    // lemon-game-studio-AC-6
    #[test]
    fn maps_context_id_and_debug_break() {
        assert_eq!(action("game_view:set_context_id", &[V::Int(4242)]), Action::Context(4242));
        assert_eq!(action("debug_enter", &[V::Bool(true)]), Action::Continue);
        assert_eq!(action("output", &[]), Action::Ignore);
        // Unsupported payloads are reported, not panicked on.
        assert!(decode(&[20, 0, 0, 0], &mut 0).is_err());
    }
}
