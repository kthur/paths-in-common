import test from "node:test";
import assert from "node:assert/strict";
import { compare } from "../src/compare.mjs";
import { parseVisits } from "../src/timeline.mjs";
import { makeServer } from "../server/index.mjs";
const a = {
  id: "0",
  time: 1,
  day: "2018-05-01",
  latitude: 35.15,
  longitude: 129.11,
};
const b = { ...a, time: 1900000000000, day: "2024-06-12" };
test("nearby photos can be years apart; date and hour filter separately", () => {
  assert.equal(compare([a], [b]).length, 1);
  assert.equal(compare([a], [b], "hour").length, 0);
  assert.equal(compare([a], [b], "day").length, 0);
  assert.equal(compare([a], [{ ...b, latitude: 35.2 }]).length, 0);
});
test("Google mobile and legacy visits exclude invalid locations", () => {
  const duration = {
    startTime: "2020-01-01T10:00Z",
    endTime: "2020-01-01T11:00Z",
  };
  const segment = {
    ...duration,
    visit: { topCandidate: { placeLocation: { latLng: "35.1°, 129.1°" } } },
  };
  assert.equal(parseVisits({ semanticSegments: [segment] }).length, 1);
  assert.equal(
    parseVisits([
      {
        ...duration,
        visit: { topCandidate: { placeLocation: "geo:35.1,129.1" } },
      },
    ]).length,
    1,
  );
  assert.equal(
    parseVisits({
      timelineObjects: [
        {
          placeVisit: {
            duration: {
              startTimestamp: duration.startTime,
              endTimestamp: duration.endTime,
            },
            location: { latitudeE7: 350000000, longitudeE7: 1290000000 },
          },
        },
      ],
    }).length,
    1,
  );
  assert.equal(parseVisits([{}]).length, 0);
});
test("invitation admits one guest, hides unmatched records, shares and revokes chosen photo", async (t) => {
  const server = makeServer();
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const req = (path, method = "GET", key = "", data) =>
    fetch(base + path, {
      method,
      headers: { Authorization: "Bearer " + key },
      body: data ? JSON.stringify(data) : undefined,
    });
  const host = await (await req("/rooms", "POST", "", { records: [a] })).json();
  const path = "/rooms/" + host.id;
  assert.equal((await req(path)).status, 403);
  const guest = await (
    await req(path + "/join", "POST", "", {
      records: [b, { ...b, id: "1", latitude: 20 }],
    })
  ).json();
  assert.equal(
    (await req(path + "/join", "POST", "", { records: [b] })).status,
    409,
  );
  const result = await (await req(path, "GET", host.key)).json();
  assert.equal(result.matches.length, 1);
  assert.ok(!JSON.stringify(result).includes("latitude"));
  assert.deepEqual(result.photos, {});
  assert.equal(
    (
      await req(path + "/photo", "POST", guest.key, {
        id: "1",
        image: "/9j/abcd",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await req(path + "/photo", "POST", guest.key, {
        id: "0",
        image: "/9j/abcd",
      })
    ).status,
    200,
  );
  assert.equal(
    (await (await req(path, "GET", host.key)).json()).photos["0"],
    "/9j/abcd",
  );
  await req(path + "/photo", "POST", guest.key, { id: "0", image: null });
  assert.deepEqual(
    (await (await req(path, "GET", host.key)).json()).photos,
    {},
  );
  await req(path, "DELETE", host.key);
  assert.equal((await req(path, "GET", guest.key)).status, 404);
});
