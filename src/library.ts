import * as Media from "expo-media-library";
import { PermissionsAndroid, Platform } from "react-native";

import { cachedPage, savePage } from "./cache";
export type Point = { latitude: number; longitude: number };
export type Photo = {
  id: string;
  uri: string;
  time: number;
  day: string;
  title: string;
  point?: Point;
  inferred?: boolean;
  place?: string;
  category?: string;
};
export function dateKey(time: number) {
  const d = new Date(time);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function validDay(day: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    dateKey(new Date(day + "T12:00:00").getTime()) === day
  );
}
export async function albums() {
  const perm = await Media.requestPermissionsAsync(false, ["photo"]);
  if (!perm.granted) throw Error("설정에서 사진 접근을 허용해 주세요.");
  if (Platform.OS === "android" && Number(Platform.Version) >= 29)
    await PermissionsAndroid.request(
      PermissionsAndroid.PERMISSIONS.ACCESS_MEDIA_LOCATION,
    );
  return Media.getAlbumsAsync({ includeSmartAlbums: true });
}
export async function readPhotos(
  album: string | undefined,
  start: string,
  end: string,
  onProgress: (n: number, total: number) => void,
  previous: Photo[] = [],
) {
  if (
    (start && !validDay(start)) ||
    (end && !validDay(end)) ||
    (start && end && start > end)
  )
    throw Error("기간을 YYYY-MM-DD 형식과 날짜 순서에 맞춰 주세요.");
  const permission = await Media.getPermissionsAsync(false, ["photo"]);
  if (!permission.granted) throw Error("사진 접근 권한을 확인해 주세요.");
  const until = end ? new Date(end + "T00:00:00") : undefined;
  if (until) until.setDate(until.getDate() + 1);
  const out: Photo[] = [];
  const edits = new Map(previous.map((p) => [p.id, p]));
  const seen = new Set<string>();
  let after: string | undefined;
  for (;;) {
    const page: Media.PagedInfo<Media.Asset> = await Media.getAssetsAsync({
      album,
      after,
      first: 150,
      mediaType: "photo",
      sortBy: [[Media.SortBy.creationTime, true]],
      createdAfter: start
        ? new Date(start + "T00:00:00").getTime() - 1
        : undefined,
      createdBefore: until?.getTime(),
    });
    const cached = await cachedPage(page.assets.map((a) => a.id));
    const updates: [string, number, string][] = [];
    for (let i = 0; i < page.assets.length; i += 8) {
      const group = await Promise.all(
        page.assets.slice(i, i + 8).map(async (asset) => {
          const hit = cached.get(asset.id);
          if (
            hit &&
            hit.modified === asset.modificationTime &&
            hit.photo.time === asset.creationTime
          )
            return hit.photo;
          const info = await Media.getAssetInfoAsync(asset, {
            shouldDownloadFromNetwork: false,
          }).catch(() => null);
          const point = info?.location;
          const photo: Photo = {
            id: asset.id,
            uri: info?.localUri || asset.uri,
            time: asset.creationTime,
            day: dateKey(asset.creationTime),
            title: asset.filename,
            point:
              point &&
              Number.isFinite(point.latitude) &&
              Number.isFinite(point.longitude)
                ? point
                : undefined,
          };
          if (info)
            updates.push([
              asset.id,
              asset.modificationTime,
              JSON.stringify(photo),
            ]);
          return photo;
        }),
      );
      for (const p of group) {
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        const old = edits.get(p.id);
        if (old) {
          p.place = old.place;
          p.category = old.category;
          if (!p.point && old.inferred && old.time === p.time) {
            p.point = old.point;
            p.inferred = true;
          }
        }
        out.push(p);
      }
    }
    await savePage(updates);
    onProgress(out.length, page.totalCount);
    if (!page.hasNextPage) break;
    if (!page.endCursor || page.endCursor === after)
      throw Error("사진 목록을 다시 불러와 주세요.");
    after = page.endCursor;
  }
  return out.sort((a, b) => a.time - b.time);
}
