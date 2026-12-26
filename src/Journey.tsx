import React, { useEffect, useMemo, useState } from "react";
import { AppState, Image, Modal, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { Photo } from "./library";
import { Button, colors, s } from "./ui";
import { MapPanel } from "./MapPanel";
import { dayStarts, nearestTime, summary } from "./history.mjs";

function formatClock(time: number) {
  const d = new Date(time);
  return (
    String(d.getHours()).padStart(2, "0") +
    ":" +
    String(d.getMinutes()).padStart(2, "0")
  );
}

export function Journey({
  photos,
  index,
  onMarker,
  onTouch,
  change,
}: {
  photos: Photo[];
  index: number;
  onMarker: (i: number) => void;
  onTouch: (active: boolean) => void;
  change: (i: number) => void;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [full, setFull] = useState(false);
  const [stats, setStats] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [showRoute, setShowRoute] = useState(true);
  const [width, setWidth] = useState(1);
  const [preview, setPreview] = useState<number | null>(null);
  const report = useMemo(() => summary(photos), [photos]);
  const days = useMemo(() => dayStarts(photos), [photos]);
  const last = photos.length - 1;
  const current = preview ?? index;
  const photo = photos[current];
  const dayIndex = photo ? days.findIndex((d) => d.day === photo.day) : -1;
  useEffect(() => {
    const listener = AppState.addEventListener("change", (state) => {
      if (state !== "active") setPlaying(false);
    });
    return () => listener.remove();
  }, []);
  useEffect(() => {
    if (!playing) return;
    if (index >= last && !loop) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(
      () => change(index >= last ? 0 : index + 1),
      3000 / speed,
    );
    return () => clearTimeout(timer);
  }, [playing, index, last, speed, loop, change]);
  function select(i: number) {
    setPlaying(false);
    change(i);
  }
  function seek(x: number) {
    return nearestTime(photos, Math.min(1, Math.max(0, x / width)));
  }
  const start = photos[0]?.time;
  const span = photos[last]?.time - start;
  const fraction =
    photo && last > 0
      ? span
        ? (photo.time - start) / span
        : current / last
      : 0;
  const controls = (
    <View style={{ gap: 6, padding: full ? 12 : 0 }}>
      <View style={s.row}>
        <Button
          label={full ? "닫기" : "전체 화면"}
          onPress={() => {
            setFull(!full);
            setCollapsed(false);
            onTouch(false);
          }}
        />
        {full && (
          <Button
            label={collapsed ? "펼치기" : "접기"}
            onPress={() => setCollapsed(!collapsed)}
          />
        )}
        <Button
          primary={showRoute}
          label="이동 경로"
          onPress={() => setShowRoute((v) => !v)}
        />
        <Button
          label="인생 통계"
          disabled={!photo}
          onPress={() => {
            setPlaying(false);
            setStats(true);
          }}
        />
      </View>
      {!collapsed && photo && (
        <>
          <View style={s.row}>
            <Image
              source={{ uri: photo.uri }}
              style={{ width: 54, height: 54, borderRadius: 10 }}
            />
            <View style={{ flex: 1 }}>
              <Text style={s.body}>
                {photo.day} {formatClock(photo.time)} · {current + 1} /{" "}
                {photos.length}
              </Text>
              <Text numberOfLines={1} style={s.small}>
                {photo.point ? photo.place || photo.title : "위치 정보 없음"}
              </Text>
            </View>
          </View>
          {last > 0 && (
            <>
              {preview !== null && (
                <View
                  style={{
                    backgroundColor: colors.light,
                    borderColor: colors.line,
                    borderWidth: 1,
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={[s.small, { color: colors.ink, fontWeight: "700" }]}
                  >
                    {photo.day} {formatClock(photo.time)} ·{" "}
                    {photo.point
                      ? photo.place || photo.title
                      : "위치 정보 없음"}
                  </Text>
                </View>
              )}
              <View
                style={{ height: 38, justifyContent: "center" }}
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel="촬영 시점"
                accessibilityValue={{
                  min: 1,
                  max: last + 1,
                  now: current + 1,
                  text: photo.day,
                }}
                accessibilityActions={[
                  { name: "increment" },
                  { name: "decrement" },
                ]}
                onAccessibilityAction={(e) =>
                  select(
                    Math.max(
                      0,
                      Math.min(
                        last,
                        current +
                          (e.nativeEvent.actionName === "increment" ? 1 : -1),
                      ),
                    ),
                  )
                }
                onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
                onStartShouldSetResponder={() => true}
                onResponderTerminationRequest={() => false}
                onResponderGrant={(e) => {
                  setPlaying(false);
                  onTouch(true);
                  setPreview(seek(e.nativeEvent.locationX));
                }}
                onResponderMove={(e) =>
                  setPreview(seek(e.nativeEvent.locationX))
                }
                onResponderTerminate={() => {
                  setPreview(null);
                  onTouch(false);
                }}
                onResponderRelease={(e) => {
                  select(seek(e.nativeEvent.locationX));
                  setPreview(null);
                  onTouch(false);
                }}
              >
                <View
                  pointerEvents="none"
                  style={{
                    height: 5,
                    backgroundColor: colors.line,
                    borderRadius: 5,
                  }}
                >
                  <View
                    style={{
                      width: fraction * width,
                      height: 5,
                      backgroundColor: colors.green,
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      left: fraction * (width - 20),
                      top: -8,
                      width: 21,
                      height: 21,
                      borderRadius: 12,
                      backgroundColor: colors.green,
                    }}
                  />
                </View>
              </View>
              <View style={[s.row, { justifyContent: "space-between" }]}>
                <Text style={s.small}>{photos[0].day}</Text>
                <Text style={s.small}>{photos[last].day}</Text>
              </View>
              <View style={s.row}>
                <Button
                  label="← 이전"
                  disabled={current <= 0}
                  onPress={() => select(Math.max(0, current - 1))}
                />
                <Button
                  label="다음 →"
                  disabled={current >= last}
                  onPress={() => select(Math.min(last, current + 1))}
                />
                <Button
                  label="이전 날"
                  disabled={dayIndex <= 0}
                  onPress={() =>
                    dayIndex > 0 && select(days[dayIndex - 1].first)
                  }
                />
                <Button
                  label="다음 날"
                  disabled={dayIndex < 0 || dayIndex >= days.length - 1}
                  onPress={() =>
                    dayIndex >= 0 &&
                    dayIndex < days.length - 1 &&
                    select(days[dayIndex + 1].first)
                  }
                />
              </View>
              <View style={s.row}>
                <Button
                  primary
                  label={playing ? "일시정지" : "▶ 재생"}
                  onPress={() => {
                    if (!playing && index >= last) change(0);
                    setPlaying(!playing);
                  }}
                />
                {[0.5, 1, 2, 4].map((rate) => (
                  <Button
                    key={rate}
                    primary={speed === rate}
                    label={rate + "×"}
                    onPress={() => setSpeed(rate)}
                  />
                ))}
                <Button
                  primary={loop}
                  label={loop ? "반복 중" : "반복"}
                  onPress={() => setLoop(!loop)}
                />
              </View>
            </>
          )}
        </>
      )}
    </View>
  );
  const panel = (
    <MapPanel
      expanded={full}
      photos={photos}
      index={index}
      showRoute={showRoute}
      onTouch={onTouch}
      onMarker={(i) => {
        setPlaying(false);
        onMarker(i);
      }}
    />
  );
  const details = (
    <ScrollView contentContainerStyle={s.pad}>
      <Button label="지도 돌아가기" onPress={() => setStats(false)} />
      <Text style={s.heading}>인생 통계</Text>
      <Text style={s.small}>
        선택한 앨범 · {photos[0]?.day} ~ {photos[last]?.day}
      </Text>
      <View style={s.card}>
        <Text style={s.sub}>
          사진 {photos.length.toLocaleString()}장 · {report.days}일 촬영
        </Text>
        <Text style={s.body}>
          위치가 있는 사진 {report.located.toLocaleString()}장
        </Text>
        <Text style={s.body}>
          촬영 지점 간 거리{" "}
          {(report.meters / 1000).toLocaleString(undefined, {
            maximumFractionDigits: 1,
          })}{" "}
          km
        </Text>
        <Text style={s.small}>
          같은 날 위치가 있는 사진을 촬영 순서대로 이은 직선거리 합계입니다.
        </Text>
      </View>
      <Text style={s.small}>
        히트맵은 현재 지도 범위에서 촬영한 사진 수를 기준으로 색을 표시합니다.
      </Text>
      <Text style={s.sub}>연도별 사진 수</Text>
      {report.years.map((row) => (
        <View key={row.year} style={{ gap: 5 }}>
          <Text style={s.body}>
            {row.year}년　{row.count.toLocaleString()}장
          </Text>
          <View
            style={{
              height: 7,
              borderRadius: 4,
              width: ((100 * row.count) / report.peak + "%") as `${number}%`,
              backgroundColor: colors.green,
            }}
          />
          <Button
            label={row.year + "년 첫 사진 보기"}
            onPress={() => {
              select(row.first);
              setStats(false);
            }}
          />
        </View>
      ))}
    </ScrollView>
  );
  if (!full && !stats)
    return (
      <>
        {panel}
        {controls}
      </>
    );
  return (
    <Modal
      visible
      onRequestClose={() => (stats ? setStats(false) : setFull(false))}
    >
      <SafeAreaView style={s.page}>
        {stats ? (
          details
        ) : (
          <>
            {panel}
            <ScrollView style={{ maxHeight: "40%", flexGrow: 0 }}>
              {controls}
            </ScrollView>
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
}
