/* OmniPocket — IndexedDB persistence adapter */
class OmniPocketStorage {
  constructor({ dbName, storeName, legacyKey }) {
    this.dbName = dbName;
    this.storeName = storeName;
    this.legacyKey = legacyKey;
    this.version = 1;
    this.key = "current";
    this.dbPromise = null;
    this.available = null;
  }

  open() {
    if (this.dbPromise) return this.dbPromise;

    const attempt = new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("IndexedDB is not supported."));
        return;
      }

      let settled = false;
      const request = indexedDB.open(this.dbName, this.version);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        // A blocked open may eventually succeed after its caller has fallen
        // back. Close that late connection instead of leaking it.
        if (settled) {
          db.close();
          return;
        }
        settled = true;
        this.available = true;
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        reject(request.error || new Error("Could not open IndexedDB."));
      };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        reject(new Error("IndexedDB upgrade is blocked."));
      };
    });

    const tracked = attempt.catch(error => {
      this.available = false;
      // A transient failure must not permanently poison future open attempts.
      if (this.dbPromise === tracked) this.dbPromise = null;
      throw error;
    });
    this.dbPromise = tracked;
    return tracked;
  }

  async load() {
    // A marked local fallback is newer than the last successful IndexedDB write.
    // Check it first so a stale durable snapshot cannot resurrect older balances
    // after a quota error, blocked database, or interrupted write.
    let fallback = null;
    try {
      const candidate = JSON.parse(localStorage.getItem(this.legacyKey) || "null");
      if (candidate && typeof candidate === "object" && candidate.__omnipocketFallback === true) {
        fallback = { ...candidate };
        delete fallback.__omnipocketFallback;
      }
    } catch (error) {
      console.warn("Local OmniPocket fallback could not be read.", error);
    }

    if (fallback) {
      try {
        await this.save(fallback);
      } catch (error) {
        // Keep the recovery snapshot available even while IndexedDB is unhealthy.
        console.warn("Could not restore OmniPocket fallback to IndexedDB.", error);
      }
      return fallback;
    }

    const db = await this.open();
    const stored = await this.read(db);

    if (stored) return stored;

    // One-time migration from the V1 localStorage snapshot.
    try {
      const legacy = JSON.parse(localStorage.getItem(this.legacyKey) || "null");
      if (legacy && typeof legacy === "object") {
        await this.save(legacy);
        // Release the old synchronous snapshot only after the IndexedDB
        // transaction has committed, so an interrupted migration is recoverable.
        localStorage.removeItem(this.legacyKey);
        return legacy;
      }
    } catch (error) {
      console.warn("Legacy OmniPocket data could not be migrated.", error);
    }

    return null;
  }
  read(db) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readonly");
      const request = tx.objectStore(this.storeName).get(this.key);
      let result = null;
      request.onsuccess = () => { result = request.result || null; };
      request.onerror = () => reject(request.error || new Error("Could not read OmniPocket data."));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error("Could not read OmniPocket data."));
      tx.onabort = () => reject(tx.error || new Error("OmniPocket read was aborted."));
    });
  }

  async save(state) {
    const db = await this.open();
    const snapshot = JSON.parse(JSON.stringify(state));

    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).put(snapshot, this.key);
      tx.oncomplete = () => {
        this.available = true;
        // A successful durable write supersedes any marked local recovery copy.
        try {
          const fallback = JSON.parse(localStorage.getItem(this.legacyKey) || "null");
          if (fallback && fallback.__omnipocketFallback === true) {
            localStorage.removeItem(this.legacyKey);
          }
        } catch (error) {
          console.warn("Could not clear restored OmniPocket fallback.", error);
        }
        resolve();
      };
      tx.onerror = () => {
        this.available = false;
        reject(tx.error || new Error("Could not save OmniPocket data."));
      };
      tx.onabort = () => {
        this.available = false;
        reject(tx.error || new Error("OmniPocket save was aborted."));
      };
    });
  }

  async clear() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).delete(this.key);
      tx.oncomplete = () => {
        this.available = true;
        // The localStorage snapshot is also used as a recovery fallback. Leaving
        // it behind would let a later load migrate cleared data back into IndexedDB.
        try {
          localStorage.removeItem(this.legacyKey);
          resolve();
        } catch (error) {
          reject(error || new Error("Could not clear OmniPocket fallback data."));
        }
      };
      tx.onerror = () => reject(tx.error || new Error("Could not clear OmniPocket data."));
      tx.onabort = () => reject(tx.error || new Error("OmniPocket clear was aborted."));
    });
  }
}

window.OmniPocketStorage = OmniPocketStorage;
