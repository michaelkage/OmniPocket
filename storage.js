/* OmniPocket — normalized IndexedDB persistence adapter */
class OmniPocketStorage {
  constructor({ dbName, storeName, legacyKey }) {
    this.dbName = dbName;
    this.storeName = storeName;
    this.legacyKey = legacyKey;
    this.version = 6;
    this.key = "current";
    this.dbPromise = null;
    this.cache = null;
    this.channel = null;
    this.entityStoreNames = [
      "accounts",
      "transactions",
      "goals",
      "snapshots",
      "deletedExternalTransactions"
    ];
    this.metaStoreName = "meta";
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
      request.onupgradeneeded = event => {
        const db = request.result;
        const upgradeTransaction = event?.target?.transaction || request.transaction || null;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
        if (!db.objectStoreNames.contains("outbox")) {
          const outbox = db.createObjectStore("outbox", { keyPath: "id" });
          outbox.createIndex("createdAt", "createdAt", { unique: false });
          outbox.createIndex("type", "type", { unique: false });
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains("accounts")) {
          const accounts = db.createObjectStore("accounts", { keyPath: "id" });
          accounts.createIndex("currency", "currency", { unique: false });
          accounts.createIndex("archived", "archived", { unique: false });
        }
        if (!db.objectStoreNames.contains("transactions")) {
          const transactions = db.createObjectStore("transactions", { keyPath: "id" });
          transactions.createIndex("date", "date", { unique: false });
          transactions.createIndex("dateId", ["date", "id"], { unique: false });
          transactions.createIndex("sourceAccountId", "sourceAccountId", { unique: false });
          transactions.createIndex("destinationAccountId", "destinationAccountId", { unique: false });
          transactions.createIndex("sourceAccountDate", ["sourceAccountId", "date"], { unique: false });
          transactions.createIndex("destinationAccountDate", ["destinationAccountId", "date"], { unique: false });
          transactions.createIndex("sourceAccountDateId", ["sourceAccountId", "date", "id"], { unique: false });
          transactions.createIndex("destinationAccountDateId", ["destinationAccountId", "date", "id"], { unique: false });
          transactions.createIndex("providerTransactionId", ["external.provider", "external.providerTransactionId"], { unique: false });
        } else if (upgradeTransaction) {
          // Existing installations must receive every index introduced by the
          // normalized schema, not just dateId. createIndex is safe here only
          // after checking indexNames because upgrades run against old stores.
          const transactions = upgradeTransaction.objectStore("transactions");
          const indexes = [
            ["date", "date"],
            ["dateId", ["date", "id"]],
            ["sourceAccountId", "sourceAccountId"],
            ["destinationAccountId", "destinationAccountId"],
            ["sourceAccountDate", ["sourceAccountId", "date"]],
            ["destinationAccountDate", ["destinationAccountId", "date"]],
            ["sourceAccountDateId", ["sourceAccountId", "date", "id"]],
            ["destinationAccountDateId", ["destinationAccountId", "date", "id"]],
            ["providerTransactionId", ["external.provider", "external.providerTransactionId"]]
          ];
          for (const [name, keyPath] of indexes) {
            if (!transactions.indexNames.contains(name)) {
              transactions.createIndex(name, keyPath, { unique: false });
            }
          }
        }
        if (!db.objectStoreNames.contains("goals")) {
          const goals = db.createObjectStore("goals", { keyPath: "id" });
          goals.createIndex("status", "status", { unique: false });
        }
        if (!db.objectStoreNames.contains("snapshots")) {
          const snapshots = db.createObjectStore("snapshots", { keyPath: "id" });
          snapshots.createIndex("date", "date", { unique: false });
        }
        if (!db.objectStoreNames.contains("deletedExternalTransactions")) {
          const deleted = db.createObjectStore("deletedExternalTransactions", { keyPath: "key" });
          deleted.createIndex("providerTransactionId", "providerTransactionId", { unique: false });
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
        db.onversionchange = () => {
          db.close();
          this.dbPromise = null;
          this.cache = null;
        };
        if (!this.channel && typeof BroadcastChannel === "function") {
          this.channel = new BroadcastChannel("omnipocket:" + this.dbName + ":state");
          this.channel.onmessage = event => {
            const version = Number(event.data?.version) || 0;
            if (event.data?.type === "state-committed" && version > Number(this.cache?.version || 0)) {
              window.dispatchEvent(new CustomEvent("omnipocket:external-state-change", { detail: { version, dbName: this.dbName } }));
            }
          };
        }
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
      // A transient failure must not permanently poison future open attempts.
      if (this.dbPromise === tracked) this.dbPromise = null;
      throw error;
    });
    this.dbPromise = tracked;
    return tracked;
  }

