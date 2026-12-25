## What's New in v1.0.2

### Model Selector Redesign

- **Unified single-column list:** Removed the provider sidebar/switcher and merged all connected providers into one clean list separated by fading dividers showing each provider's logo and name.
- **Solid opaque surface:** Removed the transparent glass blur effect from the model selector and its footer dropdowns for cleaner readability.
- **Minimal rows:** Removed inline favorite stars, redundant provider text labels, visible `Ctrl+1..9` shortcut pills (shortcuts still work), and the permissions button from the selector footer.
- **Smooth gliding hover & native feel:** Added a smooth gliding hover/keyboard highlight pill behind rows, switched row and effort-selector cursors to the default cursor, hid visible scrollbars while preserving smooth scrolling, and removed the border under the search bar.
- **Geometric effort indicator:** Added a 2×2 colored compute-grid SVG next to the effort selector trigger and each dropdown option that fills progressively by reasoning level.
- **Dynamic height:** Popover now hugs the visible models instead of leaving empty vertical space.

### Manage Providers Dialog

- **Quick management from the selector:** Added a **Manage** button opposite the effort selector that opens a clean, borderless dialog with no extra clutter.
- **Drag-to-reorder & visibility toggles:** Drag providers and individual models to reorder them (with opaque drag surfaces and vertical guide lines descending from each provider logo) and toggle model visibility with monochrome switches.
- **Polished search:** Added an elevated search bar with a `⌘ + /` / `Ctrl + /` shortcut and one-click clear.

### Voice Dictation & Streamlining

- **Faster, smaller bundled model:** Switched the bundled local speech model to `whisper-tiny.en` (`~46 MB`, down from `~218 MB`).
- **Cleaner transcripts:** Expanded filler-word removal and automatic transcript formatting, plus a new live voice preview in the composer.
- **Simpler settings:** Removed the cluttered standalone Voice tab and streamlined inline provider connection with `ProviderConnectPanel`.
