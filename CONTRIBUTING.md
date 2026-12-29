# Contributing

## Commands

| | |
|---|---|
| `pnpm run preview` | the page at <http://127.0.0.1:8913>, with a fake mouse |
| `pnpm tauri dev` | the program (run `pnpm run ui` first) |
| `pnpm test` | the tests of the logic, on both sides; none needs a mouse |
| `pnpm run test:screens` | the tests of the page in WebKitGTK, with a fake mouse; opens a window |
| `pnpm run format` and `cargo fmt` | formatting |
| `cargo clippy --all-targets -- -D warnings` | lints (from `src-tauri/`, run `pnpm run ui` first) |

The screens are tested through `WebKitWebDriver`, from the `webkitgtk-6.0` package on Arch and `webkit2gtk-driver` on Debian and Ubuntu.

One more test changes settings of a real mouse, reads them back, then restores the original bytes:

```bash
cargo test --manifest-path src-tauri/Cargo.toml real_mouse -- --ignored --nocapture
```

## Layout

- `src-tauri/src/protocol.rs`: memory map of the mouse
- `model.rs`: settings, and their translation from and to that memory, without any hardware access
- `device.rs`: hidraw access; `store.rs`: profiles, backups, preferences; `desktop.rs`: autostart, notifications; `tray.rs`: battery icon; `main.rs`: commands offered to the page
- `app/src/`: the page, in TypeScript without runtime dependencies. `state.ts` holds the state and talks to the mouse, `pages/` has one file per page, `i18n.ts` the French texts
- `packaging/`: udev rule, desktop entry, AUR package

## Rules worth knowing

- The mouse acknowledges writes it ignores: always read back.
- Writes are ordered so that unplugging half-way never leaves the mouse without a left click, nor a button playing a half-written macro. `plan` in `model.rs` explains how.
- Values the program does not understand are left alone, macros included.
- Texts of the interface go through `t()`. TypeScript rejects a text without its French version.

## Release

1. Set the version in `package.json`, `src-tauri/Cargo.toml` and `packaging/aur/PKGBUILD`, and update `CHANGELOG.md`. Then run `cargo update --workspace --manifest-path src-tauri/Cargo.toml`: the builds refuse a `Cargo.lock` with the old version.
2. Push a tag such as `v0.1.0`. GitHub Actions builds the packages, tries them on the distributions named in the README, then puts them in a draft release; check it, then publish it.
3. In `packaging/aur`, run `updpkgsums` and `makepkg --printsrcinfo > .SRCINFO`, then push `PKGBUILD`, `.SRCINFO` and `LICENSE` to the AUR.
