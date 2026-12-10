import test from "node:test";
import assert from "node:assert/strict";
import { discoveries } from "../src/discovery.mjs";
import { compare } from "../src/compare.mjs";
const route = [0, 1, 2].map((n) => ({
  id: String(n),
  latitude: 35 + n / 100,
  longitude: 129,
  time: 10000 * n,
  day: "2020-01-01",
  category: n === 1 ? "책방" : undefined,
}));
test("three distinct stops in the same order, and only matching interest labels", () => {
  const other = route.map((p) => ({ ...p, time: p.time + 50000 }));
  const out = discoveries(route, other, compare(route, other));
  assert.deepEqual(out.route, ["0", "1", "2"]);
  assert.deepEqual(out.interests, ["책방"]);
  assert.deepEqual(
    discoveries(
      route,
      other,
      compare(
        route,
        other.map((p) => ({ ...p, time: -p.time })),
      ),
    ).route,
    [],
  );
  assert.deepEqual(discoveries(route, [], []).interests, []);
});
