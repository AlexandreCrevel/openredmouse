# Changelog

## 0.1.1

- The first send asks whether the mouse is an M913: other mice have the same USB ids.
- Unsent changes are no longer dropped without a question.
- Recording a macro catches several buttons held at once, and Back and Forward.
- A macro the program cannot read is listed and kept, instead of being overwritten by a new one.
- If the mouse is unplugged while a macro is being rewritten, its button is left disabled instead of playing half of it.
- Battery icon: a click opens the window, the tooltip shows the level, and it stands out on light panels too. Without a notification area, closing the window quits the program.
- The settings from before the very first change are always kept.
- `openredmouse --check` leaves out the names and contents of the macros.
- Fixes: the first click after typing in a field was lost, a number left empty took the lowest value, and an AppImage no longer started with the session once updated.

## 0.1.0

First release: buttons, macros, DPI, polling rate, lighting, profiles, backups and battery level for the Redragon M913 (`25a7:fa07`, `25a7:fa08`).
