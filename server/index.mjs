import http from "node:http";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { compare, distanceMeters } from "../src/compare.mjs";
import { categories, discoveries } from "../src/discovery.mjs";

const token = () => randomBytes(24).toString("hex");
const fail = (status, message) => {
  throw Object.assign(new Error(message), { status });
};
async function body(req, limit) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > limit) fail(413, "파일이 너무 큽니다.");
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    fail(400, "잘못된 요청입니다.");
  }
}
function records(data) {
  if (!Array.isArray(data) || !data.length || data.length > 500)
    fail(400, "위치가 있는 사진을 1~500장 선택해 주세요.");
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
export function makeServer() {
  const rooms = new Map();
  const sweep = () => {
    for (const [id, room] of rooms)
      if (room.expires <= Date.now()) rooms.delete(id);
  };
  const timer = setInterval(sweep, 60000);
  timer.unref();
  const server = http.createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(value));
    };
    try {
      sweep();
      const url = new URL(req.url, "http://localhost");
      if (req.method === "POST" && url.pathname === "/rooms") {
        const list = records((await body(req, 160000)).records);
        if (rooms.size >= 500) fail(503, "잠시 후 다시 시도해 주세요.");
        const id = randomBytes(12).toString("hex"),
          key = token();
        rooms.set(id, {
          expires: Date.now() + 86400000,
          people: [{ key, list, photos: new Map() }],
        });
        return send(201, { id, key });
      }
      const [, prefix, id, action] = url.pathname.split("/");
      const room = prefix === "rooms" && rooms.get(id);
      if (!room) fail(404, "초대가 만료되었거나 종료되었습니다.");
      if (action === "join" && req.method === "POST") {
        const list = records((await body(req, 160000)).records);
        if (!rooms.has(id) || room.people.length !== 1)
          fail(409, "이미 사용했거나 종료된 초대입니다.");
        const key = token();
        room.people.push({ key, list, photos: new Map() });
        return send(200, { id, key });
      }
      const me = room.people.find(
        (p) => req.headers.authorization === "Bearer " + p.key,
      );
      if (!me) fail(403, "접근 권한이 없습니다.");
      const friend = room.people.find((p) => p !== me);
      if (req.method === "DELETE" && !action) {
        rooms.delete(id);
        return send(200, { ok: true });
      }
      if (req.method === "GET" && !action) {
        const filter = url.searchParams.get("filter") || "all";
        if (!["all", "day", "hour"].includes(filter))
          fail(400, "잘못된 필터입니다.");
        const matches = friend ? compare(me.list, friend.list, filter) : [];
        const photos = Object.fromEntries(
          matches
            .filter((m) => friend.photos.has(m.other))
            .map((m) => [m.other, friend.photos.get(m.other)]),
        );
        const extras = friend
          ? discoveries(me.list, friend.list, matches)
          : { interests: [], route: [] };
        return send(200, {
          joined: !!friend,
          matches,
          photos,
          shared: [...me.photos.keys()],
          ...extras,
        });
      }
      if (req.method === "POST" && action === "photo") {
        const { id: photoId, image } = await body(req, 200000);
        const point = me.list.find((p) => p.id === photoId);
        if (
          !point ||
          !friend?.list.some((p) => distanceMeters(p, point) <= 200)
        )
          fail(400, "공통 장소의 사진만 공유할 수 있습니다.");
        if (image === null) me.photos.delete(photoId);
        else {
          if (
            typeof image !== "string" ||
            image.length > 180000 ||
            !/^\/9j\/[A-Za-z0-9+/=]+$/.test(image)
          )
            fail(400, "지원하지 않는 이미지입니다.");
          if (!me.photos.has(photoId) && me.photos.size >= 12)
            fail(400, "공유 사진은 한 사람당 12장까지입니다.");
          me.photos.set(photoId, image);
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
  server.on("close", () => clearInterval(timer));
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  makeServer().listen(Number(process.env.PORT || 8787), "0.0.0.0", () =>
    console.log("비교 서버 실행 중"),
  );
