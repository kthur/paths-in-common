// Async multi-instance RoomStore & PhotoStore abstractions (zero external npm dependencies).
// Inject real Redis/PostgreSQL clients or object-storage PhotoStores at deployment time.

export function createMemoryPhotoStore() {
  const rooms = new Map();
  const roleKey = (roomId, role) => `${roomId}:${role}`;

  return {
    async get(roomId, role, photoId) {
      return rooms.get(roleKey(roomId, role))?.get(photoId);
    },
    async put(roomId, role, photoId, image) {
      const key = roleKey(roomId, role);
      let bucket = rooms.get(key);
      if (!bucket) {
        bucket = new Map();
        rooms.set(key, bucket);
      }
      bucket.set(photoId, image);
    },
    async delete(roomId, role, photoId) {
      return Boolean(rooms.get(roleKey(roomId, role))?.delete(photoId));
    },
    async deleteRoom(roomId) {
      rooms.delete(roleKey(roomId, "host"));
      rooms.delete(roleKey(roomId, "guest"));
    },
    async countRole(roomId, role) {
      return rooms.get(roleKey(roomId, role))?.size ?? 0;
    },
    async listRole(roomId, role) {
      const bucket = rooms.get(roleKey(roomId, role));
      return bucket ? [...bucket.entries()] : [];
    },
    async clear() {
      rooms.clear();
    },
  };
}

export function wrapSyncRoomStore(syncStore) {
  return {
    async get(id) {
      return syncStore.get(id);
    },
    async set(id, room) {
      syncStore.set(id, room);
      return this;
    },
    async createRoom(id, room) {
      if (typeof syncStore.createRoom === "function") {
        return syncStore.createRoom(id, room);
      }
      const stats = typeof syncStore.stats === "function" ? syncStore.stats() : {};
      const maxRooms = stats.maxRooms ?? Infinity;
      const maxTotalRecords = stats.maxTotalRecords ?? Infinity;
      if (
        syncStore.size() >= maxRooms ||
        syncStore.totalRecords() + room.people[0].list.length > maxTotalRecords
      ) {
        return "capacity";
      }
      syncStore.set(id, room);
      return "ok";
    },
    async tryJoin(id, guestPerson, maxTotalRecords, now = Date.now()) {
      if (typeof syncStore.tryJoin === "function") {
        return syncStore.tryJoin(id, guestPerson, maxTotalRecords, now);
      }
      const room = syncStore.get(id);
      if (!room || room.expires <= now) {
        if (room) syncStore.delete(id);
        return "not_found";
      }
      if (room.people.length !== 1) return "conflict";
      if (syncStore.totalRecords() + guestPerson.list.length > maxTotalRecords) {
        return "capacity";
      }
      room.people.push(guestPerson);
      room.version = (room.version ?? 1) + 1;
      room.dataVersion = (room.dataVersion ?? 1) + 1;
      return "ok";
    },
    async setPhoto(id, role, photoId, image, maxPhotos = 12) {
      if (typeof syncStore.setPhoto === "function") {
        return syncStore.setPhoto(id, role, photoId, image, maxPhotos);
      }
      const room = syncStore.get(id);
      const person = role === "host" ? room?.people[0] : room?.people[1];
      if (!room || !person) return "not_found";
      if (image === null) {
        person.photos.delete(photoId);
      } else {
        if (!person.photos.has(photoId) && person.photos.size >= maxPhotos) {
          return "limit";
        }
        person.photos.set(photoId, image);
      }
      room.version = (room.version ?? 1) + 1;
      return "ok";
    },
    async delete(id) {
      return syncStore.delete(id);
    },
    async has(id) {
      return syncStore.has(id);
    },
    async size() {
      return syncStore.size();
    },
    async totalRecords() {
      return syncStore.totalRecords();
    },
    async sweep(now = Date.now()) {
      return syncStore.sweep(now);
    },
    async close() {
      if (typeof syncStore.close === "function") await syncStore.close();
    },
    async stats() {
      const inner = typeof syncStore.stats === "function" ? syncStore.stats() : {};
      return { ...inner, async: true };
    },
  };
}

