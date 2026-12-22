import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The desktop app's API keys may only reach the disk encrypted. These tests use the real key store with a fake
// browser storage and a fake encrypted file ("disk"), and restart the app by loading the module again.
const KEY = 'bedrock_api_keys';
const OLD = '{"geminiKey":"fake-old"}';
const NEW = '{"geminiKey":"fake-new"}';

class FakeStorage {
  data = new Map<string, string>();
  getItem(key: string) { return this.data.get(key) ?? null; }
  setItem(key: string, value: string) { this.data.set(key, String(value)); }
  removeItem(key: string) { this.data.delete(key); }
  clear() { this.data.clear(); }
}
const original = { ...Object.getOwnPropertyDescriptors(FakeStorage.prototype) };

let storage: FakeStorage;
let disk: Map<string, string>;
let saveMode: 'ok' | 'fails' | 'throws';
let failuresLeft: number;
let toasts: { message: string; kind: string }[];

type Bridge = 'encrypted' | 'no-encryption' | 'load-throws' | 'missing';

const save = vi.fn(async (key: string, value: string | null) => {
  if (failuresLeft > 0) {
    failuresLeft--;
    return { success: false, error: 'file locked' };
  }
  if (saveMode === 'throws') throw new Error('bridge closed');
  if (saveMode === 'fails') return { success: false, error: 'disk full' };
  if (value === null) disk.delete(key);
  else disk.set(key, value);
  return { success: true };
});

/** Starts (or restarts) the app: memory and patches are gone, browser storage and disk stay. */
async function startApp(bridge: Bridge = 'encrypted', desktop = true) {
  Object.defineProperties(FakeStorage.prototype, original);
  vi.resetModules();
  vi.stubGlobal('Storage', FakeStorage);
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('navigator', { userAgent: desktop ? 'Electron/43' : 'Chrome/140' });
  const load = async () => {
    if (bridge === 'load-throws') throw new Error('bridge closed');
    return bridge === 'encrypted' ? { available: true, values: Object.fromEntries(disk) } : { available: false, values: {} };
  };
  vi.stubGlobal('window', {
    localStorage: storage,
    location: { search: '', protocol: 'http:' },
    dispatchEvent: (event: CustomEvent) => toasts.push(event.detail),
    ...(desktop ? { IS_ELECTRON: true } : {}),
    ...(bridge === 'missing' ? {} : { electronSecrets: { isAvailable: true, load, save } }),
  });
  const app = await import('../../src/lib/secureKeyStore');
  const started = app.initSecureKeyStore();
  await vi.runAllTimersAsync();
  await started;
  return app;
}
const settle = () => vi.runAllTimersAsync();
const plainText = () => storage.data.get(KEY);

