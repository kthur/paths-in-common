import React, { useState } from "react";
import { Image, Text, View } from "react-native";
import { colors, s } from "./ui";
export function PhotoSlider({ left, right }: { left: string; right: string }) {
  const [width, setWidth] = useState(1),
    [cut, setCut] = useState(0.5);
  const slide = (x: number) => setCut(Math.max(0, Math.min(1, x / width)));
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.small}>두 사진의 경계를 좌우로 밀어 보세요.</Text>
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel="두 사진 비교"
        accessibilityValue={{ min: 0, max: 100, now: Math.round(cut * 100) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) =>
          slide(
            width *
              (cut + (e.nativeEvent.actionName === "increment" ? 0.1 : -0.1)),
          )
        }
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => slide(e.nativeEvent.locationX)}
        onResponderMove={(e) => slide(e.nativeEvent.locationX)}
        style={{
          height: 190,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: colors.light,
        }}
      >
        <View pointerEvents="none" style={{ flex: 1 }}>
          <Image source={{ uri: right }} style={{ width, height: 190 }} />
          <View
            style={{
              position: "absolute",
              left: 0,
              top: 0,
              width: width * cut,
              height: 190,
              overflow: "hidden",
              borderRightWidth: 3,
              borderColor: "white",
            }}
          >
            <Image source={{ uri: left }} style={{ width, height: 190 }} />
          </View>
        </View>
      </View>
    </View>
  );
}
