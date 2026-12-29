# Installs what "pnpm run build" produced. Used by the packages; see README.md for a manual install.
PREFIX ?= /usr/local
UDEVDIR ?= /usr/lib/udev/rules.d
DESTDIR ?=
CARGO_TARGET_DIR ?= src-tauri/target
BIN = $(CARGO_TARGET_DIR)/release/openredmouse

.PHONY: install uninstall
install:
	install -Dm755 $(BIN) "$(DESTDIR)$(PREFIX)/bin/openredmouse"
	install -Dm644 packaging/linux/openredmouse.desktop "$(DESTDIR)$(PREFIX)/share/applications/openredmouse.desktop"
	install -Dm644 src-tauri/icons/icon.svg "$(DESTDIR)$(PREFIX)/share/icons/hicolor/scalable/apps/openredmouse.svg"
	install -Dm644 packaging/linux/70-openredmouse.rules "$(DESTDIR)$(UDEVDIR)/70-openredmouse.rules"
	install -Dm644 LICENSE "$(DESTDIR)$(PREFIX)/share/licenses/openredmouse/LICENSE"
	install -Dm644 LICENSE-m913ctl "$(DESTDIR)$(PREFIX)/share/licenses/openredmouse/LICENSE-m913ctl"

uninstall:
	rm -f "$(DESTDIR)$(PREFIX)/bin/openredmouse" \
	  "$(DESTDIR)$(PREFIX)/share/applications/openredmouse.desktop" \
	  "$(DESTDIR)$(PREFIX)/share/icons/hicolor/scalable/apps/openredmouse.svg" \
	  "$(DESTDIR)$(UDEVDIR)/70-openredmouse.rules"
	rm -rf "$(DESTDIR)$(PREFIX)/share/licenses/openredmouse"
