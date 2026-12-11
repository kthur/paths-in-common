import React, { useCallback, useEffect, useState } from "react";
import { Alert, Image, ScrollView, Share, Text, View } from "react-native";
import Storage from "@react-native-async-storage/async-storage";
import * as Secure from "expo-secure-store";
import { Button, Field, s } from "./ui";
import { makeAlbum, thumbnail } from "./album";
import { PhotoSlider } from "./PhotoSlider";
import type { Photo } from "./library";
type Session = { id: string; base: string; key: string; list: Photo[] };
type Match = {
  mine: string;
  other: string;
  otherDay: string;
  otherTime: number;
  samePlace?: boolean;
};
type Result = {
  joined: boolean;
  matches: Match[];
  photos: Record<string, string>;
  shared: string[];
  route: string[];
  interests: string[];
};
async function api(
  base: string,
  path: string,
  method = "GET",
  key = "",
  value?: unknown,
) {
  const r = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + key,
    },
    body: value ? JSON.stringify(value) : undefined,
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "비교 서버에 연결할 수 없습니다.");
  return data;
}
export function Friends({ photos }: { photos: Photo[] }) {
  const [server, setServer] = useState(
    process.env.EXPO_PUBLIC_COMPARE_URL || "",
  );
  const [code, setCode] = useState(""),
    [session, setSession] = useState<Session | null>(null),
    [filter, setFilter] = useState("all");
  const [result, setResult] = useState<Result | null>(null),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState(""),
    [pos, setPos] = useState(0);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert("친구 비교", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void (async () => {
      try {
        const saved = await Storage.getItem("room");
        const key = await Secure.getItemAsync("room-key");
        if (saved && key) setSession({ ...JSON.parse(saved), key });
      } catch {
        Alert.alert("저장된 초대를 불러올 수 없어요.");
      } finally {
        setLoaded(true);
      }
    })();
  }, []);
  const refresh = useCallback(async () => {
    if (session) {
      const r = await api(
        session.base,
        "/rooms/" + session.id + "?filter=" + filter,
        "GET",
        session.key,
      );
      setResult(r);
      setPos(0);
    }
  }, [session, filter]);
  useEffect(() => {
    let active = true;
    if (session) {
      setResult(null);
      api(
        session.base,
        "/rooms/" + session.id + "?filter=" + filter,
        "GET",
        session.key,
      )
        .then((r) => {
          if (active) {
            setResult(r);
            setPos(0);
          }
        })
        .catch((e) => {
          if (active) Alert.alert("비교 정보", e.message);
        });
    }
    return () => {
      active = false;
    };
  }, [session, filter]);
  async function start(join: boolean) {
    const base = server.trim().replace(/\/+$/, "");
    if (
      !/^https:\/\/[^\s]+$/.test(base) &&
      !(__DEV__ && /^http:\/\/[^\s]+$/.test(base))
    )
      throw Error("비교 서버의 HTTPS 주소를 입력해 주세요.");
    const list = photos.filter((p) => p.point);
    if (!list.length)
      throw Error("내 지도에서 위치가 있는 사진을 먼저 불러와 주세요.");
    if (join && !/^[a-f0-9]{24}$/.test(code.trim()))
      throw Error("24자리 초대 코드를 확인해 주세요.");
    const data = await api(
      base,
      join ? "/rooms/" + code.trim() + "/join" : "/rooms",
      "POST",
      "",
      {
        records: list.map((p, i) => ({
          id: String(i),
          time: p.time,
          day: p.day,
          category: p.category,
          place: p.place?.slice(0, 100),
          ...p.point,
        })),
      },
    );
    const local = { base, id: data.id, list };
    await Secure.setItemAsync("room-key", data.key);
    await Storage.setItem("room", JSON.stringify(local));
    setSession({ ...local, key: data.key });
  }
  async function clear(remote: boolean) {
    if (remote && session)
      await api(session.base, "/rooms/" + session.id, "DELETE", session.key);
    await Storage.removeItem("room");
    await Secure.deleteItemAsync("room-key");
    setResult(null);
    setSession(null);
  }
  const match = result?.matches[pos],
    mine = match && session?.list[Number(match.mine)];
  const exportAlbum = (print = false) =>
    run(async () => {
      if (!session || !result) return;
      await makeAlbum(
        result.matches
          .filter(
            (m) => result.shared.includes(m.mine) && result.photos[m.other],
          )
          .slice(0, 12)
          .map((m) => ({
            photo: session.list[Number(m.mine)],
            otherDay: m.otherDay,
            otherImage: result.photos[m.other],
          })),
        message,
        print,
      );
    });
  return (
    <ScrollView
      contentContainerStyle={s.pad}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={s.heading}>우리의 공통 장소</Text>
      {!session ? (
        <View style={s.card}>
          <Text style={s.sub}>친구 한 명과 비교하기</Text>
          <Text style={s.body}>
            내 지도에서 고른 기간의 사진 중 위치가 있는{" "}
            {photos.filter((p) => p.point).length}장의 좌표, 촬영 시각, 선택한
            장소 이름과 유형을 비교 서버로 보냅니다. 친구에게는 200m 이내의 공통
            기록과 겹치는 취향만 나타나요. 비교는 24시간 동안 유지됩니다.
          </Text>
          <Field
            label="비교 서버 주소"
            value={server}
            change={setServer}
            placeholder="https://…"
          />
          <Button
            disabled={!loaded || busy}
            primary
            label="이 기간으로 초대 만들기"
            onPress={() => void run(() => start(false))}
          />
          <Field
            label="친구에게 받은 초대 코드"
            value={code}
            change={setCode}
          />
          <Button
            disabled={!loaded || busy}
            label="이 기간으로 초대 수락"
            onPress={() => void run(() => start(true))}
          />
        </View>
      ) : (
        <>
          <View style={s.card}>
            <Text style={s.sub}>
              {result?.joined ? "두 사람의 기록" : "초대 및 연결 상태"}
            </Text>
            <Text style={s.small}>
              내 비교 기간 · {session.list[0]?.day} ~ {session.list.at(-1)?.day}
            </Text>
            {!result?.joined && (
              <>
                <Text selectable style={s.body}>
                  {session.id}
                </Text>
                <Button
                  label="초대 공유"
                  onPress={() =>
                    void run(async () => {
                      await Share.share({
                        message:
                          "우리의 발자국에서 같은 장소를 찾아봐요.\n서버 " +
                          session.base +
                          "\n초대 코드 " +
                          session.id,
                      });
                    })
                  }
                />
              </>
            )}
            <View style={s.row}>
              <Button
                label="새로고침"
                disabled={busy}
                onPress={() => void run(refresh)}
              />
              <Button
                label="비교 종료"
                onPress={() =>
                  Alert.alert(
                    "두 사람의 비교 기록을 지울까요?",
                    "서버에 올린 좌표와 공유 사진을 함께 지웁니다.",
                    [
                      { text: "취소" },
                      {
                        text: "종료",
                        onPress: () => void run(() => clear(true)),
                      },
                    ],
                  )
                }
              />
              {!result && (
                <Button
                  label="기기에서 초대 지우기"
                  onPress={() => void run(() => clear(false))}
                />
              )}
            </View>
          </View>
          {result?.joined && (
            <>
              <View style={s.row}>
                {[
                  ["all", "모든 시기"],
                  ["day", "같은 날"],
                  ["hour", "1시간 이내"],
                ].map(([f, l]) => (
                  <Button
                    key={f}
                    label={l}
                    primary={filter === f}
                    onPress={() => setFilter(f)}
                  />
                ))}
              </View>
              {!!result.interests?.length && (
                <View style={s.card}>
                  <Text style={s.sub}>둘이 좋아하는 장소</Text>
                  <Text style={s.body}>{result.interests.join(" · ")}</Text>
                </View>
              )}
              {!!result.route?.length && (
                <View style={s.card}>
                  <Text style={s.sub}>같은 순서로 방문한 곳</Text>
                  <View style={s.row}>
                    {result.route.map((id, i) => (
                      <Button
                        key={id}
                        label={
                          i +
                          1 +
                          ". " +
                          (session.list[Number(id)].place ||
                            session.list[Number(id)].title)
                        }
                        onPress={() =>
                          setPos(result.matches.findIndex((m) => m.mine === id))
                        }
                      />
                    ))}
                  </View>
                </View>
              )}
              {match && mine ? (
                <View style={s.card}>
                  <Text style={s.sub}>
                    {mine.place
                      ? mine.place +
                        (match.samePlace ? " · 같은 장소" : " 근처")
                      : "두 사람이 다녀간 근처"}
                  </Text>
                  <Text style={s.small}>
                    내 사진 기준 {pos + 1} / {result.matches.length} · 반경 200m
                  </Text>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    {[
                      [mine.uri, "나", mine.day],
                      [
                        result.photos[match.other]
                          ? "data:image/jpeg;base64," +
                            result.photos[match.other]
                          : null,
                        "친구",
                        match.otherDay,
                      ],
                    ].map(([uri, label, day]) => (
                      <View key={label} style={{ flex: 1, gap: 4 }}>
                        {uri ? (
                          <Image
                            source={{ uri }}
                            style={{ height: 155, borderRadius: 10 }}
                          />
                        ) : (
                          <View
                            style={{
                              height: 155,
                              justifyContent: "center",
                              backgroundColor: "#E6EBE2",
                              borderRadius: 10,
                              padding: 8,
                            }}
                          >
                            <Text style={s.small}>
                              친구가 사진을 고르면 여기에 보여요.
                            </Text>
                          </View>
                        )}
                        <Text style={s.small}>
                          {label} · {day}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {result.photos[match.other] && (
                    <PhotoSlider
                      left={mine.uri}
                      right={
                        "data:image/jpeg;base64," + result.photos[match.other]
                      }
                    />
                  )}
                  <View style={s.row}>
                    <Button
                      label="이전"
                      disabled={pos === 0}
                      onPress={() => setPos(pos - 1)}
                    />
                    <Button
                      label="다음"
                      disabled={pos + 1 === result.matches.length}
                      onPress={() => setPos(pos + 1)}
                    />
                  </View>
                  <Button
                    disabled={busy}
                    primary
                    label={
                      result.shared.includes(match.mine)
                        ? "내 사진 공유 취소"
                        : "이 사진을 친구에게 공개"
                    }
                    onPress={() =>
                      void run(async () => {
                        await api(
                          session.base,
                          "/rooms/" + session.id + "/photo",
                          "POST",
                          session.key,
                          {
                            id: match.mine,
                            image: result.shared.includes(match.mine)
                              ? null
                              : await thumbnail(mine.uri),
                          },
                        );
                        await refresh();
                      })
                    }
                  />
                </View>
              ) : (
                <Text style={s.body}>이 조건에서 겹치는 기록이 없어요.</Text>
              )}
              {!!result.matches.some(
                (m) => result.shared.includes(m.mine) && result.photos[m.other],
              ) && (
                <View style={s.card}>
                  <Text style={s.sub}>우리의 기념 앨범</Text>
                  <Field
                    label="앨범에 남길 메시지"
                    value={message}
                    change={setMessage}
                  />
                  <Text style={s.small}>
                    둘 다 공개한 사진을 최대 12쌍 담아요.
                  </Text>
                  <View style={s.row}>
                    <Button
                      label="PDF 선물하기"
                      disabled={busy}
                      onPress={() => void exportAlbum()}
                    />
                    <Button
                      label="인쇄"
                      disabled={busy}
                      onPress={() => void exportAlbum(true)}
                    />
                  </View>
                </View>
              )}
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}