export const REDIS_JOIN_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then return 'not_found' end
local room = cjson.decode(raw)
local now = tonumber(ARGV[1])
if room.expires <= now then
  redis.call('DEL', KEYS[1])
  redis.call('SREM', KEYS[2], ARGV[2])
  return 'not_found'
end
if #room.people ~= 1 then return 'conflict' end
local total = tonumber(redis.call('GET', KEYS[3]) or '0')
local guestCount = tonumber(ARGV[3])
local maxTotal = tonumber(ARGV[4])
if total + guestCount > maxTotal then return 'capacity' end
local guest = cjson.decode(ARGV[5])
table.insert(room.people, guest)
room.version = (room.version or 1) + 1
room.dataVersion = (room.dataVersion or 1) + 1
local ttl = math.max(1000, room.expires - now)
redis.call('SET', KEYS[1], cjson.encode(room), 'PX', ttl)
redis.call('INCRBY', KEYS[3], guestCount)
return 'ok'
`.trim();

export const REDIS_SET_PHOTO_LUA = `
local raw = redis.call('GET', KEYS[1])
if not raw then return 'not_found' end
local room = cjson.decode(raw)
local roleIndex = ARGV[1] == 'host' and 1 or 2
local person = room.people[roleIndex]
if not person then return 'not_found' end
local maxPhotos = tonumber(ARGV[2])
local photoId = ARGV[3]
local count = tonumber(ARGV[4])
if ARGV[5] == 'put' and ARGV[6] == '0' and count >= maxPhotos then
  return 'limit'
