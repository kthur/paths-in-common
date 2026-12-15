import test from "node:test";
import assert from "node:assert/strict";
import { compare } from "../src/compare.mjs";
test("100000 chronological photos at one location", () => {
  const photos = Array.from({ length: 100000 }, (_, i) => ({
    time: i,
    id: String(i),
    latitude: 37,
    longitude: 126,
    day: "2026-12-15",
  }));
  const result = compare(photos, photos);
  assert.equal(result.length, photos.length);
  assert.equal(result.at(-1).other, "99999");
});
test("nearby photos across 180 degrees", () => {
  const p = { time: 1, id: "a", latitude: 0, longitude: 179.9999 };
  assert.equal(compare([p], [{ ...p, longitude: -179.9999 }]).length, 1);
});
