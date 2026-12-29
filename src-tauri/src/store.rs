//! Files of the program: profiles, automatic backups, preferences.

use std::ffi::OsStr;
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::error::{Code, Error, Result};
use crate::model::{self, Config};

const FORMAT: &str = "openredmouse/1";
const BACKUPS_KEPT: usize = 30;
const NAME_LENGTH: usize = 40;
/// Far more than a full configuration takes.
const PROFILE_SIZE: u64 = 512 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Shelf {
    Profiles,
    Backups,
}

pub struct Store(PathBuf);

#[derive(Serialize, Deserialize)]
struct ProfileFile {
    format: String,
    name: String,
    /// Unix seconds.
    saved: u64,
    config: Config,
}

#[derive(Serialize)]
pub struct Entry {
    pub id: String,
    pub name: String,
    pub saved: u64,
    pub config: Config,
}

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(default)]
pub struct Settings {
    /// "auto", "en" or "fr".
    pub language: String,
    /// "azerty" or "qwerty": only the names shown for the keys. Empty until chosen.
    pub layout: String,
    /// Percent; 0 for no alert.
    pub low_battery: u8,
    pub tray: bool,
    /// The user said that the mouse is an M913: other models have the same USB ids.
    pub model_confirmed: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            language: "auto".into(),
            layout: String::new(),
            low_battery: 20,
            tray: true,
            model_confirmed: false,
        }
    }
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Replaces the file in one step, so that a crash never leaves half of it.
fn write_atomic(path: &Path, text: &str) -> Result<()> {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let fail = |e: std::io::Error| Error::file(format!("{}: {e}", path.display()));
    let dir = path.parent().ok_or_else(|| Error::file("no folder"))?;
    fs::create_dir_all(dir).map_err(fail)?;
    let unique = COUNT.fetch_add(1, Ordering::Relaxed);
    let tmp = dir.join(format!(".openredmouse-{}-{unique}.tmp", std::process::id()));
    let written = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp)
        .and_then(|mut f| f.write_all(text.as_bytes()).and_then(|()| f.sync_all()))
        .and_then(|()| fs::rename(&tmp, path));
    written.map_err(|e| {
        let _ = fs::remove_file(&tmp);
        fail(e)
    })
}

