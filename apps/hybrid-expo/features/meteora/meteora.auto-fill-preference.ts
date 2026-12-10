/**
 * The remembered Auto-Fill choice for the Create position sheet (#1149): the
 * sheet opens with whatever the user last picked, and the very first open is
 * ON. One key on the phone's AsyncStorage, the same way useMeteoraFavorites
 * persists stars. A storage failure or a corrupt payload falls back to ON and
 * never blocks the sheet — Auto-Fill is a convenience flag, not a gate.
 *
 * The module keeps the last known value in memory so the sheet can seed its
 * draft synchronously on later mounts; loading happens once per screen mount.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

export const METEORA_AUTO_FILL_PREFERENCE_KEY = 'meteora.createPosition.autoFill';

/** Anything but a stored "false" is ON: no value yet, corrupt or unreadable. */
export function parseAutoFillPreference(raw: string | null): boolean {
  return raw === 'false' ? false : true;
}

let remembered: boolean | null = null;

/** Read the phone's stored choice once; resolves to the effective value. */
export async function loadMeteoraAutoFillPreference(): Promise<boolean> {
  try {
    remembered = parseAutoFillPreference(await AsyncStorage.getItem(METEORA_AUTO_FILL_PREFERENCE_KEY));
  } catch {
    // A failed read falls back to ON — the sheet still opens.
    remembered = true;
  }
  return remembered;
}

/** The effective choice: ON until a successful load says otherwise. */
export function meteoraAutoFillPreference(): boolean {
  return remembered ?? true;
}

/**
 * Remember the user's toggle: memory first (the next sheet opens at once),
 * the phone's storage after. A failed write is dropped; the next toggle
 * rewrites the choice.
 */
export async function saveMeteoraAutoFillPreference(enabled: boolean): Promise<void> {
  remembered = enabled;
  try {
    await AsyncStorage.setItem(METEORA_AUTO_FILL_PREFERENCE_KEY, JSON.stringify(enabled));
  } catch {
    // A failed write never blocks the sheet.
  }
}

/** Test seam: forget the in-memory choice so a test starts from a fresh phone. */
export function resetMeteoraAutoFillPreferenceForTests(): void {
  remembered = null;
}
