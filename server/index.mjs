import http from "node:http";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { compare, distanceMeters } from "../src/compare.mjs";
import { categories, discoveries } from "../src/discovery.mjs";
import {
  bucketCompare,
  bucketDiscoveries,
  bucketRecordsOverlap,
  normalizeBucketMode,
  normalizePrivacyMode,
} from "../src/privacy.mjs";
import { createMemoryRoomStore } from "./store.mjs";
import { createSqliteRoomStore } from "./sqlite-store.mjs";

const token = () => randomBytes(24).toString("hex");
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
const CELL_TOKEN_RE = /^[a-z0-9,:-]{1,64}$/i;
const BLIND_TOKEN_RE = /^[a-f0-9]{16,64}$/i;
const FILTERS = ["all", "day", "hour"];
const ROLES = ["host", "guest"];

async function body(req, limit) {
  const rawLen = req.headers["content-length"];
  if (rawLen !== undefined) {
    const declared = Number(rawLen);
    if (Number.isFinite(declared) && declared > limit) {
      fail(413, "파일이 너무 큽니다.");
    }
  }
  let size = 0;
  const parts = [];
  try {
    for await (const part of req) {
      size += part.length;
      if (size > limit) fail(413, "파일이 너무 큽니다.");
      parts.push(part);
    }
  } catch (err) {
    if (err?.status) throw err;
    fail(400, "잘못된 요청입니다.");
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    fail(400, "잘못된 요청입니다.");
  }
}

function records(data, maxRecordsPerPerson) {
  if (!Array.isArray(data) || !data.length)
    fail(400, "위치가 있는 사진을 한 장 이상 선택해 주세요.");
  if (data.length > maxRecordsPerPerson)
    fail(413, "사진 수가 너무 많습니다.");
  const ids = new Set();
  return data.map((p) => {
    if (
      !p ||
      typeof p.id !== "string" ||
      !/^[a-z0-9]{1,20}$/i.test(p.id) ||
      ids.has(p.id) ||
      !Number.isFinite(p.time) ||
      !Number.isFinite(p.latitude) ||
      Math.abs(p.latitude) > 90 ||
      !Number.isFinite(p.longitude) ||
      Math.abs(p.longitude) > 180 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.day)
    )
      fail(400, "사진 정보가 올바르지 않습니다.");
    ids.add(p.id);
    const { id, time, latitude, longitude, day } = p;
    return {
      id,
      time,
      latitude,
      longitude,
      day,
      category: categories.includes(p.category) ? p.category : undefined,
      place:
        typeof p.place === "string" ? p.place.trim().slice(0, 100) : undefined,
    };
  });
}

function bucketRecords(data, maxRecordsPerPerson, bucketMode) {
  if (!Array.isArray(data) || !data.length)
    fail(400, "위치가 있는 사진을 한 장 이상 선택해 주세요.");
  if (data.length > maxRecordsPerPerson)
    fail(413, "사진 수가 너무 많습니다.");
  const isBlinded = bucketMode === "blinded";
  const tokenRe = isBlinded ? BLIND_TOKEN_RE : CELL_TOKEN_RE;
  const ids = new Set();

  return data.map((p) => {
    if (!p || typeof p !== "object" || Array.isArray(p)) {
      fail(400, "사진 정보가 올바르지 않습니다.");
    }
    if (p.latitude !== undefined || p.longitude !== undefined) {
      fail(400, "v2 비교 요청에는 원좌표를 포함할 수 없습니다.");
    }
    if (isBlinded && p.place !== undefined) {
      fail(400, "블라인드 모드 요청에는 평문 장소명을 포함할 수 없습니다.");
    }
    if (
      typeof p.id !== "string" ||
      !/^[a-z0-9]{1,20}$/i.test(p.id) ||
      ids.has(p.id) ||
      !Number.isFinite(p.time) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(p.day) ||
      typeof p.bucket !== "string" ||
      !tokenRe.test(p.bucket) ||
      !Array.isArray(p.neighbors) ||
      p.neighbors.length > 26
    ) {
      fail(400, "버킷 사진 정보가 올바르지 않습니다.");
    }
    const neighbors = [];
    const seen = new Set([p.bucket]);
    for (const nb of p.neighbors) {
      if (typeof nb !== "string" || !tokenRe.test(nb)) {
        fail(400, "버킷 인접 셀 정보가 올바르지 않습니다.");
      }
      if (!seen.has(nb)) {
        seen.add(nb);
        neighbors.push(nb);
      }
    }
    if (
      p.placeToken !== undefined &&
      (typeof p.placeToken !== "string" || !BLIND_TOKEN_RE.test(p.placeToken))
    ) {
      fail(400, "장소 토큰 형식이 올바르지 않습니다.");
    }
    ids.add(p.id);

    const out = {
      id: p.id,
      time: p.time,
      day: p.day,
      bucket: p.bucket,
      neighbors,
    };
    if (categories.includes(p.category)) out.category = p.category;
    if (p.placeToken !== undefined) out.placeToken = p.placeToken;
    if (!isBlinded && typeof p.place === "string") {
      const trimmed = p.place.trim().slice(0, 100);
      if (trimmed) out.place = trimmed;
    }
    return out;
  });
}