end
room.version = (room.version or 1) + 1
local now = tonumber(ARGV[7])
local ttl = math.max(1000, room.expires - now)
redis.call('SET', KEYS[1], cjson.encode(room), 'PX', ttl)
return 'ok'
`.trim();

export function createRedisRoomStore(options = {}) {
  const client = options.client;
  if (!client) {
    throw new Error("Redis 클라이언트(client)가 필요합니다.");
  }
  const keyPrefix = options.keyPrefix ?? "pic:";
  const maxRooms = options.maxRooms ?? 500;
  const maxTotalRecords = options.maxTotalRecords ?? 500000;
  const ttlMs = options.ttlMs ?? 86400000;
  const photoStore = options.photoStore || createMemoryPhotoStore();

  const roomKey = (id) => `${keyPrefix}room:${id}`;
  const setKey = () => `${keyPrefix}rooms`;
  const totalKey = () => `${keyPrefix}total_records`;

  const serializePerson = (person) => ({
    key: person.key,
    list: person.list,
    ...(person.privacy ? { privacy: person.privacy } : {}),
  });

  const serializeRoom = (room) => ({
    id: room.id,
    protocol: room.protocol || "v1",
    ...(room.bucketMode ? { bucketMode: room.bucketMode } : {}),
    expires: room.expires,
    version: room.version ?? 1,
    dataVersion: room.dataVersion ?? 1,
    people: room.people.map(serializePerson),
  });

  async function hydrate(id) {
    const raw = await client.get(roomKey(id));
    if (!raw) return undefined;
    const data = JSON.parse(raw);
    const people = [];
    for (let i = 0; i < data.people.length; i += 1) {
      const role = i === 0 ? "host" : "guest";
      const entries = await photoStore.listRole(id, role);
      people.push({
        key: data.people[i].key,
        list: data.people[i].list || [],
        photos: new Map(entries),
        ...(data.people[i].privacy ? { privacy: data.people[i].privacy } : {}),
      });
    }
    return { ...data, people };
  }

  async function writeRoom(id, room) {
    const ttl = Math.max(1000, room.expires - Date.now());
    await client.set(roomKey(id), JSON.stringify(serializeRoom(room)), {
      PX: ttl,
    });
    await client.sAdd(setKey(), id);
    await photoStore.deleteRoom(id);
    for (let i = 0; i < room.people.length; i += 1) {
      const role = i === 0 ? "host" : "guest";
      for (const [photoId, image] of room.people[i].photos) {
        await photoStore.put(id, role, photoId, image);
      }
    }
  }

  async function recomputeTotal() {
    const ids = await client.sMembers(setKey());
    let total = 0;
    for (const id of ids) {
      const raw = await client.get(roomKey(id));
      if (!raw) {
        await client.sRem(setKey(), id);
        await photoStore.deleteRoom(id);
        continue;
      }
      const data = JSON.parse(raw);
      for (const person of data.people || []) {
        total += person.list?.length ?? 0;
      }
    }
    await client.set(totalKey(), String(total));
    return total;
  }

  return {
    get: hydrate,
    async set(id, room) {
      await writeRoom(id, room);
      await recomputeTotal();
      return this;
    },
    async createRoom(id, room) {
      const currentRooms = await client.sCard(setKey());
      const currentTotal = Number((await client.get(totalKey())) || 0);
      const count = room.people[0].list.length;
      if (currentRooms >= maxRooms || currentTotal + count > maxTotalRecords) {
        return "capacity";
      }
      await writeRoom(id, room);
      await client.set(totalKey(), String(currentTotal + count));
      return "ok";
    },
    async tryJoin(id, guestPerson, limitTotal = maxTotalRecords, now = Date.now()) {
      return client.eval(REDIS_JOIN_LUA, {
        keys: [roomKey(id), setKey(), totalKey()],
        arguments: [
          String(now),
          id,
          String(guestPerson.list.length),
          String(limitTotal),
          JSON.stringify(serializePerson(guestPerson)),
        ],
      });
    },
    async setPhoto(id, role, photoId, image, maxPhotos = 12) {
      const exists = (await photoStore.get(id, role, photoId)) !== undefined;
      const count = await photoStore.countRole(id, role);
      const outcome = await client.eval(REDIS_SET_PHOTO_LUA, {
        keys: [roomKey(id)],
        arguments: [
          role,
          String(maxPhotos),
          photoId,
          String(count),
          image === null ? "del" : "put",
          exists ? "1" : "0",
          String(Date.now()),
        ],
      });
      if (outcome !== "ok") return outcome;
      if (image === null) await photoStore.delete(id, role, photoId);
      else await photoStore.put(id, role, photoId, image);
      return "ok";
    },
    async delete(id) {
      const raw = await client.get(roomKey(id));
      const removed = await client.del(roomKey(id));
      await client.sRem(setKey(), id);
      await photoStore.deleteRoom(id);
      if (raw) {
        const data = JSON.parse(raw);
        let delta = 0;
        for (const p of data.people || []) delta += p.list?.length ?? 0;
        const currentTotal = Number((await client.get(totalKey())) || 0);
        await client.set(totalKey(), String(Math.max(0, currentTotal - delta)));
      }
      return Number(removed) > 0;
    },
    async has(id) {
      return (await client.get(roomKey(id))) !== null;
    },
    async size() {
      return Number(await client.sCard(setKey()));
    },
    async totalRecords() {
      return Number((await client.get(totalKey())) || 0);
    },
    async sweep(now = Date.now()) {
      const ids = await client.sMembers(setKey());
      let removed = 0;
      for (const id of ids) {
        const raw = await client.get(roomKey(id));
        if (!raw) {
          await client.sRem(setKey(), id);
          await photoStore.deleteRoom(id);
          removed += 1;
          continue;
        }
        const data = JSON.parse(raw);
        if (data.expires <= now) {
          await client.del(roomKey(id));
          await client.sRem(setKey(), id);
          await photoStore.deleteRoom(id);
          removed += 1;
        }
      }
      if (removed > 0) await recomputeTotal();
      return removed;
    },
    async close() {
      if (typeof client.quit === "function") await client.quit();
      else if (typeof client.disconnect === "function") await client.disconnect();
    },
    async stats() {
      return {
        engine: "redis",
        async: true,
        rooms: Number(await client.sCard(setKey())),
        totalRecords: Number((await client.get(totalKey())) || 0),
        maxRooms,
        maxTotalRecords,
        ttlMs,
      };
    },
  };
}

export const POSTGRES_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  protocol TEXT NOT NULL DEFAULT 'v1',
  bucket_mode TEXT,
  expires BIGINT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  data_version INTEGER NOT NULL DEFAULT 1,
  host_key TEXT NOT NULL,
  host_privacy JSONB,
  host_record_count INTEGER NOT NULL DEFAULT 0,
  guest_key TEXT,
  guest_privacy JSONB,
  guest_record_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_rooms_expires ON rooms(expires);

CREATE TABLE IF NOT EXISTS room_records (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  data JSONB NOT NULL,
  PRIMARY KEY (room_id, role)
);

CREATE TABLE IF NOT EXISTS room_photos (
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  photo_id TEXT NOT NULL,
  image TEXT NOT NULL,
  PRIMARY KEY (room_id, role, photo_id)
);
`.trim();

