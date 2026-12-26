import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);

function loadDatabaseSync() {
  try {
    const sqlite = require("node:sqlite");
    if (typeof sqlite?.DatabaseSync !== "function") {
      throw new Error("DatabaseSync unavailable");
    }
    return sqlite.DatabaseSync;
  } catch (err) {
    throw new Error(
      "SQLite 저장소는 Node.js 22.13+ (또는 --experimental-sqlite) 환경의 내장 node:sqlite가 필요합니다: " +
        (err instanceof Error ? err.message : String(err)),
    );
  }
}

export function createSqliteRoomStore(options = {}) {
  const path = options.path ?? "./data/rooms.sqlite";
  const maxRooms = options.maxRooms ?? 500;
  const maxTotalRecords = options.maxTotalRecords ?? 500000;
  const ttlMs = options.ttlMs ?? 86400000;

  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }

  const DatabaseSync = loadDatabaseSync();
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS rooms (
      id TEXT PRIMARY KEY,
      protocol TEXT NOT NULL DEFAULT 'v1',
      bucket_mode TEXT,
      expires INTEGER NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      data_version INTEGER NOT NULL DEFAULT 1,
      host_key TEXT NOT NULL,
      host_privacy TEXT,
      host_record_count INTEGER NOT NULL DEFAULT 0,
      guest_key TEXT,
      guest_privacy TEXT,
      guest_record_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_rooms_expires ON rooms(expires);

    CREATE TABLE IF NOT EXISTS room_records (
      room_id TEXT NOT NULL,
      role TEXT NOT NULL,
      data TEXT NOT NULL,
      PRIMARY KEY (room_id, role),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS room_photos (
      room_id TEXT NOT NULL,
      role TEXT NOT NULL,
      photo_id TEXT NOT NULL,
      image TEXT NOT NULL,
      PRIMARY KEY (room_id, role, photo_id),
      FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE
    );
  `);

  const stmtRoom = db.prepare("SELECT * FROM rooms WHERE id = ?");
  const stmtRecords = db.prepare(
    "SELECT role, data FROM room_records WHERE room_id = ?",
  );
  const stmtPhotos = db.prepare(
    "SELECT role, photo_id, image FROM room_photos WHERE room_id = ?",
  );
  const stmtHasRoom = db.prepare("SELECT 1 FROM rooms WHERE id = ?");
  const stmtCountRooms = db.prepare("SELECT COUNT(*) AS count FROM rooms");
  const stmtTotalRecords = db.prepare(
    "SELECT COALESCE(SUM(host_record_count + guest_record_count), 0) AS total FROM rooms",
  );
  const stmtInsertRoom = db.prepare(`
    INSERT INTO rooms (
      id, protocol, bucket_mode, expires, version, data_version,
      host_key, host_privacy, host_record_count,
      guest_key, guest_privacy, guest_record_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const stmtDeleteRoom = db.prepare("DELETE FROM rooms WHERE id = ?");
  const stmtSweep = db.prepare("DELETE FROM rooms WHERE expires <= ?");
  const stmtUpsertRecord = db.prepare(
    "INSERT OR REPLACE INTO room_records (room_id, role, data) VALUES (?, ?, ?)",
  );
  const stmtDeletePhotos = db.prepare("DELETE FROM room_photos WHERE room_id = ?");
  const stmtUpsertPhoto = db.prepare(
    "INSERT OR REPLACE INTO room_photos (room_id, role, photo_id, image) VALUES (?, ?, ?, ?)",
  );
  const stmtDeletePhoto = db.prepare(
    "DELETE FROM room_photos WHERE room_id = ? AND role = ? AND photo_id = ?",
  );
  const stmtCountRolePhotos = db.prepare(
    "SELECT COUNT(*) AS count FROM room_photos WHERE room_id = ? AND role = ?",
  );
  const stmtHasPhoto = db.prepare(
    "SELECT 1 FROM room_photos WHERE room_id = ? AND role = ? AND photo_id = ?",
  );
  const stmtUpdateGuest = db.prepare(`
    UPDATE rooms
    SET guest_key = ?, guest_privacy = ?, guest_record_count = ?,
        version = version + 1, data_version = data_version + 1
    WHERE id = ? AND guest_key IS NULL
  `);
  const stmtBumpVersion = db.prepare(
    "UPDATE rooms SET version = version + 1 WHERE id = ?",
  );

  function withImmediateTx(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // Ignore rollback failure after closed/aborted tx.
      }
      throw err;
    }
  }

  const size = () => Number(stmtCountRooms.get()?.count ?? 0);
  const totalRecords = () => Number(stmtTotalRecords.get()?.total ?? 0);

  function parsePrivacy(raw) {
    return raw ? JSON.parse(raw) : undefined;
  }

  function hydrate(id) {
    const row = stmtRoom.get(id);
    if (!row) return undefined;
    const recordRows = stmtRecords.all(id);
    const recordMap = new Map(recordRows.map((r) => [r.role, JSON.parse(r.data)]));
    const hostPhotos = new Map();
    const guestPhotos = new Map();
    for (const p of stmtPhotos.all(id)) {
      if (p.role === "host") hostPhotos.set(p.photo_id, p.image);
      else guestPhotos.set(p.photo_id, p.image);
    }

    const host = {
      key: row.host_key,
      list: recordMap.get("host") || [],
      photos: hostPhotos,
    };
    const hostPrivacy = parsePrivacy(row.host_privacy);
    if (hostPrivacy) host.privacy = hostPrivacy;

    const people = [host];
    if (row.guest_key) {
      const guest = {
        key: row.guest_key,
        list: recordMap.get("guest") || [],
        photos: guestPhotos,
      };
      const guestPrivacy = parsePrivacy(row.guest_privacy);
      if (guestPrivacy) guest.privacy = guestPrivacy;
      people.push(guest);
    }

    return {
      id: row.id,
      protocol: row.protocol || "v1",
      ...(row.bucket_mode ? { bucketMode: row.bucket_mode } : {}),
      expires: row.expires,
      version: row.version,
      dataVersion: row.data_version,
      people,
    };
  }

  function writeRoom(id, room) {
    const host = room.people[0];
    const guest = room.people[1];
    stmtDeleteRoom.run(id);
    stmtInsertRoom.run(
      id,
      room.protocol || "v1",
      room.bucketMode ?? null,
      room.expires,
      room.version ?? 1,
      room.dataVersion ?? 1,
      host.key,
      host.privacy ? JSON.stringify(host.privacy) : null,
      host.list.length,
      guest?.key ?? null,
      guest?.privacy ? JSON.stringify(guest.privacy) : null,
      guest?.list.length ?? 0,
    );
    stmtUpsertRecord.run(id, "host", JSON.stringify(host.list));
    if (guest) {
      stmtUpsertRecord.run(id, "guest", JSON.stringify(guest.list));
    }
    stmtDeletePhotos.run(id);
    for (const [photoId, image] of host.photos) {
      stmtUpsertPhoto.run(id, "host", photoId, image);
    }
    if (guest) {
      for (const [photoId, image] of guest.photos) {
        stmtUpsertPhoto.run(id, "guest", photoId, image);
      }
    }
  }

  return {
    get: hydrate,
    set(id, room) {
      withImmediateTx(() => writeRoom(id, room));
      return this;
    },
    createRoom(id, room) {
      return withImmediateTx(() => {
        const hostCount = room.people[0].list.length;
        if (size() >= maxRooms || totalRecords() + hostCount > maxTotalRecords) {
          return "capacity";
        }
        writeRoom(id, room);
        return "ok";
      });
    },
    tryJoin(id, guestPerson, limitTotal = maxTotalRecords, now = Date.now()) {
      return withImmediateTx(() => {
        const row = stmtRoom.get(id);
        if (!row || row.expires <= now) {
          if (row) stmtDeleteRoom.run(id);
          return "not_found";
        }
        if (row.guest_key) return "conflict";
        if (totalRecords() + guestPerson.list.length > limitTotal) {
          return "capacity";
        }
        const update = stmtUpdateGuest.run(
          guestPerson.key,
          guestPerson.privacy ? JSON.stringify(guestPerson.privacy) : null,
          guestPerson.list.length,
          id,
        );
        if (!update.changes) return "conflict";
        stmtUpsertRecord.run(id, "guest", JSON.stringify(guestPerson.list));
        return "ok";
      });
    },
    setPhoto(id, role, photoId, image, maxPhotos = 12) {
      return withImmediateTx(() => {
        const row = stmtRoom.get(id);
        if (!row) return "not_found";
        if (role === "guest" && !row.guest_key) return "not_found";
        if (image === null) {
          stmtDeletePhoto.run(id, role, photoId);
        } else {
          const exists = !!stmtHasPhoto.get(id, role, photoId);
          const count = Number(stmtCountRolePhotos.get(id, role)?.count ?? 0);
          if (!exists && count >= maxPhotos) return "limit";
          stmtUpsertPhoto.run(id, role, photoId, image);
        }
        stmtBumpVersion.run(id);
        return "ok";
      });
    },
    delete(id) {
      return Number(stmtDeleteRoom.run(id).changes ?? 0) > 0;
    },
    has(id) {
      return !!stmtHasRoom.get(id);
    },
    size,
    totalRecords,
    sweep(now = Date.now()) {
      return Number(stmtSweep.run(now).changes ?? 0);
    },
    close() {
      db.close();
    },
    stats() {
      return {
        engine: "sqlite",
        path,
        rooms: size(),
        totalRecords: totalRecords(),
        maxRooms,
        maxTotalRecords,
        ttlMs,
      };
    },
  };
}
