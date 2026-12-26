import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { dateKey, type Photo } from "./library";
import type { Visit } from "./timeline.mjs";
import { MapPanel } from "./MapPanel";
import { Button, colors, s } from "./ui";

type VisitFilter = "all" | "with_photos" | "without_photos";

function formatStayDuration(start: number, end: number) {
  const mins = Math.max(0, Math.round((end - start) / 60000));
  if (mins < 1) return "1분 미만 머무름";
  const hours = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hours === 0) return mins + "분 머무름";
  if (rem === 0) return hours + "시간 머무름";
  return hours + "시간 " + rem + "분 머무름";
}

export function VisitBrowser({
  visits,
  onTouch,
  photos,
  openPhoto,
  clear,
}: {
  visits: Visit[];
  onTouch: (active: boolean) => void;
  photos: Photo[];
  openPhoto: (i: number) => void;
  clear: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [filter, setFilter] = useState<VisitFilter>("all");
  const [showRoute, setShowRoute] = useState(true);

  const visitEntries = useMemo(
    () =>
      visits.map((visit, originalIndex) => {
        const near = photos
          .map((p, i) => ({ p, i }))
          .filter(({ p }) => p.time >= visit.start && p.time <= visit.end);
        return { visit, originalIndex, near };
      }),
    [visits, photos],
  );

  const filtered = useMemo(() => {
    if (filter === "with_photos")
      return visitEntries.filter((entry) => entry.near.length > 0);
    if (filter === "without_photos")
      return visitEntries.filter((entry) => entry.near.length === 0);
    return visitEntries;
  }, [visitEntries, filter]);

  const points = useMemo<Photo[]>(
    () =>
      filtered.map(({ visit, originalIndex, near }) => ({
        id: String(originalIndex),
        time: visit.start,
        day: dateKey(visit.start),
        title: near.length ? "방문 기록 (" + near.length + "장)" : "방문 기록",
        uri: "",
        point: visit.point,
      })),
    [filtered],
  );

  if (visits.length === 0) return null;

  const active = filtered.length > 0 ? Math.min(index, filtered.length - 1) : 0;
  const current = filtered[active];

  return (
    <View style={s.card}>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={s.sub}>타임라인 방문지</Text>
        <Button
          primary={showRoute}
          label="방문 경로"
          onPress={() => setShowRoute((v) => !v)}
        />
      </View>
      <View style={s.row}>
        {(
          [
            ["all", "전체"],
            ["with_photos", "사진 있음"],
            ["without_photos", "사진 없음"],
          ] as const
        ).map(([key, label]) => (
          <Button
            key={key}
            primary={filter === key}
            label={label}
            onPress={() => {
              setFilter(key);
              setIndex(0);
            }}
          />
        ))}
      </View>
      {current ? (
        <>
          <Text style={s.small}>
            {active + 1} / {filtered.length} ·{" "}
            {new Date(current.visit.start).toLocaleString()} ~{" "}
            {new Date(current.visit.end).toLocaleTimeString()}
          </Text>
          <View style={s.row}>
            <View
              style={{
                backgroundColor: colors.light,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
              }}
            >
              <Text style={[s.small, { color: colors.ink, fontWeight: "700" }]}>
                {formatStayDuration(current.visit.start, current.visit.end)}
              </Text>
            </View>
            <View
              style={{
                backgroundColor: colors.paper,
                borderWidth: 1,
                borderColor: colors.line,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: 999,
              }}
            >
              <Text style={[s.small, { color: colors.ink, fontWeight: "700" }]}>
                촬영 사진 {current.near.length}장
              </Text>
            </View>
          </View>
          <MapPanel
            onTouch={onTouch}
            photos={points}
            index={active}
            showRoute={showRoute}
            onMarker={(i) => setIndex(i)}
          />
          <View style={s.row}>
            <Button
              label="이전 방문지"
              disabled={active === 0}
              onPress={() => setIndex(active - 1)}
            />
            <Button
              label="다음 방문지"
              disabled={active + 1 >= filtered.length}
              onPress={() => setIndex(active + 1)}
            />
          </View>
          {current.near.length ? (
            <View style={s.row}>
              {current.near.map(({ p, i }) => (
                <Button key={p.id} label={p.title} onPress={() => openPhoto(i)} />
              ))}
            </View>
          ) : (
            <Text style={s.small}>이 방문 중 촬영한 사진이 없어요.</Text>
          )}
        </>
      ) : (
        <Text style={s.small}>선택한 조건에 맞는 방문 기록이 없어요.</Text>
      )}
      <Button label="가져온 방문 기록 지우기" onPress={clear} />
    </View>
  );
}