// The first load compiles the files, which can take seconds on a busy computer
beforeAll(async () => void (await import('../../src/lib/secureKeyStore')), 60_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  save.mockClear();
  storage = new FakeStorage();
  disk = new Map();
  saveMode = 'ok';
  failuresLeft = 0;
  toasts = [];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('desktop key store: normal use', () => {
  it('saves, replaces and removes keys encrypted, and the result survives a restart', async () => {
    await startApp();
    storage.setItem(KEY, OLD);
    storage.setItem(KEY, NEW);
    expect(storage.getItem(KEY)).toBe(NEW);
    await settle();
    expect(disk.get(KEY)).toBe(NEW);
    expect(plainText()).toBeUndefined();

    await startApp();
    expect(storage.getItem(KEY)).toBe(NEW);
    storage.removeItem(KEY);
    await settle();

    await startApp();
    expect(storage.getItem(KEY)).toBeNull();
    expect(disk.has(KEY)).toBe(false);
    expect(toasts).toEqual([]);
  });

  it('deletes the encrypted keys too when browser storage is cleared (account deletion)', async () => {
    disk.set(KEY, OLD);
    await startApp();
    storage.setItem('bedrock_model_settings', '{}');
    storage.clear();
    expect(storage.getItem(KEY)).toBeNull();
    expect(storage.data.size).toBe(0);
    await settle();
    expect(disk.has(KEY)).toBe(false);
  });

  it('does not let a slow save undo a removal made after it', async () => {
    const app = await startApp();
    save.mockImplementationOnce(async (key, value) => {
      await new Promise((r) => setTimeout(r, 5000));
      disk.set(key, value!);
      return { success: true };
    });
    storage.setItem(KEY, NEW);
    const removed = app.removeSecureKeys();
    await settle();
    expect(await removed).toEqual({ ok: true });
    expect(disk.has(KEY)).toBe(false);
  });

  it('leaves other browser storage and other storage areas alone', async () => {
    disk.set(KEY, OLD);
    await startApp();
    const session = new FakeStorage();
    session.setItem(KEY, 'x');
    session.clear();
    storage.setItem('bedrock_model_settings', '{}');
    await settle();
    expect(storage.data.get('bedrock_model_settings')).toBe('{}');
    expect(disk.get(KEY)).toBe(OLD);
    expect(save).not.toHaveBeenCalled();
  });
});

describe('desktop key store: failures', () => {
  it.each(['fails', 'throws'] as const)('never writes plain text when the save %s; tells the user and can retry', async (mode) => {
    const app = await startApp();
    saveMode = mode;
    storage.setItem(KEY, NEW);
    await settle();
    expect(plainText()).toBeUndefined();
    expect(storage.getItem(KEY)).toBe(NEW);
    expect(toasts).toHaveLength(1);
    expect(toasts[0].kind).toBe('error');
    expect(toasts[0].message).not.toContain('fake-new');

    saveMode = 'ok';
    const retried = app.retrySecureKeys();
    await settle();
    expect(await retried).toEqual({ ok: true });
    expect(disk.get(KEY)).toBe(NEW);
  });

  it('gets past a short file lock without bothering the user', async () => {
    await startApp();
    failuresLeft = 1;
    storage.setItem(KEY, NEW);
    await settle();
    expect(disk.get(KEY)).toBe(NEW);
    expect(toasts).toEqual([]);
  });

  it('says so when a removal did not reach the disk, and a retry finishes it', async () => {
    disk.set(KEY, OLD);
    const app = await startApp();
    saveMode = 'fails';
    storage.removeItem(KEY);
    await settle();
    expect(storage.getItem(KEY)).toBeNull();
    expect(toasts[0].message).toMatch(/could not be deleted/);

    saveMode = 'ok';
    void app.retrySecureKeys();
    await settle();
    expect(disk.has(KEY)).toBe(false);
  });

  it('gives callers that wait the real result', async () => {
    const app = await startApp();
    const saved = app.saveSecureKeys(NEW);
    await settle();
    expect(await saved).toEqual({ ok: true });
    saveMode = 'fails';
    const removed = app.removeSecureKeys();
    await settle();
    expect(await removed).toEqual({ ok: false, error: 'disk full' });
    expect(toasts).toEqual([]);
  });
});

describe('desktop key store: plain-text copies from older versions', () => {
  it('moves them to encrypted storage', async () => {
    storage.data.set(KEY, OLD);
    await startApp();
    expect(storage.getItem(KEY)).toBe(OLD);
    expect(disk.get(KEY)).toBe(OLD);
    expect(plainText()).toBeUndefined();
  });

  it('never lets one replace the encrypted keys', async () => {
    storage.data.set(KEY, OLD);
    disk.set(KEY, NEW);
    await startApp();
    expect(storage.getItem(KEY)).toBe(NEW);
    expect(disk.get(KEY)).toBe(NEW);
    expect(plainText()).toBeUndefined();
  });

  it.each(['no-encryption', 'load-throws', 'missing'] as const)('keeps one usable when it cannot be encrypted (%s)', async (bridge) => {
    saveMode = 'fails';
    storage.data.set(KEY, OLD);
    await startApp(bridge);
    expect(storage.getItem(KEY)).toBe(OLD);
    expect(plainText()).toBe(OLD);
    storage.setItem(KEY, OLD); // unchanged keys: the only saved copy must not be lost
    await settle();
    expect(plainText()).toBe(OLD);
  });

  it.each(['no-encryption', 'missing'] as const)('writes no new plain text without encryption, and drops the replaced copy (%s)', async (bridge) => {
    saveMode = 'fails';
    storage.data.set(KEY, OLD);
    await startApp(bridge);
    storage.setItem(KEY, NEW);
    await settle();
    expect(storage.getItem(KEY)).toBe(NEW);
    expect(plainText()).toBeUndefined();
    expect(toasts).toHaveLength(1);
  });
});

describe('website', () => {
  it('only deletes old keys and changes nothing else', async () => {
    storage.data.set(KEY, OLD).set('bedrock_model_settings', '{}');
    const app = await startApp('missing', false);
    expect([...storage.data.keys()]).toEqual(['bedrock_model_settings']);
    expect(FakeStorage.prototype.setItem).toBe(original.setItem.value);
    expect((await app.saveSecureKeys(NEW)).ok).toBe(false);
  });
});
