import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  blindToken,
  bucketCompare,
  bucketDiscoveries,
  bucketRecordsOverlap,
  buildInviteLink,
  generateRoomSalt,
  hmacSha256Hex,
  parseInviteLink,
  prepareBlindedBucketedRecords,
  prepareBucketedRecords,
} from "../src/privacy.mjs";
import { makeServer } from "../server/index.mjs";
import { createMemoryRoomStore } from "../server/store.mjs";
import { createSqliteRoomStore } from "../server/sqlite-store.mjs";

test("pure-JS hmacSha256Hex matches node:crypto across RFC vectors, long keys, and Korean UTF-8", () => {
  const cases = [
    ["Jefe", "what do ya want for nothing?"],
    ["\x0b".repeat(20), "Hi There"],
    ["k".repeat(131), "Test Using Larger Than Block-Size Key - Hash Key First"],
    ["솔트-비밀키-2026", "place:광화문 광장"],
    ["cell-salt", "cell:wydm9q7"],
  ];

  for (const [key, msg] of cases) {
    const expected = createHmac("sha256", key).update(msg, "utf8").digest("hex");
    assert.equal(hmacSha256Hex(key, msg), expected);
  }

  assert.throws(() => hmacSha256Hex("", "msg"));
  const salt = generateRoomSalt(32);
  assert.match(salt, /^[a-f0-9]{64}$/);
  assert.equal(blindToken(salt, "cell", "abc").length, 32);
  assert.notEqual(
    blindToken(salt, "cell", "광화문"),
    blindToken(salt, "place", "광화문"),
  );
});

test("prepareBlindedBucketedRecords strips coordinates & plaintext place, sorts neighbors, and isolates salts", () => {
  const rawMine = [
    {
      id: "m1",
      time: 1_700_000_000_000,
      day: "2025-05-01",
      latitude: 37.5665,
      longitude: 126.978,
      place: "광화문",
      category: "공원",
    },
  ];
  const rawTheirs = [
    {
      id: "t1",
      time: 1_700_000_900_000, // 15 min later
      day: "2025-05-01",
      latitude: 37.5667,
      longitude: 126.9781,
      place: "광화문".normalize("NFD"),
      category: "공원",
    },
    {
      id: "t2",
      time: 1_700_000_900_000,
      day: "2025-05-01",
      latitude: 35.1587,
      longitude: 129.1604,
      place: "해운대",
      category: "바다",
    },
  ];

  const saltA = "a".repeat(64);
  const saltB = "b".repeat(64);
  const mineA = prepareBlindedBucketedRecords(rawMine, saltA, { mode: "geohash", precision: 7 });
  const theirsA = prepareBlindedBucketedRecords(rawTheirs, saltA, { mode: "geohash", precision: 7 });
  const mineB = prepareBlindedBucketedRecords(rawMine, saltB, { mode: "geohash", precision: 7 });

  assert.equal("latitude" in mineA[0], false);
  assert.equal("longitude" in mineA[0], false);
  assert.equal("place" in mineA[0], false);
  assert.match(mineA[0].bucket, /^[a-f0-9]{32}$/);
  assert.match(mineA[0].placeToken, /^[a-f0-9]{32}$/);
  assert.deepEqual(mineA[0].neighbors, [...mineA[0].neighbors].sort());
  assert.notEqual(mineA[0].bucket, mineB[0].bucket);
  assert.notEqual(mineA[0].placeToken, mineB[0].placeToken);

  const matches = bucketCompare(mineA, theirsA, "hour");
  assert.equal(matches.length, 1);
  assert.equal(matches[0].mine, "m1");
  assert.equal(matches[0].other, "t1");
  assert.equal(matches[0].samePlace, true);

  // Cross-salt comparison finds zero matches
  assert.equal(bucketCompare(mineB, theirsA, "all").length, 0);

  // includeCategory: false strips category
  const noCat = prepareBlindedBucketedRecords(rawMine, saltA, { includeCategory: false });
  assert.equal("category" in noCat[0], false);

  // Grid mode blinded comparison works too
  const gridMine = prepareBlindedBucketedRecords(rawMine, saltA, { mode: "grid", cellMeters: 200 });
  const gridTheirs = prepareBlindedBucketedRecords(rawTheirs, saltA, { mode: "grid", cellMeters: 200 });
  assert.equal(gridMine[0].neighbors.length, 26);
  assert.equal(bucketCompare(gridMine, gridTheirs, "all").length, 1);
});

