/** OS-aware keyboard shortcut labels. Mac shows symbols; Windows/Linux show words. */

function detectMac(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent;
  return /mac/i.test(platform);
}

const isMac = detectMac();

/** Modifier glyphs/words per platform. `mod` = Cmd on macOS, Ctrl elsewhere. */
export const KEYS = isMac
  ? { mod: "⌘", alt: "⌥", shift: "⇧", enter: "↵", esc: "Esc" }
  : { mod: "Ctrl", alt: "Alt", shift: "Shift", enter: "Enter", esc: "Esc" };

/** Each shortcut as an ordered list of key labels (render one <kbd> per item). */
export const SHORTCUTS: Record<string, { label: string; keys: string[] }> = {
  // Opera gives extensions no way to open their sidebar panel, so there's no open shortcut there.
  ...(import.meta.env.OPERA ? {} : { capture: { label: "Open capture", keys: [KEYS.alt, "S"] } }),
  mute: { label: "Toggle microphone", keys: [KEYS.alt, "M"] },
  stop: {
    // Opera's manifest has no commands, so there the shortcut works only in the panel.
    label: import.meta.env.OPERA ? "Stop & attach" : "Stop & attach (also from the page)",
    keys: [KEYS.alt, KEYS.shift, "S"],
  },
  create: { label: "Create issue", keys: [KEYS.mod, KEYS.enter] },
  cancel: { label: "Cancel / back", keys: [KEYS.esc] },
};

/** Where the user opens Speqify or changes the shortcuts that work outside it, per browser. */
export const OPEN_HINT = import.meta.env.OPERA
  ? "Open Speqify from its icon in Opera's sidebar."
  : import.meta.env.FIREFOX
    ? "Open capture and Stop are rebindable in about:addons → ⚙ → Manage Extension Shortcuts."
    : "Open capture and Stop are rebindable at chrome://extensions/shortcuts.";
