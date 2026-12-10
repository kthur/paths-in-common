#!/usr/bin/env bash
set -euo pipefail
cd "$RUNNER_TEMP"
keychain="$RUNNER_TEMP/build.keychain-db"
keypass=$(openssl rand -hex 24)
trap 'security delete-keychain "$keychain" || true' EXIT
printf '%s' "$CERT" | base64 -D > signing.p12
printf '%s' "$PROFILE" | base64 -D > device.mobileprovision
security create-keychain -p "$keypass" "$keychain"
security unlock-keychain -p "$keypass" "$keychain"
security set-keychain-settings -lut 3600 "$keychain"
security import signing.p12 -k "$keychain" -P "$PASS" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple: -s -k "$keypass" "$keychain"
security list-keychains -d user -s "$keychain" login.keychain-db
security cms -D -i device.mobileprovision > profile.plist
uuid=$(/usr/libexec/PlistBuddy -c 'Print UUID' profile.plist)
team=$(/usr/libexec/PlistBuddy -c 'Print TeamIdentifier:0' profile.plist)
mkdir -p "$HOME/Library/MobileDevice/Provisioning Profiles"
cp device.mobileprovision "$HOME/Library/MobileDevice/Provisioning Profiles/$uuid.mobileprovision"
cd "$GITHUB_WORKSPACE"
workspace=$(find ios -maxdepth 1 -name '*.xcworkspace' -print -quit)
project=$(find ios -maxdepth 1 -name '*.xcodeproj' -print -quit)
scheme=$(basename "$project" .xcodeproj)
# Set signing on the application target only. Pods keep their generated settings.
TEAM="$team" PROFILE_ID="$uuid" PROJECT="$project" ruby -rxcodeproj -e '
p=Xcodeproj::Project.open(ENV.fetch("PROJECT"))
p.targets.select{|t| t.product_type=="com.apple.product-type.application"}.each{|t| t.build_configurations.each{|c| c.build_settings.merge!({"CODE_SIGN_STYLE"=>"Manual","DEVELOPMENT_TEAM"=>ENV.fetch("TEAM"),"PROVISIONING_PROFILE_SPECIFIER"=>ENV.fetch("PROFILE_ID"),"CODE_SIGN_IDENTITY"=>"Apple Distribution"})}}
p.save'
xcodebuild -workspace "$workspace" -scheme "$scheme" -configuration Release -destination 'generic/platform=iOS' -archivePath "$RUNNER_TEMP/App.xcarchive" archive
cat > "$RUNNER_TEMP/export.plist" <<EOF
<plist version="1.0"><dict><key>method</key><string>release-testing</string><key>teamID</key><string>$team</string><key>signingStyle</key><string>manual</string><key>provisioningProfiles</key><dict><key>app.pathsincommon.mobile</key><string>$uuid</string></dict></dict></plist>
EOF
xcodebuild -exportArchive -archivePath "$RUNNER_TEMP/App.xcarchive" -exportPath "$RUNNER_TEMP/device" -exportOptionsPlist "$RUNNER_TEMP/export.plist"
cp "$RUNNER_TEMP"/device/*.ipa paths-in-common.ipa
