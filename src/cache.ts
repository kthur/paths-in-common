import * as SQLite from "expo-sqlite";
import Storage from "@react-native-async-storage/async-storage";
import type { Photo } from "./library";
import { computeVaultYearStats, type VaultYearStat } from "./vault-logic.mjs";

const connection = SQLite.openDatabaseAsync("photos.db").then(async (db) => {
  await db.execAsync(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS cache(id TEXT PRIMARY KEY, modified REAL, data TEXT);
    CREATE TABLE IF NOT EXISTS chunks(name TEXT, part INTEGER, data TEXT, PRIMARY KEY(name,part));
    CREATE TABLE IF NOT EXISTS keepsakes(id TEXT PRIMARY KEY, year TEXT NOT NULL, time INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_keepsakes_year_time ON keepsakes(year, time);`);
  return db;
});

let keepsakesMigration: Promise<void> | null = null;

async function ensureKeepsakesMigrated() {
  if (!keepsakesMigration) {
    keepsakesMigration = (async () => {
      const db = await connection;
      const legacy = await Storage.getItem("keepsakes");
      if (!legacy) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(legacy);
      } catch {
        await Storage.removeItem("keepsakes");
        return;
      }
      if (Array.isArray(parsed) && parsed.length > 0) {
        await db.withExclusiveTransactionAsync(async (tx) => {
          for (const item of parsed) {
            if (!item || typeof item !== "object") continue;
            const photo = item as Photo;
            if (typeof photo.id !== "string" || !photo.id) continue;
            const year =
              typeof photo.day === "string" ? photo.day.slice(0, 4) : "";
            const time = Number.isFinite(photo.time) ? photo.time : 0;
            await tx.runAsync(
              "INSERT OR IGNORE INTO keepsakes (id, year, time, data) VALUES (?, ?, ?, ?)",
              photo.id,
              year,
              time,
              JSON.stringify(photo),
            );
          }
        });
      }
      await Storage.removeItem("keepsakes");
    })().catch((err) => {
      keepsakesMigration = null;
      throw err;
    });
  }
  return keepsakesMigration;
}

export async function cachedPage(ids: string[]) {
  const db = await connection;
  const rows = await db.getAllAsync<{
    id: string;
    modified: number;
    data: string;
  }>(
    "SELECT * FROM cache WHERE id IN (" + ids.map(() => "?").join(",") + ")",
    ids,
  );
  return new Map(
    rows.map((r) => [
      r.id,
      { modified: r.modified, photo: JSON.parse(r.data) as Photo },
    ]),
  );
}
export async function savePage(rows: [string, number, string][]) {
  if (!rows.length) return;
  const db = await connection;
  await db.runAsync(
    "INSERT OR REPLACE INTO cache VALUES " +
      rows.map(() => "(?,?,?)").join(","),
    rows.flat(),
  );
}
export async function saveList(name: string, items: Photo[], meta: object) {
  const db = await connection;
  await db.withExclusiveTransactionAsync(async (tx) => {
    await tx.runAsync("DELETE FROM chunks WHERE name=?", name);
    await tx.runAsync(
      "INSERT INTO chunks VALUES (?,0,?)",
      name,
      JSON.stringify(meta),
    );
    for (let i = 0; i < items.length; i += 250)
      await tx.runAsync(
        "INSERT INTO chunks VALUES (?,?,?)",
        name,
        1 + i / 250,
        JSON.stringify(items.slice(i, i + 250)),
      );
  });
  await Storage.removeItem(name);
}
export async function loadList(name: string) {
  const db = await connection;
  const items: Photo[] = [];
  let meta;
  for await (const row of db.getEachAsync<{ part: number; data: string }>(
    "SELECT part,data FROM chunks WHERE name=? ORDER BY part",
    name,
  )) {
    if (!row.part) meta = JSON.parse(row.data);
    else items.push(...JSON.parse(row.data));
  }
  if (meta) return { ...meta, [name === "room" ? "list" : "photos"]: items };
  const old = await Storage.getItem(name);
  return old ? JSON.parse(old) : null;
}
export async function removeList(name: string) {
  await (await connection).runAsync("DELETE FROM chunks WHERE name=?", name);
  await Storage.removeItem(name);
}

export async function loadKeepsakes(year?: string): Promise<Photo[]> {
  await ensureKeepsakesMigrated();
  const db = await connection;
  const rows = year
    ? await db.getAllAsync<{ data: string }>(
        "SELECT data FROM keepsakes WHERE year = ? ORDER BY time ASC",
        year,
      )
    : await db.getAllAsync<{ data: string }>(
        "SELECT data FROM keepsakes ORDER BY time ASC",
      );
  return rows.map((r) => JSON.parse(r.data) as Photo);
}

export async function saveKeepsakes(items: Photo[]): Promise<void> {
  await ensureKeepsakesMigrated();
  if (!items.length) return;
  const db = await connection;
  await db.withExclusiveTransactionAsync(async (tx) => {
    for (const photo of items) {
      if (!photo?.id) continue;
      const year = typeof photo.day === "string" ? photo.day.slice(0, 4) : "";
      const time = Number.isFinite(photo.time) ? photo.time : 0;
      await tx.runAsync(
        "INSERT OR REPLACE INTO keepsakes (id, year, time, data) VALUES (?, ?, ?, ?)",
        photo.id,
        year,
        time,
        JSON.stringify(photo),
      );
    }
  });
}

export async function vaultYearStats(): Promise<VaultYearStat[]> {
  const all = await loadKeepsakes();
  return computeVaultYearStats(all);
}

export async function removeKeepsakeYear(year: string): Promise<void> {
  await ensureKeepsakesMigrated();
  const db = await connection;
  await db.runAsync("DELETE FROM keepsakes WHERE year = ?", year);
}