test("bucketDiscoveries finds 3 separated stops without coordinates and rejects adjacent repeats", () => {
  const salt = "c".repeat(64);
  const stops = [
    { id: "0", time: 1000, day: "2024-01-01", latitude: 37.5, longitude: 127.0, category: "책방" },
    { id: "1", time: 2000, day: "2024-01-01", latitude: 37.51, longitude: 127.01 },
    { id: "2", time: 3000, day: "2024-01-01", latitude: 37.52, longitude: 127.02 },
  ];
  const mine = prepareBlindedBucketedRecords(stops, salt);
  const theirs = prepareBlindedBucketedRecords(
    stops.map((s) => ({ ...s, time: s.time + 50000 })),
    salt,
  );
  const matches = bucketCompare(mine, theirs);
  const found = bucketDiscoveries(mine, theirs, matches);
  assert.deepEqual(found.route, ["0", "1", "2"]);
  assert.deepEqual(found.interests, ["책방"]);

  // Nearby stops within adjacent cells cannot form a 3-stop route
  const closeStops = [
    { id: "0", time: 1000, day: "2024-01-01", latitude: 37.5, longitude: 127.0 },
    { id: "1", time: 2000, day: "2024-01-01", latitude: 37.5001, longitude: 127.0001 },
    { id: "2", time: 3000, day: "2024-01-01", latitude: 37.5002, longitude: 127.0002 },
  ];
  const closeMine = prepareBlindedBucketedRecords(closeStops, salt);
  const closeTheirs = prepareBlindedBucketedRecords(
    closeStops.map((s) => ({ ...s, time: s.time + 50000 })),
    salt,
  );
  assert.deepEqual(
    bucketDiscoveries(closeMine, closeTheirs, bucketCompare(closeMine, closeTheirs)).route,
    [],
  );

  // Overlap helper
  const farMine = prepareBlindedBucketedRecords(
    [{ id: "far", time: 1000, day: "2024-01-01", latitude: 35.1587, longitude: 129.1604 }],
    salt,
  );
  assert.equal(bucketRecordsOverlap(mine[0], theirs), true);
  assert.equal(bucketRecordsOverlap(farMine[0], closeTheirs), false);
});

test("buildInviteLink and parseInviteLink keep salt strictly in URL fragment", () => {
  const salt = generateRoomSalt(32);
  const id = "0123456789abcdef01234567";
  const link = buildInviteLink({
    server: "https://compare.example.com",
    id,
    protocol: "v2",
    bucketMode: "blinded",
    salt,
  });
  const [beforeHash, hash] = link.split("#");
  assert.ok(!beforeHash.includes(salt));
  assert.ok(hash.includes("salt="));

  const parsed = parseInviteLink(link);
  assert.deepEqual(parsed, {
    server: "https://compare.example.com",
    code: id,
    protocol: "v2",
    bucketMode: "blinded",
    salt,
  });

  assert.deepEqual(parseInviteLink(id), { code: id });
});

