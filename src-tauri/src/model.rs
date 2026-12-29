//! The mouse settings, and their translation from and to its memory. No hardware access here.
//!
//! The encoding of key sequences and macros follows m913ctl (MIT, see LICENSE-m913ctl).

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::protocol::*;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Config {
    pub polling: u16,
    pub dpi: Dpi,
    pub light: Light,
    pub buttons: BTreeMap<String, Action>,
    pub macros: Vec<Macro>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Dpi {
    pub levels: [u16; 5],
    pub count: u8,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum LightMode {
    Off,
    Steady,
    Breathing,
    Neon,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Light {
    pub mode: LightMode,
    pub color: String,
    pub brightness: u8,
    pub speed: u8,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum Action {
    Disable,
    /// 1 left, 2 right, 4 middle, 8 back, 16 forward.
    Mouse {
        button: u8,
    },
    /// 1 cycle, 2 up, 3 down.
    Dpi {
        step: u8,
    },
    /// `mods`: HID bits (Ctrl, Shift, Alt, Super, then the right-hand ones). `key`: HID usage, 0 for none.
    Key {
        mods: u8,
        key: u16,
    },
    Media {
        code: u16,
    },
    Macro {
        slot: u8,
        repeat: u8,
    },
    Fire {
        speed: u8,
        times: u8,
    },
    PollingSwitch,
    LightToggle,
    /// Contents this program has no name for, kept as they are.
    Raw {
        record: [u8; 3],
        slot: Option<Vec<u8>>,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Macro {
    pub slot: u8,
    pub name: String,
    pub events: Vec<Event>,
    /// The bytes of a macro this program cannot read, kept as they are. It has no events then.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw: Option<Vec<u8>>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Modifier,
    Key,
    Media,
    Mouse,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Event {
    pub down: bool,
    pub kind: Kind,
    pub code: u16,
    /// Pause after the event, in milliseconds.
    pub delay: u16,
}

impl Kind {
    fn code(self, down: bool) -> u8 {
        let pressed = match self {
            Kind::Modifier => EV_MODIFIER,
            Kind::Key => EV_KEY,
            Kind::Media => EV_MEDIA,
            Kind::Mouse => EV_MOUSE,
        };
        if down {
            pressed
        } else {
            release(pressed)
        }
    }
}

impl Action {
    /// True if the button plays this macro, even when the macro is missing.
    fn plays(&self, wanted: u8) -> bool {
        match self {
            Action::Macro { slot, .. }
            | Action::Raw {
                record: [T_MACRO, slot, _],
                ..
            } => *slot == wanted,
            _ => false,
        }
    }

    fn is_sequence(&self) -> bool {
        matches!(
            self,
            Action::Key { .. }
                | Action::Media { .. }
                | Action::Raw {
                    record: [T_SEQUENCE, ..],
                    ..
                }
        )
    }
}

/// Bytes to store at an address.
#[derive(Debug, PartialEq, Clone)]
pub struct Write {
    pub addr: usize,
    pub data: Vec<u8>,
}

impl Default for Config {
    /// The settings read from a mouse nobody had configured yet.
    fn default() -> Self {
        let mut buttons = BTreeMap::new();
        for (i, key) in [
            0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x57, 0x56,
        ]
        .into_iter()
        .enumerate()
        {
            buttons.insert((i + 1).to_string(), Action::Key { mods: 0, key });
        }
        buttons.insert("left".into(), Action::Mouse { button: 1 });
        buttons.insert("right".into(), Action::Mouse { button: 2 });
        buttons.insert("middle".into(), Action::Mouse { button: 4 });
        buttons.insert("fire".into(), Action::Fire { speed: 20, times: 3 });
        Config {
            polling: 125,
            dpi: Dpi {
                levels: [1000, 2000, 4000, 8000, 16000],
                count: 5,
            },
            light: Light {
                mode: LightMode::Neon,
                color: "#ff0000".into(),
                brightness: 128,
                speed: 3,
            },
            buttons,
            macros: vec![],
        }
    }
}

// ---------------------------------------------------------------- decoding

/// Areas to read besides the general settings: the key sequences some button uses.
pub fn slots_used(mem: &[u8]) -> Vec<(usize, usize)> {
    BUTTONS
        .iter()
        .filter(|(_, r)| mem[ADDR_RECORDS + 4 * r] == T_SEQUENCE)
        .map(|(_, r)| (ADDR_SLOTS + SLOT_SIZE * r, SLOT_SIZE))
        .collect()
}

/// The bytes a macro takes from the start of its slot, checksum included. Nothing if the slot is free.
pub fn macro_length(slot: &[u8]) -> Option<usize> {
    let &[high, low] = slot.get(MACRO_NAME..MACRO_NAME + 2)? else {
        return None;
    };
    let events = usize::from(u16::from_be_bytes([high, low]));
    (1..=MACRO_EVENTS)
        .contains(&events)
        .then_some(MACRO_NAME + 2 + 5 * events + 1)
}

pub fn decode(mem: &[u8]) -> Config {
    let macros: Vec<Macro> = (0..MACRO_COUNT)
        .filter_map(|i| decode_macro(i as u8, &mem[ADDR_MACROS + MACRO_SIZE * i..]))
        .collect();
    let mut levels = [0u16; 5];
    for (i, level) in levels.iter_mut().enumerate() {
        let code = mem[ADDR_DPI + 4 * i];
        let rank = DPI_CODES.iter().rposition(|c| *c <= code).unwrap_or(0);
        *level = (rank as u16 + 1) * 100;
    }
    let polling = POLLING
        .iter()
        .find(|(_, c)| *c == mem[ADDR_POLLING])
        .map_or(1000, |(hz, _)| *hz);
    let buttons = BUTTONS
        .iter()
        .map(|(name, r)| (name.to_string(), decode_button(mem, *r, &macros)))
        .collect();
    Config {
        polling,
        dpi: Dpi {
            levels,
            count: mem[ADDR_DPI_COUNT].clamp(1, 5),
        },
        light: Light {
            mode: match mem[ADDR_LIGHT_MODE] {
                1 => LightMode::Steady,
                2 => LightMode::Breathing,
                3 => LightMode::Neon,
                _ => LightMode::Off,
            },
            color: format!(
                "#{:02x}{:02x}{:02x}",
                mem[ADDR_COLOR],
                mem[ADDR_COLOR + 1],
                mem[ADDR_COLOR + 2]
            ),
            brightness: mem[ADDR_BRIGHTNESS].max(1),
            speed: mem[ADDR_SPEED].clamp(1, 5),
        },
        buttons,
        macros,
    }
}

fn decode_button(mem: &[u8], r: usize, macros: &[Macro]) -> Action {
    let at = ADDR_RECORDS + 4 * r;
    let rec = [mem[at], mem[at + 1], mem[at + 2]];
    let raw = |slot| Action::Raw { record: rec, slot };
    match rec {
        [T_DISABLE, 0, 0] => Action::Disable,
        [T_MOUSE, button @ (1 | 2 | 4 | 8 | 16), 0] => Action::Mouse { button },
        [T_DPI, step @ 1..=3, 0] => Action::Dpi { step },
        [T_FIRE, speed @ 3..=255, times @ 1..=3] => Action::Fire { speed, times },
        [T_MACRO, slot, repeat @ 1..=255] if macros.iter().any(|m| m.slot == slot) => {
            Action::Macro { slot, repeat }
        }
        [T_POLLING, 0, 0] => Action::PollingSwitch,
        [T_LIGHT, 0, 0] => Action::LightToggle,
        [T_SEQUENCE, 0, 0] => {
            let start = ADDR_SLOTS + SLOT_SIZE * r;
            let slot = &mem[start..start + SLOT_SIZE];
            decode_sequence(slot).unwrap_or_else(|| raw(Some(slot.to_vec())))
        }
        _ => raw(None),
    }
}

fn decode_sequence(slot: &[u8]) -> Option<Action> {
    let n = slot[0] as usize;
    if n == 0 || n > SLOT_EVENTS || n % 2 == 1 || slot[1 + 3 * n] != ck(&slot[..1 + 3 * n]) {
        return None;
    }
    let events: Vec<(u8, u16)> = slot[1..1 + 3 * n]
        .chunks(3)
        .map(|e| (e[0], u16::from_le_bytes([e[1], e[2]])))
        .collect();
    let (down, up) = events.split_at(n / 2);
    if !down
        .iter()
        .zip(up)
        .all(|(d, u)| u.0 == release(d.0) && u.1 == d.1)
    {
        return None;
    }
    if let [(EV_MEDIA, code)] = down {
        return Some(Action::Media { code: *code });
    }
    let (mut mods, mut key) = (0u8, 0u16);
    for (kind, code) in down {
        match *kind {
            EV_MODIFIER if key == 0 && code.is_power_of_two() && *code <= 0x80 => mods |= *code as u8,
            EV_KEY if key == 0 && *code != 0 => key = *code,
            _ => return None,
        }
    }
    let action = Action::Key { mods, key };
    // Keep the original unless this program would write the very same bytes.
    (encode_action(&action, &[]).ok()?.1? == slot[..2 + 3 * n]).then_some(action)
}

/// `bytes` starts with the slot, and may go on after it.
fn decode_macro(slot: u8, bytes: &[u8]) -> Option<Macro> {
    let bytes = bytes.get(..macro_length(bytes)?)?;
    let (body, sum) = bytes[MACRO_NAME..].split_at(bytes.len() - MACRO_NAME - 1);
    let events = (sum == [ck(body)]).then(|| decode_events(&body[2..])).flatten();
    let len = bytes[0] as usize;
    let mut name = String::new();
    if len % 2 == 0 && len < MACRO_NAME {
        let units: Vec<u16> = bytes[1..=len]
            .chunks(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        name = String::from_utf16_lossy(&units);
    }
    if name.trim().is_empty() {
        name = format!("Macro {}", slot + 1);
    }
    Some(Macro {
        slot,
        name,
        raw: events.is_none().then(|| bytes.to_vec()),
        events: events.unwrap_or_default(),
    })
}

fn decode_events(bytes: &[u8]) -> Option<Vec<Event>> {
    bytes
        .chunks(5)
        .map(|e| {
            let kinds = [Kind::Modifier, Kind::Key, Kind::Media, Kind::Mouse];
            let kind = kinds
                .into_iter()
                .find(|k| [k.code(true), k.code(false)].contains(&e[0]))?;
            Some(Event {
                down: e[0] == kind.code(true),
                kind,
                code: u16::from_le_bytes([e[1], e[2]]),
                delay: u16::from_be_bytes([e[3], e[4]]),
            })
        })
        .collect()
}

// ---------------------------------------------------------------- encoding

/// Checks a whole configuration, as needed before trusting an imported file.
pub fn validate(config: &Config) -> Result<()> {
    plan(config, None).map(|_| ())
}

/// The writes that turn the memory `mem` into `config`.
///
/// Only what differs from the decoded memory is written, so a value this program cannot represent
/// survives until the user changes that very setting.
pub fn changes(config: &Config, mem: &[u8]) -> Result<Vec<Write>> {
    plan(config, Some(&decode(mem)))
}

fn is_left_click(action: Option<&Action>) -> bool {
    matches!(action, Some(Action::Mouse { button: 1 }))
}

/// Everything is checked before the first write. The order matters if the mouse is unplugged half-way:
/// a button is disabled while what it plays is rewritten, macros and key sequences come before the
/// buttons using them, and a button gains the left click before another one loses it.
fn plan(config: &Config, current: Option<&Config>) -> Result<Vec<Write>> {
    if config.buttons.len() != BUTTONS.len() || BUTTONS.iter().any(|(b, _)| !config.buttons.contains_key(*b))
    {
        return Err(Error::invalid(
            "The configuration must set each of the 16 buttons, and nothing else.",
        ));
    }
    if !config.buttons.values().any(|a| is_left_click(Some(a))) {
        return Err(Error::invalid("No button does a left click."));
    }

    let mut contents = Vec::new();
    let mut slots: Vec<u8> = Vec::new();
    let mut rewritten: Vec<u8> = Vec::new();
    for m in &config.macros {
        if m.slot as usize >= MACRO_COUNT || slots.contains(&m.slot) {
            return Err(Error::invalid(format!("Macro \"{}\": invalid slot.", m.name)));
        }
        slots.push(m.slot);
        if !current.is_some_and(|c| c.macros.contains(m)) {
            rewritten.push(m.slot);
            contents.push(Write {
                addr: ADDR_MACROS + MACRO_SIZE * m.slot as usize,
                data: encode_macro(m)?,
            });
        }
    }

    let mut out = Vec::new();
    let mut records = Vec::new();
    for (name, r) in BUTTONS {
        let action = &config.buttons[name];
        let old = current.and_then(|c| c.buttons.get(name));
        let mut pause = old.is_some_and(|a| rewritten.iter().any(|slot| a.plays(*slot)));
        let missing = matches!(action, Action::Macro { slot, .. } if !slots.contains(slot));
        if old == Some(action) && !pause && !missing {
            continue;
        }
        let (record, slot) = encode_action(action, &slots)
            .map_err(|e| Error::invalid(format!("Button {name}: {}", e.detail)))?;
        if let Some(data) = slot {
            // What fits in one report is written at once.
            pause |= data.len() > CHUNK && old.is_some_and(Action::is_sequence);
            contents.push(Write {
                addr: ADDR_SLOTS + SLOT_SIZE * r,
                data,
            });
        }
        if pause {
            out.push(Write {
                addr: ADDR_RECORDS + 4 * r,
                data: closed(&[T_DISABLE, 0, 0]),
            });
        }
        let rank = match (is_left_click(Some(action)), is_left_click(old)) {
            (true, _) => 0,
            (false, false) => 1,
            (false, true) => 2,
        };
        records.push((
            rank,
            Write {
                addr: ADDR_RECORDS + 4 * r,
                data: record,
            },
        ));
    }
    records.sort_by_key(|(rank, _)| *rank);
    out.extend(contents);
    out.extend(records.into_iter().map(|(_, w)| w));

    // Removed macros: an empty header, once no button refers to them any more.
    for old in current
        .iter()
        .flat_map(|c| &c.macros)
        .filter(|m| !slots.contains(&m.slot))
    {
        let mut data = vec![0; MACRO_NAME];
        data.extend(closed(&[0, 0]));
        out.push(Write {
            addr: ADDR_MACROS + MACRO_SIZE * old.slot as usize,
            data,
        });
    }

    plan_sensor(config, current, &mut out)?;
    plan_light(&config.light, current.map(|c| &c.light), &mut out)?;
    Ok(out)
}

fn plan_sensor(config: &Config, current: Option<&Config>, out: &mut Vec<Write>) -> Result<()> {
    let code = POLLING.iter().find(|(hz, _)| *hz == config.polling);
    let code = code
        .ok_or_else(|| Error::invalid("The polling rate must be 125, 250, 500 or 1000 Hz."))?
        .1;
    if current.map(|c| c.polling) != Some(config.polling) {
        out.push(Write {
            addr: ADDR_POLLING,
            data: closed(&[code]),
        });
    }
    for (i, dpi) in config.dpi.levels.iter().enumerate() {
        if !(100..=16000).contains(dpi) || dpi % 100 != 0 {
            return Err(Error::invalid(format!(
                "DPI level {}: 100 to 16000, in steps of 100.",
                i + 1
            )));
        }
        if current.map(|c| c.dpi.levels[i]) != Some(*dpi) {
            let c = DPI_CODES[(dpi / 100 - 1) as usize];
            out.push(Write {
                addr: ADDR_DPI + 4 * i,
                data: closed(&[c, c, 0]),
            });
        }
    }
    if !(1..=5).contains(&config.dpi.count) {
        return Err(Error::invalid("Use 1 to 5 DPI levels."));
    }
    if current.map(|c| c.dpi.count) != Some(config.dpi.count) {
        out.push(Write {
            addr: ADDR_DPI_COUNT,
            data: closed(&[config.dpi.count]),
        });
    }
    Ok(())
}

fn plan_light(light: &Light, current: Option<&Light>, out: &mut Vec<Write>) -> Result<()> {
    let color =
        parse_color(&light.color).ok_or_else(|| Error::invalid("The colour must look like #rrggbb."))?;
    if light.brightness == 0 || !(1..=5).contains(&light.speed) {
        return Err(Error::invalid(
            "Light brightness must be 1 to 255 and speed 1 to 5.",
        ));
    }
    if current.map(|l| &l.color) != Some(&light.color) {
        out.push(Write {
            addr: ADDR_COLOR,
            data: closed(&color),
        });
    }
    if current.map(|l| l.brightness) != Some(light.brightness) {
        out.push(Write {
            addr: ADDR_BRIGHTNESS,
            data: closed(&[light.brightness]),
        });
    }
    if current.map(|l| l.speed) != Some(light.speed) {
        out.push(Write {
            addr: ADDR_SPEED,
            data: closed(&[light.speed]),
        });
    }
    if current.map(|l| l.mode) != Some(light.mode) {
        out.push(Write {
            addr: ADDR_LIGHT_MODE,
            data: closed(&[light.mode as u8]),
        });
    }
    Ok(())
}

type Encoded = (Vec<u8>, Option<Vec<u8>>);

fn encode_action(action: &Action, macros: &[u8]) -> Result<Encoded> {
    let simple = |rec: [u8; 3]| Ok((closed(&rec), None));
    let down: Vec<(u8, u16)> = match action {
        Action::Disable => return simple([T_DISABLE, 0, 0]),
        Action::Mouse {
            button: button @ (1 | 2 | 4 | 8 | 16),
        } => return simple([T_MOUSE, *button, 0]),
        Action::Mouse { .. } => return Err(Error::invalid("unknown mouse button.")),
        Action::Dpi { step: step @ 1..=3 } => return simple([T_DPI, *step, 0]),
        Action::Dpi { .. } => return Err(Error::invalid("unknown DPI command.")),
        Action::Fire {
            speed: speed @ 3..=255,
            times: times @ 1..=3,
        } => return simple([T_FIRE, *speed, *times]),
        Action::Fire { .. } => {
            return Err(Error::invalid(
                "rapid fire takes a speed of 3 to 255 and 1 to 3 clicks.",
            ))
        }
        Action::PollingSwitch => return simple([T_POLLING, 0, 0]),
        Action::LightToggle => return simple([T_LIGHT, 0, 0]),
        Action::Macro { slot, repeat } => {
            if !macros.contains(slot) {
                return Err(Error::invalid("its macro does not exist."));
            }
            if *repeat == 0 {
                return Err(Error::invalid("invalid repeat count."));
            }
            return simple([T_MACRO, *slot, *repeat]);
        }
        Action::Raw { record, slot } => {
            if slot.as_ref().is_some_and(|s| s.len() > SLOT_SIZE) {
                return Err(Error::invalid("contents too long."));
            }
            return Ok((closed(record), slot.clone()));
        }
        Action::Media { code } => vec![(EV_MEDIA, *code)],
        Action::Key { mods, key } => {
            let mut down: Vec<(u8, u16)> = (0..8)
                .filter(|b| mods & (1 << b) != 0)
                .map(|b| (EV_MODIFIER, 1 << b))
                .collect();
            if *key != 0 {
                down.push((EV_KEY, *key));
            }
            down
        }
    };
    if down.is_empty() {
        return Err(Error::invalid("no key chosen."));
    }
    if down.len() * 2 > SLOT_EVENTS {
        return Err(Error::invalid("at most 3 keys, modifiers included."));
    }
    let mut body = vec![2 * down.len() as u8];
    for (kind, code) in down
        .iter()
        .copied()
        .chain(down.iter().map(|(k, c)| (release(*k), *c)))
    {
        body.push(kind);
        body.extend(code.to_le_bytes());
    }
    Ok((closed(&[T_SEQUENCE, 0, 0]), Some(closed(&body))))
}

/// A key that is never released is accepted, since a macro made elsewhere may hold one on purpose. The
/// page refuses it in the macros edited there.
fn encode_macro(m: &Macro) -> Result<Vec<u8>> {
    if let Some(raw) = &m.raw {
        // An imported profile must not pass a readable macro off as unreadable.
        if decode_macro(m.slot, raw).as_ref() != Some(m) {
            return Err(Error::invalid(format!("Macro \"{}\": invalid contents.", m.name)));
        }
        return Ok(raw.clone());
    }
    let name: Vec<u8> = m.name.encode_utf16().flat_map(u16::to_le_bytes).collect();
    if name.is_empty() || name.len() >= MACRO_NAME {
        return Err(Error::invalid(format!(
            "Macro \"{}\": the name takes 1 to 14 characters.",
            m.name
        )));
    }
    if m.events.is_empty() || m.events.len() > MACRO_EVENTS {
        return Err(Error::invalid(format!(
            "Macro \"{}\": 1 to {MACRO_EVENTS} steps.",
            m.name
        )));
    }
    let mut body = (m.events.len() as u16).to_be_bytes().to_vec();
    for e in &m.events {
        body.push(e.kind.code(e.down));
        body.extend(e.code.to_le_bytes());
        body.extend(e.delay.to_be_bytes());
    }
    let mut out = vec![name.len() as u8];
    out.extend(name);
    out.resize(MACRO_NAME, 0);
    out.extend(closed(&body));
    Ok(out)
}

fn parse_color(c: &str) -> Option<[u8; 3]> {
    let h = c.strip_prefix('#').filter(|h| h.len() == 6)?;
    let v = u32::from_str_radix(h, 16).ok()?;
    Some([(v >> 16) as u8, (v >> 8) as u8, v as u8])
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn blank() -> Vec<u8> {
        vec![0xff; MEMORY_END]
    }

    pub fn store(mem: &mut [u8], writes: &[Write]) {
        for w in writes {
            mem[w.addr..w.addr + w.data.len()].copy_from_slice(&w.data);
        }
    }

    pub fn ev(down: bool, kind: Kind, code: u16, delay: u16) -> Event {
        Event {
            down,
            kind,
            code,
            delay,
        }
    }

    pub fn recorded(slot: u8, name: &str, events: Vec<Event>) -> Macro {
        Macro {
            slot,
            name: name.into(),
            events,
            raw: None,
        }
    }

    fn rich() -> Config {
        let mut c = Config {
            polling: 1000,
            ..Config::default()
        };
        c.dpi = Dpi {
            levels: [400, 800, 1600, 3200, 6400],
            count: 3,
        };
        c.light = Light {
            mode: LightMode::Breathing,
            color: "#12ab00".into(),
            brightness: 7,
            speed: 5,
        };
        let events = vec![
            ev(true, Kind::Modifier, 2, 3),
            ev(true, Kind::Key, 4, 1234),
            ev(false, Kind::Key, 4, 0),
            ev(false, Kind::Modifier, 2, 3),
        ];
        c.macros = vec![recorded(14, "Éclair", events)];
        let all = [
            Action::Disable,
            Action::Mouse { button: 16 },
            Action::Dpi { step: 3 },
            Action::Key {
                mods: 0x41,
                key: 0x33,
            },
            Action::Key { mods: 2, key: 0 },
            Action::Media { code: 0x0223 },
            Action::Macro {
                slot: 14,
                repeat: 254,
            },
            Action::Fire { speed: 58, times: 2 },
            Action::PollingSwitch,
            Action::LightToggle,
            Action::Raw {
                record: [9, 1, 2],
                slot: None,
            },
        ];
        for (i, a) in all.into_iter().enumerate() {
            c.buttons.insert((i + 1).to_string(), a);
        }
        c
    }

    #[test]
    fn round_trip() {
        for c in [Config::default(), rich()] {
            let mut mem = blank();
            store(&mut mem, &plan(&c, None).unwrap());
            assert_eq!(decode(&mem), c);
            assert_eq!(changes(&c, &mem).unwrap(), vec![], "nothing left to write");
        }
    }

    /// Bytes read from a real mouse: F1, back, DPI levels.
    #[test]
    fn real_mouse_bytes() {
        let f1 = encode_action(&Action::Key { mods: 0, key: 0x3a }, &[]).unwrap();
        assert_eq!(f1.0, [5, 0, 0, 0x50]);
        assert_eq!(f1.1.unwrap(), [2, 0x81, 0x3a, 0, 0x41, 0x3a, 0, 0x1d]);
        assert_eq!(
            encode_action(&Action::Mouse { button: 8 }, &[]).unwrap().0,
            [1, 8, 0, 0x4c]
        );
        let w = plan(&Config::default(), None).unwrap();
        let at = |a| w.iter().find(|w| w.addr == a).unwrap().data.clone();
        assert_eq!(at(ADDR_DPI), [0x0b, 0x0b, 0, 0x3f]);
        assert_eq!(at(ADDR_DPI + 16), [0xbd, 0xbd, 0, 0xdb]);
        assert_eq!(at(ADDR_DPI_COUNT), [5, 0x50]);
    }

    /// Ctrl+Shift+A as Redragon's software writes it (capture from m913ctl).
    #[test]
    fn vendor_combo() {
        assert_eq!(
            encode_action(&Action::Key { mods: 3, key: 4 }, &[])
                .unwrap()
                .1
                .unwrap(),
            [6, 0x80, 1, 0, 0x80, 2, 0, 0x81, 4, 0, 0x40, 1, 0, 0x40, 2, 0, 0x41, 4, 0, 0xff,]
        );
    }

    /// Head and checksum of a macro written by Redragon's software (capture from m913ctl).
    #[test]
    fn vendor_macro() {
        let mut events = Vec::new();
        for b in [1, 2, 4, 16, 8] {
            events.extend([ev(true, Kind::Mouse, b, 50), ev(false, Kind::Mouse, b, 3)]);
        }
        events.extend([
            ev(true, Kind::Key, 5, 3),
            ev(true, Kind::Modifier, 2, 1234),
            ev(false, Kind::Key, 5, 3),
            ev(false, Kind::Modifier, 2, 3),
        ]);
        let data = encode_macro(&recorded(0, "a", events)).unwrap();
        assert_eq!(data[..3], [2, 0x61, 0]);
        assert_eq!(data[MACRO_NAME..MACRO_NAME + 7], [0, 14, 0x84, 1, 0, 0, 0x32]);
        assert_eq!(*data.last().unwrap(), 0xa9);
    }

    #[test]
    fn removed_macro_is_erased() {
        let mut mem = blank();
        store(&mut mem, &plan(&rich(), None).unwrap());
        let after = Config::default();
        let w = changes(&after, &mem).unwrap();
        store(&mut mem, &w);
        assert_eq!(decode(&mem), after);
    }

    #[test]
    fn refuses_dangerous_or_invalid() {
        let bad = |f: &dyn Fn(&mut Config)| {
            let mut c = rich();
            f(&mut c);
            validate(&c).unwrap_err().detail
        };
        assert!(bad(&|c| {
            c.buttons.insert("left".into(), Action::Disable);
        })
        .contains("left click"));
        assert!(bad(&|c| {
            c.buttons.insert("1".into(), Action::Key { mods: 7, key: 4 });
        })
        .contains("3 keys"));
        assert!(bad(&|c| {
            c.buttons.insert("1".into(), Action::Key { mods: 0, key: 0 });
        })
        .contains("no key"));
        assert!(bad(&|c| c.macros.clear()).contains("does not exist"));
        assert!(bad(&|c| c.macros[0].events.clear()).contains("1 to 70 steps"));
        assert!(bad(&|c| c.macros[0].name = "fifteen letters".into()).contains("14 characters"));
        assert!(bad(&|c| c.dpi.levels[2] = 150).contains("DPI level 3"));
        assert!(bad(&|c| c.light.color = "red".into()).contains("colour"));
    }

    /// A macro this program cannot read keeps its slot and its bytes, until the user deletes it.
    #[test]
    fn unreadable_macro_is_kept() {
        let mut mem = blank();
        store(&mut mem, &plan(&rich(), None).unwrap());
        let start = ADDR_MACROS + MACRO_SIZE * 14;
        let sum = start + MACRO_NAME + 2 + 5 * 4;
        for (at, value) in [(sum, mem[sum] ^ 1), (start + MACRO_NAME + 2, 0x91)] {
            let mut mem = mem.clone();
            mem[at] = value;
            let c = decode(&mem);
            let m = &c.macros[0];
            assert_eq!((m.slot, m.name.as_str(), m.events.len()), (14, "Éclair", 0));
            assert_eq!(m.raw.as_deref(), Some(&mem[start..=sum]));
            assert!(matches!(c.buttons["7"], Action::Macro { slot: 14, .. }));
            assert_eq!(changes(&c, &mem).unwrap(), vec![], "nothing to write");

            // It can go through a file, then into another mouse.
            let text = serde_json::to_string(&c).unwrap();
            let c: Config = serde_json::from_str(&text).unwrap();
            let mut other = blank();
            store(&mut other, &plan(&c, None).unwrap());
            assert_eq!(other[start..=sum], mem[start..=sum]);

            let mut without = c.clone();
            without.macros.clear();
            without.buttons.insert("7".into(), Action::Disable);
            let writes = changes(&without, &mem).unwrap();
            store(&mut mem, &writes);
            assert_eq!(decode(&mem), without);
        }
    }

    /// An imported profile cannot hide the steps of a macro, nor write out of its slot.
    #[test]
    fn unreadable_macro_is_checked() {
        let bytes = encode_macro(&rich().macros[0]).unwrap();
        let mut damaged = bytes.clone();
        *damaged.last_mut().unwrap() ^= 1;
        let with = |raw: Vec<u8>| {
            let mut c = rich();
            c.macros[0].events.clear();
            c.macros[0].raw = Some(raw);
            validate(&c)
        };
        assert!(with(damaged.clone()).is_ok());
        assert!(with(bytes).is_err(), "readable");
        for wrong in [
            vec![],
            vec![0; 20],
            vec![0xff; MACRO_SIZE],
            [damaged, vec![0]].concat(),
        ] {
            assert!(with(wrong).is_err());
        }
    }

    /// Made elsewhere, on purpose: it must neither be lost nor block the other changes.
    #[test]
    fn macro_with_a_held_key_is_accepted() {
        let mut c = rich();
        c.macros[0].events.pop();
        let mut mem = blank();
        store(&mut mem, &plan(&c, None).unwrap());
        assert_eq!(decode(&mem), c);
        assert_eq!(changes(&c, &mem).unwrap(), vec![]);
    }

    /// Unknown contents stay untouched.
    #[test]
    fn unknown_sequence_is_kept() {
        let mut mem = blank();
        store(&mut mem, &plan(&Config::default(), None).unwrap());
        let odd = closed(&[4, 0x81, 0x0b, 0, 0x41, 0x0b, 0, 0x81, 0x0c, 0, 0x41, 0x0c, 0]);
        mem[ADDR_SLOTS..ADDR_SLOTS + odd.len()].copy_from_slice(&odd);
        let c = decode(&mem);
        assert!(matches!(c.buttons["1"], Action::Raw { slot: Some(_), .. }));
        assert_eq!(changes(&c, &mem).unwrap(), vec![]);
    }

    /// Unplugged after any number of writes, some button still does a left click.
    #[test]
    fn moving_the_left_click_is_safe_at_every_step() {
        for (from, to) in [("left", "fire"), ("fire", "left"), ("1", "12"), ("12", "right")] {
            let with_left_on = |id: &str| {
                let mut c = Config::default();
                c.buttons.insert("left".into(), Action::Disable);
                c.buttons.insert(id.into(), Action::Mouse { button: 1 });
                c
            };
            let mut mem = blank();
            store(&mut mem, &plan(&with_left_on(from), None).unwrap());
            for w in changes(&with_left_on(to), &mem).unwrap() {
                store(&mut mem, &[w]);
                assert!(
                    decode(&mem).buttons.values().any(|a| is_left_click(Some(a))),
                    "{from} -> {to}"
                );
            }
            assert_eq!(decode(&mem), with_left_on(to));
        }
    }

    /// Values this program cannot represent are not touched by an unrelated change.
    #[test]
    fn unknown_values_survive_other_changes() {
        let mut mem = blank();
        store(&mut mem, &plan(&Config::default(), None).unwrap());
        store(
            &mut mem,
            &[
                Write {
                    addr: ADDR_LIGHT_MODE,
                    data: closed(&[4]),
                },
                Write {
                    addr: ADDR_POLLING,
                    data: closed(&[3]),
                },
                Write {
                    addr: ADDR_DPI,
                    data: closed(&[0x0b, 0x0c, 0x11]),
                },
            ],
        );
        let mut c = decode(&mem);
        c.light.speed = 5;
        assert_eq!(
            changes(&c, &mem).unwrap(),
            vec![Write {
                addr: ADDR_SPEED,
                data: closed(&[5])
            }]
        );
    }

    #[test]
    fn button_names_are_checked() {
        let mut c = Config::default();
        c.buttons.insert("left".into(), Action::Disable);
        c.buttons.insert("zzz".into(), Action::Mouse { button: 1 });
        assert!(validate(&c).is_err());
        c.buttons.remove("left");
        assert!(validate(&c).is_err());
    }

    /// No memory contents may cause a panic.
    #[test]
    fn hostile_memory() {
        let mut seed = 1u32;
        for round in 0..300 {
            let mut mem: Vec<u8> = (0..MEMORY_END)
                .map(|_| {
                    seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                    (seed >> 24) as u8 & if round % 3 == 0 { 0x07 } else { 0xff }
                })
                .collect();
            if round % 2 == 0 {
                (0..16).for_each(|r| mem[ADDR_RECORDS + 4 * r] = T_SEQUENCE);
            }
            let _ = (slots_used(&mem), changes(&Config::default(), &mem));
        }
    }
}
