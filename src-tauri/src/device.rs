//! Access to the mouse through hidraw: feature report 0x08 out, input report 0x09 back.
//!
//! The request and write-then-read-back scheme follows m913ctl (MIT, see LICENSE-m913ctl).

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Read};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::time::{Duration, Instant};

use crate::error::{Code, Error, Result};
use crate::model::{self, Config, Write};
use crate::protocol::*;

// Other mice have the same ids, see README.md. Nothing tells them apart, so the page asks.
const RECEIVER: &str = "000025A7:0000FA07";
const CABLE: &str = "000025A7:0000FA08";
/// The later tri-mode M913, which speaks another protocol.
const UNSUPPORTED: [&str; 2] = ["00003554:0000F55D", "00003554:0000F55E"];
const REPORT: usize = 17;
const ATTEMPTS: usize = 4;
const ANSWER_TIMEOUT: Duration = Duration::from_millis(400);

/// The transport, replaced by a fake mouse in tests.
pub trait Link {
    fn send(&mut self, report: &[u8; REPORT]) -> Result<()>;
    fn receive(&mut self, timeout: Duration) -> Result<Option<Vec<u8>>>;
}

pub struct Hidraw(File);

impl Hidraw {
    /// Opens the mouse, by cable if both are plugged in. Also tells whether it is the cable.
    pub fn open() -> Result<(Self, bool)> {
        let mut found: Vec<(bool, String)> = Vec::new();
        let mut unsupported = false;
        for entry in fs::read_dir("/sys/class/hidraw").into_iter().flatten().flatten() {
            let dir = entry.path().join("device");
            let info = fs::read_to_string(dir.join("uevent"))
                .unwrap_or_default()
                .to_uppercase();
            unsupported |= UNSUPPORTED.iter().any(|id| info.contains(id));
            let wired = info.contains(CABLE);
            if !wired && !info.contains(RECEIVER) {
                continue;
            }
            // The mouse has two interfaces; the one that takes settings has the vendor page 0xff02.
            let descriptor = fs::read(dir.join("report_descriptor")).unwrap_or_default();
            if descriptor.windows(3).any(|w| w == [0x06, 0x02, 0xff]) {
                found.push((wired, format!("/dev/{}", entry.file_name().to_string_lossy())));
            }
        }
        found.sort_by_key(|(wired, _)| !wired);
        let Some((wired, path)) = found.first() else {
            return Err(if unsupported {
                Error::new(
                    Code::Unsupported,
                    "This revision of the M913 is not supported yet.",
                )
            } else {
                Error::new(Code::NotFound, "No M913 found.")
            });
        };
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .custom_flags(libc::O_NONBLOCK)
            .open(path);
        let file = file.map_err(|e| match e.kind() {
            ErrorKind::PermissionDenied => Error::new(Code::PermissionDenied, format!("{path}: {e}")),
            ErrorKind::NotFound => Error::new(Code::NotFound, format!("{path}: {e}")),
            _ => Error::new(Code::Unplugged, format!("{path}: {e}")),
        })?;
        Ok((Hidraw(file), *wired))
    }
}

impl Link for Hidraw {
    fn send(&mut self, report: &[u8; REPORT]) -> Result<()> {
        // Drop late answers to a previous request.
        while self.receive(Duration::ZERO)?.is_some() {}
        // HIDIOCSFEATURE(REPORT)
        let request = 0xC000_4806u64 | ((REPORT as u64) << 16);
        let mut buf = *report;
        // SAFETY: the request encodes the size of `buf`, which outlives the call.
        let r = unsafe { libc::ioctl(self.0.as_raw_fd(), request as _, buf.as_mut_ptr()) };
        if r < 0 {
            return Err(Error::new(
                Code::Unplugged,
                std::io::Error::last_os_error().to_string(),
            ));
        }
        Ok(())
    }

    fn receive(&mut self, timeout: Duration) -> Result<Option<Vec<u8>>> {
        let mut fd = libc::pollfd {
            fd: self.0.as_raw_fd(),
            events: libc::POLLIN,
            revents: 0,
        };
        // SAFETY: `fd` is one valid pollfd, as announced.
        let n = unsafe { libc::poll(&mut fd, 1, timeout.as_millis() as i32) };
        if n <= 0 {
            return Ok(None);
        }
        let mut buf = [0u8; 64];
        match self.0.read(&mut buf) {
            Ok(n) => Ok(Some(buf[..n].to_vec())),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => Ok(None),
            Err(e) => Err(Error::new(Code::Unplugged, e.to_string())),
        }
    }
}

