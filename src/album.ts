import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";
import type { Photo } from "./library";
import { posterHtml } from "./poster.mjs";
import { albumHtml, type AlbumHtmlEntry } from "./album-html.mjs";

export async function thumbnail(uri: string) {
  const [width, height] = await new Promise<[number, number]>((ok, no) =>
    Image.getSize(uri, (w, h) => ok([w, h]), no),
  );
  const size =
    width >= height
      ? { width: Math.min(width, 440) }
      : { height: Math.min(height, 440) };
  const result = await manipulateAsync(uri, [{ resize: size }], {
    compress: 0.52,
    format: SaveFormat.JPEG,
    base64: true,
  });
  if (!result.base64) throw Error("사진을 변환하지 못했어요.");
  return result.base64;
}

export async function makePoster(photos: Photo[], message: string) {
  const html = posterHtml(photos, message);
  const { uri } = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(uri, {
    mimeType: "application/pdf",
    UTI: "com.adobe.pdf",
    dialogTitle: "발자국 지도 포스터",
  });
}

export async function makeAlbum(
  rows: {
    photo: Photo;
    otherDay?: string;
    otherTime?: number;
    otherImage?: string;
    gapLabel?: string;
  }[],
  message: string,
  print = false,
) {
  if (!rows.length) throw Error("앨범에 넣을 사진을 선택해 주세요.");
  const entries: AlbumHtmlEntry[] = [];
  for (const row of rows.slice(0, 12)) {
    const myImage = await thumbnail(row.photo.uri);
    entries.push({
      photo: row.photo,
      myImage,
      otherDay: row.otherDay,
      otherTime: row.otherTime,
      otherImage: row.otherImage,
      gapLabel: row.gapLabel,
    });
  }
  const html = albumHtml(entries, message);
  if (print) {
    await Print.printAsync({ html });
    return;
  }
  const { uri } = await Print.printToFileAsync({ html });
  await Sharing.shareAsync(uri, {
    mimeType: "application/pdf",
    UTI: "com.adobe.pdf",
    dialogTitle: "기념 앨범 공유",
  });
}