function matchesIfNoneMatch(headerValue, etag) {
  if (typeof headerValue !== "string" || !headerValue) return false;
  if (headerValue.trim() === etag) return true;
  return headerValue
    .split(",")
    .map((part) => part.trim())
    .includes(etag);
}

export function makeServer(options = {}) {
  const maxBodyBytes = options.maxBodyBytes ?? 64 * 1024 * 1024;
  const maxRooms = options.maxRooms ?? 500;
  const maxTotalRecords = options.maxTotalRecords ?? 500000;
  const maxRecordsPerPerson = options.maxRecordsPerPerson ?? 120000;
  const maxCacheEntries = options.maxCacheEntries ?? 500;
  const ttlMs = options.ttlMs ?? 86400000;
  const store =
    options.store ||
    createMemoryRoomStore({ maxRooms, maxTotalRecords, ttlMs });
  const matchCache = new Map();

  function setMatchCache(cacheKey, value) {
    if (matchCache.has(cacheKey)) {
      matchCache.delete(cacheKey);
    } else if (matchCache.size >= maxCacheEntries) {
      const oldest = matchCache.keys().next().value;
      if (oldest !== undefined) matchCache.delete(oldest);
    }
    matchCache.set(cacheKey, value);
  }

  function clearRoomCache(roomId) {
    for (const role of ROLES) {
      for (const filter of FILTERS) {
        matchCache.delete(`${roomId}:${role}:${filter}`);
      }
    }
  }

  const sweep = () => Promise.resolve(store.sweep(Date.now()));
  const timer = setInterval(() => {
    void sweep().catch(() => {});
  }, 60000);
  timer.unref();

  const server = http.createServer(async (req, res) => {
    const send = (status, value, extraHeaders = {}) => {
      const headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        ...extraHeaders,
      };
      if (status === 413 && !req.complete) {
        headers.Connection = "close";
      }
      res.writeHead(status, headers);
      res.end(JSON.stringify(value));
    };

    try {
      await sweep();
      const url = new URL(req.url, "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") {
        const stats =
          typeof store.stats === "function" ? await store.stats() : {};
        return send(200, {
          ok: true,
          rooms: await store.size(),
          totalRecords: await store.totalRecords(),
          uptimeSec: Math.floor(process.uptime()),
          store: stats.engine || "custom",
          protocols: ["v1", "v2"],
        });
      }

      const parts = url.pathname.split("/");
      const isV2 = parts[1] === "v2" && parts[2] === "rooms";
      const isV1 = parts[1] === "rooms";
      if (!isV1 && !isV2) fail(404, "요청을 찾을 수 없습니다.");

      const protocol = isV2 ? "v2" : "v1";
      const id = isV2 ? parts[3] : parts[2];
      const action = isV2 ? parts[4] : parts[3];

      if (req.method === "POST" && !id) {
        const payload = await body(req, maxBodyBytes);
        const bucketMode = isV2
          ? normalizeBucketMode(payload?.bucketMode)
          : undefined;
        const list = isV2
          ? bucketRecords(payload?.records, maxRecordsPerPerson, bucketMode)
          : records(payload?.records, maxRecordsPerPerson);
        const privacyMode = isV2
          ? undefined
          : payload?.privacy !== undefined
            ? normalizePrivacyMode(payload.privacy?.mode)
            : undefined;
        const roomId = randomBytes(12).toString("hex");
        const key = token();
        const room = {
          id: roomId,
          protocol,
          ...(bucketMode ? { bucketMode } : {}),
          expires: Date.now() + ttlMs,
          version: 1,
          dataVersion: 1,
          people: [
            {
              key,
              list,
              photos: new Map(),
              ...(privacyMode ? { privacy: { mode: privacyMode } } : {}),
            },
          ],
        };

        if (typeof store.createRoom === "function") {
          const outcome = await store.createRoom(roomId, room);
          if (outcome === "capacity") fail(503, "잠시 후 다시 시도해 주세요.");
        } else {
          if (
            (await store.size()) >= maxRooms ||
            (await store.totalRecords()) + list.length > maxTotalRecords
          )
            fail(503, "잠시 후 다시 시도해 주세요.");
          await store.set(roomId, room);
        }

        return send(
          201,
          isV2
            ? { id: roomId, key, protocol: "v2", bucketMode }
            : { id: roomId, key },
        );
      }

      const room = id && (await store.get(id));
      if (!room) fail(404, "초대가 만료되었거나 종료되었습니다.");

      const roomProtocol = room.protocol || "v1";
      if (roomProtocol !== protocol) {
        fail(
          400,
          roomProtocol === "v2"
            ? "v2 비교 방은 /v2/rooms 경로를 사용해 주세요."
            : "v1 비교 방은 /rooms 경로를 사용해 주세요.",
        );
      }

      if (action === "join" && req.method === "POST") {
        const payload = await body(req, maxBodyBytes);
        if (isV2 && payload?.bucketMode !== undefined) {
          const requestedMode = normalizeBucketMode(payload.bucketMode);
          if (requestedMode !== room.bucketMode) {
            fail(400, "초대와 같은 버킷 모드로 참여해 주세요.");
          }
        }
        const list = isV2
          ? bucketRecords(payload?.records, maxRecordsPerPerson, room.bucketMode)
          : records(payload?.records, maxRecordsPerPerson);
        const privacyMode = isV2
          ? undefined
          : payload?.privacy !== undefined
            ? normalizePrivacyMode(payload.privacy?.mode)
            : undefined;
        const key = token();
        const guest = {
          key,
          list,
          photos: new Map(),
          ...(privacyMode ? { privacy: { mode: privacyMode } } : {}),
        };

        if (typeof store.tryJoin === "function") {
          const outcome = await store.tryJoin(
            id,
            guest,
            maxTotalRecords,
            Date.now(),
          );
          if (outcome === "not_found")
            fail(404, "초대가 만료되었거나 종료되었습니다.");
          if (outcome === "conflict")
            fail(409, "이미 사용했거나 종료된 초대입니다.");
          if (outcome === "capacity") fail(503, "잠시 후 다시 시도해 주세요.");
        } else {
          if (!(await store.has(id)) || room.people.length !== 1)
            fail(409, "이미 사용했거나 종료된 초대입니다.");
          if ((await store.totalRecords()) + list.length > maxTotalRecords)
            fail(503, "잠시 후 다시 시도해 주세요.");
          room.people.push(guest);
          room.version = (room.version ?? 1) + 1;
          room.dataVersion = (room.dataVersion ?? 1) + 1;
        }
        clearRoomCache(id);
        return send(
          200,
          isV2
            ? { id, key, protocol: "v2", bucketMode: room.bucketMode }
            : { id, key },
        );
      }

      const me = room.people.find(
        (p) => req.headers.authorization === "Bearer " + p.key,
      );
      if (!me) fail(403, "접근 권한이 없습니다.");
      const friend = room.people.find((p) => p !== me);
      const role = me === room.people[0] ? "host" : "guest";

      if (req.method === "DELETE" && !action) {
        await store.delete(id);
        clearRoomCache(id);
        return send(200, { ok: true });
      }

      if (req.method === "GET" && !action) {
        const filter = url.searchParams.get("filter") || "all";
        if (!FILTERS.includes(filter)) fail(400, "잘못된 필터입니다.");
        const version = room.version ?? 1;
        const dataVersion = room.dataVersion ?? (friend ? 2 : 1);
        const etag = isV2
          ? `"v2-${version}-${filter}-${role}"`
          : `"v${version}-${filter}-${role}"`;
        if (matchesIfNoneMatch(req.headers["if-none-match"], etag)) {
          res.writeHead(304, {
            ETag: etag,
            "Cache-Control": "no-store",
          });
          res.end();
          return;
        }

        const cacheKey = `${id}:${role}:${filter}`;
        let cached = matchCache.get(cacheKey);
        if (!cached || cached.dataVersion !== dataVersion) {
          const matches = friend
            ? isV2
              ? bucketCompare(me.list, friend.list, filter)
              : compare(me.list, friend.list, filter)
            : [];
          const extras = friend
            ? isV2
              ? bucketDiscoveries(me.list, friend.list, matches)
              : discoveries(me.list, friend.list, matches)
            : { interests: [], route: [] };
          cached = { dataVersion, matches, extras };
          setMatchCache(cacheKey, cached);
        }

        const photos = friend
          ? Object.fromEntries(
              cached.matches
                .filter((m) => friend.photos.has(m.other))
                .map((m) => [m.other, friend.photos.get(m.other)]),
            )
          : {};

        const privacySummary =
          !isV2 && (me.privacy || friend?.privacy)
            ? {
                mine: me.privacy?.mode || "exact",
                ...(friend
                  ? { other: friend.privacy?.mode || "exact" }
                  : {}),
              }
            : undefined;

        return send(
          200,
          {
            joined: !!friend,
            matches: cached.matches,
            photos,
            shared: [...me.photos.keys()],
            ...cached.extras,
            version,
            ...(isV2
              ? { protocol: "v2", bucketMode: room.bucketMode }
              : {}),
            ...(privacySummary ? { privacy: privacySummary } : {}),
          },
          { ETag: etag },
        );
      }

      if (req.method === "POST" && action === "photo") {
        const payload = await body(req, 200000);
        const { id: photoId, image } =
          payload && typeof payload === "object" && !Array.isArray(payload)
            ? payload
            : {};
        const point = me.list.find((p) => p.id === photoId);
        const overlaps =
          point &&
          friend &&
          (isV2
            ? bucketRecordsOverlap(point, friend.list)
            : friend.list.some((p) => distanceMeters(p, point) <= 200));
        if (!overlaps) fail(400, "공통 장소의 사진만 공유할 수 있습니다.");
        if (image !== null) {
          if (
            typeof image !== "string" ||
            image.length > 180000 ||
            !/^\/9j\/[A-Za-z0-9+/=]+$/.test(image)
          )
            fail(400, "지원하지 않는 이미지입니다.");
        }
        if (typeof store.setPhoto === "function") {
          const outcome = await store.setPhoto(id, role, photoId, image, 12);
          if (outcome === "not_found")
            fail(404, "초대가 만료되었거나 종료되었습니다.");
          if (outcome === "limit")
            fail(400, "공유 사진은 한 사람당 12장까지입니다.");
        } else {
          if (image === null) me.photos.delete(photoId);
          else {
            if (!me.photos.has(photoId) && me.photos.size >= 12)
              fail(400, "공유 사진은 한 사람당 12장까지입니다.");
            me.photos.set(photoId, image);
          }
          room.version = (room.version ?? 1) + 1;
        }
        return send(200, { ok: true });
      }

      fail(404, "요청을 찾을 수 없습니다.");
    } catch (e) {
      send(e.status || 500, {
        error: e.status ? e.message : "요청을 처리하지 못했습니다.",
      });
    }
  });

  server.on("close", () => {
    clearInterval(timer);
    if (typeof store.close === "function") {
      void Promise.resolve(store.close()).catch(() => {});
    }
  });
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const storeEngine = process.env.ROOM_STORE || "memory";
  const store =
    storeEngine === "sqlite"
      ? createSqliteRoomStore({
          path: process.env.SQLITE_PATH || "./data/rooms.sqlite",
        })
      : createMemoryRoomStore();
  const server = makeServer({ store });
  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  server.listen(Number(process.env.PORT || 8787), "0.0.0.0", () =>
    console.log(`비교 서버 실행 중 (${storeEngine})`),
  );
}