pub struct Mouse<L: Link>(pub L);

impl<L: Link> Mouse<L> {
    /// The receiver sometimes loses an answer; every request can be repeated safely.
    fn request(&mut self, cmd: u8, addr: usize, data: &[u8], len: usize) -> Result<Vec<u8>> {
        let mut msg = vec![0x08, cmd, 0, (addr >> 8) as u8, addr as u8, len as u8];
        msg.extend_from_slice(data);
        msg.resize(REPORT - 1, 0);
        let report: [u8; REPORT] = closed(&msg).try_into().expect("16 bytes and their checksum");
        for _ in 0..ATTEMPTS {
            self.0.send(&report)?;
            let end = Instant::now() + ANSWER_TIMEOUT;
            while let Some(left) = end.checked_duration_since(Instant::now()) {
                let Some(r) = self.0.receive(left)? else { break };
                // Key presses share the channel: wait for the echo of this very request.
                let intact = r.len() == REPORT && r[REPORT - 1] == ck(&r[..REPORT - 1]);
                if !intact || r[0] != 0x09 || r[1] != cmd || r[2] != 0 {
                    continue;
                }
                if cmd < CMD_READ && cmd != CMD_WRITE {
                    return Ok(r[6..6 + (r[5] as usize).min(CHUNK)].to_vec());
                }
                if r[3..6] == msg[3..6] {
                    return Ok(r[6..6 + len].to_vec());
                }
            }
        }
        Err(Error::new(Code::Asleep, "The mouse does not answer."))
    }

    pub fn online(&mut self) -> Result<bool> {
        Ok(self.request(CMD_ONLINE, 0, &[], 0)?.first() == Some(&1))
    }

    /// Battery level in percent. The mouse only reports tens.
    pub fn battery(&mut self) -> Result<Option<u8>> {
        Ok(self
            .request(CMD_BATTERY, 0, &[], 0)?
            .first()
            .filter(|t| **t <= 10)
            .map(|t| t * 10))
    }

    fn read_into(&mut self, mem: &mut [u8], addr: usize, len: usize) -> Result<()> {
        for at in (addr..addr + len).step_by(CHUNK) {
            let n = CHUNK.min(addr + len - at);
            mem[at..at + n].copy_from_slice(&self.request(CMD_READ, at, &[], n)?);
        }
        Ok(())
    }

    /// Reads every area this program can configure; the rest of the image is 0xff.
    pub fn memory(&mut self) -> Result<Vec<u8>> {
        let mut mem = vec![0xff; MEMORY_END];
        self.read_into(&mut mem, 0, SETTINGS_END)?;
        for (addr, len) in model::slots_used(&mem) {
            self.read_into(&mut mem, addr, len)?;
        }
        for i in 0..MACRO_COUNT {
            let start = ADDR_MACROS + MACRO_SIZE * i;
            self.read_into(&mut mem, start + MACRO_NAME, 2)?;
            if let Some(len) = model::macro_length(&mem[start..]) {
                self.read_into(&mut mem, start, len)?;
            }
        }
        Ok(mem)
    }

    /// Writes, then reads back: the mouse acknowledges even what it ignores.
    pub fn write(&mut self, w: &Write) -> Result<()> {
        for (i, chunk) in w.data.chunks(CHUNK).enumerate() {
            self.request(CMD_WRITE, w.addr + i * CHUNK, chunk, chunk.len())?;
        }
        let mut mem = vec![0; w.addr + w.data.len()];
        self.read_into(&mut mem, w.addr, w.data.len())?;
        if mem[w.addr..] != w.data[..] {
            return Err(Error::new(
                Code::NotStored,
                format!("Address 0x{:04x} was not stored.", w.addr),
            ));
        }
        Ok(())
    }

