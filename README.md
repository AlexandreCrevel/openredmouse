# OpenRedMouse

Configure the **Redragon M913** wireless mouse on Linux: buttons, macros, DPI, polling rate, lighting, profiles and battery level.

![OpenRedMouse](docs/screenshot.jpg)

- **16 buttons**: keys and shortcuts (F13 to F24 included), clicks, media keys, macros, rapid fire, DPI, or nothing
- **15 macros** of up to 70 steps, recorded or built by hand, and played once, several times or while held
- **5 DPI levels** from 100 to 16,000, and polling at 125 to 1000 Hz
- **Lighting**: steady, breathing, rainbow or off
- **Battery** level in the window and in the notification area, with a low battery alert
- **Profiles** you can export and import, and an automatic backup before every change

Settings are stored in the mouse, so they work on any computer. The interface is in English and French.

## Supported mice

| Mouse | USB id | |
|---|---|---|
| Redragon M913, 2.4 GHz receiver | `25a7:fa07` | supported |
| Redragon M913, cable | `25a7:fa08` | supported |
| Later tri-mode revision | `3554:f55d`, `3554:f55e` | not supported: it speaks another protocol |

`lsusb` shows which one you have.

## Install

### Arch Linux, CachyOS, Manjaro, EndeavourOS

```bash
paru -S openredmouse
```

### Debian, Ubuntu, Fedora, openSUSE

Download the `.deb` or `.rpm` from the [releases](https://github.com/AlexandreCrevel/openredmouse/releases), then open it with your software manager.

### AppImage

An AppImage cannot install the udev rule that gives access to the mouse. Download `70-openredmouse.rules` from the same release, then:

```bash
sudo install -Dm644 70-openredmouse.rules /etc/udev/rules.d/70-openredmouse.rules
```

```bash
sudo udevadm control --reload
```

**After the first install, whatever the method, plug the receiver or the cable in again.**

### From source

You need Rust, Node.js 22.18 or later, pnpm, and the [Tauri dependencies](https://v2.tauri.app/start/prerequisites/#linux).

```bash
pnpm install && pnpm run build
```

```bash
sudo make install
```

## Questions

**The mouse is not found, or access is denied.** Plug the receiver in again, and move the mouse: it does not answer while asleep.

**The battery moves in steps of 10%.** That is all the mouse reports.

**There is no battery icon on GNOME.** Install the [AppIndicator extension](https://extensions.gnome.org/extension/615/appindicator-support/).

**Can it break my mouse?** Only the settings you change are written, and each one is read back. The program refuses settings without a left click. The Profiles page restores any earlier state. It never touches the firmware. As the licence says, there is still no warranty.

**Where are my files?** In `~/.config/openredmouse`.

`openredmouse --check` prints the state and settings of the mouse without changing anything: please include it in bug reports.

## Credits

The protocol comes from [m913ctl](https://github.com/valentin-baron/m913ctl) by Valentin Baron (MIT, see [LICENSE-m913ctl](LICENSE-m913ctl)). The documentation of [m913-ctl](https://github.com/Qehbr/m913-ctl) was also a great help.

OpenRedMouse is an independent project, neither affiliated with nor endorsed by Redragon. Released under the [MIT licence](LICENSE).
