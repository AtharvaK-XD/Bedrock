/**
 * Desktop only: keeps the user's API keys in OS-encrypted storage (Electron safeStorage)
 * instead of plain text in localStorage. Existing code keeps calling
 * localStorage.getItem/setItem/removeItem('bedrock_api_keys') and localStorage.clear(); for these keys
 * those calls use an in-memory copy that is saved encrypted through window.electronSecrets.
 *
 * Keys are never written to browser storage. If the encrypted save fails, or the OS cannot encrypt, the keys
 * work until the app closes and the user is told. New code should await saveSecureKeys/removeSecureKeys,
 * which report whether the change really reached the disk.
 *
 * On the website the user's own keys are not used at all (it runs on Bedrock's server keys, CHG-0086):
 * keys saved there by older versions are deleted, so no plain-text key stays in the browser.
 */

import { showToast } from './notify';
import { isDesktopApp } from './platform';

const API_KEYS = 'bedrock_api_keys';
const SECURE_KEYS = new Set([API_KEYS]);
const RETRY_DELAY_MS = 300;

interface ElectronSecretsBridge {
  isAvailable?: boolean;
  load: () => Promise<{ available: boolean; values?: Record<string, string> }>;
  save: (key: string, value: string | null) => Promise<{ success: boolean; error?: string }>;
}

/** ok: the change is on disk. Not ok: it only lasts until the app closes. `error` is for logs, not for the user. */
export type KeyStoreResult = { ok: true } | { ok: false; error: string };

interface KeyStore {
  get: (key: string) => string | null;
  /** Changes the in-memory copy at once; resolves when the encrypted copy has been changed too. */
  set: (key: string, value: string | null) => Promise<KeyStoreResult>;
}

const NOT_READY: KeyStoreResult = { ok: false, error: 'The key store is only available in the desktop app.' };

let store: KeyStore | null = null;
let starting: Promise<void> | null = null;

export function initSecureKeyStore(): Promise<void> {
  starting ??= start();
  return starting;
}

/** Saves the keys (the same JSON text that is stored under 'bedrock_api_keys'). The caller shows any failure. */
export async function saveSecureKeys(value: string): Promise<KeyStoreResult> {
  return store ? store.set(API_KEYS, value) : NOT_READY;
}

/** Removes the keys. Not ok means the encrypted copy is still on disk and comes back at the next start. */
export async function removeSecureKeys(): Promise<KeyStoreResult> {
  return store ? store.set(API_KEYS, null) : NOT_READY;
}

/** Tries again to bring the disk in line with the keys currently in use (or their removal). */
export async function retrySecureKeys(): Promise<KeyStoreResult> {
  return store ? store.set(API_KEYS, store.get(API_KEYS)) : NOT_READY;
}

async function start(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (!isDesktopApp()) {
    for (const key of SECURE_KEYS) {
      try {
        window.localStorage.removeItem(key);
      } catch {
        // storage blocked: nothing stored either
      }
    }
    return;
  }

  const storage = window.localStorage;
  if (typeof Storage === 'undefined' || !(storage instanceof Storage)) return;

  const proto = Storage.prototype;
  const { getItem: originalGet, setItem: originalSet, removeItem: originalRemove, clear: originalClear } = proto;
  const bridge = (window as any).electronSecrets as ElectronSecretsBridge | undefined;
  const cache = new Map<string, string>();

  if (bridge?.isAvailable) {
    try {
      const loaded = await bridge.load();
      for (const key of SECURE_KEYS) {
        const saved = loaded?.available ? loaded.values?.[key] : undefined;
        if (typeof saved === 'string') cache.set(key, saved);
      }
    } catch (err) {
      console.warn('[SecureKeyStore] Could not read encrypted storage:', err);
    }
  }

  const saveOnce = async (key: string, value: string | null): Promise<KeyStoreResult> => {
    if (!bridge?.isAvailable) {
      // Without encrypted storage there is no saved copy, so a removal is already complete
      return value === null ? { ok: true } : { ok: false, error: 'Encrypted storage is not available.' };
    }
    try {
      const result = await bridge.save(key, value);
      return result?.success ? { ok: true } : { ok: false, error: result?.error || 'save failed' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  // Saves are queued so an older write can never land after a newer one (or undo a removal)
  let queue: Promise<unknown> = Promise.resolve();
  const persist = (key: string, value: string | null): Promise<KeyStoreResult> => {
    const task = queue.then(async () => {
      let result = await saveOnce(key, value);
      if (!result.ok && bridge?.isAvailable) {
        // The file can be locked for a moment, for example by a virus scanner
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        result = await saveOnce(key, value);
      }
      if (result.ok) originalRemove.call(storage, key);
      else console.warn('[SecureKeyStore] Encrypted storage was not updated:', result.error);
      return result;
    });
    queue = task;
    return task;
  };

  // Plain-text copies left by older versions. An encrypted copy wins and the plain one is deleted: older versions
  // did not record which was newer, and using the plain one could bring back a key the user had replaced.
  // With no encrypted copy the plain one is used, and deleted only once it is safely encrypted.
  for (const key of SECURE_KEYS) {
    const plain = originalGet.call(storage, key);
    if (plain === null) continue;
    if (cache.has(key)) {
      originalRemove.call(storage, key);
    } else {
      cache.set(key, plain);
      await persist(key, plain);
    }
  }

  const keyStore: KeyStore = {
    get: (key) => cache.get(key) ?? null,
    set: (key, value) => {
      if (value === null) cache.delete(key);
      else cache.set(key, value);
      // An older plain-text copy must not come back at the next start. The same value stays until it is encrypted.
      if (originalGet.call(storage, key) !== value) originalRemove.call(storage, key);
      return persist(key, value);
    },
  };
  store = keyStore;

  // Callers of the plain localStorage functions cannot see a failure, so the user is told here
  const setAndReport = (key: string, value: string | null) => {
    void keyStore.set(key, value).then((result) => {
      if (result.ok) return;
      showToast(
        value === null
          ? 'Your API keys could not be deleted from this computer and may come back when you restart Bedrock. Please try again.'
          : 'Your API keys could not be saved securely. They work until you close Bedrock. Please try saving them again.',
        'error'
      );
    });
  };

  proto.getItem = function (this: Storage, key: string) {
    if (this === storage && SECURE_KEYS.has(String(key))) return keyStore.get(String(key));
    return originalGet.call(this, key);
  };
  proto.setItem = function (this: Storage, key: string, value: string) {
    if (this === storage && SECURE_KEYS.has(String(key))) return setAndReport(String(key), String(value));
    return originalSet.call(this, key, value);
  };
  proto.removeItem = function (this: Storage, key: string) {
    if (this === storage && SECURE_KEYS.has(String(key))) return setAndReport(String(key), null);
    return originalRemove.call(this, key);
  };
  proto.clear = function (this: Storage) {
    originalClear.call(this);
    // Account deletion clears browser storage; the encrypted keys must go with it
    if (this === storage) for (const key of SECURE_KEYS) setAndReport(key, null);
  };
}
