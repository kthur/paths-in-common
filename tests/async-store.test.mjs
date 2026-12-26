import test from "node:test";
import assert from "node:assert/strict";
import {
  POSTGRES_SCHEMA_SQL,
  REDIS_JOIN_LUA,
  REDIS_SET_PHOTO_LUA,
  createMemoryPhotoStore,
  createPostgresRoomStore,
  createRedisRoomStore,
  wrapSyncRoomStore,
} from "../server/async-store.mjs";
import { createMemoryRoomStore } from "../server/store.mjs";
import { makeServer } from "../server/index.mjs";
import {
  generateRoomSalt,
  prepareBlindedBucketedRecords,
} from "../src/privacy.mjs";
import appConfig from "../app.config.js";

function createMockRedis() {
  const kv = new Map();
  const sets = new Map();
  const getSet = (k) => {
    if (!sets.has(k)) sets.set(k, new Set());
    return sets.get(k);
  };
  return {
    async get(k) {
      return kv.has(k) ? kv.get(k) : null;
    },
    async set(k, v) {
      kv.set(k, String(v));
      return "OK";
    },
    async del(k) {
      return kv.delete(k) ? 1 : 0;
    },
    async sAdd(k, m) {
      getSet(k).add(m);
      return 1;
    },
    async sRem(k, m) {
      return getSet(k).delete(m) ? 1 : 0;
    },
    async sCard(k) {
      return getSet(k).size;
    },
    async sMembers(k) {
      return [...getSet(k)];
    },
    async eval(script, { keys, arguments: args }) {
      if (script === REDIS_JOIN_LUA) {
        const [roomKey, setKey, totalKey] = keys;
        const [nowRaw, id, guestCountRaw, maxTotalRaw, guestRaw] = args;
        const raw = kv.get(roomKey);
        if (!raw) return "not_found";
        const room = JSON.parse(raw);
        const now = Number(nowRaw);
        if (room.expires <= now) {
          kv.delete(roomKey);
          getSet(setKey).delete(id);
          return "not_found";
        }
        if (room.people.length !== 1) return "conflict";
        const total = Number(kv.get(totalKey) || 0);
        const guestCount = Number(guestCountRaw);
        if (total + guestCount > Number(maxTotalRaw)) return "capacity";
        room.people.push(JSON.parse(guestRaw));
        room.version = (room.version || 1) + 1;
        room.dataVersion = (room.dataVersion || 1) + 1;
        kv.set(roomKey, JSON.stringify(room));
        kv.set(totalKey, String(total + guestCount));
        return "ok";
      }
      if (script === REDIS_SET_PHOTO_LUA) {
        const [roomKey] = keys;
        const [role, maxPhotosRaw, , countRaw, op, existsFlag] = args;
        const raw = kv.get(roomKey);
        if (!raw) return "not_found";
        const room = JSON.parse(raw);
        const person = room.people[role === "host" ? 0 : 1];
        if (!person) return "not_found";
        if (op === "put" && existsFlag === "0" && Number(countRaw) >= Number(maxPhotosRaw)) {
          return "limit";
        }
        room.version = (room.version || 1) + 1;
        kv.set(roomKey, JSON.stringify(room));
        return "ok";
      }
      throw new Error("Unexpected Lua script");
    },
    expireRaw(k) {
      kv.delete(k);
    },
  };
}

