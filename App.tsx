import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StatusBar,
  Text,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import Storage from "@react-native-async-storage/async-storage";
import * as Picker from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { VisitBrowser } from "./src/VisitBrowser";
import { loadList, saveList } from "./src/cache";
import { validDay, albums, readPhotos, type Photo } from "./src/library";
import { Journey } from "./src/Journey";
import { Friends } from "./src/Friends";
import { Button, colors, Field, s } from "./src/ui";
import { parseVisits, type Visit } from "./src/timeline.mjs";
import { makeAlbum } from "./src/album";
import { Vault } from "./src/Vault";

function Journal() {
  const [movingMap, setMovingMap] = useState(false);
  const [tab, setTab] = useState("map"),
    [photos, setPhotos] = useState<Photo[]>([]),
    [index, setIndex] = useState(0);
  const [start, setStart] = useState(""),
    [end, setEnd] = useState(""),
    [selected, setSelected] = useState(""),
    [title, setTitle] = useState("내 사진");
  const [options, setOptions] = useState<{ id: string; title: string }[]>([]),
    [picker, setPicker] = useState(false),
    [busy, setBusy] = useState(""),
    [restored, setRestored] = useState(false);
  const [visits, setVisits] = useState<Visit[]>([]),
    [near, setNear] = useState<number[]>([]),
    [quiz, setQuiz] = useState(false),
    [reveal, setReveal] = useState(false);
  const [note, setNote] = useState(""),
    [chosen, setChosen] = useState<string[]>([]);
  const [pendingInvite, setPendingInvite] = useState("");
  const photo = photos[index];
  const [page, setPage] = useState(0);
  const [place, setPlace] = useState(""),
    [details, setDetails] = useState(false);
  useEffect(() => {
    const handleUrl = (url: string | null) => {
      if (url && /^paths-in-common:\/\/compare\b/i.test(url)) {
        setPendingInvite(url);
        setTab("friend");
      }
    };
    void Linking.getInitialURL()
      .then(handleUrl)
      .catch(() => {});
    const sub = Linking.addEventListener("url", (event) =>
      handleUrl(event.url),
    );
    return () => sub.remove();
  }, []);
  useEffect(() => {
    setPlace(photo?.place || "");
    setDetails(false);
  }, [photo?.id]);
  const run = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      Alert.alert("우리의 발자국", e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    void run(async () => {
      try {
        const visitFile = new File(Paths.document, "visits.json");
        if (visitFile.exists) setVisits(JSON.parse(await visitFile.text()));
        const saved = await loadList("journal");
        if (saved) {
          const data = saved;
          setSelected(data.album || "");
          setPhotos(data.photos);
          setTitle(data.title);
          setStart(data.start);
          setEnd(data.end);
        }
        const pending = await Storage.getItem("pending");
        const selection = pending ? JSON.parse(pending) : saved;
        if (selection) {
          const album = selection.selected ?? selection.album ?? "";
          const name = selection.name ?? selection.title;
          setSelected(album);
          setStart(selection.start);
          setEnd(selection.end);
          setBusy("사진 변경 확인 중");
          const list = await readPhotos(
            album || undefined,
            selection.start,
            selection.end,
            (n, total) => setBusy(n + " / " + total + "장 동기화 중"),
            saved?.photos || [],
          );
          await saveList("journal", list, {
            title: name,
            start: selection.start,
            end: selection.end,
            album,
          });
          await Storage.removeItem("pending");
          setPage(0);
          setChosen([]);
          setIndex(0);
          setNear([]);
          setPhotos(list);
          setTitle(name);
        }
      } finally {
        setRestored(true);
      }
    });
  }, []);
  async function persist(list: Photo[], name: string) {
    if (busy && !picker)
      throw Error("사진 동기화가 끝난 뒤 다시 저장해 주세요.");
    await saveList("journal", list, {
      title: name,
      start,
      end,
      album: selected,
    });
    setPhotos(list);
    setTitle(name);
  }
  const load = () =>
    run(async () => {
      if (
        (start && !validDay(start)) ||
        (end && !validDay(end)) ||
        (start && end && start > end)
      )
        throw Error("날짜 형식과 순서를 확인해 주세요.");
      setBusy("불러오는 중");
      setPicker(false);
      const name = options.find((a) => a.id === selected)?.title || "모든 사진";
      await Storage.setItem(
        "pending",
        JSON.stringify({ selected, start, end, name }),
      );
      const list = await readPhotos(
        selected || undefined,
        start,
        end,
        (n, total) => setBusy(n + " / " + total + "장 분석 중"),
        photos,
      );

      setPage(0);
      await persist(
        list,
        options.find((a) => a.id === selected)?.title || "모든 사진",
      );
      await Storage.removeItem("pending");
      setIndex(0);
      setNear([]);
      setChosen([]);
      setPicker(false);
      if (!list.length)
        Alert.alert(
          "이 기간에 사진이 없어요.",
          "다른 앨범이나 기간을 선택해 주세요.",
        );
    });
  const open = () =>
    run(async () => {
      setBusy("사진 접근 확인 중");
      setOptions(await albums());
      setPicker(true);
    });
  const importTimeline = () =>
    run(async () => {
      const r = await Picker.getDocumentAsync({
        type: ["application/json", "text/plain", "application/octet-stream"],
        copyToCacheDirectory: true,
      });
      if (r.canceled) return;
      const file = new File(r.assets[0].uri);
      if (file.size > 60 * 1024 * 1024)
        throw Error("60MB 이하의 타임라인 파일을 선택해 주세요.");
      const list = parseVisits(JSON.parse(await file.text()));
      if (list.length) {
        new File(Paths.document, "visits.json").write(JSON.stringify(list));
        setVisits(list);
      }
      Alert.alert(
        "타임라인 가져오기",
        list.length +
          "개의 방문 기록을 읽었습니다. 촬영 위치가 없는 사진에서 방문지를 확인할 수 있어요.",
      );
    });
  const suggestions =
    photo && !photo.point
      ? visits.filter((v) => v.start <= photo.time && photo.time <= v.end)
      : [];
  const change = (i: number) => {
    setIndex(i);
    setReveal(false);
  };
  const marker = (i: number) => {
    change(i);
    const p = photos[i].point!;
    setNear(
      photos.flatMap((x, j) =>
        x.point &&
        Math.hypot(
          (x.point.latitude - p.latitude) * 111200,
          (x.point.longitude - p.longitude) *
            111200 *
            Math.cos((p.latitude * Math.PI) / 180),
        ) <= 200
          ? [j]
          : [],
      ),
    );
  };
  const exportSelected = (print = false) =>
    run(async () => {
      setBusy("앨범 만드는 중");
      await makeAlbum(
        photos.filter((p) => chosen.includes(p.id)).map((photo) => ({ photo })),
        note,
        print,
      );
    });
  return (
    <SafeAreaView style={s.page}>
      <StatusBar barStyle="dark-content" />
      <View style={[s.pad, { paddingBottom: 8 }]}>
        <Text
          style={{
            fontSize: 12,
            fontWeight: "800",
            letterSpacing: 2,
            color: colors.green,
          }}
        >
          PATHS IN COMMON
        </Text>
        <Text style={s.heading}>우리의 발자국</Text>
      </View>
      {!!busy && <Text style={s.small}>{busy}</Text>}
      {tab === "friend" ? (
        <Friends
          photos={photos}
          inviteUrl={pendingInvite}
          onInviteConsumed={() => setPendingInvite("")}
        />
      ) : (
        <ScrollView
          scrollEnabled={!movingMap}
          contentContainerStyle={s.pad}
          keyboardShouldPersistTaps="handled"
        >
          {tab === "map" ? (
            <>
              <View style={[s.row, { justifyContent: "space-between" }]}>
                <Text style={s.sub}>{title}</Text>
                <Button
                  label="앨범·기간 선택"
                  disabled={!!busy || !restored}
                  onPress={() => void open()}
                />
              </View>
              <Journey
                change={change}
                onTouch={setMovingMap}
                photos={photos}
                index={index}
                onMarker={marker}
              />
              {near.length > 0 && (
                <View style={s.card}>
                  <Text style={s.sub}>
                    이 근처에서 찍은 사진 · {near.length}장
                  </Text>
                  <FlatList
                    horizontal
                    data={near}
                    keyExtractor={String}
                    renderItem={({ item: i }) => (
                      <Pressable
                        accessibilityLabel={photos[i].day + " 사진 보기"}
                        key={i}
                        onPress={() => change(i)}
                      >
                        <Image
                          source={{ uri: photos[i].uri }}
                          style={{
                            width: 64,
                            height: 64,
                            marginRight: 6,
                            borderRadius: 8,
                          }}
                        />
                      </Pressable>
                    )}
                  />
                  <Button label="근처 목록 닫기" onPress={() => setNear([])} />
                </View>
              )}
              {photo ? (
                <View style={s.card}>
                  <Text style={s.small}>
                    {photo.day}　·　{index + 1} / {photos.length}
                  </Text>
                  <Image
                    source={{ uri: photo.uri }}
                    resizeMode="contain"
                    style={{
                      height: 215,
                      backgroundColor: "#EBECE3",
                      borderRadius: 12,
                    }}
                  />
                  <Text style={s.body}>{photo.title}</Text>
                  <Text style={s.small}>
                    {photo.point
                      ? photo.inferred
                        ? "타임라인에서 확인한 위치"
                        : "사진에 저장된 위치"
                      : "촬영 위치 없음"}
                  </Text>
                  {suggestions.slice(0, 4).map((v) => (
                    <Button
                      key={v.start + "-" + v.point.latitude}
                      label={
                        "이 방문지로 확인 · " +
                        v.point.latitude.toFixed(4) +
                        ", " +
                        v.point.longitude.toFixed(4)
                      }
                      onPress={() =>
                        void run(() =>
                          persist(
                            photos.map((p, i) =>
                              i === index
                                ? { ...p, point: v.point, inferred: true }
                                : p,
                            ),
                            title,
                          ),
                        )
                      }
                    />
                  ))}
                  <Button
                    label={
                      details
                        ? "장소 메모 닫기"
                        : photo.place || "장소 메모·추천"
                    }
                    onPress={() => setDetails(!details)}
                  />
                  {details && (
                    <>
                      <Field
                        label="기억하고 싶은 장소 이름"
                        value={place}
                        change={setPlace}
                      />
                      <View style={s.row}>
                        {[
                          "책방",
                          "카페",
                          "공원",
                          "야구장",
                          "미술관",
                          "바다",
                          "시장",
                          "공연장",
                        ].map((c) => (
                          <Button
                            key={c}
                            label={c}
                            primary={photo.category === c}
                            onPress={() =>
                              void run(() =>
                                persist(
                                  photos.map((p, i) =>
                                    i === index
                                      ? {
                                          ...p,
                                          category:
                                            p.category === c ? undefined : c,
                                          place,
                                        }
                                      : p,
                                  ),
                                  title,
                                ),
                              )
                            }
                          />
                        ))}
                      </View>
                      <View style={s.row}>
                        <Button
                          label="메모 저장"
                          onPress={() =>
                            void run(() =>
                              persist(
                                photos.map((p, i) =>
                                  i === index ? { ...p, place } : p,
                                ),
                                title,
                              ),
                            )
                          }
                        />
                        {photo.point && (
                          <Button
                            label="이 장소 추천 보내기"
                            onPress={() =>
                              void run(async () => {
                                await Share.share({
                                  message:
                                    (place || photo.title) +
                                    " · 내가 추천하는 곳\nhttps://www.google.com/maps/search/?api=1&query=" +
                                    photo.point!.latitude +
                                    "," +
                                    photo.point!.longitude,
                                });
                              })
                            }
                          />
                        )}
                      </View>
                    </>
                  )}
                  <View style={s.row}>
                    <Button
                      label="← 이전 사진"
                      disabled={!index}
                      onPress={() => change(index - 1)}
                    />
                    <Button
                      label="다음 사진 →"
                      disabled={index + 1 === photos.length}
                      onPress={() => change(index + 1)}
                    />
                  </View>
                </View>
              ) : (
                <View style={s.card}>
                  <Text style={s.sub}>첫 여행을 펼쳐 보세요</Text>
                  <Text style={s.body}>
                    휴대폰의 앨범을 선택하면 사진을 찍은 순서대로 지도 위에서
                    다시 볼 수 있어요.
                  </Text>
                  <Button
                    primary
                    disabled={!!busy || !restored}
                    label="사진 불러오기"
                    onPress={() => void open()}
                  />
                </View>
              )}
              <Button
                label="구글 타임라인 파일 가져오기"
                onPress={() => void importTimeline()}
              />
              {visits.length > 0 && (
                <VisitBrowser
                  onTouch={setMovingMap}
                  visits={visits}
                  photos={photos}
                  openPhoto={(i) => {
                    change(i);
                    Alert.alert("내 지도에서 선택한 사진", photos[i].title);
                  }}
                  clear={() =>
                    Alert.alert(
                      "방문 기록을 지울까요?",
                      "기기에 가져온 구글 방문 목록을 삭제합니다.",
                      [
                        { text: "취소" },
                        {
                          text: "지우기",
                          onPress: () =>
                            void run(async () => {
                              const f = new File(Paths.document, "visits.json");
                              if (f.exists) f.delete();
                              setVisits([]);
                            }),
                        },
                      ],
                    )
                  }
                />
              )}
            </>
          ) : (
            <>
              <Text style={s.sub}>기념 앨범</Text>
              {photos.length > 60 && (
                <View style={s.row}>
                  <Button
                    label="이전 목록"
                    disabled={!page}
                    onPress={() => setPage(page - 1)}
                  />
                  <Text>
                    {page + 1} / {Math.ceil(photos.length / 60)}
                  </Text>
                  <Button
                    label="다음 목록"
                    disabled={(page + 1) * 60 >= photos.length}
                    onPress={() => setPage(page + 1)}
                  />
                </View>
              )}
              <Text style={s.small}>
                담고 싶은 사진을 최대 12장 선택하세요.
              </Text>
              <View style={s.row}>
                {photos.slice(page * 60, page * 60 + 60).map((p) => (
                  <Pressable
                    key={p.id}
                    accessibilityLabel={p.title}
                    accessibilityState={{ selected: chosen.includes(p.id) }}
                    onPress={() =>
                      setChosen(
                        chosen.includes(p.id)
                          ? chosen.filter((id) => id !== p.id)
                          : [...chosen.slice(0, 11), p.id],
                      )
                    }
                  >
                    <Image
                      source={{ uri: p.uri }}
                      style={{
                        width: 62,
                        height: 62,
                        borderWidth: 3,
                        borderColor: chosen.includes(p.id)
                          ? colors.green
                          : colors.paper,
                        borderRadius: 8,
                      }}
                    />
                  </Pressable>
                ))}
              </View>
              <Field label="사진에 남길 한마디" value={note} change={setNote} />
              <View style={s.row}>
                <Button
                  primary
                  disabled={!chosen.length || !!busy}
                  label="PDF 앨범 공유"
                  onPress={() => void exportSelected()}
                />
                <Button
                  disabled={!chosen.length || !!busy}
                  label="인쇄하기"
                  onPress={() => void exportSelected(true)}
                />
              </View>
              <Vault
                selected={photos.filter((p) => chosen.includes(p.id))}
                note={note}
              />
              {photo && (
                <View style={s.card}>
                  <Text style={s.sub}>그때가 언제였을까요?</Text>
                  <Button
                    label="사진 퀴즈"
                    onPress={() => {
                      change(Math.floor(Math.random() * photos.length));
                      setQuiz(true);
                      setReveal(false);
                    }}
                  />
                  {quiz && (
                    <>
                      <Image
                        source={{ uri: photo.uri }}
                        style={{ height: 160, borderRadius: 8 }}
                      />
                      {reveal ? (
                        <Text style={s.body}>
                          {photo.day} · {photo.place || photo.title}
                          {photo.point
                            ? " · " +
                              photo.point.latitude.toFixed(3) +
                              ", " +
                              photo.point.longitude.toFixed(3)
                            : ""}
                        </Text>
                      ) : (
                        <Button
                          label="날짜와 장소 확인"
                          onPress={() => setReveal(true)}
                        />
                      )}
                    </>
                  )}
                </View>
              )}
              {photo?.point && (
                <Button
                  label="이 장소로 다시 가기"
                  onPress={() =>
                    void run(() =>
                      Linking.openURL(
                        "https://www.google.com/maps/search/?api=1&query=" +
                          photo.point!.latitude +
                          "," +
                          photo.point!.longitude,
                      ),
                    )
                  }
                />
              )}
            </>
          )}
        </ScrollView>
      )}
      <View
        style={[
          s.row,
          {
            justifyContent: "space-evenly",
            padding: 9,
            borderTopWidth: 1,
            borderColor: colors.line,
          },
        ]}
      >
        {[
          ["map", "내 지도"],
          ["friend", "친구 비교"],
          ["album", "기념 앨범"],
        ].map(([key, label]) => (
          <Button
            key={key}
            label={label}
            primary={tab === key}
            onPress={() => setTab(key)}
          />
        ))}
      </View>
      <Modal
        visible={picker}
        animationType="slide"
        onRequestClose={() => {
          if (!busy) setPicker(false);
        }}
      >
        <SafeAreaView style={s.page}>
          <ScrollView
            contentContainerStyle={s.pad}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={s.heading}>앨범과 기간</Text>
            <Field
              label="시작일"
              placeholder="YYYY-MM-DD (선택)"
              value={start}
              change={setStart}
            />
            <Field
              label="종료일"
              placeholder="YYYY-MM-DD (선택)"
              value={end}
              change={setEnd}
            />
            <View style={s.row}>
              {[{ id: "", title: "모든 사진" }, ...options].map((a) => (
                <Button
                  key={a.id}
                  label={a.title}
                  disabled={!!busy}
                  primary={selected === a.id}
                  onPress={() => setSelected(a.id)}
                />
              ))}
            </View>
            <Button
              primary
              disabled={!!busy}
              label={busy || "이 사진으로 지도 열기"}
              onPress={() => void load()}
            />
            <Button
              label="닫기"
              disabled={!!busy}
              onPress={() => setPicker(false)}
            />
            {!!busy && <ActivityIndicator />}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
export default function App() {
  return (
    <SafeAreaProvider>
      <Journal />
    </SafeAreaProvider>
  );
}
