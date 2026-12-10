import React, { useEffect, useState } from "react";
import { Alert, Text, View } from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import { Button, s } from "./ui";
import type { Photo } from "./library";
import { makeAlbum, makePoster } from "./album";

export function Vault({ selected, note }: { selected: Photo[]; note: string }) {
  const [vault, setVault] = useState<Photo[]>([]),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false);
  const [year, setYear] = useState("");
  useEffect(() => {
    Storage.getItem("keepsakes")
      .then((v) => {
        if (v) setVault(JSON.parse(v));
        setReady(true);
      })
      .catch(() => Alert.alert("보관함을 읽을 수 없어요."));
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
  const save = async (list: Photo[]) => {
    await Storage.setItem("keepsakes", JSON.stringify(list));
    setVault(list);
  };
  const years = Array.from(new Set(vault.map((p) => p.day.slice(0, 4))))
    .sort()
    .reverse();
  const active = year && years.includes(year) ? year : years[0];
  const items = vault
    .filter((p) => p.day.startsWith(active || "---"))
    .sort((a, b) => a.time - b.time);
  const album =
    items.length <= 12
      ? items
      : Array.from(
          { length: 12 },
          (_, i) => items[Math.round((i * (items.length - 1)) / 11)],
        );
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
              const merged = new Map(vault.map((p) => [p.id, p]));
              selected.forEach((p) => merged.set(p.id, p));
              await save([...merged.values()]);
              setYear(selected[0].day.slice(0, 4));
            })
          }
        />
        <Button
          disabled={busy || !selected.some((p) => p.point)}
          label="지도 포스터 PDF"
          onPress={() => void action(() => makePoster(selected, note))}
        />
      </View>
      {!!years.length && (
        <>
          <View style={s.row}>
            {years.map((y) => (
              <Button
                key={y}
                primary={y === active}
                label={y}
                onPress={() => setYear(y)}
              />
            ))}
          </View>
          <Text style={s.body}>
            {active}년의 기억 · {items.length}장
          </Text>
          <View style={s.row}>
            <Button
              disabled={busy}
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
                        void action(() =>
                          save(vault.filter((p) => !p.day.startsWith(active))),
                        ),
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
