import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { Image } from "react-native";
import type { Photo } from "./library";
import { posterHtml } from "./poster.mjs";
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
const escape = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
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
  rows: { photo: Photo; otherDay?: string; otherImage?: string }[],
  message: string,
  print = false,
) {
  if (!rows.length) throw Error("앨범에 넣을 사진을 선택해 주세요.");
  const pages = [];
  for (const { photo, otherDay, otherImage } of rows.slice(0, 12)) {
    const myImage = await thumbnail(photo.uri);
    const pic = (b: string, day: string) =>
      '<figure><img src="data:image/jpeg;base64,' +
      b +
      '"><figcaption>' +
      escape(day) +
      "</figcaption></figure>";
    pages.push(
      "<section>" +
        pic(myImage, photo.day) +
        (otherImage ? pic(otherImage, otherDay || "") : "") +
        "</section>",
    );
  }
  const html =
    '<html><meta charset="utf-8"><style>body{font-family:sans-serif;color:#22372e;padding:24px}section{display:flex;break-inside:avoid}figure{flex:1;margin:8px}img{width:100%;max-height:340px;object-fit:contain}figcaption{margin:8px}p{white-space:pre-wrap}</style><h1>우리의 발자국</h1><p>' +
    escape(message) +
    "</p>" +
    pages.join("") +
    "</html>";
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