  _deletedKey(item) {
    return JSON.stringify([
      String(item.provider || ""),
      String(item.providerAccountId || ""),
      String(item.providerTransactionId || "")
    ]);
  }

  _fingerprint(value) {
    return JSON.stringify(value);
  }

  _records(state) {
    const deleted = Array.isArray(state.deletedExternalTransactions)
      ? state.deletedExternalTransactions.map(item => ({ ...item, key: this._deletedKey(item) }))
      : [];
    return {
      accounts: Array.isArray(state.accounts) ? state.accounts : [],
      transactions: Array.isArray(state.transactions) ? state.transactions : [],
      goals: Array.isArray(state.goals) ? state.goals : [],
      snapshots: Array.isArray(state.snapshots) ? state.snapshots : [],
      deletedExternalTransactions: deleted
    };
  }

  _buildCache(records, settings, schemaVersion = 1, stateVersion = 0) {
    const cache = { stores: {}, meta: {}, version: Number(stateVersion) || 0 };
    for (const name of this.entityStoreNames) {
      cache.stores[name] = new Map();
      for (const record of records[name] || []) {
        const key = name === "deletedExternalTransactions" ? record.key : record.id;
        cache.stores[name].set(key, this._fingerprint(record));
      }
    }
    cache.meta.settings = this._fingerprint(settings || {});
    cache.meta.stateVersion = this._fingerprint({ key: "stateVersion", value: 1 });
    cache.meta.schemaVersion = this._fingerprint({ key: "schemaVersion", value: schemaVersion });
    return cache;
  }

