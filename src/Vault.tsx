import React, { useCallback, useEffect, useState } from "react";
import { Alert, FlatList, Image, Text, View } from "react-native";
import { Button, colors, s } from "./ui";
import type { Photo } from "./library";
import { makeAlbum, makePoster } from "./album";
import {
  loadKeepsakes,
  removeKeepsakeYear,
  saveKeepsakes,
  vaultYearStats,
} from "./cache";
import { sampleYearAlbum, type VaultYearStat } from "./vault-logic.mjs";

export function Vault({ selected, note }: { selected: Photo[]; note: string }) {
  const [stats, setStats] = useState<VaultYearStat[]>([]);
  const [yearItems, setYearItems] = useState<Photo[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [year, setYear] = useState("");

  const reloadVault = useCallback(async (preferredYear?: string) => {
    const nextStats = await vaultYearStats();
    setStats(nextStats);
    const targetYear =
      preferredYear && nextStats.some((st) => st.year === preferredYear)
        ? preferredYear
        : (nextStats[0]?.year ?? "");
    setYear(targetYear);
    if (targetYear) {
      setYearItems(await loadKeepsakes(targetYear));
    } else {
      setYearItems([]);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const nextStats = await vaultYearStats();
        if (!active) return;
        setStats(nextStats);
        const firstYear = nextStats[0]?.year ?? "";
        setYear(firstYear);
        if (firstYear) {
          const items = await loadKeepsakes(firstYear);
          if (!active) return;
          setYearItems(items);
        }
        setReady(true);
      } catch {
        if (active) Alert.alert("보관함을 읽을 수 없어요.");
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert("보관함", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const selectYear = (y: string) =>
    void action(async () => {
      setYear(y);
      setYearItems(await loadKeepsakes(y));
    });

  const active =
    year && stats.some((st) => st.year === year) ? year : (stats[0]?.year ?? "");
  const activeStat = stats.find((st) => st.year === active);
  const album = sampleYearAlbum(yearItems, 12);

  return (
    <View style={s.card}>
      <Text style={s.sub}>연도별 보관함</Text>
      <Text style={s.small}>
        고른 사진을 기기에 보관하고 한 해를 최대 12장의 사진으로 돌아봐요.
        원본은 휴대폰 사진 보관함에서 읽습니다.
      </Text>
      <View style={s.row}>
        <Button
          disabled={!ready || busy || !selected.length}
          label="선택 사진 보관"
          onPress={() =>
            void action(async () => {
              await saveKeepsakes(selected);
              const firstYear = selected[0]?.day?.slice(0, 4);
              await reloadVault(firstYear);
            })
          }
        />
        <Button
          disabled={busy || !selected.some((p) => p.point)}
          label="지도 포스터 PDF"
          onPress={() => void action(() => makePoster(selected, note))}
        />
      </View>
      {!!stats.length && activeStat && (
        <>
          <View style={s.row}>
            {stats.map((st) => (
              <Button
                key={st.year}
                primary={st.year === active}
                label={st.year}
                disabled={busy}
                onPress={() => selectYear(st.year)}
              />
            ))}
          </View>
          <Text style={s.body}>
            {active}년의 기억 · 사진 {activeStat.count}장 · 위치{" "}
            {activeStat.located}장 · 장소 {activeStat.places}곳
          </Text>
          {album.length > 0 && (
            <FlatList
              horizontal
              data={album}
              keyExtractor={(p) => p.id}
              showsHorizontalScrollIndicator={false}
              renderItem={({ item: p }) => (
                <View style={{ marginRight: 8, width: 72 }}>
                  <Image
                    source={{ uri: p.uri }}
                    style={{
                      width: 72,
                      height: 72,
                      borderRadius: 10,
                      backgroundColor: colors.light,
                    }}
                  />
                  <Text
                    numberOfLines={1}
                    style={[s.small, { fontSize: 11, marginTop: 2 }]}
                  >
                    {p.place || p.day}
                  </Text>
                </View>
              )}
            />
          )}
          <View style={s.row}>
            <Button
              disabled={busy || !album.length}
              label="연간 앨범 공유"
              onPress={() =>
                void action(() =>
                  makeAlbum(
                    album.map((photo) => ({ photo })),
                    note || active + "년의 발자국",
                  ),
                )
              }
            />
            <Button
              disabled={busy}
              label="이 연도 비우기"
              onPress={() =>
                Alert.alert(
                  "보관함에서 지울까요?",
                  "선택한 연도의 보관 목록을 지웁니다.",
                  [
                    { text: "취소" },
                    {
                      text: "지우기",
                      onPress: () =>
                        void action(async () => {
                          await removeKeepsakeYear(active);
                          await reloadVault();
                        }),
                    },
                  ],
                )
              }
            />
          </View>
        </>
      )}
    </View>
  );
}