export function createPostgresRoomStore(options = {}) {
  const pool = options.pool;
  if (!pool) {
    throw new Error("PostgreSQL 풀(pool)이 필요합니다.");
  }
  const maxRooms = options.maxRooms ?? 500;
  const maxTotalRecords = options.maxTotalRecords ?? 500000;
  const ttlMs = options.ttlMs ?? 86400000;
  const photoStore = options.photoStore || null;

  async function withTx(fn) {
    const conn =
      typeof pool.connect === "function" ? await pool.connect() : pool;
    const release = () => {
      if (conn !== pool && typeof conn.release === "function") conn.release();
    };
    await conn.query("BEGIN");
    try {
      const result = await fn(conn);
      await conn.query("COMMIT");
      return result;
    } catch (err) {
      try {
        await conn.query("ROLLBACK");
      } catch {
        // Ignore rollback failure.
      }
      throw err;
    } finally {
      release();
    }
  }

  async function getPhotosForRole(id, role) {
    if (photoStore) {
      return new Map(await photoStore.listRole(id, role));
    }
    const res = await pool.query(
      "SELECT photo_id, image FROM room_photos WHERE room_id = $1 AND role = $2",
      [id, role],
    );
    return new Map(res.rows.map((r) => [r.photo_id, r.image]));
  }

  async function writeRoomInTx(conn, id, room) {
    const host = room.people[0];
    const guest = room.people[1];
    await conn.query("DELETE FROM rooms WHERE id = $1", [id]);
    await conn.query(
      `INSERT INTO rooms (
        id, protocol, bucket_mode, expires, version, data_version,
        host_key, host_privacy, host_record_count,
        guest_key, guest_privacy, guest_record_count
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        id,
        room.protocol || "v1",
        room.bucketMode ?? null,
        room.expires,
        room.version ?? 1,
        room.dataVersion ?? 1,
        host.key,
        host.privacy ?? null,
        host.list.length,
        guest?.key ?? null,
        guest?.privacy ?? null,
        guest?.list.length ?? 0,
      ],
    );
    await conn.query(
      `INSERT INTO room_records (room_id, role, data) VALUES ($1,$2,$3)
       ON CONFLICT (room_id, role) DO UPDATE SET data = EXCLUDED.data`,
      [id, "host", JSON.stringify(host.list)],
    );
    if (guest) {
      await conn.query(
        `INSERT INTO room_records (room_id, role, data) VALUES ($1,$2,$3)
         ON CONFLICT (room_id, role) DO UPDATE SET data = EXCLUDED.data`,
        [id, "guest", JSON.stringify(guest.list)],
      );
    }
    if (photoStore) {
      await photoStore.deleteRoom(id);
      for (const [photoId, image] of host.photos) {
        await photoStore.put(id, "host", photoId, image);
      }
      if (guest) {
        for (const [photoId, image] of guest.photos) {
          await photoStore.put(id, "guest", photoId, image);
        }
      }
    } else {
      for (const [photoId, image] of host.photos) {
        await conn.query(
          `INSERT INTO room_photos (room_id, role, photo_id, image) VALUES ($1,$2,$3,$4)
           ON CONFLICT (room_id, role, photo_id) DO UPDATE SET image = EXCLUDED.image`,
          [id, "host", photoId, image],
        );
      }
      if (guest) {
        for (const [photoId, image] of guest.photos) {
          await conn.query(
            `INSERT INTO room_photos (room_id, role, photo_id, image) VALUES ($1,$2,$3,$4)
             ON CONFLICT (room_id, role, photo_id) DO UPDATE SET image = EXCLUDED.image`,
            [id, "guest", photoId, image],
          );
        }
      }
    }
  }

  return {
    async initSchema() {
      await pool.query(POSTGRES_SCHEMA_SQL);
    },
    async get(id) {
      const res = await pool.query("SELECT * FROM rooms WHERE id = $1", [id]);
      const row = res.rows[0];
      if (!row) return undefined;
      const recRes = await pool.query(
        "SELECT role, data FROM room_records WHERE room_id = $1",
        [id],
      );
      const recMap = new Map(
        recRes.rows.map((r) => [
          r.role,
          typeof r.data === "string" ? JSON.parse(r.data) : r.data,
        ]),
      );
      const host = {
        key: row.host_key,
        list: recMap.get("host") || [],
        photos: await getPhotosForRole(id, "host"),
        ...(row.host_privacy ? { privacy: row.host_privacy } : {}),
      };
      const people = [host];
      if (row.guest_key) {
        people.push({
          key: row.guest_key,
          list: recMap.get("guest") || [],
          photos: await getPhotosForRole(id, "guest"),
          ...(row.guest_privacy ? { privacy: row.guest_privacy } : {}),
        });
      }
      return {
        id: row.id,
        protocol: row.protocol || "v1",
        ...(row.bucket_mode ? { bucketMode: row.bucket_mode } : {}),
        expires: Number(row.expires),
        version: Number(row.version),
        dataVersion: Number(row.data_version),
        people,
      };
    },
    async set(id, room) {
      await withTx((conn) => writeRoomInTx(conn, id, room));
      return this;
    },
    async createRoom(id, room) {
      return withTx(async (conn) => {
        const countRes = await conn.query(
          "SELECT COUNT(*)::int AS rooms, COALESCE(SUM(host_record_count + guest_record_count), 0)::bigint AS total FROM rooms",
        );
        const curRooms = Number(countRes.rows[0]?.rooms ?? 0);
        const curTotal = Number(countRes.rows[0]?.total ?? 0);
        if (
          curRooms >= maxRooms ||
          curTotal + room.people[0].list.length > maxTotalRecords
        ) {
          return "capacity";
        }
        await writeRoomInTx(conn, id, room);
        return "ok";
      });
    },
    async tryJoin(id, guestPerson, limitTotal = maxTotalRecords, now = Date.now()) {
      return withTx(async (conn) => {
        const existing = await conn.query(
          "SELECT expires, guest_key FROM rooms WHERE id = $1 FOR UPDATE",
          [id],
        );
        const row = existing.rows[0];
        if (!row || Number(row.expires) <= now) {
          if (row) {
            await conn.query("DELETE FROM rooms WHERE id = $1", [id]);
            if (photoStore) await photoStore.deleteRoom(id);
          }
          return "not_found";
        }
        if (row.guest_key) return "conflict";

        const totalRes = await conn.query(
          "SELECT COALESCE(SUM(host_record_count + guest_record_count), 0)::bigint AS total FROM rooms",
        );
        const curTotal = Number(totalRes.rows[0]?.total ?? 0);
        if (curTotal + guestPerson.list.length > limitTotal) return "capacity";

        const upd = await conn.query(
          `UPDATE rooms
           SET guest_key = $1, guest_privacy = $2, guest_record_count = $3,
               version = version + 1, data_version = data_version + 1
           WHERE id = $4 AND guest_key IS NULL AND expires > $5`,
          [
            guestPerson.key,
            guestPerson.privacy ?? null,
            guestPerson.list.length,
            id,
            now,
          ],
        );
        if (!upd.rowCount) return "conflict";

        await conn.query(
          `INSERT INTO room_records (room_id, role, data) VALUES ($1,$2,$3)
           ON CONFLICT (room_id, role) DO UPDATE SET data = EXCLUDED.data`,
          [id, "guest", JSON.stringify(guestPerson.list)],
        );
        return "ok";
      });
    },
    async setPhoto(id, role, photoId, image, maxPhotos = 12) {
      return withTx(async (conn) => {
        const existing = await conn.query(
          "SELECT guest_key FROM rooms WHERE id = $1 FOR UPDATE",
          [id],
        );
        const row = existing.rows[0];
        if (!row) return "not_found";
        if (role === "guest" && !row.guest_key) return "not_found";

        if (photoStore) {
          if (image === null) {
            await photoStore.delete(id, role, photoId);
          } else {
            const exists =
              (await photoStore.get(id, role, photoId)) !== undefined;
            const count = await photoStore.countRole(id, role);
            if (!exists && count >= maxPhotos) return "limit";
            await photoStore.put(id, role, photoId, image);
          }
        } else if (image === null) {
          await conn.query(
            "DELETE FROM room_photos WHERE room_id = $1 AND role = $2 AND photo_id = $3",
            [id, role, photoId],
          );
        } else {
          const has = await conn.query(
            "SELECT 1 FROM room_photos WHERE room_id = $1 AND role = $2 AND photo_id = $3",
            [id, role, photoId],
          );
          const countRes = await conn.query(
            "SELECT COUNT(*)::int AS count FROM room_photos WHERE room_id = $1 AND role = $2",
            [id, role],
          );
          if (!has.rowCount && Number(countRes.rows[0]?.count ?? 0) >= maxPhotos) {
            return "limit";
          }
          await conn.query(
            `INSERT INTO room_photos (room_id, role, photo_id, image) VALUES ($1,$2,$3,$4)
             ON CONFLICT (room_id, role, photo_id) DO UPDATE SET image = EXCLUDED.image`,
            [id, role, photoId, image],
          );
        }

        await conn.query(
          "UPDATE rooms SET version = version + 1 WHERE id = $1",
          [id],
        );
        return "ok";
      });
    },
    async delete(id) {
      const res = await pool.query("DELETE FROM rooms WHERE id = $1", [id]);
      if (photoStore) await photoStore.deleteRoom(id);
      return Number(res.rowCount ?? 0) > 0;
    },
    async has(id) {
      const res = await pool.query("SELECT 1 FROM rooms WHERE id = $1", [id]);
      return Number(res.rowCount ?? 0) > 0;
    },
    async size() {
      const res = await pool.query("SELECT COUNT(*)::int AS count FROM rooms");
      return Number(res.rows[0]?.count ?? 0);
    },
    async totalRecords() {
      const res = await pool.query(
        "SELECT COALESCE(SUM(host_record_count + guest_record_count), 0)::bigint AS total FROM rooms",
      );
      return Number(res.rows[0]?.total ?? 0);
    },
    async sweep(now = Date.now()) {
      const res = await pool.query(
        "DELETE FROM rooms WHERE expires <= $1 RETURNING id",
        [now],
      );
      if (photoStore) {
        for (const row of res.rows || []) {
          await photoStore.deleteRoom(row.id);
        }
      }
      return Number(res.rowCount ?? 0);
    },
    async close() {
      if (typeof pool.end === "function") await pool.end();
    },
    async stats() {
      const res = await pool.query(
        "SELECT COUNT(*)::int AS rooms, COALESCE(SUM(host_record_count + guest_record_count), 0)::bigint AS total FROM rooms",
      );
      return {
        engine: "postgres",
        async: true,
        rooms: Number(res.rows[0]?.rooms ?? 0),
        totalRecords: Number(res.rows[0]?.total ?? 0),
        maxRooms,
        maxTotalRecords,
        ttlMs,
      };
    },
  };
}