  async _readNormalized(db) {
    const names = [...this.entityStoreNames, this.metaStoreName];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(names, "readonly");
      const requests = {};
      for (const name of this.entityStoreNames) {
        requests[name] = tx.objectStore(name).getAll();
      }
      requests.settings = tx.objectStore(this.metaStoreName).get("settings");
      requests.stateVersion = tx.objectStore(this.metaStoreName).get("stateVersion");
      requests.schemaVersion = tx.objectStore(this.metaStoreName).get("schemaVersion");
      requests.cleared = tx.objectStore(this.metaStoreName).get("cleared");
      const result = { records: {}, settings: null, version: null, schemaVersion: null, cleared: false };
      for (const name of this.entityStoreNames) {
        requests[name].onsuccess = () => { result.records[name] = requests[name].result || []; };
        requests[name].onerror = () => reject(requests[name].error || new Error("Could not read normalized " + name + "."));
      }
      requests.settings.onsuccess = () => { result.settings = requests.settings.result?.value || null; };
      requests.stateVersion.onsuccess = () => { result.version = requests.stateVersion.result?.value ?? null; };
      requests.schemaVersion.onsuccess = () => { result.schemaVersion = requests.schemaVersion.result?.value ?? null; };
      requests.cleared.onsuccess = () => { result.cleared = requests.cleared.result?.value === true; };
      requests.settings.onerror = () => reject(requests.settings.error || new Error("Could not read OmniPocket settings."));
      requests.stateVersion.onerror = () => reject(requests.stateVersion.error || new Error("Could not read normalized storage version."));
      requests.schemaVersion.onerror = () => reject(requests.schemaVersion.error || new Error("Could not read application schema version."));
      requests.cleared.onerror = () => reject(requests.cleared.error || new Error("Could not read ledger clear marker."));
      tx.oncomplete = () => {
        if (!result.version) {
          resolve(null);
          return;
        }
        if (result.cleared) {
          this.cache = this._buildCache({}, {}, result.schemaVersion ?? 1, result.version);
          resolve(null);
          return;
        }
        result.records.deletedExternalTransactions = result.records.deletedExternalTransactions.map(({ key, ...item }) => item);
        this.cache = this._buildCache(result.records, result.settings || {}, result.schemaVersion ?? 1, result.version);
        resolve({
          schemaVersion: result.schemaVersion ?? null,
          stateVersion: result.version,
          settings: result.settings || {},
          accounts: result.records.accounts,
          transactions: result.records.transactions,
          goals: result.records.goals,
          snapshots: result.records.snapshots,
          deletedExternalTransactions: result.records.deletedExternalTransactions
        });
      };
      tx.onerror = () => reject(tx.error || new Error("Could not read normalized OmniPocket data."));
      tx.onabort = () => reject(tx.error || new Error("Normalized OmniPocket read was aborted."));
    });
  }

  async _readSnapshot(db) {
    return this.read(db);
  }

  async load() {
    // A marked local fallback represents a write that could not be committed
    // to IndexedDB. It must take precedence over an older normalized snapshot.
    let fallback = null;
    try {
      fallback = JSON.parse(localStorage.getItem(this.legacyKey) || "null");
    } catch (error) {
      console.warn("OmniPocket recovery snapshot could not be parsed; leaving it untouched.", error);
    }
    if (fallback?.__omnipocketFallback) {
      const { __omnipocketFallback, ...recovered } = fallback;
      try {
        await this.save(recovered);
        return recovered;
      } catch (error) {
        console.warn("OmniPocket is using its local recovery snapshot until IndexedDB is writable.", error);
        this.available = false;
        return recovered;
      }
    }

    const db = await this.open();
    const normalized = await this._readNormalized(db);
    if (normalized) return normalized;

    // V2 stored the complete domain state under one key. Keep that source until
    // every normalized record has committed successfully.
    const snapshot = await this._readSnapshot(db);
    if (snapshot && typeof snapshot === "object") {
      // Return the source to app.js for domain migration first. Some legacy
      // records may lack normalized IDs, so never write this raw shape directly.
      return snapshot;
    }

    // One-time migration from the original V1 localStorage snapshot.
    let legacy = null;
    try {
      legacy = JSON.parse(localStorage.getItem(this.legacyKey) || "null");
    } catch (error) {
      console.warn("Legacy OmniPocket data could not be parsed; the source was left untouched.", error);
      return null;
    }
    if (legacy && typeof legacy === "object") {
      // app.js normalizes IDs and relationships before its first save. The
      // legacy source is removed only by save(), after IndexedDB commits.
      return legacy;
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

  // Build account balances from IndexedDB without materializing the transaction
  // collection. This is the first projection primitive for safe lazy hydration.
  async getAccountBalanceSummary(accounts = [], settings = {}) {
    const db = await this.open();
    const baseCurrency = settings.baseCurrency || "NGN";
    const rates = settings.fx?.rates || {};
    const rows = new Map((accounts || []).map(account => [account.id, {
      id: account.id,
      openingBalance: Number(account.openingBalance) || 0,
      balance: Number(account.openingBalance) || 0,
      currency: account.currency || baseCurrency
    }]));
    // Mirror domain.js rateFromTable/rate exactly: explicit transaction FX wins,
    // then direct, inverse, and base-currency triangulation; otherwise 1:1.
    const convert = (amount, from, to, overrideRate = null) => {
      const value = Number(amount) || 0;
      if (from === to) return value;
      const positive = candidate => Number.isFinite(Number(candidate)) && Number(candidate) > 0 ? Number(candidate) : null;
      const override = positive(overrideRate);
      if (override) return value * override;
      const direct = positive(rates?.[from]?.[to]);
      if (direct) return value * direct;
      const inverse = positive(rates?.[to]?.[from]);
      if (inverse) return value / inverse;
      if (baseCurrency && from !== baseCurrency && to !== baseCurrency) {
        const sourceToBase = positive(rates?.[from]?.[baseCurrency]);
        const baseToTarget = positive(rates?.[baseCurrency]?.[to]);
        if (sourceToBase && baseToTarget) return value * sourceToBase * baseToTarget;
        const baseToSource = positive(rates?.[baseCurrency]?.[from]);
        const targetToBase = positive(rates?.[to]?.[baseCurrency]);
        if (baseToSource && targetToBase) return value / (baseToSource * targetToBase);
      }
      return value;
    };
    const effective = item => {
      const status = String(item?.status || "").trim().toLowerCase();
      const bankStatus = String(item?.bankStatus || "").trim().toLowerCase();
      return status !== "needs_review" && status !== "superseded" &&
        !["pending", "failed", "reversed"].includes(bankStatus);
    };
    return new Promise((resolve, reject) => {
      const tx = db.transaction("transactions", "readonly");
      const request = tx.objectStore("transactions").openCursor();
      let count = 0;
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const item = cursor.value || {};
        if (effective(item)) {
          const amount = Math.abs(Number(item.amount) || 0);
          const source = rows.get(item.sourceAccountId);
          const destination = rows.get(item.destinationAccountId);
          if (item.type === "income" && source) source.balance += amount;
          else if (item.type === "expense" && source) source.balance -= amount;
          else if (item.type === "adjustment" && source) {
            const delta = item.adjustmentSign === -1 ? -amount
              : item.adjustmentSign === 1 ? amount
              : String(item.category || "").toLowerCase().includes("decrease") ? -amount : amount;
            source.balance += delta;
          }
          if (item.type === "transfer" || item.type === "withdrawal") {
            if (source) source.balance -= amount;
            if (destination) destination.balance += item.receivedAmount != null
              ? Math.abs(Number(item.receivedAmount) || 0)
              : convert(item.amount, item.currency, destination.currency, item.fxRate);
          }
          count++;
        }
        cursor.continue();
      };
      request.onerror = () => reject(request.error || new Error("Could not aggregate account balances."));
      tx.oncomplete = () => resolve({
        accounts: [...rows.values()],
        effectiveTransactionCount: count
      });
      tx.onerror = () => reject(tx.error || new Error("Account balance aggregation failed."));
      tx.onabort = () => reject(tx.error || new Error("Account balance aggregation was aborted."));
    });
  }

  // Read a bounded page directly from the date/id index. The opaque cursor
  // carries the final compound key from the prior page, so equal-date rows
  // cannot be skipped or repeated between requests.
  async getTransactionPage(options = {}) {
    const db = await this.open();
    const requestedLimit = Math.floor(Number(options.limit) || 50);
    const limit = Math.min(200, Math.max(1, requestedLimit));
    const fromDate = String(options.fromDate || "");
    const toDate = String(options.toDate || "");
    const cursor = options.cursor && typeof options.cursor === "object" ? options.cursor : null;
    if (fromDate && toDate && fromDate > toDate) {
      return { items: [], nextCursor: null, hasMore: false };
    }
    if (cursor && (!cursor.date || !cursor.id || (toDate && cursor.date > toDate) || (fromDate && cursor.date < fromDate))) {
      throw new Error("Invalid transaction page cursor for the requested date range.");
    }

    const matches = record => {
      const accountIds = Array.isArray(options.accountIds) ? options.accountIds.filter(Boolean) : [];
      const accountMatch = (!options.accountId && !accountIds.length) ||
        record.sourceAccountId === options.accountId ||
        record.destinationAccountId === options.accountId ||
        accountIds.includes(record.sourceAccountId) ||
        accountIds.includes(record.destinationAccountId);
      const transactionMatch = !options.transactionId || record.id === options.transactionId;
      const typeMatch = !options.type || options.type === "all" || record.type === options.type;
      const categoryMatch = !options.category || options.category === "all" || record.category === options.category;
      const bankStatus = String(record.bankStatus || "").toLowerCase();
      const external = record.external || {};
      const reviewFlag = record.status === "needs_review" ||
        record.potentialDuplicateStatus === "needs_review" ||
        Boolean(external.provider && record.suggestedCategory &&
          Number.isFinite(Number(record.categoryConfidence)) &&
          Number(record.categoryConfidence) < 0.8);
      const statusMatch = !options.status || options.status === "all" ||
        (options.status === "needs_review" && reviewFlag) ||
        (options.status === "pending" && bankStatus === "pending") ||
        (options.status === "failed" && bankStatus === "failed") ||
        (options.status === "reversed" && bankStatus === "reversed") ||
        (options.status === "recorded" && record.status === "recorded" &&
          !["pending", "failed", "reversed"].includes(bankStatus) &&
          record.potentialDuplicateStatus !== "needs_review");
      const reviewMatch = !options.reviewOnly || reviewFlag;
      const supersededMatch = options.includeSuperseded === true || record.status !== "superseded";
      const tokens = Array.isArray(options.searchTokens)
        ? options.searchTokens.map(token => String(token).toLowerCase()).filter(Boolean)
        : [];
      const relatedAccounts = Array.isArray(options.accountSearchFields)
        ? options.accountSearchFields.filter(item =>
            item && (item.id === record.sourceAccountId || item.id === record.destinationAccountId))
        : [];
      const searchCorpus = [
        record.id, record.type, record.status, record.bankStatus, record.date,
        record.category, record.description, record.note, record.reference,
        record.currency, record.amount, record.merchantName,
        external.provider, external.providerTransactionId, external.merchantName,
        record.provenance?.reference, record.provenance?.description,
        ...relatedAccounts.flatMap(item => [item.name, item.institution])
      ].filter(Boolean).join(" ").toLowerCase();
      const searchMatch = tokens.every(token => searchCorpus.includes(token));
      return accountMatch && transactionMatch && typeMatch && statusMatch && categoryMatch &&
        reviewMatch && supersededMatch && searchMatch;
    };

    // Account-scoped views query the outgoing and incoming compound indexes.
    // For multiple selected accounts, query each account's two streams and
    // merge them; a transfer between selected accounts is de-duplicated.
    const scopedAccountIds = [...new Set([
      ...(options.accountId ? [options.accountId] : []),
      ...(Array.isArray(options.accountIds) ? options.accountIds.filter(Boolean) : [])
    ])];
    if (scopedAccountIds.length) {
      const readSide = (accountId, indexName) => new Promise((resolve, reject) => {
        const lower = [accountId, fromDate || "", ""];
        const upper = cursor
          ? [accountId, String(cursor.date), String(cursor.id)]
          : [accountId, toDate || "\uffff", "\uffff"];
        const range = IDBKeyRange.bound(lower, upper, false, Boolean(cursor));
        const tx = db.transaction("transactions", "readonly");
        const index = tx.objectStore("transactions").index(indexName);
        const request = index.openCursor(range, "prev");
        const found = [];
        request.onsuccess = () => {
          const current = request.result;
          if (!current || found.length >= limit + 1) return;
          if (matches(current.value)) found.push(current.value);
          current.continue();
        };
        request.onerror = () => reject(request.error || new Error("Could not read account transaction index."));
        tx.oncomplete = () => resolve(found);
        tx.onerror = () => reject(tx.error || new Error("Account transaction index read failed."));
        tx.onabort = () => reject(tx.error || new Error("Account transaction index read was aborted."));
      });
      const streams = await Promise.all(scopedAccountIds.flatMap(accountId => [
        readSide(accountId, "sourceAccountDateId"),
        readSide(accountId, "destinationAccountDateId")
      ]));
      const merged = new Map();
      for (const stream of streams) {
        for (const item of stream) merged.set(item.id, item);
      }
      const compareKey = (left, right) => left === right ? 0 : (left > right ? 1 : -1);
      const ordered = [...merged.values()].sort((a, b) =>
        compareKey(String(b.date), String(a.date)) || compareKey(String(b.id), String(a.id)));
      const hasMore = ordered.length > limit;
      const items = ordered.slice(0, limit);
      const last = items[items.length - 1];
      return {
        items,
        nextCursor: hasMore && last ? { date: last.date, id: last.id } : null,
        hasMore
      };
    }

    const lower = [fromDate || "", ""];
    const upper = cursor ? [String(cursor.date), String(cursor.id)] : [toDate || "\uffff", "\uffff"];
    const range = IDBKeyRange.bound(lower, upper, false, Boolean(cursor));
    return new Promise((resolve, reject) => {
      const tx = db.transaction("transactions", "readonly");
      const index = tx.objectStore("transactions").index("dateId");
      const request = index.openCursor(range, "prev");
      const items = [];
      let hasMore = false;
      request.onsuccess = () => {
        const recordCursor = request.result;
        if (!recordCursor) return;
        const record = recordCursor.value;
        if (matches(record)) {
          if (items.length < limit) items.push(record);
          else {
            hasMore = true;
            return;
          }
        }
        recordCursor.continue();
      };
      request.onerror = () => reject(request.error || new Error("Could not read the transaction page."));
      tx.oncomplete = () => {
        const last = items[items.length - 1];
        resolve({
          items,
          nextCursor: hasMore && last ? { date: last.date, id: last.id } : null,
          hasMore
        });
      };
      tx.onerror = () => reject(tx.error || new Error("Transaction page read failed."));
      tx.onabort = () => reject(tx.error || new Error("Transaction page read was aborted."));
    });
  }

  async save(state) {
    const db = await this.open();
    const records = this._records(state);
    const settings = state.settings || {};
    if (!this.cache) {
      const existing = await this._readNormalized(db);
      if (!existing) this.cache = this._buildCache({}, {}, 1, 0);
    }

    const appSchemaVersion = Number.isFinite(Number(state.schemaVersion)) ? Number(state.schemaVersion) : 1;
    const expectedVersion = Number(this.cache?.version) || 0;
    const nextVersion = expectedVersion + 1;
    const nextCache = this._buildCache(records, settings, appSchemaVersion, nextVersion);
    // Index only changed rows: O(n) scan time with O(changed rows) extra memory.
    // Avoid Array.find() per changed key, which makes bulk imports quadratic.
    const changedRecordMaps = Object.fromEntries(this.entityStoreNames.map(name => {
      const previous = this.cache.stores[name] || new Map();
      const next = nextCache.stores[name];
      const changed = new Map();
      for (const record of records[name]) {
        const key = name === "deletedExternalTransactions" ? record.key : record.id;
        if (key != null && !changed.has(key) && previous.get(key) !== next.get(key)) {
          changed.set(key, record);
        }
      }
      return [name, changed];
    }));
    const hasRecordChanges = this.entityStoreNames.some(name => {
      const previous = this.cache.stores[name] || new Map();
      const next = nextCache.stores[name];
      if (previous.size !== next.size) return true;
      for (const [key, fingerprint] of next) if (previous.get(key) !== fingerprint) return true;
      return false;
    });
    const hasMetadataChanges =
      this.cache.meta.settings !== nextCache.meta.settings ||
      this.cache.meta.schemaVersion !== nextCache.meta.schemaVersion;
    // Bootstrap should not advance the shared version when the normalized
    // ledger is already current; otherwise merely opening a second tab would
    // invalidate the first tab's cache.
    if (expectedVersion > 0 && !hasRecordChanges && !hasMetadataChanges) return expectedVersion;
    const storeNames = [...this.entityStoreNames, this.metaStoreName, this.storeName];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeNames, "readwrite");
      const meta = tx.objectStore(this.metaStoreName);
      let conflictError = null;
      const versionRequest = meta.get("stateVersion");

      versionRequest.onsuccess = () => {
        const actualVersion = Number(versionRequest.result?.value) || 0;
        if (actualVersion !== expectedVersion) {
          conflictError = new Error("OmniPocket changed in another tab. Reload before saving this stale copy.");
          conflictError.code = "OMNI_CONFLICT";
          try { tx.abort(); } catch (_) { reject(conflictError); }
          return;
        }

        for (const name of this.entityStoreNames) {
          const store = tx.objectStore(name);
          const previous = this.cache.stores[name] || new Map();
          const next = nextCache.stores[name];
          for (const [key, fingerprint] of next) {
            if (previous.get(key) !== fingerprint) {
              const record = changedRecordMaps[name].get(key);
              if (record) store.put(record);
            }
          }
          for (const key of previous.keys()) {
            // Older in-memory snapshots may contain an unkeyed legacy row.
            // IndexedDB.delete(undefined) throws DataError; it is not a valid
            // primary key and cannot correspond to a persisted normalized row.
            if (key != null && key !== "" && !next.has(key)) store.delete(key);
          }
        }
        if (this.cache.meta.settings !== nextCache.meta.settings) {
          meta.put({ key: "settings", value: settings });
        }
        meta.put({ key: "stateVersion", value: nextVersion });
        meta.put({ key: "cleared", value: false });
        if (this.cache.meta.schemaVersion !== nextCache.meta.schemaVersion) {
          meta.put({ key: "schemaVersion", value: appSchemaVersion });
        }
        // Remove the old monolithic V2 snapshot only in the same successful
        // transaction that commits its normalized replacement.
        tx.objectStore(this.storeName).delete(this.key);
      };
      versionRequest.onerror = () => reject(versionRequest.error || new Error("Could not verify the current ledger version."));
      tx.oncomplete = () => {
        this.cache = nextCache;
        // Remove the legacy V1 snapshot only after the normalized transaction
        // commits. If the write aborts, the original source remains recoverable.
        try { localStorage.removeItem(this.legacyKey); }
        catch (error) { console.warn("Normalized data is safe in IndexedDB, but the legacy copy could not be removed.", error); }
        this.channel?.postMessage({ type: "state-committed", version: nextVersion });
        resolve(nextVersion);
      };
      tx.onerror = () => reject(conflictError || tx.error || new Error("Could not save normalized OmniPocket data."));
      tx.onabort = () => reject(conflictError || tx.error || new Error("Normalized OmniPocket save was aborted."));
    });
  }

  // Durable offline work queue. Each operation is keyed by its stable ID so
  // retrying enqueue after an uncertain response cannot create a duplicate.
  async enqueueOutbox(job) {
    if (!job || !job.id) throw new Error("Outbox jobs require a stable id.");
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("outbox", "readwrite");
      tx.objectStore("outbox").put({ ...job, createdAt: Number(job.createdAt) || Date.now() });
      tx.oncomplete = () => resolve(job.id);
      tx.onerror = () => reject(tx.error || new Error("Could not enqueue offline work."));
      tx.onabort = () => reject(tx.error || new Error("Outbox enqueue was aborted."));
    });
  }

  async listOutbox() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("outbox", "readonly");
      const request = tx.objectStore("outbox").getAll();
      let result = [];
      request.onsuccess = () => { result = request.result || []; };
      request.onerror = () => reject(request.error || new Error("Could not read offline work."));
      tx.oncomplete = () => resolve(result.sort((a, b) => a.createdAt - b.createdAt));
      tx.onerror = () => reject(tx.error || new Error("Could not read offline work."));
      tx.onabort = () => reject(tx.error || new Error("Outbox read was aborted."));
    });
  }

  async removeOutbox(id) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("outbox", "readwrite");
      tx.objectStore("outbox").delete(id);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not acknowledge offline work."));
      tx.onabort = () => reject(tx.error || new Error("Outbox acknowledgement was aborted."));
    });
  }

  async migrateLegacyOutbox(key) {
    let legacy;
    try { legacy = JSON.parse(localStorage.getItem(key) || "[]"); }
    catch (error) { throw new Error("Legacy offline queue is unreadable; it was left untouched.", { cause: error }); }
    if (!Array.isArray(legacy) || legacy.length === 0) return 0;
    const db = await this.open();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("outbox", "readwrite");
      const store = tx.objectStore("outbox");
      for (const job of legacy) {
        if (job && job.id && job.type) store.put({ ...job, createdAt: Number(job.createdAt) || Date.now() });
      }
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not migrate the legacy offline queue."));
      tx.onabort = () => reject(tx.error || new Error("Legacy outbox migration was aborted."));
    });
    // Delete the old copy only after all records are durably committed.
    localStorage.removeItem(key);
    return legacy.length;
  }

  async getMeta(key) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.metaStoreName, "readonly");
      const request = tx.objectStore(this.metaStoreName).get(String(key));
      let value = null;
      request.onsuccess = () => { value = request.result?.value ?? null; };
      request.onerror = () => reject(request.error || new Error("Could not read local sync metadata."));
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error || new Error("Local sync metadata read failed."));
      tx.onabort = () => reject(tx.error || new Error("Local sync metadata read was aborted."));
    });
  }
  async setMeta(key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.metaStoreName, "readwrite");
      tx.objectStore(this.metaStoreName).put({ key: String(key), value });
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error || new Error("Could not persist local sync metadata."));
      tx.onabort = () => reject(tx.error || new Error("Local sync metadata write was aborted."));
    });
  }
  async clear() {
    const db = await this.open();
    const stores = [...this.entityStoreNames, this.metaStoreName, this.storeName, "outbox"];
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, "readwrite");
      const meta = tx.objectStore(this.metaStoreName);
      const versionRequest = meta.get("stateVersion");
      let nextVersion = 1;
      versionRequest.onsuccess = () => {
        nextVersion = (Number(versionRequest.result?.value) || 0) + 1;
        for (const name of stores) tx.objectStore(name).clear();
        // Keep a version tombstone after clearing so an older open tab cannot
        // recreate the deleted ledger with a stale snapshot.
        meta.put({ key: "stateVersion", value: nextVersion });
        meta.put({ key: "cleared", value: true });
      };
      versionRequest.onerror = () => reject(versionRequest.error || new Error("Could not verify ledger version before clearing."));
      tx.oncomplete = () => {
        this.cache = this._buildCache({}, {}, 1, nextVersion);
        this.channel?.postMessage({ type: "state-committed", version: nextVersion });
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
