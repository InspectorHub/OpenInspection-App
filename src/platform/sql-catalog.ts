/**
 * Named SQL operations — the complete set of statements the app may execute.
 *
 * Generated and enforced by scripts/check-sql-catalog.mjs (`npm run check -- sql-catalog`).
 * Call sites still write the literal SQL (or a bound `?` parameter list); the Db
 * boundary in src/platform/db.ts rejects any statement not in NAMED_SQL, and the
 * gate rejects any new or interpolated statement that is not registered here.
 * To add a statement, edit the caller and run `node scripts/check-sql-catalog.mjs --update`.
 */
const NAMED_SQL = {
  // src/platform/db-sqljs.ts
  'begin_a8402858d4': 'BEGIN',
  // src/platform/db-sqljs.ts
  'commit_79663c1d3b': 'COMMIT',
  // src/platform/schema.ts
  'create_32b0cacce4': 'CREATE INDEX IF NOT EXISTS idx_item_tags_inspection ON item_tags(account_key, inspection_id, state)',
  // src/platform/schema.ts
  'create_4a6db98847': 'CREATE INDEX IF NOT EXISTS idx_media_inspection ON media(inspection_id)',
  // src/platform/schema.ts
  'create_51aa015a57': 'CREATE INDEX IF NOT EXISTS idx_outbox_inspection ON outbox(inspection_id)',
  // src/platform/schema.ts
  'create_9b58497fd7': 'CREATE INDEX IF NOT EXISTS idx_outbox_line ON outbox(tenant_id, user_id, inspection_id, seq)',
  // src/platform/schema.ts
  'create_87e6ed33ee': 'CREATE INDEX IF NOT EXISTS idx_outbox_state_next ON outbox(state, next_at)',
  // src/platform/schema.ts
  'create_8392fd36ba': 'CREATE INDEX IF NOT EXISTS idx_photo_cache_inspection ON photo_cache(account_key, inspection_id)',
  // src/platform/schema.ts
  'create_4594e80f9f': 'CREATE INDEX IF NOT EXISTS idx_photo_cache_used ON photo_cache(last_used_at)',
  // src/platform/schema.ts
  'create_d07e44262b': 'CREATE INDEX IF NOT EXISTS idx_resource_cache_package ON resource_cache(package_id)',
  // src/platform/schema.ts
  'create_d2544abe30': 'CREATE INDEX IF NOT EXISTS idx_ydoc_updates_doc ON ydoc_updates(doc_name, id)',
  // src/platform/schema.ts
  'create_e9c55d710f': 'CREATE TABLE IF NOT EXISTS device_state (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
  // src/platform/schema.ts
  'create_09586acb21': 'CREATE TABLE IF NOT EXISTS item_tags (\n        account_key TEXT NOT NULL,\n        inspection_id TEXT NOT NULL,\n        item_id TEXT NOT NULL,\n        tag_id TEXT NOT NULL,\n        name TEXT NOT NULL,\n        color TEXT,\n        state TEXT NOT NULL,\n        updated_at INTEGER NOT NULL,\n        PRIMARY KEY (account_key, inspection_id, item_id, tag_id)\n      )',
  // src/platform/schema.ts
  'create_f6fcdb2b20': 'CREATE TABLE IF NOT EXISTS lease (\n        name TEXT PRIMARY KEY,\n        holder TEXT NOT NULL,\n        expires_at INTEGER NOT NULL\n      )',
  // src/platform/schema.ts
  'create_64cba38fca': 'CREATE TABLE IF NOT EXISTS media (\n        pending_id TEXT PRIMARY KEY,\n        inspection_id TEXT NOT NULL,\n        kind TEXT NOT NULL,\n        path TEXT NOT NULL,\n        content_type TEXT NOT NULL,\n        meta TEXT NOT NULL,\n        state TEXT NOT NULL,\n        attempts INTEGER NOT NULL DEFAULT 0,\n        uploaded_key TEXT,\n        created_at INTEGER NOT NULL\n      )',
  // src/platform/schema.ts
  'create_2477c1aa08': 'CREATE TABLE IF NOT EXISTS outbox (\n        idempotency_key TEXT PRIMARY KEY,\n        seq INTEGER NOT NULL,\n        op TEXT NOT NULL,\n        payload TEXT NOT NULL,\n        state TEXT NOT NULL,\n        last_error TEXT,\n        created_at INTEGER NOT NULL,\n        inspection_id TEXT,\n        registry_version INTEGER NOT NULL DEFAULT 1,\n        tenant_id TEXT,\n        user_id TEXT,\n        attempts INTEGER NOT NULL DEFAULT 0,\n        next_at INTEGER\n      )',
  // src/platform/schema.ts
  'create_8a7d00a9b4': 'CREATE TABLE IF NOT EXISTS photo_cache (\n        hash TEXT PRIMARY KEY,\n        account_key TEXT NOT NULL,\n        inspection_id TEXT NOT NULL,\n        key TEXT NOT NULL,\n        size TEXT NOT NULL,\n        path TEXT NOT NULL,\n        bytes INTEGER NOT NULL,\n        content_type TEXT NOT NULL,\n        last_used_at INTEGER NOT NULL,\n        fetched_at INTEGER NOT NULL\n      )',
  // src/platform/schema.ts
  'create_d6ac912433': 'CREATE TABLE IF NOT EXISTS resource_cache (\n        account_key TEXT NOT NULL,\n        key TEXT NOT NULL,\n        etag TEXT,\n        body TEXT NOT NULL,\n        fetched_at INTEGER NOT NULL,\n        package_id TEXT,\n        PRIMARY KEY (account_key, key)\n      )',
  // src/platform/schema.ts
  'create_28267fc9e7': 'CREATE TABLE IF NOT EXISTS restore_backups (\n        doc_name TEXT PRIMARY KEY,\n        data BLOB NOT NULL,\n        created_at INTEGER NOT NULL,\n        reason TEXT NOT NULL\n      )',
  // src/platform/schema.ts
  'create_8a62582387': 'CREATE TABLE IF NOT EXISTS work_package (\n        inspection_id TEXT PRIMARY KEY,\n        report_id TEXT,\n        pinned INTEGER NOT NULL DEFAULT 0,\n        scheduled_at INTEGER,\n        completed INTEGER NOT NULL DEFAULT 0,\n        refreshed_at INTEGER NOT NULL,\n        quarantine_source TEXT,\n        server_confirmed INTEGER NOT NULL DEFAULT 1,\n        tenant_id TEXT,\n        user_id TEXT,\n        purging INTEGER NOT NULL DEFAULT 0,\n        package_gen INTEGER NOT NULL DEFAULT 0\n      )',
  // src/platform/schema.ts
  'create_b5d51c785b': 'CREATE TABLE IF NOT EXISTS ydoc_sync (\n        doc_name TEXT PRIMARY KEY,\n        covered_state BLOB,\n        updated_at INTEGER NOT NULL\n      )',
  // src/platform/schema.ts
  'create_0365a5e54c': 'CREATE TABLE IF NOT EXISTS ydoc_updates (\n        doc_name TEXT NOT NULL,\n        id INTEGER PRIMARY KEY AUTOINCREMENT,\n        data BLOB NOT NULL\n      )',
  // src/platform/schema.ts
  'create_be9f75773d': 'CREATE UNIQUE INDEX IF NOT EXISTS idx_outbox_seq ON outbox(seq)',
  // src/offline/lock-state.ts
  'delete_fdf0be3fd4': 'DELETE FROM device_state WHERE key = \'locked_reason\'',
  // src/auth/server-config.ts
  'delete_b2921bd4e2': 'DELETE FROM device_state WHERE key = ?',
  // src/offline/clear-local-data.ts
  'delete_c6cfecb626': 'DELETE FROM device_state WHERE key NOT IN (?, ?, ?) AND substr(key, 1, ?) <> ?',
  // src/offline/clear-local-data.ts
  'delete_314df69f64': 'DELETE FROM item_tags',
  // src/field/item-tags-store.ts
  'delete_598180bb97': 'DELETE FROM item_tags WHERE account_key = ? AND inspection_id = ?',
  // src/field/item-tags-store.ts
  'delete_f353a83a48': 'DELETE FROM item_tags WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = \'add\'',
  // src/field/item-tags-store.ts
  'delete_dfa7f6da4b': 'DELETE FROM item_tags WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = \'remove\'',
  // src/field/item-tags-store.ts
  'delete_e6e70f63cc': 'DELETE FROM item_tags WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = \'synced\'',
  // src/field/item-tags-store.ts
  'delete_ffd8f9643c': 'DELETE FROM item_tags WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = ?',
  // src/offline/clear-local-data.ts
  'delete_bad9d96ce9': 'DELETE FROM lease',
  // src/offline/lease.ts
  'delete_69c62bad8c': 'DELETE FROM lease WHERE name = ? AND holder = ?',
  // src/offline/clear-local-data.ts
  'delete_f5504fd843': 'DELETE FROM media',
  // src/media/store.ts
  'delete_582c027fa5': 'DELETE FROM media WHERE pending_id = ?',
  // src/offline/purge.ts
  'delete_13abdbdb96': 'DELETE FROM media WHERE pending_id = ? AND inspection_id = ?',
  // src/media/store.ts
  'delete_8fac01368f': 'DELETE FROM media WHERE pending_id = ? AND inspection_id = ? AND state IN (\'pending\', \'failed\')',
  // src/dev/checks/seed-demo.ts
  'delete_8a418562e5': 'DELETE FROM media WHERE substr(pending_id, 1, 5) = ?',
  // src/offline/clear-local-data.ts
  'delete_43b0af24b1': 'DELETE FROM outbox',
  // src/offline/outbox.ts
  'delete_44f8165fad': 'DELETE FROM outbox WHERE idempotency_key = ?',
  // src/offline/purge.ts
  'delete_30e22c12e4': 'DELETE FROM outbox WHERE inspection_id = ? AND tenant_id = ? AND user_id = ?',
  // src/dev/checks/seed-demo.ts
  'delete_b96f1e3cb6': 'DELETE FROM outbox WHERE substr(idempotency_key, 1, 5) = ?',
  // src/offline/clear-local-data.ts
  'delete_751f31b5e7': 'DELETE FROM photo_cache',
  // src/offline/purge-photo-cache.ts
  'delete_2377bcb037': 'DELETE FROM photo_cache WHERE account_key = ? AND inspection_id = ?',
  // src/field/photo-cache.ts
  'delete_dc5db2337f': 'DELETE FROM photo_cache WHERE hash = ?',
  // src/offline/clear-local-data.ts
  'delete_75662fdafd': 'DELETE FROM resource_cache',
  // src/offline/purge.ts
  'delete_ec6c02d491': 'DELETE FROM resource_cache WHERE account_key = ? AND package_id = ?',
  // src/offline/resource-cache.ts
  'delete_6076062e9b': 'DELETE FROM resource_cache WHERE account_key = ? AND package_id = ?\n        AND EXISTS (SELECT 1 FROM work_package w WHERE w.inspection_id = resource_cache.package_id AND w.server_confirmed = 1 AND w.pinned = 0\n          AND w.purging = 0 AND w.quarantine_source IS NULL AND w.tenant_id = ? AND w.user_id = ?)\n        AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.inspection_id = resource_cache.package_id)\n        AND NOT EXISTS (SELECT 1 FROM media m WHERE m.inspection_id = resource_cache.package_id)\n        AND NOT EXISTS (SELECT 1 FROM ydoc_updates y WHERE y.doc_name = \'results-\' || resource_cache.package_id)',
  // src/offline/resource-cache.ts
  'delete_9f5b09341c': 'DELETE FROM resource_cache WHERE account_key = ? AND package_id = ? AND key = ?',
  // src/dev/checks/seed-demo.ts
  'delete_fcc27cc315': 'DELETE FROM resource_cache WHERE substr(package_id, 1, 5) = ?',
  // src/offline/clear-local-data.ts
  'delete_f0ca7806dc': 'DELETE FROM restore_backups',
  // src/collab/restore-backup.ts
  'delete_cf393210af': 'DELETE FROM restore_backups WHERE doc_name = ?',
  // src/offline/clear-local-data.ts
  'delete_0c59920400': 'DELETE FROM work_package',
  // src/offline/purge.ts
  'delete_b0627f4561': 'DELETE FROM work_package WHERE inspection_id = ? AND tenant_id = ? AND user_id = ? AND purging IN (1, 2)',
  // src/dev/checks/seed-demo.ts
  'delete_db04cc890e': 'DELETE FROM work_package WHERE substr(inspection_id, 1, 5) = ?',
  // src/offline/clear-local-data.ts
  'delete_6dc6865153': 'DELETE FROM ydoc_sync',
  // src/collab/sync-proof.ts
  'delete_192ad01d65': 'DELETE FROM ydoc_sync WHERE doc_name = ?',
  // src/collab/sync-proof.ts
  'delete_1070a23e66': 'DELETE FROM ydoc_sync WHERE doc_name IN (?, ?)',
  // src/offline/clear-local-data.ts
  'delete_ae67b76aca': 'DELETE FROM ydoc_updates',
  // src/collab/y-sqlite.ts
  'delete_05613fe434': 'DELETE FROM ydoc_updates WHERE doc_name = ?',
  // src/collab/y-sqlite.ts
  'delete_2d8f74bbdc': 'DELETE FROM ydoc_updates WHERE doc_name = ? AND id <= ?',
  // src/offline/lock-state.ts
  'insert_04683d2bfd': 'INSERT INTO device_state (key, value) VALUES (\'max_seen_time\', ?)\n   ON CONFLICT(key) DO UPDATE SET value = CAST(MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)',
  // src/dev/checks/db-tx.ts
  'insert_6a4577b02a': 'INSERT INTO device_state (key, value) VALUES (?, ?)\n   ON CONFLICT(key) DO UPDATE SET value = CAST(MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)',
  // src/offline/outbox.ts
  'insert_3b95a5dd88': 'INSERT INTO device_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  // src/field/item-tags-store.ts
  'insert_9b6a67490f': 'INSERT INTO item_tags (account_key, inspection_id, item_id, tag_id, name, color, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  // src/offline/lease.ts
  'insert_1d9cac434e': 'INSERT INTO lease (name, holder, expires_at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET holder = excluded.holder, expires_at = excluded.expires_at',
  // src/dev/checks/seed-demo.ts
  'insert_77140c32f6': 'INSERT INTO media (pending_id, inspection_id, kind, path, content_type, meta, state, attempts, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  // src/dev/checks/seed-demo.ts
  'insert_199b2bde4f': 'INSERT INTO media (pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  // src/offline/outbox.ts
  'insert_8962ff5db9': 'INSERT INTO outbox (idempotency_key, seq, op, payload, state, last_error, created_at, inspection_id, registry_version, tenant_id, user_id, attempts, next_at)\n         VALUES (?, ?, ?, ?, \'pending\', NULL, ?, ?, ?, ?, ?, 0, NULL)',
  // src/dev/checks/seed-demo.ts
  'insert_e6810be338': 'INSERT INTO outbox (idempotency_key, seq, op, payload, state, last_error, created_at, inspection_id, tenant_id, user_id, next_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  // src/offline/resource-cache.ts
  'insert_f252df9658': 'INSERT INTO resource_cache (account_key, key, etag, body, fetched_at, package_id) VALUES (?, ?, ?, ?, ?, ?)',
  // src/dev/checks/seed-demo.ts
  'insert_bd6e2edf2f': 'INSERT INTO resource_cache (account_key, key, etag, body, fetched_at, package_id) VALUES (?, ?, NULL, ?, ?, ?)',
  // src/dev/checks/seed-demo.ts
  'insert_807fea7151': 'INSERT INTO work_package (inspection_id, refreshed_at, pinned, scheduled_at, server_confirmed, tenant_id, user_id, purging, quarantine_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  // src/offline/outbox.ts
  'insert_0471a2b96d': 'INSERT INTO work_package (inspection_id, refreshed_at, server_confirmed, tenant_id, user_id) VALUES (?, 0, 0, ?, ?)',
  // src/offline/package-targets.ts
  'insert_0b8876e738': 'INSERT INTO work_package (inspection_id, scheduled_at, completed, refreshed_at, server_confirmed, tenant_id, user_id) VALUES (?, ?, ?, 0, 1, ?, ?)\n         ON CONFLICT(inspection_id) DO UPDATE SET scheduled_at = excluded.scheduled_at, completed = excluded.completed\n         WHERE work_package.tenant_id = excluded.tenant_id AND work_package.user_id = excluded.user_id AND work_package.server_confirmed = 1 AND work_package.purging = 0 AND work_package.quarantine_source IS NULL',
  // src/offline/sync-marker.ts
  'insert_5325e9a806': 'INSERT INTO ydoc_sync (doc_name, covered_state, updated_at) VALUES (?, ?, ?) ON CONFLICT(doc_name) DO UPDATE SET covered_state = excluded.covered_state, updated_at = excluded.updated_at',
  // src/collab/y-sqlite.ts
  'insert_7310abbb4f': 'INSERT INTO ydoc_updates (doc_name, data) VALUES (?, ?)',
  // src/media/store.ts
  'insert_dffa286911': 'INSERT OR IGNORE INTO media (pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM work_package WHERE inspection_id = ? AND (purging <> 0 OR quarantine_source IS NOT NULL))',
  // src/auth/server-config.ts
  'insert_528fc938ed': 'INSERT OR REPLACE INTO device_state (key, value) VALUES (?, ?)',
  // src/field/photo-cache.ts
  'insert_52e030a6d7': 'INSERT OR REPLACE INTO photo_cache (hash, account_key, inspection_id, key, size, path, bytes, content_type, last_used_at, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  // src/offline/resource-cache.ts
  'insert_953f36ee69': 'INSERT OR REPLACE INTO resource_cache (account_key, key, etag, body, fetched_at, package_id) VALUES (?, ?, NULL, ?, ?, ?)',
  // src/collab/restore-backup.ts
  'insert_7be0cccdc0': 'INSERT OR REPLACE INTO restore_backups (doc_name, data, created_at, reason) VALUES (?, ?, ?, ?)',
  // src/offline/clear-local-data.ts
  'pragma_54599335fa': 'PRAGMA secure_delete = ON',
  // src/platform/schema.ts
  'pragma_ca9d074bfe': 'PRAGMA table_info(outbox)',
  // src/platform/schema.ts
  'pragma_d9a008c74d': 'PRAGMA table_info(resource_cache)',
  // src/platform/schema.ts
  'pragma_9761d47b6d': 'PRAGMA table_info(work_package)',
  // src/platform/db-capacitor.ts
  'pragma_80b42ff05d': 'PRAGMA user_version',
  // src/platform/schema.ts
  'pragma_4bec57a3df': 'PRAGMA user_version = 1',
  // src/platform/schema.ts
  'pragma_17c0c4dcde': 'PRAGMA user_version = 2',
  // src/platform/schema.ts
  'pragma_fc16e71bb1': 'PRAGMA user_version = 3',
  // src/platform/schema.ts
  'pragma_52c8b1db4f': 'PRAGMA user_version = 4',
  // src/platform/schema.ts
  'pragma_833f9208c6': 'PRAGMA user_version = 5',
  // src/offline/clear-local-data.ts
  'pragma_3f8c195761': 'PRAGMA wal_checkpoint(TRUNCATE)',
  // src/platform/db-sqljs.ts
  'rollback_587fa628a9': 'ROLLBACK',
  // src/offline/waiting.ts
  'select_7ad1951b17': 'SELECT\n       (SELECT COUNT(*) FROM media WHERE state IN (\'pending\', \'uploading\'))\n       + (SELECT COUNT(*) FROM outbox WHERE state = \'pending\')\n       + (SELECT COUNT(*) FROM item_tags WHERE state <> \'synced\') AS waiting,\n       (SELECT COUNT(*) FROM media WHERE state = \'failed\')\n       + (SELECT COUNT(*) FROM outbox WHERE state = \'failed\') AS needsAttention',
  // src/offline/waiting.ts
  'select_206abed87b': 'SELECT\n       (SELECT COUNT(*) FROM media WHERE state IN (\'pending\', \'uploading\', \'failed\'))\n       + (SELECT COUNT(*) FROM outbox WHERE state IN (\'pending\', \'failed\'))\n       + (SELECT COUNT(*) FROM item_tags WHERE state <> \'synced\') AS n',
  // src/dev/checks/seed-demo.ts
  'select_311eeae4fb': 'SELECT (SELECT COUNT(*) FROM work_package WHERE substr(inspection_id, 1, 5) = ?) + (SELECT COUNT(*) FROM outbox WHERE substr(idempotency_key, 1, 5) = ?) AS n',
  // src/media/sweep.ts
  'select_1d0e3e854b': 'SELECT 1 AS present FROM media WHERE pending_id = ?',
  // src/ui/worklist/RemoveDialog.tsx
  'select_1b58b9f6e3': 'SELECT 1 FROM outbox WHERE idempotency_key = ?',
  // src/offline/unsent.ts
  'select_e736d2a052': 'SELECT COUNT(*) AS n FROM item_tags WHERE inspection_id = ? AND state <> \'synced\'',
  // src/offline/purge.ts
  'select_c6fa760891': 'SELECT COUNT(*) AS n FROM media WHERE inspection_id = ?',
  // src/media/uploader-temp.ts
  'select_491f04c30c': 'SELECT COUNT(*) AS n FROM media WHERE state = \'uploading\'',
  // src/offline/purge.ts
  'select_4af72f7b58': 'SELECT COUNT(*) AS n FROM outbox WHERE inspection_id = ?',
  // src/offline/waiting.ts
  'select_e0822cbba9': 'SELECT COUNT(*) AS n FROM outbox WHERE state = \'orphaned\'',
  // src/offline/at-risk.ts
  'select_99db2e1553': 'SELECT COUNT(*) AS n FROM restore_backups',
  // src/offline/unsent.ts
  'select_ae79c153e5': 'SELECT COUNT(*) AS n FROM restore_backups WHERE doc_name = ?',
  // src/offline/at-risk.ts
  'select_8efd648089': 'SELECT COUNT(*) AS n FROM work_package WHERE server_confirmed <> 1',
  // src/collab/y-sqlite.ts
  'select_1206ed203c': 'SELECT COUNT(*) AS n FROM ydoc_updates WHERE doc_name = ?',
  // src/offline/reconcile-decision.ts
  'select_571ac82a99': 'SELECT COUNT(*) AS n, COALESCE(MAX(created_at), 0) AS hi, COALESCE(SUM(LENGTH(data)), 0) AS b FROM restore_backups WHERE doc_name = ?',
  // src/offline/reconcile-decision.ts
  'select_b9291e603a': 'SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS hi, COALESCE(SUM(LENGTH(data)), 0) AS b FROM ydoc_updates WHERE doc_name = ?',
  // src/export/collect.ts
  'select_d55af51c1c': 'SELECT DISTINCT doc_name FROM ydoc_updates',
  // src/offline/resource-cache.ts
  'select_e946145ae7': 'SELECT DISTINCT package_id FROM resource_cache WHERE account_key = ? AND package_id <> ? AND SUBSTR(key, 1, 5) = \'/api/\'',
  // src/dev/checks/seed-demo.ts
  'select_dce2182e52': 'SELECT MAX(seq) AS n FROM outbox',
  // src/offline/replay-queries.ts
  'select_71d52b97de': 'SELECT MIN(next_at) AS at FROM outbox o WHERE tenant_id = ? AND user_id = ? AND state = \'pending\' AND next_at > ? AND next_at <= ? AND seq = (SELECT MIN(i.seq) FROM outbox i WHERE i.tenant_id = o.tenant_id AND i.user_id = o.user_id AND i.inspection_id IS o.inspection_id)',
  // src/offline/resource-cache.ts
  'select_6552a82ca4': 'SELECT SUM(LENGTH(CAST(body AS BLOB))) AS n FROM resource_cache WHERE account_key = ?',
  // src/offline/resource-cache.ts
  'select_e1baa1ca7c': 'SELECT SUM(LENGTH(CAST(body AS BLOB))) AS n FROM resource_cache WHERE account_key = ? AND package_id = ? AND SUBSTR(key, 1, 5) = \'/api/\'',
  // src/collab/sync-proof.ts
  'select_2af2dee9b8': 'SELECT SUM(LENGTH(data)) AS bytes FROM ydoc_updates WHERE doc_name = ?',
  // src/offline/sync-marker.ts
  'select_a60dd081d3': 'SELECT covered_state, updated_at FROM ydoc_sync WHERE doc_name = ?',
  // src/dev/checks/db-blob.ts
  'select_90083454c6': 'SELECT data FROM ydoc_updates WHERE doc_name = ? ORDER BY id',
  // src/export/collect.ts
  'select_1410a96a9a': 'SELECT doc_name FROM restore_backups',
  // src/offline/reconcile-decision.ts
  'select_83be621b62': 'SELECT doc_name, COUNT(*) AS n, COALESCE(MAX(created_at), 0) AS hi, COALESCE(SUM(LENGTH(data)), 0) AS b FROM restore_backups GROUP BY doc_name',
  // src/offline/reconcile-decision.ts
  'select_0bd3d2788f': 'SELECT doc_name, COUNT(*) AS n, COALESCE(MAX(id), 0) AS hi, COALESCE(SUM(LENGTH(data)), 0) AS b FROM ydoc_updates GROUP BY doc_name',
  // src/collab/restore-backup.ts
  'select_3ec4196042': 'SELECT doc_name, data, created_at, reason FROM restore_backups ORDER BY created_at, doc_name',
  // src/collab/restore-backup.ts
  'select_8a473ea8eb': 'SELECT doc_name, data, created_at, reason FROM restore_backups WHERE doc_name = ?',
  // src/offline/reconcile-decision.ts
  'select_236b364bb4': 'SELECT doc_name, updated_at, LENGTH(covered_state) AS l FROM ydoc_sync',
  // src/offline/reconcile-decision.ts
  'select_b500aa93bb': 'SELECT doc_name, updated_at, LENGTH(covered_state) AS l FROM ydoc_sync WHERE doc_name IN (?, ?)',
  // src/offline/resource-cache.ts
  'select_585fd1f0c8': 'SELECT etag, body, fetched_at FROM resource_cache WHERE account_key = ? AND key = ?',
  // src/field/photo-cache.ts
  'select_86f1163d55': 'SELECT hash, inspection_id, key, size, path, bytes FROM photo_cache WHERE account_key = ? AND inspection_id = ? ORDER BY last_used_at DESC LIMIT ?',
  // src/field/photo-cache.ts
  'select_22c0bc2abf': 'SELECT hash, inspection_id, key, size, path, bytes FROM photo_cache WHERE account_key = ? ORDER BY last_used_at ASC',
  // src/field/photo-cache.ts
  'select_3b8614eacd': 'SELECT hash, inspection_id, key, size, path, bytes FROM photo_cache WHERE hash = ? AND account_key = ?',
  // src/offline/lease.ts
  'select_f5f1b9f318': 'SELECT holder, expires_at FROM lease WHERE name = ?',
  // src/collab/sync-proof.ts
  'select_540ae3fe4e': 'SELECT id, data FROM ydoc_updates WHERE doc_name = ? AND id > ? ORDER BY id LIMIT ?',
  // src/offline/retry-failed.ts
  'select_336eca008d': 'SELECT idempotency_key FROM outbox WHERE state = \'failed\'',
  // src/offline/replay-queries.ts
  'select_080acab4bc': 'SELECT idempotency_key FROM outbox o\n         WHERE tenant_id = ? AND user_id = ? AND state = \'pending\' AND (next_at IS NULL OR next_at <= ? OR next_at > ?) AND seq = (SELECT MIN(i.seq) FROM outbox i WHERE i.tenant_id = o.tenant_id AND i.user_id = o.user_id AND i.inspection_id IS o.inspection_id)\n         ORDER BY seq LIMIT ?',
  // src/export/collect.ts
  'select_6d177c4bc0': 'SELECT idempotency_key, op, payload, state, inspection_id, registry_version FROM outbox WHERE tenant_id = ? AND user_id = ? AND state IN (\'pending\', \'orphaned\', \'failed\') ORDER BY seq',
  // src/offline/outbox.ts
  'select_dc145bf17b': 'SELECT idempotency_key, seq, op, payload, state, last_error, created_at, inspection_id, registry_version, tenant_id, user_id, attempts, next_at FROM outbox WHERE idempotency_key = ?',
  // src/offline/user-actions.ts
  'select_72d2cca06f': 'SELECT idempotency_key, seq, op, state, last_error, created_at, inspection_id, tenant_id, user_id FROM outbox ORDER BY seq',
  // src/offline/user-actions.ts
  'select_c48f6d7c83': 'SELECT idempotency_key, seq, op, state, last_error, created_at, inspection_id, tenant_id, user_id, payload FROM outbox WHERE idempotency_key = ?',
  // src/offline/reconcile-decision.ts
  'select_0c999ef106': 'SELECT inspection_id AS id, state, COUNT(*) AS n, COALESCE(MAX(created_at), 0) AS hi, COALESCE(SUM(attempts), 0) AS a, COALESCE(SUM(LENGTH(COALESCE(uploaded_key, \'\'))), 0) AS k FROM media GROUP BY inspection_id, state',
  // src/offline/reconcile-decision.ts
  'select_33d97154a8': 'SELECT inspection_id AS id, state, COUNT(*) AS n, COALESCE(MAX(seq), 0) AS hi, COALESCE(SUM(attempts), 0) AS a FROM outbox GROUP BY inspection_id, state',
  // src/offline/reconcile-decision.ts
  'select_0e603c5285': 'SELECT inspection_id AS id, state, COUNT(*) AS n, COALESCE(MAX(updated_at), 0) AS hi FROM item_tags WHERE state <> \'synced\' GROUP BY inspection_id, state',
  // src/export/collect.ts
  'select_f1e821965d': 'SELECT inspection_id, COUNT(*) AS n FROM item_tags WHERE account_key = ? AND state <> \'synced\' GROUP BY inspection_id',
  // src/ui/worklist/model.ts
  'select_1a2e2d15ae': 'SELECT inspection_id, COUNT(DISTINCT key) AS n FROM photo_cache WHERE account_key = ? GROUP BY inspection_id',
  // src/field/item-tags-store.ts
  'select_ca4827809e': 'SELECT inspection_id, item_id, tag_id, name, color, state, updated_at FROM item_tags WHERE account_key = ? AND inspection_id = ?',
  // src/field/item-tags-store.ts
  'select_702968879b': 'SELECT inspection_id, item_id, tag_id, name, color, state, updated_at FROM item_tags WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ?',
  // src/field/item-tags-store.ts
  'select_f4e30a61d6': 'SELECT inspection_id, item_id, tag_id, name, color, state, updated_at FROM item_tags WHERE account_key = ? AND inspection_id = ? AND state <> \'remove\' ORDER BY item_id, updated_at, tag_id',
  // src/field/item-tags-store.ts
  'select_0e4db8fe86': 'SELECT inspection_id, item_id, tag_id, name, color, state, updated_at FROM item_tags WHERE account_key = ? AND state <> \'synced\' AND inspection_id = ? ORDER BY updated_at, inspection_id, item_id, tag_id',
  // src/field/item-tags-store.ts
  'select_b35c8d3f2b': 'SELECT inspection_id, item_id, tag_id, name, color, state, updated_at FROM item_tags WHERE account_key = ? AND state <> \'synced\' ORDER BY updated_at, inspection_id, item_id, tag_id',
  // src/offline/unsent.ts
  'select_5e10db55a0': 'SELECT inspection_id, op, COUNT(*) AS n FROM outbox GROUP BY inspection_id, op',
  // src/offline/package-targets.ts
  'select_0021f7e6be': 'SELECT inspection_id, package_gen, refreshed_at, pinned, scheduled_at, tenant_id, user_id, server_confirmed, purging, quarantine_source FROM work_package',
  // src/offline/package-targets.ts
  'select_ea332a553d': 'SELECT inspection_id, package_gen, refreshed_at, pinned, scheduled_at, tenant_id, user_id, server_confirmed, purging, quarantine_source FROM work_package WHERE inspection_id = ?',
  // src/export/collect.ts
  'select_f1d42f9191': 'SELECT inspection_id, report_id, quarantine_source, server_confirmed FROM work_package WHERE tenant_id = ? AND user_id = ? AND purging = 0 ORDER BY inspection_id',
  // src/offline/reconcile-decision.ts
  'select_7846e573ea': 'SELECT inspection_id, server_confirmed, purging, quarantine_source, package_gen, tenant_id, user_id FROM work_package',
  // src/ui/worklist/model.ts
  'select_9df4c39d70': 'SELECT inspection_id, state, attempts >= ? AS stuck, COUNT(*) AS n FROM media GROUP BY inspection_id, state, stuck',
  // src/offline/purge.ts
  'select_ad4671d0e1': 'SELECT inspection_id, tenant_id, user_id FROM work_package WHERE purging <> 0 ORDER BY inspection_id',
  // src/offline/reconcile-decision.ts
  'select_47ce7b580a': 'SELECT inspection_id, tenant_id, user_id, server_confirmed, purging, quarantine_source FROM work_package ORDER BY inspection_id',
  // src/app/sign-out.ts
  'select_508a768877': 'SELECT key FROM device_state WHERE substr(key, 1, 10) = \'client_id:\'',
  // src/hub/cache.ts
  'select_6ba54ffb67': 'SELECT key FROM device_state WHERE substr(key, 1, ?) = ?',
  // src/offline/lock-state.ts
  'select_f103565e1d': 'SELECT key, value FROM device_state WHERE key IN (\'last_verified_at\', \'max_seen_time\', \'offline_max_days\', \'locked_reason\')',
  // src/auth/server-history.ts
  'select_12e5c613e6': 'SELECT key, value FROM device_state WHERE key IN (\'server_url\', \'server_history\')',
  // src/auth/server-config.ts
  'select_a5d7e4b682': 'SELECT key, value FROM device_state WHERE key IN (\'user_id\', \'tenant_id\', \'role\')',
  // src/offline/waiting.ts
  'select_9d579878ae': 'SELECT kind, COUNT(*) AS n FROM media WHERE inspection_id = ? AND state IN (\'pending\', \'uploading\', \'failed\') AND kind IN (\'photo\', \'video\') GROUP BY kind',
  // src/platform/db-sqljs.ts
  'select_57dbd6b1c3': 'SELECT last_insert_rowid() AS id',
  // src/offline/package-targets.ts
  'select_79a736e8a6': 'SELECT package_id FROM resource_cache WHERE account_key = ? AND key = ? || package_id',
  // src/ui/worklist/model.ts
  'select_e7a9c83a2e': 'SELECT package_id, body FROM resource_cache WHERE account_key = ? AND key = \'/api/inspections/\' || package_id',
  // src/ui/worklist/model.ts
  'select_f90706e971': 'SELECT package_id, body FROM resource_cache WHERE account_key = ? AND key GLOB \'/api/inspections/*/results\'',
  // src/ui/worklist/model.ts
  'select_6c3114e646': 'SELECT package_id, fetched_at FROM resource_cache WHERE account_key = ? AND key = \'/api/inspections/\' || package_id',
  // src/offline/package-targets.ts
  'select_dc51117c61': 'SELECT package_id, fetched_at FROM resource_cache WHERE account_key = ? AND key = ? || package_id AND body = \'not_visible\'',
  // src/offline/clear-local-data.ts
  'select_6491c544a5': 'SELECT path FROM media',
  // src/offline/purge-photo-cache.ts
  'select_2440958465': 'SELECT path FROM photo_cache',
  // src/offline/purge-photo-cache.ts
  'select_c1d90a0b3e': 'SELECT path FROM photo_cache WHERE account_key = ? AND inspection_id = ?',
  // src/offline/retry-failed.ts
  'select_43a9f705ce': 'SELECT pending_id FROM media WHERE state = \'failed\'',
  // src/media/store.ts
  'select_a099cbd207': 'SELECT pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at FROM media WHERE pending_id = ?',
  // src/export/collect.ts
  'select_4aceb92945': 'SELECT pending_id, inspection_id, kind, path, content_type, state FROM media ORDER BY created_at, pending_id',
  // src/offline/user-actions.ts
  'select_ad80aa35ac': 'SELECT pending_id, inspection_id, path, kind, meta, state, attempts FROM media WHERE pending_id = ?',
  // src/offline/purge.ts
  'select_35968b7721': 'SELECT pending_id, path FROM media WHERE inspection_id = ? ORDER BY created_at, pending_id',
  // src/offline/pins.ts
  'select_020fb94a9b': 'SELECT pinned, server_confirmed, purging, quarantine_source FROM work_package WHERE inspection_id = ? AND tenant_id = ? AND user_id = ?',
  // src/offline/blocked.ts
  'select_b01a9cff6b': 'SELECT purging, quarantine_source FROM work_package WHERE inspection_id = ?',
  // src/offline/resource-cache.ts
  'select_23cebe04c8': 'SELECT r.package_id AS package_id, MIN(r.fetched_at) AS oldest, w.tenant_id AS tenant_id, w.user_id AS user_id\n     FROM resource_cache r JOIN work_package w ON w.inspection_id = r.package_id\n     WHERE r.account_key = ? AND r.package_id <> ? AND SUBSTR(r.key, 1, 5) = \'/api/\' GROUP BY r.package_id ORDER BY oldest ASC, r.package_id ASC',
  // src/offline/reconcile-decision.ts
  'select_5019459865': 'SELECT server_confirmed, purging, quarantine_source, package_gen, tenant_id, user_id FROM work_package WHERE inspection_id = ?',
  // src/offline/unsent.ts
  'select_0d9ebe31cd': 'SELECT server_confirmed, tenant_id, user_id FROM work_package WHERE inspection_id = ?',
  // src/offline/unsent.ts
  'select_b28e261439': 'SELECT state, COUNT(*) AS n FROM media WHERE inspection_id = ? GROUP BY state',
  // src/offline/unsent.ts
  'select_4afdaca6e1': 'SELECT state, COUNT(*) AS n FROM outbox WHERE inspection_id = ? GROUP BY state',
  // src/offline/reconcile-decision.ts
  'select_3835fe1239': 'SELECT state, COUNT(*) AS n, COALESCE(MAX(created_at), 0) AS hi, COALESCE(SUM(attempts), 0) AS a, COALESCE(SUM(LENGTH(COALESCE(uploaded_key, \'\'))), 0) AS k FROM media WHERE inspection_id = ? GROUP BY state',
  // src/offline/reconcile-decision.ts
  'select_aebc4c1eb0': 'SELECT state, COUNT(*) AS n, COALESCE(MAX(seq), 0) AS hi, COALESCE(SUM(attempts), 0) AS a FROM outbox WHERE inspection_id = ? GROUP BY state',
  // src/offline/reconcile-decision.ts
  'select_e119296437': 'SELECT state, COUNT(*) AS n, COALESCE(MAX(updated_at), 0) AS hi FROM item_tags WHERE inspection_id = ? AND state <> \'synced\' GROUP BY state',
  // src/field/photo-cache.ts
  'select_d95e809c8f': 'SELECT sum(bytes) AS bytes, count(*) AS n FROM photo_cache WHERE account_key = ?',
  // src/field/editor-data.ts
  'select_25ad766b4a': 'SELECT tenant_id, user_id FROM work_package WHERE inspection_id = ?',
  // src/offline/resource-cache.ts
  'select_7761a7ad92': 'SELECT tenant_id, user_id, purging FROM work_package WHERE inspection_id = ?',
  // src/offline/resource-cache.ts
  'select_4e15e9a852': 'SELECT tenant_id, user_id, purging, package_gen, quarantine_source, server_confirmed FROM work_package WHERE inspection_id = ?',
  // src/offline/user-actions.ts
  'select_471df997b2': 'SELECT tenant_id, user_id, purging, quarantine_source FROM work_package WHERE inspection_id = ?',
  // src/offline/user-actions.ts
  'select_34a9843e25': 'SELECT tenant_id, user_id, purging, quarantine_source, server_confirmed FROM work_package WHERE inspection_id = ?',
  // src/offline/purge.ts
  'select_a421ccf86e': 'SELECT tenant_id, user_id, server_confirmed, purging, quarantine_source FROM work_package WHERE inspection_id = ?',
  // src/export/collect.ts
  'select_fd5f7a2062': 'SELECT value FROM device_state WHERE key = \'device_id\'',
  // src/offline/stored-origin.ts
  'select_442e3a858d': 'SELECT value FROM device_state WHERE key = \'identity_origin\'',
  // src/app/boot.ts
  'select_84cf232959': 'SELECT value FROM device_state WHERE key = \'server_url\'',
  // src/offline/package-targets.ts
  'select_94a0519d01': 'SELECT value FROM device_state WHERE key = \'sync_days\'',
  // src/offline/lock-state.ts
  'select_20cdca3aec': 'SELECT value FROM device_state WHERE key = \'tenant_name\'',
  // src/app/offline-stack.ts
  'select_43a44055d0': 'SELECT value FROM device_state WHERE key = ?',
  // src/offline/package-targets.ts
  'select_3d2da4cb77': 'SELECT w.inspection_id AS inspection_id, w.refreshed_at AS refreshed_at, w.pinned AS pinned,\n       (SELECT COUNT(*) FROM resource_cache r WHERE r.account_key = ? AND r.package_id = w.inspection_id AND r.key <> ? || w.inspection_id) AS n,\n       (SELECT r.body FROM resource_cache r WHERE r.account_key = ? AND r.package_id = w.inspection_id AND r.key = ? || w.inspection_id) AS err\n     FROM work_package w WHERE w.tenant_id = ? AND w.user_id = ? ORDER BY w.inspection_id',
  // src/field/item-tags-store.ts
  'update_c8c2dd4f81': 'UPDATE item_tags SET state = \'remove\', updated_at = ? WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = \'synced\'',
  // src/field/item-tags-store.ts
  'update_388e5cb770': 'UPDATE item_tags SET state = \'synced\' WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = \'add\'',
  // src/field/item-tags-store.ts
  'update_cd817132f1': 'UPDATE item_tags SET state = \'synced\', name = ?, color = ? WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state <> \'remove\'',
  // src/field/item-tags-store.ts
  'update_115aa53ab3': 'UPDATE item_tags SET state = \'synced\', updated_at = ? WHERE account_key = ? AND inspection_id = ? AND item_id = ? AND tag_id = ? AND state = \'remove\'',
  // src/offline/lease.ts
  'update_3ae8b2bca3': 'UPDATE lease SET expires_at = ? WHERE name = ? AND holder = ?',
  // src/media/store.ts
  'update_e4e75d4a88': 'UPDATE media SET state = ? WHERE pending_id = ?',
  // src/media/store.ts
  'update_b3632cb5d4': 'UPDATE media SET state = ? WHERE pending_id = ? AND state = ?',
  // src/media/store.ts
  'update_d1b6e6f0d9': 'UPDATE media SET state = ?, attempts = ? WHERE pending_id = ?',
  // src/media/store.ts
  'update_c351492048': 'UPDATE media SET state = ?, attempts = ? WHERE pending_id = ? AND state = ?',
  // src/media/store.ts
  'update_0c43da4fd7': 'UPDATE media SET state = ?, attempts = ?, uploaded_key = ? WHERE pending_id = ?',
  // src/media/store.ts
  'update_d1f21dedd4': 'UPDATE media SET state = ?, attempts = ?, uploaded_key = ? WHERE pending_id = ? AND state = ?',
  // src/media/store.ts
  'update_002a26b069': 'UPDATE media SET state = ?, uploaded_key = ? WHERE pending_id = ?',
  // src/media/store.ts
  'update_b4cfc4432c': 'UPDATE media SET state = ?, uploaded_key = ? WHERE pending_id = ? AND state = ?',
  // src/offline/outbox.ts
  'update_766f71e6aa': 'UPDATE outbox SET last_error = ?, attempts = attempts + 1, next_at = ? WHERE idempotency_key = ? AND state = \'pending\'',
  // src/offline/outbox.ts
  'update_db603edd65': 'UPDATE outbox SET state = \'failed\', last_error = ?, attempts = 0, next_at = NULL WHERE idempotency_key = ? AND state = \'pending\'',
  // src/offline/outbox.ts
  'update_2b73e42252': 'UPDATE outbox SET state = \'orphaned\', last_error = \'target_gone\', next_at = NULL WHERE inspection_id = ? AND state = \'pending\'',
  // src/offline/outbox.ts
  'update_f628b77821': 'UPDATE outbox SET state = \'orphaned\', last_error = \'target_gone\', next_at = NULL WHERE inspection_id = ? AND state = \'pending\' AND tenant_id = ? AND user_id = ?',
  // src/offline/outbox.ts
  'update_344c978db9': 'UPDATE outbox SET state = \'pending\', last_error = NULL, attempts = 0, next_at = NULL WHERE idempotency_key = ? AND state IN (\'failed\', \'pending\')',
  // src/offline/outbox.ts
  'update_6efdfabc7d': 'UPDATE outbox SET state = \'pending\', last_error = NULL, attempts = 0, next_at = NULL WHERE inspection_id = ? AND state = \'orphaned\' AND last_error = \'target_gone\'',
  // src/offline/outbox.ts
  'update_54212be96d': 'UPDATE outbox SET state = \'pending\', last_error = NULL, attempts = 0, next_at = NULL WHERE inspection_id = ? AND state = \'orphaned\' AND last_error = \'target_gone\' AND tenant_id = ? AND user_id = ?',
  // src/field/photo-cache.ts
  'update_82aee4bf47': 'UPDATE photo_cache SET last_used_at = ? WHERE account_key = ? AND inspection_id = ?',
  // src/field/photo-cache.ts
  'update_a5d6306f2c': 'UPDATE photo_cache SET last_used_at = ? WHERE hash = ?',
  // src/offline/resource-cache.ts
  'update_513c296771': 'UPDATE work_package SET package_gen = package_gen + 1, refreshed_at = ? WHERE inspection_id = ? AND package_gen = ? AND purging = 0 AND quarantine_source IS NULL AND server_confirmed = 1',
  // src/offline/pins.ts
  'update_75e3f19c8e': 'UPDATE work_package SET pinned = 0 WHERE inspection_id = ? AND tenant_id = ? AND user_id = ? AND purging = 0',
  // src/offline/pins.ts
  'update_fa4837d31f': 'UPDATE work_package SET pinned = 1 WHERE inspection_id = ? AND tenant_id = ? AND user_id = ? AND server_confirmed = 1 AND purging = 0 AND quarantine_source IS NULL',
  // src/offline/purge.ts
  'update_4871c3bbbe': 'UPDATE work_package SET purging = ? WHERE inspection_id = ? AND tenant_id = ? AND user_id = ? AND purging IN (0, 1)',
  // src/offline/quarantine.ts
  'update_c6a7b9626d': 'UPDATE work_package SET quarantine_source = \'reconcile_missing\' WHERE inspection_id = ? AND tenant_id = ? AND user_id = ? AND purging = 0 AND quarantine_source IS NULL',
  // src/offline/quarantine.ts
  'update_7b5e15babd': 'UPDATE work_package SET quarantine_source = NULL WHERE inspection_id = ? AND tenant_id = ? AND user_id = ? AND purging = 0 AND quarantine_source IS NOT NULL',
  // src/offline/resource-cache.ts
  'update_0b54b5c473': 'UPDATE work_package SET refreshed_at = 0 WHERE inspection_id = ?',
  // src/offline/resource-cache.ts
  'update_70fe51d27c': 'UPDATE work_package SET report_id = ? WHERE inspection_id = ? AND tenant_id = ? AND user_id = ?',
  // src/offline/outbox.ts
  'update_00e017d2fe': 'UPDATE work_package SET server_confirmed = 1 WHERE inspection_id = ? AND tenant_id = ? AND user_id = ?',
  // src/offline/clear-local-data.ts
  'vacuum_0a4540e8c3': 'VACUUM',
  // src/desktop/files-ipc.ts
  'commit_9505cacb7c': 'commit',
} as const;