/// The file name of a profile: letters and digits, everything else as dashes.
fn slug(name: &str) -> String {
    let s: String = name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '-' })
        .collect();
    match s.trim_matches('-') {
        "" => "profile".into(),
        s => s.into(),
    }
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Store(dir)
    }

    fn dir(&self, shelf: Shelf) -> PathBuf {
        self.0.join(if shelf == Shelf::Profiles {
            "profiles"
        } else {
            "backups"
        })
    }

    /// The id is the file name without `.json`. It never leads out of the folder.
    fn path(&self, shelf: Shelf, id: &str) -> Result<PathBuf> {
        if Path::new(id).file_name() != Some(OsStr::new(id)) {
            return Err(Error::invalid("Invalid profile id."));
        }
        Ok(self.dir(shelf).join(format!("{id}.json")))
    }

    /// Newest first. Unreadable files are skipped.
    pub fn list(&self, shelf: Shelf) -> Vec<Entry> {
        let files = fs::read_dir(self.dir(shelf)).into_iter().flatten().flatten();
        let mut out: Vec<Entry> = files
            .filter_map(|f| {
                let id = f.file_name().to_str()?.strip_suffix(".json")?.to_string();
                let p = read_profile(&f.path()).ok()?;
                Some(Entry {
                    id,
                    name: p.name,
                    saved: p.saved,
                    config: p.config,
                })
            })
            .collect();
        out.sort_by(|a, b| b.saved.cmp(&a.saved).then_with(|| b.id.cmp(&a.id)));
        out
    }

    /// Fails with `ProfileExists` if the name leads to a file already there, unless `overwrite`.
    pub fn save(&self, name: &str, config: &Config, overwrite: bool) -> Result<()> {
        let name: String = name.trim().chars().take(NAME_LENGTH).collect();
        if name.is_empty() {
            return Err(Error::invalid("A profile needs a name."));
        }
        model::validate(config)?;
        let path = self.path(Shelf::Profiles, &slug(&name))?;
        if path.exists() && !overwrite {
            return Err(Error::new(Code::ProfileExists, name));
        }
        write_atomic(&path, &to_text(&name, config))
    }

    pub fn delete(&self, id: &str) -> Result<()> {
        fs::remove_file(self.path(Shelf::Profiles, id)?).map_err(Error::file)
    }

    /// Keeps a copy of the settings about to be replaced, unless the last copy is the same.
    pub fn backup(&self, config: &Config) -> Result<()> {
        // Only the files this program named: the user may keep others there.
        let mut ours = self.list(Shelf::Backups);
        ours.retain(|b| b.id.bytes().all(|c| c.is_ascii_digit()));
        if ours.first().is_some_and(|b| b.config == *config) {
            return Ok(());
        }
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        write_atomic(
            &self.path(Shelf::Backups, &nanos.to_string())?,
            &to_text("Backup", config),
        )?;
        // The very first one stays: it holds the settings from before this program.
        ours.pop();
        for old in ours.iter().skip(BACKUPS_KEPT - 2) {
            let _ = self.path(Shelf::Backups, &old.id).map(fs::remove_file);
        }
        Ok(())
    }

    pub fn export(name: &str, config: &Config, to: &Path) -> Result<()> {
        write_atomic(to, &to_text(name, config))
    }

    /// Adds the profile under its own name, numbered if that name is taken.
    pub fn import(&self, from: &Path) -> Result<String> {
        let p = read_profile(from)?;
        model::validate(&p.config)?;
        let base: String = p.name.trim().chars().take(NAME_LENGTH - 5).collect();
        for n in 1..1000 {
            let name = if n == 1 {
                base.clone()
            } else {
                format!("{base} ({n})")
            };
            match self.save(&name, &p.config, false) {
                Err(e) if e.code == Code::ProfileExists => {}
                result => return result.map(|()| name),
            }
        }
        Err(Error::new(Code::ProfileExists, base))
    }

    pub fn settings(&self) -> Settings {
        let text = fs::read_to_string(self.0.join("preferences.json")).unwrap_or_default();
        serde_json::from_str(&text).unwrap_or_default()
    }

    pub fn save_settings(&self, s: &Settings) -> Result<()> {
        let text = serde_json::to_string_pretty(s).map_err(Error::file)?;
        write_atomic(&self.0.join("preferences.json"), &text)
    }
}

fn to_text(name: &str, config: &Config) -> String {
    let p = ProfileFile {
        format: FORMAT.into(),
        name: name.into(),
        saved: now(),
        config: config.clone(),
    };
    serde_json::to_string_pretty(&p).expect("a profile always serialises")
}

