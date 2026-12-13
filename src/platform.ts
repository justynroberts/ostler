// Key names as this platform prints them on the keyboard.
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** The Option key on a Mac, Alt elsewhere. */
export const ALT = IS_MAC ? 'Option' : 'Alt';
/** The Command key on a Mac, Ctrl elsewhere. */
export const MOD = IS_MAC ? 'Command' : 'Ctrl';
/** Short forms for the shortcut list. */
export const ALT_KEY = IS_MAC ? '⌥' : 'Alt+';
export const SHIFT_ALT_KEY = IS_MAC ? '⇧⌥' : 'Shift+Alt+';
