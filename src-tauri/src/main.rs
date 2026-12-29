//! OpenRedMouse: configure the Redragon M913 mouse on Linux.

mod desktop;
mod device;
mod error;
mod model;
mod protocol;
mod store;
mod tray;

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_dialog::{DialogExt, FilePath};

use device::{Hidraw, Mouse};
use error::{Error, Result};
use model::Config;
use store::{Entry, Settings, Shelf, Store};

const POLL: Duration = Duration::from_secs(30);

#[derive(Serialize, Clone, Default)]
pub struct Status {
    /// A receiver or a cable is there.
    connected: bool,
    wired: bool,
    /// False while the mouse sleeps.
    online: bool,
    /// Last known level, in percent.
    battery: Option<u8>,
    error: Option<Error>,
}

struct App {
    /// Held during any exchange with the mouse. Taken before the other locks.
    talk: Mutex<()>,
    last: Mutex<Status>,
    /// The low battery alert was already shown.
    warned: Mutex<bool>,
    /// The page holds changes that quitting would lose.
    unsaved: Mutex<bool>,
    store: Store,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn with_mouse<T>(app: &App, f: impl FnOnce(&mut Mouse<Hidraw>) -> Result<T>) -> Result<T> {
    let _talk = lock(&app.talk);
    f(&mut Mouse(Hidraw::open()?.0))
}

fn query_status(previous: &Status) -> Status {
    let battery = previous.battery;
    match Hidraw::open() {
        Err(e) => Status {
            battery,
            error: Some(e),
            ..Status::default()
        },
        Ok((link, wired)) => {
            let mut mouse = Mouse(link);
            let online = mouse.online().unwrap_or(false);
            // The receiver still knows the level while the mouse sleeps, unless it has not met it yet.
            let level = mouse.battery().ok().flatten().filter(|l| online || *l > 0);
            Status {
                connected: true,
                wired,
                online,
                battery: level.or(battery),
                error: None,
            }
        }
    }
}

fn refresh(handle: &AppHandle) -> Status {
    let app = handle.state::<App>();
    let status = {
        let _talk = lock(&app.talk);
        let mut last = lock(&app.last);
        *last = query_status(&last);
        last.clone()
    };
    let settings = app.store.settings();
    let french = desktop::french(&settings.language);
    if let (Some(level), true) = (status.battery, status.online) {
        let low = settings.low_battery > 0 && level <= settings.low_battery && !status.wired;
        if low && !std::mem::replace(&mut *lock(&app.warned), low) {
            if french {
                desktop::notify("Batterie de la souris faible", &format!("Il reste {level} %."));
            } else {
                desktop::notify("Mouse battery low", &format!("{level}% left."));
            }
        } else if !low {
            *lock(&app.warned) = false;
        }
    }
    tray::update(handle, &status, settings.low_battery, french);
    status
}

// ---------------------------------------------------------------- commands of the page

#[tauri::command(async)]
fn status(handle: AppHandle) -> Status {
    refresh(&handle)
}

#[tauri::command(async)]
fn read_config(app: State<App>) -> Result<Config> {
    with_mouse(&app, |m| Ok(model::decode(&m.memory()?)))
}

/// `base` is what the page last read; see [`Mouse::apply`].
#[tauri::command(async)]
fn apply_config(app: State<App>, base: Config, config: Config) -> Result<Config> {
    app.store.backup(&base)?;
    with_mouse(&app, |m| m.apply(&base, &config))
}

#[tauri::command]
fn default_config() -> Config {
    Config::default()
}

#[tauri::command(async)]
fn profiles(app: State<App>) -> Vec<Entry> {
    app.store.list(Shelf::Profiles)
}

#[tauri::command(async)]
fn backups(app: State<App>) -> Vec<Entry> {
    app.store.list(Shelf::Backups)
}

#[tauri::command(async)]
fn save_profile(app: State<App>, name: String, config: Config, overwrite: bool) -> Result<()> {
    app.store.save(&name, &config, overwrite)
}

#[tauri::command(async)]
fn delete_profile(app: State<App>, id: String) -> Result<()> {
    app.store.delete(&id)
}

/// The type of file listed in the dialogs.
const PROFILE_FILTER: (&str, &[&str]) = ("OpenRedMouse", &["json"]);

/// False if the user closed the dialog.
#[tauri::command(async)]
fn export_profile(handle: AppHandle, name: String, config: Config) -> Result<bool> {
    let file = format!("{}.json", name.replace(['/', '\0'], "-"));
    let dialog = handle
        .dialog()
        .file()
        .set_file_name(file)
        .add_filter(PROFILE_FILTER.0, PROFILE_FILTER.1);
    let Some(path) = dialog.blocking_save_file() else {
        return Ok(false);
    };
    Store::export(&name, &config, &local(path)?)?;
    Ok(true)
}

/// The name of the new profile, or nothing if the user closed the dialog.
#[tauri::command(async)]
fn import_profile(handle: AppHandle, app: State<App>) -> Result<Option<String>> {
    // The dialog lets the user save a profile without `.json`.
    let all = if desktop::french(&app.store.settings().language) {
        "Tous les fichiers"
    } else {
        "All files"
    };
    let picked = handle
        .dialog()
        .file()
        .add_filter(PROFILE_FILTER.0, PROFILE_FILTER.1)
        .add_filter(all, &["*"])
        .blocking_pick_file();
    picked.map(|path| app.store.import(&local(path)?)).transpose()
}

fn local(path: FilePath) -> Result<std::path::PathBuf> {
    path.into_path().map_err(Error::file)
}

#[derive(Serialize)]
struct Preferences {
    #[serde(flatten)]
    settings: Settings,
    autostart: bool,
    /// The language "auto" stands for.
    system_language: &'static str,
}

#[tauri::command(async)]
fn preferences(app: State<App>) -> Preferences {
    Preferences {
        settings: app.store.settings(),
        autostart: desktop::autostart(),
        system_language: if desktop::french("auto") { "fr" } else { "en" },
    }
}

#[tauri::command(async)]
fn save_preferences(handle: AppHandle, app: State<App>, settings: Settings, autostart: bool) -> Result<()> {
    app.store.save_settings(&settings)?;
    show_icon(&handle, settings.tray);
    let last = lock(&app.last).clone();
    tray::update(
        &handle,
        &last,
        settings.low_battery,
        desktop::french(&settings.language),
    );
    if autostart == desktop::autostart() {
        return Ok(());
    }
    desktop::set_autostart(autostart)
}

#[tauri::command]
fn set_unsaved(app: State<App>, unsaved: bool) {
    *lock(&app.unsaved) = unsaved;
}

/// The page asked the user first, see [`may_leave`].
#[tauri::command]
fn quit(handle: AppHandle) {
    handle.exit(0);
}

/// The page's log goes to stderr, to diagnose the window from a terminal.
#[tauri::command]
fn log(message: String) {
    eprintln!("[openredmouse] {message}");
}

// ---------------------------------------------------------------- startup

pub fn show(handle: &AppHandle) {
    if let Some(w) = handle.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// False if quitting would lose changes: the page then asks the user. The second time it is true, so that
/// a page that does not answer cannot prevent quitting.
pub fn may_leave(handle: &AppHandle) -> bool {
    if !std::mem::take(&mut *lock(&handle.state::<App>().unsaved)) {
        return true;
    }
    show(handle);
    let _ = handle.emit("quit", ());
    false
}

/// Without a session bus there is no icon, but the program works.
fn show_icon(handle: &AppHandle, visible: bool) {
    if let Err(e) = tray::set_visible(handle, visible) {
        eprintln!("[openredmouse] battery icon: {e}");
    }
}

/// `--check`: status and settings as JSON. Opens no window and changes nothing in the mouse.
fn check() -> Result<()> {
    let status = query_status(&Status::default());
    let config = model::decode(&Mouse(Hidraw::open()?.0).memory()?);
    let report = report(&status, &config);
    println!("{}", serde_json::to_string_pretty(&report).map_err(Error::file)?);
    Ok(())
}

/// Meant for public bug reports, so without the contents of the macros: they may type a password.
fn report(status: &Status, config: &Config) -> serde_json::Value {
    let macros = config.macros.iter().map(|m| {
        let readable = m.raw.is_none();
        serde_json::json!({ "slot": m.slot, "steps": m.events.len(), "readable": readable })
    });
    let macros = macros.collect::<Vec<_>>();
    let mut report = serde_json::json!({ "status": status, "config": config });
    report["config"]["macros"] = macros.into();
    report
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let has = |flag: &str| args.iter().any(|a| a == flag);
    if has("--version") {
        println!("openredmouse {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if has("--help") {
        println!("openredmouse [--hidden | --check | --version]\n\n  --hidden   start with only the battery icon\n  --check    print the state and settings of the mouse as JSON, changing nothing");
        return;
    }
    if has("--check") {
        if let Err(e) = check() {
            eprintln!("openredmouse: {e}");
            std::process::exit(1);
        }
        return;
    }
    run(has("--hidden"));
}

fn run(hidden: bool) {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|handle, args, _| {
            // The program is already running: show it, unless this launch was not meant to.
            if !args.iter().any(|a| a == "--hidden") {
                show(handle);
            }
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(App {
            talk: Mutex::new(()),
            last: Mutex::new(Status::default()),
            warned: Mutex::new(false),
            unsaved: Mutex::new(false),
            store: Store::new(desktop::config_home().join("openredmouse")),
        })
        .invoke_handler(tauri::generate_handler![
            status,
            read_config,
            apply_config,
            default_config,
            profiles,
            backups,
            save_profile,
            delete_profile,
            export_profile,
            import_profile,
            preferences,
            save_preferences,
            set_unsaved,
            quit,
            log
        ])
        .on_menu_event(tray::on_menu)
        .setup(move |app| {
            let handle = app.handle().clone();
            let with_icon = app.state::<App>().store.settings().tray;
            tray::create_menu(&handle)?;
            show_icon(&handle, with_icon);
            // At login the panel may start after this program, so its absence says nothing yet.
            if !hidden || !with_icon {
                show(&handle);
            }
            desktop::repair_autostart();
            std::thread::spawn(move || loop {
                let status = refresh(&handle);
                let _ = handle.emit("status", status);
                std::thread::sleep(POLL);
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                // With the icon, closing only hides the window. Without it, the program ends.
                if tray::reachable(window.app_handle()) {
                    api.prevent_close();
                    let _ = window.hide();
                } else if !may_leave(window.app_handle()) {
                    api.prevent_close();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("OpenRedMouse could not start");
}

#[cfg(test)]
mod tests {
    use super::*;
    use model::tests::{ev, recorded};
    use model::Kind;

    /// People paste the report in public.
    #[test]
    fn report_leaves_out_what_macros_type() {
        let mut config = Config::default();
        let events = vec![ev(true, Kind::Key, 0x13, 41), ev(false, Kind::Key, 0x13, 42)];
        let mut damaged = recorded(3, "Hidden", vec![]);
        damaged.raw = Some(vec![77, 78, 79]);
        config.macros = vec![recorded(1, "My password", events), damaged];
        let report = report(&Status::default(), &config);
        assert_eq!(
            report["config"]["macros"],
            serde_json::json!([
                { "slot": 1, "steps": 2, "readable": true },
                { "slot": 3, "steps": 0, "readable": false }
            ])
        );
        assert_eq!(report["config"]["polling"], 125);
        assert_eq!(report["status"]["connected"], false);
    }
}
