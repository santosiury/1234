import { useEffect, useSyncExternalStore } from "react";
import * as SecureStore from "expo-secure-store";
import { financeToday } from "@omini/shared";

/**
 * "Ocultar valores" is the only finance-related thing kept on the device: a
 * yes/no preference, never an amount. Financial data lives only in memory.
 */
const HIDE_KEY = "omini.finance.hideValues";
let hidden = false,
  loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
async function load() {
  if (loaded) return;
  loaded = true;
  try {
    const value = await SecureStore.getItemAsync(HIDE_KEY);
    if (value === "1" && !hidden) {
      hidden = true;
      emit();
    }
  } catch {
    /* Preference unavailable: values stay visible. */
  }
}
export function setValuesHidden(value: boolean) {
  hidden = value;
  emit();
  SecureStore.setItemAsync(HIDE_KEY, value ? "1" : "0", {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  }).catch(() => undefined);
}
export function useValuesHidden() {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(subscribe, () => hidden);
}
/** Test hook: forget the cached preference. */
export function resetFinancePreferences() {
  hidden = false;
  loaded = false;
  undo = null;
  emit();
}

/**
 * Brasília calendar date used for form defaults. The API decides what
 * "today" is for validation; this only pre-fills the form.
 */
export function deviceToday(now = new Date()) {
  try {
    return financeToday(now);
  } catch {
    const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }
}

/** The entry just moved to the trash, so the summary can offer "Desfazer". */
export type UndoNotice = {
  ownerId: string;
  id: string;
  version: number;
  description: string;
};
let undo: UndoNotice | null = null;
export function setUndo(value: UndoNotice | null) {
  undo = value;
  emit();
}
export function useUndo(ownerId: string | undefined) {
  const value = useSyncExternalStore(subscribe, () => undo);
  return value && value.ownerId === ownerId ? value : null;
}