fn read_profile(path: &Path) -> Result<ProfileFile> {
    let fail = |e: std::io::Error| Error::file(format!("{}: {e}", path.display()));
    let not_a_profile = || Error::new(Code::NotAProfile, "Not an OpenRedMouse profile.");
    let meta = fs::metadata(path).map_err(fail)?;
    if !meta.is_file() || meta.len() > PROFILE_SIZE {
        return Err(not_a_profile());
    }
    let mut text = String::new();
    File::open(path)
        .and_then(|f| f.take(PROFILE_SIZE).read_to_string(&mut text))
        .map_err(|_| not_a_profile())?;
    let p: ProfileFile = serde_json::from_str(&text).map_err(|_| not_a_profile())?;
    if p.format == FORMAT {
        Ok(p)
    } else {
        Err(not_a_profile())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A store in its own folder, removed at the end of the test.
    struct Temp(Store);
    impl Temp {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("openredmouse-test-{}-{tag}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Temp(Store::new(dir))
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0 .0);
        }
    }

    #[test]
    fn profiles_never_replace_each_other_silently() {
        let t = Temp::new("profiles");
        let s = &t.0;
        let c = Config::default();
        s.save(" WoW ! ", &c, false).unwrap();
        assert_eq!(s.save("wow ?", &c, false).unwrap_err().code, Code::ProfileExists);
        s.save("wow ?", &c, true).unwrap();
        let list = s.list(Shelf::Profiles);
        assert_eq!((list.len(), list[0].name.as_str()), (1, "wow ?"));
        s.delete(&list[0].id).unwrap();
        assert!(s.list(Shelf::Profiles).is_empty());
    }

    /// A file copied by hand is listed under its own name, and can be deleted.
    #[test]
    fn profile_ids_are_file_names() {
        let t = Temp::new("ids");
        let s = &t.0;
        s.save("wow", &Config::default(), false).unwrap();
        let dir = s.dir(Shelf::Profiles);
        fs::copy(dir.join("wow.json"), dir.join("wow (copy).v2.json")).unwrap();
        fs::copy(dir.join("wow.json"), dir.join("wow.txt")).unwrap();
        let ids = || s.list(Shelf::Profiles).into_iter().map(|p| p.id);
        assert_eq!(ids().collect::<Vec<_>>(), ["wow (copy).v2", "wow"]);
        s.delete("wow (copy).v2").unwrap();
        assert_eq!(ids().collect::<Vec<_>>(), ["wow"]);
        for hostile in ["", ".", "..", "../preferences", "/etc/passwd", "a/", "a/b"] {
            assert_eq!(s.delete(hostile).unwrap_err().code, Code::Invalid, "{hostile}");
        }
    }

    #[test]
    fn export_and_import() {
        let t = Temp::new("import");
        let s = &t.0;
        let c = Config::default();
        let file = s.0.join("shared.json");
        let neighbour = s.0.join("shared.tmp");
        fs::write(&neighbour, "keep").unwrap();
        Store::export("Shared", &c, &file).unwrap();
        assert_eq!(fs::read_to_string(&neighbour).unwrap(), "keep");
        assert_eq!(s.import(&file).unwrap(), "Shared");
        assert_eq!(s.import(&file).unwrap(), "Shared (2)");
        assert_eq!(s.list(Shelf::Profiles).len(), 2);
    }

    #[test]
    fn hostile_imports() {
        let t = Temp::new("hostile");
        let s = &t.0;
        let good = to_text("x", &Config::default());
        let file = s.0.join("bad.json");
        for bad in [
            "{}".to_string(),
            "[".repeat(100_000),
            good.replace(FORMAT, "other/1"),
            good.replace("\"count\": 5", "\"count\": 300"),
            good.replace("\"count\": 5", "\"count\": 0"),
            good.replace("\"left\": {", "\"zzz\": {"),
            format!("{good}{}", " ".repeat(PROFILE_SIZE as usize)),
        ] {
            assert_ne!(bad, good);
            fs::write(&file, bad).unwrap();
            assert!(s.import(&file).is_err());
        }
        assert!(s.import(&s.0).is_err(), "a folder");
        assert!(s.list(Shelf::Profiles).is_empty());
    }

    /// Even settings this program would refuse to send are listed and pruned.
    #[test]
    fn backups_are_bounded_and_not_repeated() {
        let t = Temp::new("backups");
        let s = &t.0;
        let mut c = Config::default();
        c.dpi.count = 9;
        assert!(model::validate(&c).is_err());
        // Neither pruned nor in the way: this program did not name it.
        let by_hand = s.dir(Shelf::Backups).join("before the raid.json");
        write_atomic(&by_hand, &to_text("Backup", &Config::default())).unwrap();
        for i in 1..=BACKUPS_KEPT as u8 + 5 {
            c.light.brightness = i;
            s.backup(&c).unwrap();
            s.backup(&c).unwrap();
        }
        assert!(by_hand.exists());
        fs::remove_file(by_hand).unwrap();
        let list = s.list(Shelf::Backups);
        let kept: Vec<u8> = list.iter().map(|b| b.config.light.brightness).collect();
        assert_eq!(kept.len(), BACKUPS_KEPT);
        assert_eq!(
            (kept[0], kept[BACKUPS_KEPT - 2], kept[BACKUPS_KEPT - 1]),
            (35, 7, 1)
        );
        assert_eq!(fs::read_dir(s.dir(Shelf::Backups)).unwrap().count(), BACKUPS_KEPT);
    }

    /// Preferences written by an older version keep their values.
    #[test]
    fn older_preferences() {
        let t = Temp::new("preferences");
        let s = &t.0;
        assert_eq!(s.settings(), Settings::default());
        fs::write(s.0.join("preferences.json"), r#"{"language":"fr","tray":false}"#).unwrap();
        let settings = s.settings();
        assert_eq!((settings.language.as_str(), settings.tray), ("fr", false));
        assert!(!settings.model_confirmed);
        s.save_settings(&settings).unwrap();
        assert_eq!(s.settings(), settings);
    }
}