/** The one allowlist every guarded Db handle checks. */
const KNOWN_SQL: ReadonlySet<string> = new Set(Object.values(NAMED_SQL));

/** Reviewed shapes for pre-existing bound-placeholder query builders; see scripts/check-sql-catalog.mjs. */
const DYNAMIC_SQL_PATTERNS: readonly RegExp[] = [
  /^SELECT package_id, body FROM resource_cache WHERE account_key = \? AND key = '\/api\/inspections\/' \|\| package_id AND package_id IN \(\?(?:, \?)*\)$/,
  /^SELECT DISTINCT inspection_id FROM outbox WHERE op IN \(\?(?:, \?)*\)$/,
  /^SELECT COUNT\(\*\) AS n FROM outbox WHERE inspection_id = \? AND op IN \(\?(?:, \?)*\)$/,
  /^SELECT idempotency_key, seq, op, payload, state, last_error, created_at, inspection_id, registry_version, tenant_id, user_id, attempts, next_at FROM outbox(?: WHERE (?:tenant_id = \? AND user_id = \?|inspection_id = \?|state IN \(\?(?:, \?)*\))(?: AND (?:tenant_id = \? AND user_id = \?|inspection_id = \?|state IN \(\?(?:, \?)*\)))*)? ORDER BY seq$/,
  /^SELECT state, SUM\(CASE WHEN last_error = 'target_not_visible' THEN 1 ELSE 0 END\) AS check_n, COUNT\(\*\) AS n FROM outbox(?: WHERE (?:tenant_id = \? AND user_id = \?|inspection_id = \?|state IN \(\?(?:, \?)*\))(?: AND (?:tenant_id = \? AND user_id = \?|inspection_id = \?|state IN \(\?(?:, \?)*\)))*)? GROUP BY state$/,
  /^SELECT inspection_id, state, COUNT\(\*\) AS n FROM outbox(?: WHERE (?:tenant_id = \? AND user_id = \?|inspection_id = \?|state IN \(\?(?:, \?)*\))(?: AND (?:tenant_id = \? AND user_id = \?|inspection_id = \?|state IN \(\?(?:, \?)*\)))*)? GROUP BY inspection_id, state$/,
  /^SELECT pending_id, inspection_id, kind, path, content_type, meta, state, attempts, uploaded_key, created_at FROM media(?: WHERE (?:inspection_id = \?|state IN \(\?(?:, \?)*\)|kind IN \(\?(?:, \?)*\)|NOT \(state = 'failed' AND attempts >= \?\)|\(created_at > \? OR \(created_at = \? AND pending_id > \?\)\))(?: AND (?:inspection_id = \?|state IN \(\?(?:, \?)*\)|kind IN \(\?(?:, \?)*\)|NOT \(state = 'failed' AND attempts >= \?\)|\(created_at > \? OR \(created_at = \? AND pending_id > \?\)\)))*)? ORDER BY created_at, pending_id LIMIT \?$/,
];

export function isKnownSql(sql: string): boolean {
  return KNOWN_SQL.has(sql) || DYNAMIC_SQL_PATTERNS.some((pattern) => pattern.test(sql));
}

/** Fixed PRAGMA statement for a registered schema version; throws on any other version. */
export function userVersionStatement(version: number): string {
  const sql = USER_VERSION_SQL[version];
  if (sql === undefined) throw new Error(`Unregistered schema version ${String(version)}`);
  return sql;
}

const USER_VERSION_SQL: Record<number, string> = {
  1: NAMED_SQL['pragma_4bec57a3df'],
  2: NAMED_SQL['pragma_17c0c4dcde'],
  3: NAMED_SQL['pragma_fc16e71bb1'],
  4: NAMED_SQL['pragma_52c8b1db4f'],
  5: NAMED_SQL['pragma_833f9208c6'],
};