function createMockPgPool() {
  const rooms = new Map();
  const records = new Map();
  const photos = new Map();
  let schemaApplied = false;

  const recKey = (roomId, role) => `${roomId}:${role}`;
  const photoKey = (roomId, role, photoId) => `${roomId}:${role}:${photoId}`;

  async function query(sql, params = []) {
    const q = sql.replace(/\s+/g, " ").trim();
    if (q === "BEGIN" || q === "COMMIT" || q === "ROLLBACK") {
      return { rows: [], rowCount: 0 };
    }
    if (q === POSTGRES_SCHEMA_SQL.replace(/\s+/g, " ").trim()) {
      schemaApplied = true;
      return { rows: [], rowCount: 0 };
    }
    if (q.startsWith("SELECT * FROM rooms WHERE id = $1")) {
      const row = rooms.get(params[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith("SELECT 1 FROM rooms WHERE id = $1")) {
      const exists = rooms.has(params[0]);
      return { rows: exists ? [{ "?column?": 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (q.startsWith("SELECT expires, guest_key FROM rooms WHERE id = $1")) {
      const row = rooms.get(params[0]);
      return {
        rows: row ? [{ expires: row.expires, guest_key: row.guest_key }] : [],
        rowCount: row ? 1 : 0,
      };
    }
    if (q.startsWith("SELECT guest_key FROM rooms WHERE id = $1")) {
      const row = rooms.get(params[0]);
      return { rows: row ? [{ guest_key: row.guest_key }] : [], rowCount: row ? 1 : 0 };
    }
    if (q.startsWith("SELECT COUNT(*)::int AS rooms")) {
      let total = 0;
      for (const r of rooms.values()) {
        total += r.host_record_count + r.guest_record_count;
      }
      return { rows: [{ rooms: rooms.size, total }], rowCount: 1 };
    }
    if (q.startsWith("SELECT COUNT(*)::int AS count FROM rooms")) {
      return { rows: [{ count: rooms.size }], rowCount: 1 };
    }
    if (q.startsWith("SELECT COALESCE(SUM(")) {
      let total = 0;
      for (const r of rooms.values()) {
        total += r.host_record_count + r.guest_record_count;
      }
      return { rows: [{ total }], rowCount: 1 };
    }
    if (q.startsWith("INSERT INTO rooms")) {
      const [
        id, protocol, bucket_mode, expires, version, data_version,
        host_key, host_privacy, host_record_count,
        guest_key, guest_privacy, guest_record_count,
      ] = params;
      rooms.set(id, {
        id, protocol, bucket_mode, expires, version, data_version,
        host_key, host_privacy, host_record_count,
        guest_key, guest_privacy, guest_record_count,
      });
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("UPDATE rooms SET guest_key = $1")) {
      const [guest_key, guest_privacy, guest_record_count, id, now] = params;
      const row = rooms.get(id);
      if (!row || row.guest_key || row.expires <= now) {
        return { rows: [], rowCount: 0 };
      }
      row.guest_key = guest_key;
      row.guest_privacy = guest_privacy;
      row.guest_record_count = guest_record_count;
      row.version += 1;
      row.data_version += 1;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("UPDATE rooms SET version = version + 1")) {
      const row = rooms.get(params[0]);
      if (!row) return { rows: [], rowCount: 0 };
      row.version += 1;
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("DELETE FROM rooms WHERE expires <= $1")) {
      const deleted = [];
      for (const [id, r] of rooms) {
        if (r.expires <= params[0]) {
          rooms.delete(id);
          deleted.push({ id });
        }
      }
      return { rows: deleted, rowCount: deleted.length };
    }
    if (q.startsWith("DELETE FROM rooms WHERE id = $1")) {
      const ok = rooms.delete(params[0]);
      for (const k of [...records.keys()]) {
        if (k.startsWith(params[0] + ":")) records.delete(k);
      }
      for (const k of [...photos.keys()]) {
        if (k.startsWith(params[0] + ":")) photos.delete(k);
      }
      return { rows: [], rowCount: ok ? 1 : 0 };
    }
    if (q.startsWith("SELECT role, data FROM room_records")) {
      const rows = [];
      for (const role of ["host", "guest"]) {
        const val = records.get(recKey(params[0], role));
        if (val !== undefined) rows.push({ role, data: val });
      }
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith("INSERT INTO room_records")) {
      records.set(recKey(params[0], params[1]), JSON.parse(params[2]));
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("SELECT photo_id, image FROM room_photos")) {
      const rows = [];
      const prefix = `${params[0]}:${params[1]}:`;
      for (const [k, image] of photos) {
        if (k.startsWith(prefix)) rows.push({ photo_id: k.slice(prefix.length), image });
      }
      return { rows, rowCount: rows.length };
    }
    if (q.startsWith("SELECT 1 FROM room_photos")) {
      const exists = photos.has(photoKey(params[0], params[1], params[2]));
      return { rows: exists ? [{ "?column?": 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (q.startsWith("SELECT COUNT(*)::int AS count FROM room_photos")) {
      const prefix = `${params[0]}:${params[1]}:`;
      let count = 0;
      for (const k of photos.keys()) if (k.startsWith(prefix)) count += 1;
      return { rows: [{ count }], rowCount: 1 };
    }
    if (q.startsWith("INSERT INTO room_photos")) {
      photos.set(photoKey(params[0], params[1], params[2]), params[3]);
      return { rows: [], rowCount: 1 };
    }
    if (q.startsWith("DELETE FROM room_photos")) {
      const ok = photos.delete(photoKey(params[0], params[1], params[2]));
      return { rows: [], rowCount: ok ? 1 : 0 };
    }
    throw new Error("Unhandled mock SQL: " + q);
  }

  return {
    query,
    async connect() {
      return { query, release() {} };
    },
    async end() {},
    isSchemaApplied: () => schemaApplied,
  };
}

test("app.config.js registers paths-in-common deep-link scheme", () => {
  assert.equal(appConfig.scheme, "paths-in-common");
});

test("wrapSyncRoomStore lifts createMemoryRoomStore into async contract inside makeServer", async (t) => {
  const asyncStore = wrapSyncRoomStore(createMemoryRoomStore({ maxRooms: 5, maxTotalRecords: 20 }));
  const server = makeServer({ store: asyncStore });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;

  const rec = { id: "0", time: 1000, day: "2025-05-01", latitude: 37.5, longitude: 127.0 };
  const host = await (
    await fetch(base + "/rooms", { method: "POST", body: JSON.stringify({ records: [rec] }) })
  ).json();
  await fetch(`${base}/rooms/${host.id}/join`, {
    method: "POST",
    body: JSON.stringify({ records: [rec] }),
  });
  const res = await (
    await fetch(`${base}/rooms/${host.id}`, { headers: { Authorization: "Bearer " + host.key } })
  ).json();
  assert.equal(res.matches.length, 1);
  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.store, "memory");
});

test("createRedisRoomStore works end-to-end with makeServer, Lua scripts, external photoStore, and sweep", async (t) => {
  const client = createMockRedis();
  const photoStore = createMemoryPhotoStore();
  const store = createRedisRoomStore({ client, photoStore, maxRooms: 2, maxTotalRecords: 10 });
  const server = makeServer({ store });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;

  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.store, "redis");

  const salt = generateRoomSalt(32);
  const raw = [{ id: "0", time: 1_700_000_000_000, day: "2025-05-01", latitude: 37.5, longitude: 127.0, place: "광화문" }];
  const blinded = prepareBlindedBucketedRecords(raw, salt);

  const host = await (
    await fetch(base + "/v2/rooms", {
      method: "POST",
      body: JSON.stringify({ bucketMode: "blinded", records: blinded }),
    })
  ).json();
  const guest = await (
    await fetch(`${base}/v2/rooms/${host.id}/join`, {
      method: "POST",
      body: JSON.stringify({ bucketMode: "blinded", records: blinded }),
    })
  ).json();
  assert.equal(
    (
      await fetch(`${base}/v2/rooms/${host.id}/join`, {
        method: "POST",
        body: JSON.stringify({ bucketMode: "blinded", records: blinded }),
      })
    ).status,
    409,
  );
  assert.equal(
    (
      await fetch(`${base}/v2/rooms/${host.id}/photo`, {
        method: "POST",
        headers: { Authorization: "Bearer " + guest.key },
        body: JSON.stringify({ id: "0", image: "/9j/redis" }),
      })
    ).status,
    200,
  );
  assert.equal(await photoStore.get(host.id, "guest", "0"), "/9j/redis");

  const get1 = await fetch(`${base}/v2/rooms/${host.id}`, {
    headers: { Authorization: "Bearer " + host.key },
  });
  const etag = get1.headers.get("etag");
  const body = await get1.json();
  assert.equal(body.matches.length, 1);
  assert.equal(body.photos["0"], "/9j/redis");
  assert.equal(
    (
      await fetch(`${base}/v2/rooms/${host.id}`, {
        headers: { Authorization: "Bearer " + host.key, "If-None-Match": etag },
      })
    ).status,
    304,
  );

  // Natural TTL expiration cleaned by sweep
  client.expireRaw(`pic:room:${host.id}`);
  assert.equal(await store.sweep(), 1);
  assert.equal(await photoStore.countRole(host.id, "guest"), 0);
  assert.equal(await store.totalRecords(), 0);
});

test("createPostgresRoomStore works end-to-end with makeServer, parameterized SQL, photoStore, and sweep", async (t) => {
  const pool = createMockPgPool();
  const photoStore = createMemoryPhotoStore();
  const store = createPostgresRoomStore({ pool, photoStore, maxRooms: 2, maxTotalRecords: 10 });
  await store.initSchema();
  assert.equal(pool.isSchemaApplied(), true);

  const server = makeServer({ store });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;

  const health = await (await fetch(base + "/health")).json();
  assert.equal(health.store, "postgres");

  const rec = { id: "0", time: 1_700_000_000_000, day: "2025-05-01", latitude: 35.15, longitude: 129.11, place: "광안리" };
  const host = await (
    await fetch(base + "/rooms", { method: "POST", body: JSON.stringify({ records: [rec] }) })
  ).json();
  const guest = await (
    await fetch(`${base}/rooms/${host.id}/join`, {
      method: "POST",
      body: JSON.stringify({ records: [rec] }),
    })
  ).json();
  assert.equal(
    (
      await fetch(`${base}/rooms/${host.id}/photo`, {
        method: "POST",
        headers: { Authorization: "Bearer " + guest.key },
        body: JSON.stringify({ id: "0", image: "/9j/pg" }),
      })
    ).status,
    200,
  );
  assert.equal(await photoStore.get(host.id, "guest", "0"), "/9j/pg");

  const roomRes = await (
    await fetch(`${base}/rooms/${host.id}`, {
      headers: { Authorization: "Bearer " + host.key },
    })
  ).json();
  assert.equal(roomRes.matches.length, 1);
  assert.equal(roomRes.photos["0"], "/9j/pg");

  // Delete cascades room and photoStore
  assert.equal(
    (
      await fetch(`${base}/rooms/${host.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + host.key },
      })
    ).status,
    200,
  );
  assert.equal(await store.size(), 0);
  assert.equal(await photoStore.countRole(host.id, "guest"), 0);
});
