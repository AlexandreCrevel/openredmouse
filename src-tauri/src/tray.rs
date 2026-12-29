//! The battery icon in the notification area.

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{App, AppHandle, Manager, Wry};

use crate::{show, Status};

const ID: &str = "main";
const SIZE: i32 = 44;

/// The menu entries whose text changes.
struct Entries {
    battery: MenuItem<Wry>,
    open: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

pub fn create(app: &App, visible: bool) -> tauri::Result<()> {
    let item = |id: &str, enabled| MenuItem::with_id(app, id, "…", enabled, None::<&str>);
    let entries = Entries {
        battery: item("battery", false)?,
        open: item("open", true)?,
        quit: item("quit", true)?,
    };
    let menu = Menu::with_items(app, &[&entries.battery, &entries.open, &entries.quit])?;
    app.manage(entries);
    let tray = TrayIconBuilder::with_id(ID)
        .icon(icon(None, 0))
        .menu(&menu)
        .on_menu_event(|handle, e| match e.id().as_ref() {
            "open" => show(handle),
            "quit" => handle.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            let left = MouseButton::Left;
            if matches!(e, TrayIconEvent::Click { button, button_state: MouseButtonState::Up, .. } if button == left) {
                show(tray.app_handle());
            }
        })
        .build(app)?;
    tray.set_visible(visible)
}

pub fn set_visible(handle: &AppHandle, visible: bool) {
    if let Some(tray) = handle.tray_by_id(ID) {
        let _ = tray.set_visible(visible);
    }
}

pub fn update(handle: &AppHandle, status: &Status, low: u8, french: bool) {
    let text = describe(status, french);
    if let Some(e) = handle.try_state::<Entries>() {
        let _ = e.battery.set_text(&text);
        let _ = e.open.set_text(if french {
            "Ouvrir OpenRedMouse"
        } else {
            "Open OpenRedMouse"
        });
        let _ = e.quit.set_text(if french { "Quitter" } else { "Quit" });
    }
    if let Some(tray) = handle.tray_by_id(ID) {
        let _ = tray.set_tooltip(Some(&text));
        let _ = tray.set_icon(Some(icon(status.battery.filter(|_| status.connected), low)));
    }
}

fn describe(s: &Status, french: bool) -> String {
    let pick = |en: &str, fr: &str| if french { fr.to_string() } else { en.to_string() };
    let Some(level) = s.battery.filter(|_| s.connected) else {
        return if s.connected {
            pick("Battery: unknown", "Batterie : inconnue")
        } else {
            pick("Mouse not connected", "Souris non branchée")
        };
    };
    let level = pick(&format!("Battery: {level}%"), &format!("Batterie : {level} %"));
    match (s.wired, s.online) {
        (true, _) => level + &pick(" (cable)", " (câble)"),
        (_, false) => level + &pick(" (asleep)", " (en veille)"),
        _ => level,
    }
}

/// A mouse outline filled up to the battery level, red when low.
fn icon(level: Option<u8>, low: u8) -> Image<'static> {
    // Coverage of a pixel by an upright capsule, `inset` pixels inside the outline.
    let capsule = |x: f32, y: f32, inset: f32| {
        let (radius, straight) = (13.0 - inset, 7.0);
        let dy = ((y - 22.0).abs() - straight).max(0.0);
        (0.5 - ((x - 22.0).hypot(dy) - radius)).clamp(0.0, 1.0)
    };
    let [r, g, b] = match level {
        Some(l) if l <= low => [255, 82, 82],
        Some(_) => [240, 240, 245],
        None => [150, 150, 155],
    };
    let top = 38.0 - 32.0 * f32::from(level.unwrap_or(0)) / 100.0;
    let mut pixels = Vec::with_capacity((SIZE * SIZE * 4) as usize);
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (x, y) = (x as f32 + 0.5, y as f32 + 0.5);
            let outline = capsule(x, y, 0.0) - capsule(x, y, 3.0);
            let fill = if y >= top { capsule(x, y, 6.0) } else { 0.0 };
            pixels.extend([r, g, b, (outline.max(fill) * 255.0) as u8]);
        }
    }
    Image::new_owned(pixels, SIZE as u32, SIZE as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descriptions() {
        let s = Status {
            connected: true,
            online: true,
            battery: Some(80),
            ..Status::default()
        };
        assert_eq!(describe(&s, false), "Battery: 80%");
        assert_eq!(
            describe(
                &Status {
                    online: false,
                    ..s.clone()
                },
                true
            ),
            "Batterie : 80 % (en veille)"
        );
        assert_eq!(
            describe(
                &Status {
                    connected: false,
                    ..s
                },
                false
            ),
            "Mouse not connected"
        );
    }
}
