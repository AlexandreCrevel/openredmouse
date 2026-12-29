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
    let text = format!(
        "[Desktop Entry]\nType=Application\nName=OpenRedMouse\nExec={} --hidden\nIcon=openredmouse\n",
        quote_exec(&program())
    );
    fs::create_dir_all(config_home().join("autostart")).map_err(Error::file)?;
    fs::write(&file, text).map_err(Error::file)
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
    if let Ok(mut child) = child {
        std::thread::spawn(move || child.wait());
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
    }

    #[test]
    fn language_preference() {
        assert!(french("fr"));
        assert!(!french("en"));
    }
}
