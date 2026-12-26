import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AppState,
  type AppStateStatus,
  Image,
  ScrollView,
  Share,
  Text,
  View,
} from "react-native";
import * as Secure from "expo-secure-store";
import { makeAlbum, thumbnail } from "./album";
import { saveList, loadList, removeList } from "./cache";
import {
  describePlaceComparison,
  describeTimeGap,
  groupMatchesByPlace,
  type Match,
} from "./compare.mjs";
import { MapPanel } from "./MapPanel";
import { PhotoSlider } from "./PhotoSlider";
import {
  buildInviteLink,
  generateRoomSalt,
  minimizeRecords,
  parseInviteLink,
  prepareBlindedBucketedRecords,
  prepareBucketedRecords,
  type BucketMode,
  type PrivacyMode,
} from "./privacy.mjs";
import { Button, colors, Field, s } from "./ui";
import type { Photo } from "./library";

type ProtocolChoice = "v1" | "v2_geohash" | "v2_grid" | "v2_blinded";

type Session = {
  id: string;
  base: string;
  key: string;
  list: Photo[];
  protocol?: "v1" | "v2";
  bucketMode?: BucketMode;
  salt?: string;
};

type Result = {
  joined: boolean;
  matches: Match[];
  photos: Record<string, string>;
  shared: string[];
  route: string[];
  interests: string[];
  version?: number;
  protocol?: "v1" | "v2";
  bucketMode?: BucketMode;
  privacy?: { mine?: PrivacyMode; other?: PrivacyMode };
};

type ApiResponse<T> =
  | { status: 304; notModified: true; etag?: string }
  | { status: number; notModified: false; data: T; etag?: string };

const POLL_INTERVAL_MS = 6000;

const PRIVACY_OPTIONS: [PrivacyMode, string][] = [
  ["exact", "정확한 좌표"],
  ["approx_100m", "약 100m"],
  ["approx_1km", "약 1km"],
];

const PROTOCOL_OPTIONS: [ProtocolChoice, string][] = [
  ["v1", "기본 호환 (v1)"],
  ["v2_geohash", "지오해시 버킷 (v2)"],
  ["v2_grid", "3D 그리드 (v2)"],
  ["v2_blinded", "영지식 블라인드 (v2)"],
];

function roomPath(session: Pick<Session, "id" | "protocol">) {
  return (session.protocol === "v2" ? "/v2/rooms/" : "/rooms/") + session.id;
}

function protocolLabel(session: Pick<Session, "protocol" | "bucketMode">) {
  if (session.protocol !== "v2") return "v1 · 기본 호환";
  if (session.bucketMode === "blinded") return "v2 · 영지식 블라인드";
  if (session.bucketMode === "grid") return "v2 · 3D 그리드 버킷";
  return "v2 · 지오해시 버킷";
}

async function api<T = unknown>(
  base: string,
  path: string,
  method = "GET",
  key = "",
  value?: unknown,
  ifNoneMatch?: string,
): Promise<ApiResponse<T>> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + key,
  };
  if (ifNoneMatch) headers["If-None-Match"] = ifNoneMatch;

  const r = await fetch(base + path, {
    method,
    headers,
    body: value ? JSON.stringify(value) : undefined,
  });
  const etag = r.headers?.get?.("etag") ?? undefined;
  if (r.status === 304) {
    return { status: 304, notModified: true, etag: etag ?? ifNoneMatch };
  }
  const data = (await r.json()) as T & { error?: string };
  if (!r.ok) {
    throw Error(data?.error || "비교 서버에 연결할 수 없습니다.");
  }
  return { status: r.status, notModified: false, data, etag };
}

