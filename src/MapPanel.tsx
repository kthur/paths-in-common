import React, { useEffect, useMemo, useRef, useState } from "react";
import { Linking, View } from "react-native";
import { WebView } from "react-native-webview";
import { Button, s } from "./ui";
import html from "./map-html";
import { buildRouteSegments } from "./history.mjs";
import type { Photo } from "./library";

export type MapPanelProps = {
  onTouch: (active: boolean) => void;
  expanded?: boolean;
  photos: Photo[];
  index: number;
  onMarker: (i: number) => void;
  showRoute?: boolean;
  height?: number;
};

export function MapPanel({
  expanded = false,
  photos,
  index,
  onMarker,
  onTouch,
  showRoute = false,
  height = 390,
}: MapPanelProps) {
  useEffect(() => () => onTouch(false), [onTouch]);
  const ref = useRef<WebView>(null);
  const [ready, setReady] = useState(false);
  const points = useMemo(
    () =>
      photos.flatMap((p, i) =>
        p.point ? [{ i, lat: p.point.latitude, lon: p.point.longitude }] : [],
      ),
    [photos],
  );
  useEffect(() => {
    if (!ready) return;
    for (let start = 0; start < Math.max(1, points.length); start += 2000) {
      const batch = points.slice(start, start + 2000);
      ref.current?.injectJavaScript(
        "window.addPoints(" +
          JSON.stringify(batch) +
          "," +
          (start === 0) +
          "," +
          (start + 2000 >= points.length) +
          ");true;",
      );
    }
  }, [points, ready]);
  const route = useMemo(
    () =>
      showRoute
        ? buildRouteSegments(photos).map((segment) =>
            segment.points.map((p) => ({ lat: p.lat, lon: p.lon })),
          )
        : [],
    [photos, showRoute],
  );
  useEffect(() => {
    if (!ready) return;
    ref.current?.injectJavaScript(
      "window.setRoute(" + JSON.stringify(route) + ");true;",
    );
  }, [route, ready]);
  useEffect(() => {
    if (ready)
      ref.current?.injectJavaScript("window.focusPhoto(" + index + ");true;");
  }, [points, index, ready]);
  const source = useMemo(
    () => ({ html, baseUrl: "https://paths-in-common.local/" }),
    [],
  );
  return (
    <View style={[{ gap: 8 }, expanded && { flex: 1 }]}>
      <View
        style={[
          { overflow: "hidden" },
          expanded ? { flex: 1 } : { height, borderRadius: 20 },
        ]}
        onTouchStart={() => onTouch(true)}
        onTouchEnd={(event) => {
          if (!event.nativeEvent.touches.length) onTouch(false);
        }}
        onTouchCancel={() => onTouch(false)}
      >
        <WebView
          ref={ref}
          nestedScrollEnabled
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          source={source}
          originWhitelist={["*"]}
          applicationNameForUserAgent="PathsInCommon/0.1 (github.com/kthur/paths-in-common)"
          onLoadEnd={() => setReady(true)}
          onShouldStartLoadWithRequest={(r) => {
            if (
              /^https:\/\/(www\.openstreetmap\.org|www\.arcgis\.com|github\.com)\//.test(
                r.url,
              )
            ) {
              void Linking.openURL(r.url);
              return false;
            }
            return true;
          }}
          onMessage={(e) => {
            const i = Number(e.nativeEvent.data);
            if (Number.isInteger(i) && photos[i]) onMarker(i);
          }}
        />
      </View>
      <View style={s.row}>
        <Button
          label="세계 전체"
          disabled={!ready}
          onPress={() =>
            ref.current?.injectJavaScript("window.worldView();true;")
          }
        />
        <Button
          label="전체 위치"
          disabled={!ready || !points.length}
          onPress={() =>
            ref.current?.injectJavaScript("window.photoView();true;")
          }
        />
        <Button
          label="선택 위치"
          disabled={!ready || !photos[index]?.point}
          onPress={() =>
            ref.current?.injectJavaScript(
              "window.focusPhoto(" + index + ");true;",
            )
          }
        />
      </View>
    </View>
  );
}
