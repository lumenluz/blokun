// Blokun — armazenamento local da cadeia no IndexedDB (cabe muito mais que o localStorage).
// Nada sai do aparelho.

import { bytesEqual } from './bytes.js';

export const MAX_STORED_PAYMENTS = 256;
export const MAX_STORED_PAYMENT_BYTES = 8 * 1024 * 1024;
const BLOCK_READ_PAGE = 64;

export function indexedDbChainStore(name, { onBlocked } = {}) {
  let dbp = null;
  const open = () => {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(name, 3);
        req.onblocked = () => onBlocked?.();
        req.onupgradeneeded = () => {
          if (!req.result.objectStoreNames.contains('blocks')) {
            req.result.createObjectStore('blocks', { keyPath: 'hex' });
          }
          const payments = req.result.objectStoreNames.contains('payments')
            ? req.transaction.objectStore('payments')
            : req.result.createObjectStore('payments', { keyPath: 'hex' });
          // GitHub PR 34 used a v2 store named pending.
          if (req.result.objectStoreNames.contains('pending')) {
            const old = req.transaction.objectStore('pending').openCursor();
            old.onsuccess = () => {
              const cursor = old.result;
              if (!cursor) { req.result.deleteObjectStore('pending'); return; }
              payments.put({ ...cursor.value, time: 0 });
              cursor.continue();
            };
          }
        };
        req.onsuccess = () => {
          const db = req.result;
          db.onversionchange = () => { db.close(); dbp = null; };
          db.onclose = () => { dbp = null; };
          resolve(db);
        };
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  };
  const tx = async (mode, fn, table = 'blocks') => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(table, mode);
      const out = fn(t);
      t.oncomplete = () => resolve(out?.result ?? out);
      t.onabort = () => reject(t.error || Error('Gravação cancelada'));
    });
  };
  return {
    persistent: true,
    async loadBlocks(onProgress) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('blocks', 'readonly');
        const table = transaction.objectStore('blocks');
        const blocks = [];
        const count = table.count();
        const read = (after = null) => {
          const request = table.getAll(after === null ? null : IDBKeyRange.lowerBound(after, true), BLOCK_READ_PAGE);
          request.onsuccess = () => {
            const rows = request.result;
            blocks.push(...rows);
            if (rows.length === BLOCK_READ_PAGE) read(rows[rows.length - 1].hex);
            onProgress?.(blocks.length, count.result);
          };
        };
        count.onsuccess = () => read();
        transaction.oncomplete = () => resolve(blocks.sort((a, b) => a.height - b.height)
          .map(row => row.bytes instanceof Uint8Array ? row.bytes : new Uint8Array(row.bytes)));
        transaction.onabort = () => reject(transaction.error || Error('Leitura cancelada'));
      });
    },
    async saveBlock(hex, bytes, height) { await tx('readwrite', t => t.objectStore('blocks').put({ hex, bytes, height })); },
    async loadPayments() { return tx('readonly', t => t.objectStore('payments').getAll(), 'payments'); },
    async savePayment(row, { checked = false } = {}) {
      const db = await open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('payments', 'readwrite');
        const table = transaction.objectStore('payments');
        const query = table.getAll();
        let saved, error;
        query.onsuccess = () => {
          const rows = query.result;
          const previous = rows.find(item => item.hex === row.hex);
          if (previous && (!checked || bytesEqual(previous.bytes, row.bytes))) { saved = previous; return; }
          const bytes = rows.reduce((sum, item) => sum + item.bytes.length, 0) - (previous?.bytes.length || 0);
          if ((!previous && rows.length >= MAX_STORED_PAYMENTS) || bytes + row.bytes.length > MAX_STORED_PAYMENT_BYTES) {
            error = Error('O armazenamento de pagamentos está cheio');
            transaction.abort();
            return;
          }
          saved = { ...row, time: previous?.time ?? row.time };
          table.put(saved);
        };
        transaction.oncomplete = () => resolve(saved);
        transaction.onabort = () => reject(error ?? transaction.error ?? Error('Gravação cancelada'));
      });
    },
    async deletePayments(ids) {
      await tx('readwrite', t => { for (const id of ids) t.objectStore('payments').delete(id); }, 'payments');
    },
    async clear() {
      await tx('readwrite', t => { t.objectStore('blocks').clear(); t.objectStore('payments').clear(); }, ['blocks', 'payments']);
    },
  };
}