test("createSqliteRoomStore persists rooms, enforces atomic join & photo limits, and sweeps expired rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "pic-sqlite-"));
  const dbPath = join(dir, "rooms.sqlite");
  try {
    const store1 = createSqliteRoomStore({ path: dbPath, maxRooms: 2, maxTotalRecords: 5 });
    assert.equal(store1.stats().engine, "sqlite");

    const hostRec = { id: "h0", time: 1000, day: "2025-05-01", bucket: "a".repeat(32), neighbors: [] };
    assert.equal(
      store1.createRoom("r1", {
        id: "r1",
        protocol: "v2",
        bucketMode: "blinded",
        expires: Date.now() + 60_000,
        version: 1,
        dataVersion: 1,
        people: [{ key: "hk", list: [hostRec, { ...hostRec, id: "h1" }], photos: new Map() }],
      }),
      "ok",
    );
    assert.equal(store1.size(), 1);
    assert.equal(store1.totalRecords(), 2);

    // Atomic join succeeds once, then conflicts
    const guestRec = { id: "g0", time: 2000, day: "2025-05-01", bucket: "a".repeat(32), neighbors: [] };
    assert.equal(
      store1.tryJoin("r1", { key: "gk", list: [guestRec], photos: new Map() }, 5, Date.now()),
      "ok",
    );
    assert.equal(
      store1.tryJoin("r1", { key: "gk2", list: [guestRec], photos: new Map() }, 5, Date.now()),
      "conflict",
    );

    // Capacity check prevents exceeding maxTotalRecords
    assert.equal(
      store1.createRoom("r2", {
        id: "r2",
        protocol: "v1",
        expires: Date.now() + 60_000,
        version: 1,
        dataVersion: 1,
        people: [{ key: "hk2", list: [hostRec, hostRec, hostRec], photos: new Map() }],
      }),
      "capacity",
    );

    // Photo limit & version bump without bumping dataVersion
    assert.equal(store1.setPhoto("r1", "guest", "p0", "/9j/1", 1), "ok");
    assert.equal(store1.setPhoto("r1", "guest", "p1", "/9j/2", 1), "limit");
    assert.equal(store1.setPhoto("r1", "guest", "p0", "/9j/updated", 1), "ok");
    const vBefore = store1.get("r1");
    assert.equal(vBefore.version, 4);
    assert.equal(vBefore.dataVersion, 2);
    store1.close();

    // Reopen simulates server restart
    const store2 = createSqliteRoomStore({ path: dbPath, maxRooms: 2, maxTotalRecords: 5 });
    const loaded = store2.get("r1");
    assert.equal(loaded.protocol, "v2");
    assert.equal(loaded.bucketMode, "blinded");
    assert.equal(loaded.people.length, 2);
    assert.equal(loaded.people[1].photos.get("p0"), "/9j/updated");

    // Expiry sweep deletes room and cascades
    assert.equal(store2.sweep(Date.now() + 120_000), 1);
    assert.equal(store2.size(), 0);
    assert.equal(store2.totalRecords(), 0);
    store2.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("v2 server endpoints enforce zero-coordinate contract, survive SQLite restart, and stay compatible with v1", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pic-v2-"));
  const dbPath = join(dir, "server.sqlite");
  let server1;
  let server1Closed = false;
  let server2;
  t.after(async () => {
    if (server1 && !server1Closed) {
      server1Closed = true;
      server1.closeAllConnections?.();
      await new Promise((ok) => server1.close(ok));
    }
    if (server2) {
      server2.closeAllConnections?.();
      await new Promise((ok) => server2.close(ok));
    }
    rmSync(dir, { recursive: true, force: true });
  });

  const salt = generateRoomSalt(32);
  const rawMine = [
    { id: "0", time: 1_700_000_000_000, day: "2024-01-01", latitude: 37.5, longitude: 127.0, place: "서촌책방", category: "책방" },
    { id: "1", time: 1_700_003_600_000, day: "2024-01-01", latitude: 37.51, longitude: 127.01, place: "경복궁" },
    { id: "2", time: 1_700_007_200_000, day: "2024-01-01", latitude: 37.52, longitude: 127.02, place: "북촌" },
  ];
  const rawTheirs = rawMine.map((r, i) => ({
    ...r,
    id: String(i),
    time: r.time + 86_400_000 * 365,
    day: "2025-01-01",
  }));

  const mineBlinded = prepareBlindedBucketedRecords(rawMine, salt);
  const theirsBlinded = prepareBlindedBucketedRecords(rawTheirs, salt);

  // Start server #1 backed by SQLite
  server1 = makeServer({ store: createSqliteRoomStore({ path: dbPath }) });
  await new Promise((ok) => server1.listen(0, "127.0.0.1", ok));
  const base1 = "http://127.0.0.1:" + server1.address().port;

  // Health reports sqlite & v1/v2 protocols
  const health = await (await fetch(base1 + "/health")).json();
  assert.equal(health.store, "sqlite");
  assert.deepEqual(health.protocols, ["v1", "v2"]);

  // Reject raw coordinates in v2
  const rejectCoords = await fetch(base1 + "/v2/rooms", {
    method: "POST",
    body: JSON.stringify({
      bucketMode: "geohash",
      records: [{ ...prepareBucketedRecords(rawMine.slice(0, 1))[0], latitude: 37.5 }],
    }),
  });
  assert.equal(rejectCoords.status, 400);

  // Reject plaintext place in blinded mode
  const rejectPlace = await fetch(base1 + "/v2/rooms", {
    method: "POST",
    body: JSON.stringify({
      bucketMode: "blinded",
      records: [{ ...mineBlinded[0], place: "서촌책방" }],
    }),
  });
  assert.equal(rejectPlace.status, 400);

  // Reject non-hex bucket token in blinded mode
  const rejectToken = await fetch(base1 + "/v2/rooms", {
    method: "POST",
    body: JSON.stringify({
      bucketMode: "blinded",
      records: [{ ...mineBlinded[0], bucket: "wydm9q7" }],
    }),
  });
  assert.equal(rejectToken.status, 400);

  // Create blinded v2 room and join
  const host = await (
    await fetch(base1 + "/v2/rooms", {
      method: "POST",
      body: JSON.stringify({ bucketMode: "blinded", records: mineBlinded }),
    })
  ).json();
  assert.equal(host.protocol, "v2");
  assert.equal(host.bucketMode, "blinded");

  // Cross-protocol calls rejected
  assert.equal((await fetch(`${base1}/rooms/${host.id}`)).status, 400);

  // Mismatched bucketMode on join rejected
  assert.equal(
    (
      await fetch(`${base1}/v2/rooms/${host.id}/join`, {
        method: "POST",
        body: JSON.stringify({
          bucketMode: "geohash",
          records: prepareBucketedRecords(rawTheirs),
        }),
      })
    ).status,
    400,
  );

  const guest = await (
    await fetch(`${base1}/v2/rooms/${host.id}/join`, {
      method: "POST",
      body: JSON.stringify({ bucketMode: "blinded", records: theirsBlinded }),
    })
  ).json();

  // Share a matching photo before restart
  assert.equal(
    (
      await fetch(`${base1}/v2/rooms/${host.id}/photo`, {
        method: "POST",
        headers: { Authorization: "Bearer " + guest.key },
        body: JSON.stringify({ id: "0", image: "/9j/abcd" }),
      })
    ).status,
    200,
  );

  // Close server #1 (simulate restart)
  server1Closed = true;
  server1.closeAllConnections?.();
  await new Promise((ok) => server1.close(ok));

  // Start server #2 pointing at the same SQLite database
  server2 = makeServer({ store: createSqliteRoomStore({ path: dbPath }) });
  await new Promise((ok) => server2.listen(0, "127.0.0.1", ok));
  const base2 = "http://127.0.0.1:" + server2.address().port;

  // Room, matches, route, interests, and shared photo survived restart
  const res = await fetch(`${base2}/v2/rooms/${host.id}?filter=all`, {
    headers: { Authorization: "Bearer " + host.key },
  });
  assert.equal(res.status, 200);
  const etag = res.headers.get("etag");
  assert.ok(etag);
  const body = await res.json();
  assert.equal(body.joined, true);
  assert.equal(body.protocol, "v2");
  assert.equal(body.bucketMode, "blinded");
  assert.equal(body.matches.length, 3);
  assert.equal(body.matches.every((m) => m.samePlace), true);
  assert.deepEqual(body.interests, ["책방"]);
  assert.deepEqual(body.route, ["0", "1", "2"]);
  assert.equal(body.photos["0"], "/9j/abcd");

  // Strict privacy invariant on v2 response
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes("latitude"));
  assert.ok(!serialized.includes("longitude"));
  assert.ok(!serialized.includes("neighbors"));
  assert.ok(!serialized.includes("서촌책방"));
  assert.ok(!serialized.includes("경복궁"));

  // ETag / 304 works on v2
  const res304 = await fetch(`${base2}/v2/rooms/${host.id}?filter=all`, {
    headers: {
      Authorization: "Bearer " + host.key,
      "If-None-Match": etag,
    },
  });
  assert.equal(res304.status, 304);

  // Reject photo for non-existent id
  const badPhoto = await fetch(`${base2}/v2/rooms/${host.id}/photo`, {
    method: "POST",
    headers: { Authorization: "Bearer " + guest.key },
    body: JSON.stringify({ id: "999", image: "/9j/abcd" }),
  });
  assert.equal(badPhoto.status, 400);

  // Delete v2 room cleans up
  assert.equal(
    (
      await fetch(`${base2}/v2/rooms/${host.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + host.key },
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await fetch(`${base2}/v2/rooms/${host.id}`, {
        headers: { Authorization: "Bearer " + guest.key },
      })
    ).status,
    404,
  );
});

test("v2 geohash/grid modes and legacy 8-method custom store remain supported", async (t) => {
  const backing = createMemoryRoomStore();
  // Strip optional atomic methods to simulate a legacy custom store
  const legacyStore = {
    get: (id) => backing.get(id),
    set: (id, r) => backing.set(id, r),
    delete: (id) => backing.delete(id),
    has: (id) => backing.has(id),
    size: () => backing.size(),
    totalRecords: () => backing.totalRecords(),
    sweep: (now) => backing.sweep(now),
    stats: () => ({ rooms: backing.size(), totalRecords: backing.totalRecords() }),
  };
  const server = makeServer({ store: legacyStore });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;

  // Geohash v2 room on legacy store
  const p = { id: "0", time: 1_700_000_000_000, day: "2025-05-01", latitude: 35.1587, longitude: 129.1604, place: "해운대" };
  const host = await (
    await fetch(base + "/v2/rooms", {
      method: "POST",
      body: JSON.stringify({
        bucketMode: "grid",
        records: prepareBucketedRecords([p], { mode: "grid", cellMeters: 200 }),
      }),
    })
  ).json();
  await fetch(`${base}/v2/rooms/${host.id}/join`, {
    method: "POST",
    body: JSON.stringify({
      bucketMode: "grid",
      records: prepareBucketedRecords([{ ...p, time: p.time + 1000 }], {
        mode: "grid",
        cellMeters: 200,
      }),
    }),
  });
  const res = await (
    await fetch(`${base}/v2/rooms/${host.id}`, {
      headers: { Authorization: "Bearer " + host.key },
    })
  ).json();
  assert.equal(res.matches.length, 1);
  assert.equal(res.matches[0].samePlace, true);

  // Non-overlapping photo rejected in v2
  const farRec = prepareBucketedRecords(
    [{ ...p, id: "far", latitude: 37.5, longitude: 127.0 }],
    { mode: "grid", cellMeters: 200 },
  );
  const host2 = await (
    await fetch(base + "/v2/rooms", {
      method: "POST",
      body: JSON.stringify({ bucketMode: "grid", records: farRec }),
    })
  ).json();
  const guest2 = await (
    await fetch(`${base}/v2/rooms/${host2.id}/join`, {
      method: "POST",
      body: JSON.stringify({
        bucketMode: "grid",
        records: prepareBucketedRecords([p], { mode: "grid", cellMeters: 200 }),
      }),
    })
  ).json();
  const rejectPhoto = await fetch(`${base}/v2/rooms/${host2.id}/photo`, {
    method: "POST",
    headers: { Authorization: "Bearer " + guest2.key },
    body: JSON.stringify({ id: "0", image: "/9j/abcd" }),
  });
  assert.equal(rejectPhoto.status, 400);
});
