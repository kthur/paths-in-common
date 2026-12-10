import React from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
export const colors = {
  paper: "#F7F5EE",
  ink: "#22372E",
  muted: "#58695D",
  line: "#D7DDD1",
  green: "#225B48",
  light: "#E2EBDB",
  accent: "#A75232",
  white: "#FFFFFF",
};
export const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.paper },
  pad: { paddingHorizontal: 20, paddingVertical: 14, gap: 12 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  heading: {
    fontSize: 27,
    fontWeight: "800",
    letterSpacing: -1.4,
    color: colors.ink,
  },
  sub: { fontSize: 18, fontWeight: "700", color: colors.ink },
  body: { fontSize: 15, lineHeight: 22, color: colors.ink },
  small: { fontSize: 13, lineHeight: 19, color: colors.muted },
  card: {
    backgroundColor: "#FFFDF7",
    padding: 16,
    borderRadius: 18,
    gap: 10,
    borderWidth: 1,
    borderColor: colors.line,
  },
  input: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: "#A5B4A7",
    borderRadius: 10,
    paddingHorizontal: 12,
    color: colors.ink,
    backgroundColor: "white",
  },
  button: {
    minHeight: 42,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
});
export function Button({
  label,
  onPress,
  primary = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: primary ? colors.green : colors.light,
          opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
        },
      ]}
    >
      <Text
        style={{ fontWeight: "700", color: primary ? "white" : colors.ink }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
export function Field({
  label,
  value,
  change,
  placeholder,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={s.small}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={placeholder}
        placeholderTextColor="#728074"
        value={value}
        onChangeText={change}
        style={s.input}
      />
    </View>
  );
}
