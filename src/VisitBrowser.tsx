import React, { useMemo, useState } from "react";
import { Text, View } from "react-native";
import { dateKey, type Photo } from "./library";
import type { Visit } from "./timeline.mjs";
import { MapPanel } from "./MapPanel";
import { Button, s } from "./ui";

export function VisitBrowser({
  visits,
  photos,
  openPhoto,
  clear,
}: {
  visits: Visit[];
  photos: Photo[];
  openPhoto: (i: number) => void;
  clear: () => void;
}) {
  const [index, setIndex] = useState(0);
  const active = Math.min(index, visits.length - 1);
  const visit = visits[active];
  const points = useMemo(
    () =>
      visits
        .slice(Math.max(0, active - 20), active + 21)
        .map((v, i) => ({
          id: String(i),
          time: v.start,
          day: dateKey(v.start),
          title: "방문 기록",
          uri: "",
          point: v.point,
        })),
    [visits, active],
  );
  if (!visit) return null;
  const first = Math.max(0, active - 20);
  const near = photos
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.time >= visit.start && p.time <= visit.end);
  return (
    <View style={s.card}>
      <Text style={s.sub}>타임라인 방문지</Text>
      <Text style={s.small}>
        {active + 1} / {visits.length} ·{" "}
        {new Date(visit.start).toLocaleString()} ~{" "}
        {new Date(visit.end).toLocaleTimeString()}
      </Text>
      <MapPanel
        photos={points}
        index={active - first}
        onMarker={(i) => setIndex(first + i)}
      />
      <View style={s.row}>
        <Button
          label="이전 방문지"
          disabled={active === 0}
          onPress={() => setIndex(active - 1)}
        />
        <Button
          label="다음 방문지"
          disabled={active + 1 === visits.length}
          onPress={() => setIndex(active + 1)}
        />
      </View>
      {near.length ? (
        <View style={s.row}>
          {near.map(({ p, i }) => (
            <Button key={p.id} label={p.title} onPress={() => openPhoto(i)} />
          ))}
        </View>
      ) : (
        <Text style={s.small}>이 방문 중 촬영한 사진이 없어요.</Text>
      )}
      <Button label="가져온 방문 기록 지우기" onPress={clear} />
    </View>
  );
}
