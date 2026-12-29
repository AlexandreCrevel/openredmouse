//! What touches the desktop session: folders, language, autostart, notifications.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::error::{Error, Result};

pub fn config_home() -> PathBuf {
    std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".config"))
}

/// Whether to speak French: the preference, or the session for "auto".
pub fn french(preference: &str) -> bool {
    match preference {
        "fr" => true,
        "auto" => ["LC_ALL", "LC_MESSAGES", "LANG"]
            .iter()
            .find_map(|v| std::env::var(v).ok().filter(|s| !s.is_empty()))
            .is_some_and(|s| s.starts_with("fr")),
        _ => false,
    }
}

fn autostart_file() -> PathBuf {
    config_home().join("autostart/openredmouse.desktop")
}

pub fn autostart() -> bool {
    autostart_file().exists()
}

pub fn set_autostart(on: bool) -> Result<()> {
    let file = autostart_file();
    if !on {
        return match fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(Error::file(e)),
            _ => Ok(()),
        };
    }
    fs::create_dir_all(config_home().join("autostart")).map_err(Error::file)?;
    fs::write(&file, autostart_entry(&program())).map_err(Error::file)
}

/// `TryExec` has the session skip the entry once the program is gone.
fn autostart_entry(program: &str) -> String {
    format!(
        "[Desktop Entry]\nType=Application\nName=OpenRedMouse\nTryExec={}\nExec={} --hidden\nIcon=openredmouse\n",
        program.replace('\\', r"\\").replace('\n', r"\n"),
        quote_exec(program)
    )
}

/// A new AppImage often has another name: an entry left without its program gets this one.
pub fn repair_autostart() {
    let entry = fs::read_to_string(autostart_file()).unwrap_or_default();
    if names_missing_program(&entry) {
        if let Err(e) = set_autostart(true) {
            eprintln!("[openredmouse] autostart: {e}");
        }
    }
}

/// Leaves alone a path with escapes in it.
fn names_missing_program(entry: &str) -> bool {
    let program = entry.lines().find_map(|line| line.strip_prefix("TryExec="));
    program.is_some_and(|p| p.starts_with('/') && !p.contains('\\') && !Path::new(p).exists())
}

/// The command to start this program again: its AppImage if it runs from one.
fn program() -> String {
    if let Some(image) = std::env::var_os("APPIMAGE") {
        return image.to_string_lossy().into_owned();
    }
    let exe = std::env::current_exe().unwrap_or_else(|_| "openredmouse".into());
    // Linux adds this to the path of a program replaced while running, by an update for instance.
    let exe = exe.to_string_lossy();
    let exe = exe.strip_suffix(" (deleted)").unwrap_or(&exe);
    if Path::new(exe).parent() == Some(Path::new("/usr/bin")) {
        "openredmouse".into()
    } else {
        exe.into()
    }
}

/// Quotes a program path for the Exec key: quoting rules, then string escapes, then `%` fields.
fn quote_exec(path: &str) -> String {
    let mut out = String::from("\"");
    for c in path.chars() {
        match c {
            '"' | '`' | '$' => out.extend(['\\', '\\', c]),
            '\\' => out.push_str("\\\\\\\\"),
            '\n' => out.push_str("\\n"),
            '%' => out.push_str("%%"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Best effort: without notify-send there is no notification.
pub fn notify(title: &str, text: &str) {
    let child = Command::new("notify-send")
        .args(["--app-name=OpenRedMouse", "--icon=battery-low", title, text])
        .spawn();
    match child {
        Ok(mut child) => drop(std::thread::spawn(move || child.wait())),
        Err(e) => eprintln!("[openredmouse] notify-send: {e}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exec_quoting() {
        assert_eq!(
            quote_exec("/usr/local/bin/openredmouse"),
            r#""/usr/local/bin/openredmouse""#
        );
        assert_eq!(quote_exec("/a b/100%$x"), r#""/a b/100%%\\$x""#);
        assert_eq!(quote_exec(r"/a\b"), r#""/a\\\\b""#);
        assert_eq!(quote_exec("/a\nb"), r#""/a\nb""#);
    }

    #[test]
    fn autostart_after_an_update() {
        let there = std::env::current_exe().unwrap();
        let entry = autostart_entry(there.to_str().unwrap());
        assert!(!names_missing_program(&entry));
        let gone = autostart_entry("/nowhere/OpenRedMouse_0.1.0 (1).AppImage");
        assert!(gone.contains("\nTryExec=/nowhere/OpenRedMouse_0.1.0 (1).AppImage\n"));
        assert!(names_missing_program(&gone));
        assert!(
            !names_missing_program(&autostart_entry("openredmouse")),
            "in the PATH"
        );
        assert!(!names_missing_program(""), "no entry");
        assert_eq!(autostart_entry("/a\nExec=b").lines().count(), 6, "nothing added");
    }

    #[test]
    fn language_preference() {
        assert!(french("fr"));
        assert!(!french("en"));
    }
}
