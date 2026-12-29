//! The battery icon in the notification area.

use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{Menu, MenuEvent, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

use crate::{may_leave, show, Status};

/// Also the name under which the desktop remembers the icon.
const ID: &str = "openredmouse";
const SIZE: i32 = 44;

/// The menu, made once: the icon comes and goes with the preference.
struct TrayMenu {
    menu: Menu<Wry>,
    battery: MenuItem<Wry>,
    open: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

pub fn create_menu(handle: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, enabled| MenuItem::with_id(handle, id, "…", enabled, None::<&str>);
    let (battery, open, quit) = (item("battery", false)?, item("open", true)?, item("quit", true)?);
    handle.manage(TrayMenu {
        menu: Menu::with_items(handle, &[&battery, &open, &quit])?,
        battery,
        open,
        quit,
    });
    Ok(())
}

pub fn on_menu(handle: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "open" => show(handle),
        "quit" if may_leave(handle) => handle.exit(0),
        _ => {}
    }
}

pub fn set_visible(handle: &AppHandle, visible: bool) -> tauri::Result<()> {
    if !visible {
        handle.remove_tray_by_id(ID);
    } else if handle.tray_by_id(ID).is_none() {
        TrayIconBuilder::with_id(ID)
            .title("OpenRedMouse")
            .icon(icon(None, 0))
            .menu(&handle.state::<TrayMenu>().menu)
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    ..
                } = event
                {
                    show(tray.app_handle());
                }
            })
            .build(handle)?;
    }
    Ok(())
}

/// Whether the user can reach the program through the icon. Some desktops have no place for it, such as
/// GNOME without an extension.
pub fn reachable(handle: &AppHandle) -> bool {
    handle.tray_by_id(ID).is_some() && desktop_shows_icons().unwrap_or(false)
}

fn desktop_shows_icons() -> zbus::Result<bool> {
    let watcher = "org.kde.StatusNotifierWatcher";
    let bus = zbus::blocking::connection::Builder::session()?
        .method_timeout(Duration::from_secs(1))
        .build()?;
    let answer = bus.call_method(
        Some(watcher),
        "/StatusNotifierWatcher",
        Some("org.freedesktop.DBus.Properties"),
        "Get",
        &(watcher, "IsStatusNotifierHostRegistered"),
    )?;
    let value: zbus::zvariant::OwnedValue = answer.body().deserialize()?;
    Ok(bool::try_from(value)?)
}

pub fn update(handle: &AppHandle, status: &Status, low: u8, french: bool) {
    let text = describe(status, french);
    if let Some(m) = handle.try_state::<TrayMenu>() {
        let _ = m.battery.set_text(&text);
        let _ = m.open.set_text(if french {
            "Ouvrir OpenRedMouse"
        } else {
            "Open OpenRedMouse"
        });
        let _ = m.quit.set_text(if french { "Quitter" } else { "Quit" });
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

/// A mouse filled up to the battery level, red when low. Its body is dark and its edge light, so that it
/// stands out on any panel.
fn icon(level: Option<u8>, low: u8) -> Image<'static> {
    // Coverage of a pixel by an upright capsule, `inset` pixels inside the edge.
    let capsule = |x: f32, y: f32, inset: f32| {
        let (radius, straight) = (13.0 - inset, 7.0);
        let dy = ((y - 22.0).abs() - straight).max(0.0);
        (0.5 - ((x - 22.0).hypot(dy) - radius)).clamp(0.0, 1.0)
    };
    let body = [32.0, 34.0, 41.0];
    let light = match level {
        Some(l) if l <= low => [255.0, 82.0, 82.0],
        Some(_) => [240.0, 240.0, 245.0],
        None => [150.0, 150.0, 155.0],
    };
    let top = 38.0 - 32.0 * f32::from(level.unwrap_or(0)) / 100.0;
    let mut pixels = Vec::with_capacity((SIZE * SIZE * 4) as usize);
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (x, y) = (x as f32 + 0.5, y as f32 + 0.5);
            let fill = if y >= top { capsule(x, y, 6.0) } else { 0.0 };
            // How much of the light colour covers the body.
            let share = fill.max(1.0 - capsule(x, y, 3.0));
            pixels.extend([0, 1, 2].map(|i| (body[i] + (light[i] - body[i]) * share) as u8));
            pixels.push((capsule(x, y, 0.0) * 255.0) as u8);
        }
    }
    Image::new_owned(pixels, SIZE as u32, SIZE as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Contrast ratio of two colours, 1 to 21, as WCAG defines it.
    fn contrast(a: [u8; 3], b: [u8; 3]) -> f32 {
        let luminance = |c: [u8; 3]| {
            let [r, g, b] = c.map(|v| {
                let v = f32::from(v) / 255.0;
                if v <= 0.04045 {
                    v / 12.92
                } else {
                    ((v + 0.055) / 1.055).powf(2.4)
                }
            });
            0.2126 * r + 0.7152 * g + 0.0722 * b
        };
        let (a, b) = (luminance(a), luminance(b));
        (a.max(b) + 0.05) / (a.min(b) + 0.05)
    }

    #[test]
    fn icon_stands_out_on_any_panel() {
        for (level, full) in [
            (Some(100), true),
            (Some(10), false),
            (Some(0), false),
            (None, false),
        ] {
            let image = icon(level, 20);
            let pixel = |x: usize, y: usize| {
                let p = &image.rgba()[(y * SIZE as usize + x) * 4..][..4];
                ([p[0], p[1], p[2]], p[3])
            };
            let ((edge, a), (body, b), (top, c)) = (pixel(10, 22), pixel(13, 22), pixel(22, 10));
            assert_eq!((a, b, c, pixel(2, 2).1), (255, 255, 255, 0));
            for panel in [[255, 255, 255], [239, 240, 241], [42, 46, 50], [0, 0, 0]] {
                let best = contrast(edge, panel).max(contrast(body, panel));
                assert!(best >= 3.0, "{level:?} on {panel:?}: {best}");
            }
            // The level shows on the body.
            assert!(contrast(edge, body) >= 3.0, "{level:?}");
            assert_eq!(top, if full { edge } else { body });
        }
    }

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