export function Friends({
  photos,
  inviteUrl,
  onInviteConsumed,
}: {
  photos: Photo[];
  inviteUrl?: string;
  onInviteConsumed?: () => void;
}) {
  const [server, setServer] = useState(
    process.env.EXPO_PUBLIC_COMPARE_URL || "",
  );
  const [code, setCode] = useState("");
  const [session, setSession] = useState<Session | null>(null);
  const [filter, setFilter] = useState<"all" | "day" | "hour">("all");
  const [privacyMode, setPrivacyMode] = useState<PrivacyMode>("exact");
  const [protocolChoice, setProtocolChoice] = useState<ProtocolChoice>("v1");
  const [saltInput, setSaltInput] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [groupIndex, setGroupIndex] = useState(0);
  const [subPos, setSubPos] = useState(0);
  const [movingMap, setMovingMap] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);

  const etagRef = useRef<{ key: string; etag: string } | null>(null);
  const busyRef = useRef(false);
  const mutationInFlightRef = useRef(0);
  const mutationEpochRef = useRef(0);
  const appStateRef = useRef<AppStateStatus>(AppState.currentState);

  const run = async (fn: () => Promise<void>) => {
    busyRef.current = true;
    mutationInFlightRef.current += 1;
    mutationEpochRef.current += 1;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      Alert.alert("친구 비교", e instanceof Error ? e.message : String(e));
    } finally {
      mutationInFlightRef.current = Math.max(0, mutationInFlightRef.current - 1);
      mutationEpochRef.current += 1;
      busyRef.current = false;
      setBusy(false);
    }
  };

  useEffect(() => {
    void (async () => {
      try {
        const saved = await loadList("room");
        const key = await Secure.getItemAsync("room-key");
        const salt = await Secure.getItemAsync("room-salt");
        if (saved && key) {
          setSession({ ...saved, key, ...(salt ? { salt } : {}) });
        }
      } catch {
        Alert.alert("저장된 초대를 불러올 수 없어요.");
      } finally {
        setLoaded(true);
      }
    })();
  }, []);

  useEffect(() => {
    if (!inviteUrl || !loaded) return;
    if (session) {
      Alert.alert(
        "초대 링크",
        "진행 중인 비교를 종료한 뒤 새 초대를 열어 주세요.",
      );
      onInviteConsumed?.();
      return;
    }
    const parsed = parseInviteLink(inviteUrl);
    if (parsed.server) {
      const candidate = parsed.server.trim().replace(/\/+$/, "");
      if (
        /^https:\/\/[^\s]+$/.test(candidate) ||
        (__DEV__ && /^http:\/\/[^\s]+$/.test(candidate))
      ) {
        setServer(candidate);
      }
    }
    if (parsed.code) setCode(inviteUrl);
    if (parsed.protocol === "v2") {
      setProtocolChoice(
        parsed.bucketMode === "blinded"
          ? "v2_blinded"
          : parsed.bucketMode === "grid"
            ? "v2_grid"
            : "v2_geohash",
      );
    } else if (parsed.protocol === "v1") {
      setProtocolChoice("v1");
    }
    if (parsed.salt) setSaltInput(parsed.salt);
    onInviteConsumed?.();
  }, [inviteUrl, loaded, session, onInviteConsumed]);

  const fetchRoom = useCallback(
    async (useEtag: boolean) => {
      if (!session) return null;
      const key = session.id + ":" + filter;
      const ifNoneMatch =
        useEtag && etagRef.current?.key === key
          ? etagRef.current.etag
          : undefined;
      const res = await api<Result>(
        session.base,
        roomPath(session) + "?filter=" + filter,
        "GET",
        session.key,
        undefined,
        ifNoneMatch,
      );
      if (!res.notModified) {
        etagRef.current = res.etag ? { key, etag: res.etag } : null;
      }
      return res;
    },
    [session, filter],
  );

  const refresh = useCallback(async () => {
    const res = await fetchRoom(true);
    if (res && !res.notModified) {
      setResult(res.data);
    }
  }, [fetchRoom]);

  useEffect(() => {
    let active = true;
    etagRef.current = null;
    mutationEpochRef.current += 1;
    setGroupIndex(0);
    setSubPos(0);

    if (session) {
      setResult(null);
      const startEpoch = mutationEpochRef.current;
      const key = session.id + ":" + filter;
      api<Result>(
        session.base,
        roomPath(session) + "?filter=" + filter,
        "GET",
        session.key,
      )
        .then((res) => {
          if (!active || mutationEpochRef.current !== startEpoch) return;
          if (!res.notModified) {
            etagRef.current = res.etag ? { key, etag: res.etag } : null;
            setResult(res.data);
          }
        })
        .catch((e) => {
          if (active) {
            Alert.alert("비교 정보", e instanceof Error ? e.message : String(e));
          }
        });
    }
    return () => {
      active = false;
    };
  }, [session, filter]);

  useEffect(() => {
    if (!session || !autoPoll) return;
    let active = true;

    const pollOnce = async () => {
      if (!active) return;
      if (appStateRef.current !== "active") return;
      if (busyRef.current || mutationInFlightRef.current > 0) return;

      const startEpoch = mutationEpochRef.current;
      const key = session.id + ":" + filter;
      const ifNoneMatch =
        etagRef.current?.key === key ? etagRef.current.etag : undefined;

      try {
        const res = await api<Result>(
          session.base,
          roomPath(session) + "?filter=" + filter,
          "GET",
          session.key,
          undefined,
          ifNoneMatch,
        );
        if (!active) return;
        if (busyRef.current || mutationInFlightRef.current > 0) return;
        if (mutationEpochRef.current !== startEpoch) return;
        if (res.notModified) return;
        etagRef.current = res.etag ? { key, etag: res.etag } : null;
        setResult(res.data);
      } catch {
        // Ignore transient background polling errors without toggling busy or showing alerts.
      }
    };

    const subscription = AppState.addEventListener("change", (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if (prev !== "active" && nextState === "active") {
        void pollOnce();
      }
    });

    const timer = setInterval(() => {
      void pollOnce();
    }, POLL_INTERVAL_MS);

    return () => {
      active = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [session, filter, autoPoll]);

  const indexedList = useMemo(
    () =>
      session ? session.list.map((p, i) => ({ ...p, id: String(i) })) : [],
    [session],
  );

  const groups = useMemo(
    () =>
      result && session
        ? groupMatchesByPlace(result.matches, indexedList)
        : [],
    [result, session, indexedList],
  );

  useEffect(() => {
    setGroupIndex((gi) =>
      groups.length ? Math.min(Math.max(0, gi), groups.length - 1) : 0,
    );
  }, [groups.length]);

  useEffect(() => {
    const maxSub = groups[groupIndex]?.matches.length ?? 0;
    setSubPos((sp) => (maxSub ? Math.min(Math.max(0, sp), maxSub - 1) : 0));
  }, [groups, groupIndex]);

  const placeMapPhotos = useMemo<Photo[]>(() => {
    if (!session) return [];
    return groups.map((group) => {
      const repMine = session.list[Number(group.representative.mine)];
      return {
        id: group.id,
        uri: repMine?.uri ?? "",
        time: group.firstMineTime,
        day: repMine?.day ?? group.representative.otherDay,
        title: group.title,
        place: group.title,
        point: group.center ?? repMine?.point,
      };
    });
  }, [groups, session]);

  async function start(join: boolean) {
    const parsed = join ? parseInviteLink(code) : null;
    const rawServer = (parsed?.server || server).trim().replace(/\/+$/, "");
    if (
      !/^https:\/\/[^\s]+$/.test(rawServer) &&
      !(__DEV__ && /^http:\/\/[^\s]+$/.test(rawServer))
    )
      throw Error("비교 서버의 HTTPS 주소를 입력해 주세요.");
    const list = photos.filter((p) => p.point);
    if (!list.length)
      throw Error("내 지도에서 위치가 있는 사진을 먼저 불러와 주세요.");
    const inviteCode = parsed ? parsed.code.trim() : "";
    if (join && !/^[a-f0-9]{24}$/.test(inviteCode))
      throw Error("24자리 초대 코드 또는 초대 링크를 확인해 주세요.");

    const effectiveProtocol: "v1" | "v2" = join
      ? parsed?.protocol || (protocolChoice === "v1" ? "v1" : "v2")
      : protocolChoice === "v1"
        ? "v1"
        : "v2";
    const effectiveBucketMode: BucketMode | undefined =
      effectiveProtocol === "v2"
        ? join
          ? parsed?.bucketMode ||
            (protocolChoice === "v2_grid"
              ? "grid"
              : protocolChoice === "v2_blinded"
                ? "blinded"
                : "geohash")
          : protocolChoice === "v2_grid"
            ? "grid"
            : protocolChoice === "v2_blinded"
              ? "blinded"
              : "geohash"
        : undefined;

    const rawRecords = list.map((p, i) => ({
      id: String(i),
      time: p.time,
      day: p.day,
      category: p.category,
      place: p.place?.slice(0, 100),
      latitude: p.point!.latitude,
      longitude: p.point!.longitude,
    }));

    let salt: string | undefined;
    let body: Record<string, unknown>;
    if (effectiveProtocol === "v2" && effectiveBucketMode) {
      if (effectiveBucketMode === "blinded") {
        salt = (parsed?.salt || saltInput).trim();
        if (!salt) {
          if (join) {
            throw Error(
              "영지식 블라인드 초대에는 공유 솔트(#salt=...)가 포함된 링크 또는 직접 입력이 필요합니다.",
            );
          }
          salt = generateRoomSalt(32);
        }
        body = {
          bucketMode: "blinded",
          records: prepareBlindedBucketedRecords(rawRecords, salt, {
            mode: "geohash",
            precision: 7,
          }),
        };
      } else {
        body = {
          bucketMode: effectiveBucketMode,
          records: prepareBucketedRecords(rawRecords, {
            mode: effectiveBucketMode,
            ...(effectiveBucketMode === "grid"
              ? { cellMeters: 200 }
              : { precision: 7 }),
          }),
        };
      }
    } else {
      body = {
        records: minimizeRecords(rawRecords, privacyMode),
        privacy: { mode: privacyMode },
      };
    }

    const endpoint =
      effectiveProtocol === "v2"
        ? join
          ? "/v2/rooms/" + inviteCode + "/join"
          : "/v2/rooms"
        : join
          ? "/rooms/" + inviteCode + "/join"
          : "/rooms";

    const res = await api<{
      id: string;
      key: string;
      protocol?: "v1" | "v2";
      bucketMode?: BucketMode;
    }>(rawServer, endpoint, "POST", "", body);
    if (res.notModified) throw Error("비교 방을 열지 못했습니다.");
    const data = res.data;
    const savedProtocol = data.protocol || effectiveProtocol;
    const savedBucketMode = data.bucketMode || effectiveBucketMode;
    const local: Omit<Session, "key"> = {
      base: rawServer,
      id: data.id,
      list,
      protocol: savedProtocol,
      ...(savedBucketMode ? { bucketMode: savedBucketMode } : {}),
      ...(salt ? { salt } : {}),
    };
    await Secure.setItemAsync("room-key", data.key);
    if (salt) await Secure.setItemAsync("room-salt", salt);
    else await Secure.deleteItemAsync("room-salt");
    await saveList("room", list, {
      base: rawServer,
      id: data.id,
      protocol: savedProtocol,
      ...(savedBucketMode ? { bucketMode: savedBucketMode } : {}),
    });
    setSession({ ...local, key: data.key });
  }

  async function clear(remote: boolean) {
    if (remote && session)
      await api(session.base, roomPath(session), "DELETE", session.key);
    await removeList("room");
    await Secure.deleteItemAsync("room-key");
    await Secure.deleteItemAsync("room-salt");
    etagRef.current = null;
    setResult(null);
    setSession(null);
  }

  const activeGroup = groups[groupIndex];
  const match = activeGroup?.matches[subPos];
  const mine = match && session ? session.list[Number(match.mine)] : undefined;
  const timeGap =
    match && mine
      ? describeTimeGap(mine.time, match.otherTime, mine.day, match.otherDay)
      : null;
  const narrative = activeGroup
    ? describePlaceComparison(activeGroup, mine, match)
    : "";

  const exportAlbum = (print = false) =>
    run(async () => {
      if (!session || !result) return;
      await makeAlbum(
        result.matches
          .filter(
            (m) => result.shared.includes(m.mine) && result.photos[m.other],
          )
          .slice(0, 12)
          .map((m) => {
            const photo = session.list[Number(m.mine)];
            return {
              photo,
              otherDay: m.otherDay,
              otherTime: m.otherTime,
              otherImage: result.photos[m.other],
              gapLabel: describeTimeGap(
                photo.time,
                m.otherTime,
                photo.day,
                m.otherDay,
              ).label,
            };
          }),
        message,
        print,
      );
    });

  return (
    <ScrollView
      scrollEnabled={!movingMap}
      contentContainerStyle={s.pad}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={s.heading}>우리의 공통 장소</Text>
      {!session ? (
        <View style={s.card}>
          <Text style={s.sub}>친구 한 명과 비교하기</Text>
          <Text style={s.body}>
            내 지도에서 고른 기간의 사진 중 위치가 있는{" "}
            {photos.filter((p) => p.point).length}장의 기록을 비교합니다. 기본
            호환(v1)은 서버에 좌표를 보내고, v2 버킷·영지식 블라인드 모드는
            원좌표를 서버에 보내지 않습니다. 비교는 24시간 동안 유지됩니다.
          </Text>
          <View style={{ gap: 6 }}>
            <Text style={s.small}>비교 프로토콜</Text>
            <View style={s.row}>
              {PROTOCOL_OPTIONS.map(([choice, label]) => (
                <Button
                  key={choice}
                  label={label}
                  primary={protocolChoice === choice}
                  onPress={() => setProtocolChoice(choice)}
                />
              ))}
            </View>
            <Text style={s.small}>
              {protocolChoice === "v1"
                ? "기존 서버와 호환되는 좌표 비교 모드입니다."
                : protocolChoice === "v2_geohash"
                  ? "위도·경도 대신 지오해시(정밀도 7) 셀과 인접 8셀 ID만 전송합니다."
                  : protocolChoice === "v2_grid"
                    ? "위도·경도 대신 200m 지구 중심 3D 격자 ID와 인접 26셀만 전송합니다."
                    : "셀 ID와 장소명을 공유 솔트 기반 HMAC-SHA256 토큰으로 가려 서버도 위치를 알 수 없게 비교합니다."}
            </Text>
          </View>
          {protocolChoice === "v1" && (
            <View style={{ gap: 6 }}>
              <Text style={s.small}>좌표 전송 정밀도</Text>
              <View style={s.row}>
                {PRIVACY_OPTIONS.map(([mode, label]) => (
                  <Button
                    key={mode}
                    label={label}
                    primary={privacyMode === mode}
                    onPress={() => setPrivacyMode(mode)}
                  />
                ))}
              </View>
              <Text style={s.small}>
                {privacyMode === "exact"
                  ? "촬영 좌표를 그대로 보내 가장 정확하게 200m 이내를 찾습니다."
                  : privacyMode === "approx_100m"
                    ? "좌표를 약 100m 단위로 반올림해 전송합니다."
                    : "좌표를 약 1km 단위로 반올림해 전송합니다."}
              </Text>
            </View>
          )}
          {protocolChoice === "v2_blinded" && (
            <Field
              label="공유 솔트 (선택 · 비우면 초대 시 자동 생성)"
              value={saltInput}
              change={setSaltInput}
              placeholder="초대 링크의 #salt 값 또는 직접 입력"
            />
          )}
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
            label="친구에게 받은 초대 코드 또는 링크"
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
              {" · "}
              {protocolLabel(session)}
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
                      const inviteLink =
                        session.protocol === "v2"
                          ? buildInviteLink({
                              server: session.base,
                              id: session.id,
                              protocol: "v2",
                              bucketMode: session.bucketMode,
                              salt: session.salt,
                            })
                          : "";
                      await Share.share({
                        message: inviteLink
                          ? "우리의 발자국에서 같은 장소를 찾아봐요.\n" +
                            inviteLink +
                            "\n(솔트는 링크 # 뒤에 있어 서버로 전송되지 않습니다.)"
                          : "우리의 발자국에서 같은 장소를 찾아봐요.\n서버 " +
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
                label={autoPoll ? "자동 갱신 켜짐" : "자동 갱신 꺼짐"}
                primary={autoPoll}
                onPress={() => setAutoPoll((prev) => !prev)}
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
                {(
                  [
                    ["all", "모든 시기"],
                    ["day", "같은 날"],
                    ["hour", "1시간 이내"],
                  ] as const
                ).map(([f, l]) => (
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
                          (session.list[Number(id)]?.place ||
                            session.list[Number(id)]?.title ||
                            id)
                        }
                        onPress={() => {
                          for (let gi = 0; gi < groups.length; gi += 1) {
                            const si = groups[gi].matches.findIndex(
                              (m) => m.mine === id,
                            );
                            if (si !== -1) {
                              setGroupIndex(gi);
                              setSubPos(si);
                              break;
                            }
                          }
                        }}
                      />
                    ))}
                  </View>
                </View>
              )}
              {groups.length > 0 && (
                <View style={s.card}>
                  <Text style={s.sub}>
                    공통 장소 지도 · {groups.length}곳
                  </Text>
                  <MapPanel
                    height={240}
                    showRoute={false}
                    onTouch={setMovingMap}
                    photos={placeMapPhotos}
                    index={groupIndex}
                    onMarker={(i) => {
                      setGroupIndex(i);
                      setSubPos(0);
                    }}
                  />
                  <View style={s.row}>
                    {groups.map((g, i) => (
                      <Button
                        key={g.id}
                        label={`${g.title} · ${g.count}장`}
                        primary={groupIndex === i}
                        onPress={() => {
                          setGroupIndex(i);
                          setSubPos(0);
                        }}
                      />
                    ))}
                  </View>
                </View>
              )}
              {activeGroup && match && mine ? (
                <View style={s.card}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 8,
                    }}
                  >
                    <Text style={s.sub}>
                      {activeGroup.title}
                      {match.samePlace ? " · 같은 장소" : ""}
                    </Text>
                    {timeGap && (
                      <View
                        style={{
                          backgroundColor: colors.light,
                          borderRadius: 999,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: "700",
                            color: colors.green,
                          }}
                        >
                          {timeGap.label}
                        </Text>
                      </View>
                    )}
                  </View>
                  {!!narrative && <Text style={s.body}>{narrative}</Text>}
                  <Text style={s.small}>
                    이 장소 {subPos + 1} / {activeGroup.matches.length} · 공통
                    장소 {groupIndex + 1} / {groups.length} ·{" "}
                    {session.protocol === "v2" ? "버킷 매칭" : "반경 200m"}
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
                      disabled={subPos === 0}
                      onPress={() => setSubPos((p) => Math.max(0, p - 1))}
                    />
                    <Button
                      label="다음"
                      disabled={subPos + 1 >= activeGroup.matches.length}
                      onPress={() =>
                        setSubPos((p) =>
                          Math.min(activeGroup.matches.length - 1, p + 1),
                        )
                      }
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
                          roomPath(session) + "/photo",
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
