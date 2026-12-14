#!/bin/bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE_DIR="$(cd -- "$PROJECT_DIR/.." && pwd)"
BUILD_DIR="$PROJECT_DIR/.build"
APP_DIR="$PROJECT_DIR/dist/留白.app"
DIAGNOSTICS_DIR="$PROJECT_DIR/dist/留白自检.app"
ASSET_DIR="$WORKSPACE_DIR/素材库/时钟类型"
SDK_PATH="$(xcrun --sdk macosx --show-sdk-path)"
ARCH="$(uname -m)"

if [[ "$ARCH" != arm64 && "$ARCH" != x86_64 ]]; then
  printf '不支持的构建架构：%s\n' "$ARCH" >&2
  exit 1
fi

mkdir -p "$BUILD_DIR/ModuleCache" "$BUILD_DIR/AppIcon.iconset" "$ASSET_DIR"
mkdir -p "$APP_DIR/Contents/MacOS" "$APP_DIR/Contents/Resources/Web"

python3 "$PROJECT_DIR/scripts/prepare_web.py"

xcrun swiftc -swift-version 5 -O \
  -sdk "$SDK_PATH" -target "$ARCH-apple-macosx14.0" \
  -module-cache-path "$BUILD_DIR/ModuleCache" \
  -framework AppKit \
  "$PROJECT_DIR/scripts/GenerateIcon.swift" -o "$BUILD_DIR/GenerateIcon"

"$BUILD_DIR/GenerateIcon" "$ASSET_DIR/留白应用图标.png" "$BUILD_DIR/AppIcon.iconset"
xcrun iconutil -c icns "$BUILD_DIR/AppIcon.iconset" -o "$ASSET_DIR/留白应用图标.icns"

xcrun swiftc -swift-version 5 -O \
  -sdk "$SDK_PATH" -target "$ARCH-apple-macosx14.0" \
  -module-cache-path "$BUILD_DIR/ModuleCache" \
  -framework AppKit -framework WebKit -framework Carbon -framework ServiceManagement \
  "$PROJECT_DIR"/Sources/*.swift -o "$BUILD_DIR/Liubai"

cp "$BUILD_DIR/Liubai" "$APP_DIR/Contents/MacOS/Liubai"
cp "$PROJECT_DIR/Info.plist" "$APP_DIR/Contents/Info.plist"
cp "$ASSET_DIR/留白应用图标.icns" "$APP_DIR/Contents/Resources/AppIcon.icns"
ditto "$PROJECT_DIR/Web" "$APP_DIR/Contents/Resources/Web"
plutil -lint "$APP_DIR/Contents/Info.plist"

# A separate process and standalone copy remain available if the widget hangs.
mkdir -p "$DIAGNOSTICS_DIR/Contents/MacOS" "$DIAGNOSTICS_DIR/Contents/Resources"
xcrun swiftc -swift-version 5 -O \
  -sdk "$SDK_PATH" -target "$ARCH-apple-macosx14.0" \
  -module-cache-path "$BUILD_DIR/ModuleCache" -framework AppKit \
  "$PROJECT_DIR/Diagnostics/main.swift" -o "$DIAGNOSTICS_DIR/Contents/MacOS/LiubaiDiagnostics"
python3 - "$APP_DIR/Contents/Info.plist" "$DIAGNOSTICS_DIR/Contents/Info.plist" <<'PY'
import plistlib, sys
with open(sys.argv[1], 'rb') as handle:
    info = plistlib.load(handle)
info.update(CFBundleExecutable='LiubaiDiagnostics', CFBundleIdentifier='local.liubai.diagnostics',
            CFBundleName='留白自检', CFBundleDisplayName='留白自检', LSUIElement=False)
with open(sys.argv[2], 'wb') as handle:
    plistlib.dump(info, handle)
PY
cp "$ASSET_DIR/留白应用图标.icns" "$DIAGNOSTICS_DIR/Contents/Resources/AppIcon.icns"
codesign --force --deep --sign - "$DIAGNOSTICS_DIR"
codesign --verify --deep --strict "$DIAGNOSTICS_DIR"
ditto "$DIAGNOSTICS_DIR" "$APP_DIR/Contents/Resources/留白自检.app"

# 本机临时签名用于直接运行；不代表 Developer ID 签名或 Apple 公证。
codesign --force --deep --sign - "$APP_DIR"
codesign --verify --deep --strict "$APP_DIR"
printf '\n已构建：%s\n' "$APP_DIR"
printf '独立自检：%s\n' "$DIAGNOSTICS_DIR"