    /// Turns the settings into `config` and returns them as read back.
    ///
    /// `base` is what the caller believes the mouse holds. If that is no longer true, say because the
    /// profile switch under the mouse was used, nothing is written.
    pub fn apply(&mut self, base: &Config, config: &Config) -> Result<Config> {
        let mem = self.memory()?;
        if model::decode(&mem) != *base {
            return Err(Error::new(
                Code::Changed,
                "The settings in the mouse have changed.",
            ));
        }
        for w in &model::changes(config, &mem)? {
            self.write(w)?;
        }
        Ok(model::decode(&self.memory()?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::tests::{blank, ev, recorded, store};
    use crate::model::{Action, Kind};

    /// Keeps its memory, loses one answer in `lose`, mixes key presses and damaged answers in.
    struct Fake {
        mem: Vec<u8>,
        queue: Vec<Vec<u8>>,
        count: usize,
        lose: usize,
        asleep: bool,
        read_only: bool,
        writes: usize,
        /// Unplugged after this many writes.
        unplug_after: Option<usize>,
    }

    impl Link for Fake {
        fn send(&mut self, m: &[u8; REPORT]) -> Result<()> {
            assert_eq!(m[16], ck(&m[..16]));
            if m[1] == CMD_WRITE {
                if self.unplug_after == Some(self.writes) {
                    return Err(Error::new(Code::Unplugged, "test"));
                }
                self.writes += 1;
            }
            self.count += 1;
            self.queue.clear();
            if self.asleep || (self.lose > 0 && self.count.is_multiple_of(self.lose)) {
                return Ok(());
            }
            let (addr, n) = ((m[3] as usize) << 8 | m[4] as usize, m[5] as usize);
            let mut r = m[..16].to_vec();
            r[0] = 9;
            match m[1] {
                CMD_ONLINE => (r[5], r[6]) = (1, 1),
                CMD_BATTERY => (r[5], r[6]) = (2, 8),
                CMD_READ => r[6..6 + n].copy_from_slice(&self.mem[addr..addr + n]),
                CMD_WRITE if !self.read_only => self.mem[addr..addr + n].copy_from_slice(&m[6..6 + n]),
                _ => {}
            }
            r.push(ck(&r));
            let mut damaged = r.clone();
            damaged[7] ^= 1;
            self.queue = vec![r, damaged, vec![1, 0, 0x3a, 0, 0, 0, 0, 0]];
            Ok(())
        }
        fn receive(&mut self, _: Duration) -> Result<Option<Vec<u8>>> {
            Ok(self.queue.pop())
        }
    }

    fn fake() -> Fake {
        holding(&Config::default())
    }

    fn holding(config: &Config) -> Fake {
        let mut mem = blank();
        store(&mut mem, &model::changes(config, &blank()).unwrap());
        Fake {
            mem,
            queue: vec![],
            count: 0,
            lose: 0,
            asleep: false,
            read_only: false,
            writes: 0,
            unplug_after: None,
        }
    }

    #[test]
    fn status() {
        let mut m = Mouse(fake());
        assert!(m.online().unwrap());
        assert_eq!(m.battery().unwrap(), Some(80));
    }

    #[test]
    fn applies_only_what_changed_despite_lost_answers() {
        let mut m = Mouse(Fake { lose: 7, ..fake() });
        let base = Config::default();
        assert_eq!(m.apply(&base, &base).unwrap(), base);
        assert_eq!(m.0.writes, 0);
        let mut c = base.clone();
        c.polling = 1000;
        c.buttons.insert("3".into(), Action::Media { code: 0xe9 });
        assert_eq!(m.apply(&base, &c).unwrap(), c);
        assert_eq!(m.apply(&base, &base).unwrap_err().code, Code::Changed);
    }

    #[test]
    fn reports_a_sleeping_or_deaf_mouse() {
        assert_eq!(
            Mouse(Fake {
                asleep: true,
                ..fake()
            })
            .memory()
            .unwrap_err()
            .code,
            Code::Asleep
        );
        let base = Config::default();
        let c = Config {
            polling: 500,
            ..base.clone()
        };
        let mut deaf = Mouse(Fake {
            read_only: true,
            ..fake()
        });
        assert_eq!(deaf.apply(&base, &c).unwrap_err().code, Code::NotStored);
    }

    #[test]
    fn unplugging_half_way_keeps_a_left_click() {
        let base = Config::default();
        let mut c = base.clone();
        c.buttons.insert("left".into(), Action::Disable);
        c.buttons.insert("fire".into(), Action::Mouse { button: 1 });
        for n in 0..2 {
            let mut m = Mouse(Fake {
                unplug_after: Some(n),
                ..fake()
            });
            assert_eq!(m.apply(&base, &c).unwrap_err().code, Code::Unplugged);
            let left = Action::Mouse { button: 1 };
            assert!(
                model::decode(&m.0.mem).buttons.values().any(|a| *a == left),
                "after {n} writes"
            );
        }
    }

    /// Whenever the mouse is unplugged, a button plays its old macro or key sequence, the new one, or
    /// nothing: never a mixture.
    #[test]
    fn unplugging_half_way_leaves_nothing_half_written_in_use() {
        let with = |keys: [u16; 3], mods: u8| {
            let mut c = Config::default();
            let press = |k| [ev(true, Kind::Key, k, 30), ev(false, Kind::Key, k, 30)];
            c.macros = vec![recorded(2, "Combo", keys.into_iter().flat_map(press).collect())];
            c.buttons.insert("5".into(), Action::Macro { slot: 2, repeat: 1 });
            c.buttons.insert("6".into(), Action::Key { mods, key: keys[0] });
            c
        };
        let (old, new) = (with([4, 5, 6], 3), with([7, 8, 9], 5));
        for n in 0.. {
            let mut m = Mouse(Fake {
                unplug_after: Some(n),
                ..holding(&old)
            });
            let result = m.apply(&old, &new);
            let now = model::decode(&m.0.mem);
            for (id, action) in &now.buttons {
                let known = [&old.buttons[id], &new.buttons[id], &Action::Disable];
                assert!(
                    known.contains(&action),
                    "button {id} after {n} writes: {action:?}"
                );
            }
            if now.buttons["5"] != Action::Disable {
                assert!(
                    [&old.macros, &new.macros].contains(&&now.macros),
                    "macro in use after {n} writes"
                );
            }
            if result.is_ok() {
                assert_eq!(now, new);
                assert!(n > 10, "several reports for the macro alone");
                break;
            }
        }
    }

    /// On the real mouse: changes settings, reads them back, then restores the original bytes.
    /// `cargo test real_mouse -- --ignored --nocapture`
    #[test]
    #[ignore = "writes to the real mouse, then restores it"]
    fn real_mouse_write_and_restore() {
        let mut m = Mouse(Hidraw::open().unwrap().0);
        let mem = m.memory().unwrap();
        let original = model::decode(&mem);
        let slot = (0..MACRO_COUNT as u8)
            .rev()
            .find(|s| !original.macros.iter().any(|x| x.slot == *s))
            .unwrap();
        let mut c = original.clone();
        c.light.brightness = if c.light.brightness > 1 {
            c.light.brightness - 1
        } else {
            2
        };
        c.dpi.count = if c.dpi.count == 5 { 4 } else { 5 };
        let events = vec![ev(true, Kind::Key, 0x68, 20), ev(false, Kind::Key, 0x68, 3)];
        c.macros.push(recorded(slot, "Test é", events));
        c.macros.sort_by_key(|x| x.slot);
        c.buttons.insert("12".into(), Action::Macro { slot, repeat: 2 });
        c.buttons.insert("11".into(), Action::Key { mods: 3, key: 0x69 });
        let writes = model::changes(&c, &mem).unwrap();
        // The actual bytes of every area about to change, even where `memory` does not look.
        let mut before = Vec::new();
        for w in &writes {
            let mut real = vec![0; w.addr + w.data.len()];
            m.read_into(&mut real, w.addr, w.data.len()).unwrap();
            before.push(Write {
                addr: w.addr,
                data: real[w.addr..].to_vec(),
            });
        }
        // The macro and the keys once more, now that buttons play them.
        let mut edited = c.clone();
        let test = edited.macros.iter_mut().find(|x| x.slot == slot).unwrap();
        test.events[0].delay = 40;
        edited
            .buttons
            .insert("11".into(), Action::Key { mods: 3, key: 0x6a });
        let steps = [(&original, &c), (&c, &edited), (&edited, &original)];
        let result: Result<Vec<Config>> = steps.iter().map(|(from, to)| m.apply(from, to)).collect();
        for w in before.iter().rev() {
            m.write(w).unwrap();
        }
        assert_eq!(model::decode(&m.memory().unwrap()), original, "restored");
        assert_eq!(result.unwrap(), [c, edited, original]);
        println!("Written, read back and restored.");
    }
}
