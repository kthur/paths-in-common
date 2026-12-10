import * as Media from "expo-media-library";
import { PermissionsAndroid, Platform } from "react-native";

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
  onProgress: (n: number) => void,
) {
  if (
    (start && !validDay(start)) ||
    (end && !validDay(end)) ||
    (start && end && start > end)
  )
    throw Error("기간을 YYYY-MM-DD 형식과 날짜 순서에 맞춰 주세요.");
  const until = end ? new Date(end + "T00:00:00") : undefined;
  if (until) until.setDate(until.getDate() + 1);
  const out: Photo[] = [];
  let after: string | undefined;
  for (;;) {
    const page: Media.PagedInfo<Media.Asset> = await Media.getAssetsAsync({
      album,
      after,
      first: 60,
      mediaType: "photo",
      sortBy: [[Media.SortBy.creationTime, true]],
      createdAfter: start
        ? new Date(start + "T00:00:00").getTime() - 1
        : undefined,
      createdBefore: until?.getTime(),
    });
    for (let i = 0; i < page.assets.length; i += 8) {
      const group = await Promise.all(
        page.assets.slice(i, i + 8).map(async (asset) => {
          const info = await Media.getAssetInfoAsync(asset, {
            shouldDownloadFromNetwork: false,
          }).catch(() => null);
          const point = info?.location;
          return {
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
        }),
      );
      out.push(...group);
    }
    onProgress(out.length);
    if (!page.hasNextPage) break;
    if (out.length >= 500)
      throw Error(
        "한 번에 500장까지 볼 수 있어요. 앨범이나 기간을 좁혀 주세요.",
      );
    after = page.endCursor;
  }
  if (out.length > 500)
    throw Error("기간을 좁혀 사진 500장 이하를 선택해 주세요.");
  return out.sort((a, b) => a.time - b.time);
}
