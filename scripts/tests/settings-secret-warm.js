import electronPkg from 'electron';
import { decryptSecret, encryptSecret, tryGetStore, warmSecretCache } from '../../shared/electron/ipc/settings.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// The first sync safeStorage.decryptString in a process reads the macOS
// Keychain on the main thread (a 4 s app freeze at the first search start).
// warmSecretCache does that read through the async API at startup so the
// search's sync getters only hit the memo cache.
export default [
  {
    name: 'settings: warmSecretCache fills the decrypt cache through the async API, so later reads make no sync Keychain call',
    run: async () => {
      const { safeStorage } = electronPkg;
      const store = tryGetStore();
      const before = store.get('jobs');
      const realSync = safeStorage.decryptString;
      const hadAsync = Object.prototype.hasOwnProperty.call(safeStorage, 'decryptStringAsync');
      const realAsync = safeStorage.decryptStringAsync;
      let syncCalls = 0;
      let asyncCalls = 0;
      try {
        // Unique plaintexts give fresh ciphertext strings no earlier test cached.
        const usajobs = `usajobs-warm-${Date.now()}-abcdef`;
        const dice = `dice-warm-${Date.now()}-0123456789`;
        store.set('jobs', { ...(before || {}), usajobsApiKey: encryptSecret(usajobs), diceApiKey: encryptSecret(dice) });
        safeStorage.decryptString = (...args) => { syncCalls++; return realSync(...args); };
        // Electron resolves { shouldReEncrypt, result }, not a bare string.
        safeStorage.decryptStringAsync = async (buf) => { asyncCalls++; return { shouldReEncrypt: false, result: realSync(buf) }; };

        await warmSecretCache();
        assert(asyncCalls === 2, `both stored secrets are decrypted through the async API (got ${asyncCalls})`);
        assert(decryptSecret(store.get('jobs.usajobsApiKey')) === usajobs, 'the USAJobs key reads back from the warmed cache');
        assert(decryptSecret(store.get('jobs.diceApiKey')) === dice, 'the Dice key reads back from the warmed cache');
        assert(syncCalls === 0, `no sync decryptString after warming (got ${syncCalls})`);

        // Warming again is a no-op for secrets already cached.
        await warmSecretCache();
        assert(asyncCalls === 2, 'a second warm does not decrypt cached secrets again');
        return { ok: true };
      } finally {
        safeStorage.decryptString = realSync;
        if (hadAsync) safeStorage.decryptStringAsync = realAsync; else delete safeStorage.decryptStringAsync;
        store.set('jobs', before);
      }
    },
  },
  {
    name: 'settings: a failed async warm caches nothing, so the sync path still returns the real secret',
    run: async () => {
      const { safeStorage } = electronPkg;
      const store = tryGetStore();
      const before = store.get('jobs');
      const hadAsync = Object.prototype.hasOwnProperty.call(safeStorage, 'decryptStringAsync');
      const realAsync = safeStorage.decryptStringAsync;
      try {
        const dice = `dice-warm-fail-${Date.now()}-0123456789`;
        store.set('jobs', { ...(before || {}), diceApiKey: encryptSecret(dice) });
        safeStorage.decryptStringAsync = async () => { throw new Error('async encryptor unavailable'); };
        await warmSecretCache();
        assert(decryptSecret(store.get('jobs.diceApiKey')) === dice, 'the sync fallback decrypts the real secret, not a cached empty string');
        return { ok: true };
      } finally {
        if (hadAsync) safeStorage.decryptStringAsync = realAsync; else delete safeStorage.decryptStringAsync;
        store.set('jobs', before);
      }
    },
  },
  {
    name: 'settings: warmSecretCache does nothing when the async API is missing',
    run: async () => {
      const { safeStorage } = electronPkg;
      const hadAsync = Object.prototype.hasOwnProperty.call(safeStorage, 'decryptStringAsync');
      const realAsync = safeStorage.decryptStringAsync;
      try {
        delete safeStorage.decryptStringAsync;
        await warmSecretCache();
        return { ok: true };
      } finally {
        if (hadAsync) safeStorage.decryptStringAsync = realAsync;
      }
    },
  },
];
