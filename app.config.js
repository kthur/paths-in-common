require("./scripts/map.cjs");
module.exports = {
  name: "우리의 발자국",
  slug: "paths-in-common",
  scheme: "paths-in-common",
  version: "0.2.0",
  orientation: "portrait",
  userInterfaceStyle: "light",
  ios: { bundleIdentifier: "app.pathsincommon.mobile", supportsTablet: true },
  android: { package: "app.pathsincommon.mobile" },
  plugins: [
    [
      "expo-media-library",
      {
        photosPermission: "선택한 기간의 사진을 지도에 표시합니다.",
        granularPermissions: ["photo"],
        isAccessMediaLocationEnabled: true,
      },
    ],
    "expo-secure-store",
    "expo-document-picker",
  ],
};
