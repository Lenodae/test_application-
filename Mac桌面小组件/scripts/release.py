#!/usr/bin/env python3
"""Prepare or archive an immutable local Liubai release."""

import argparse
from contextlib import contextmanager
from datetime import datetime
import fcntl
import hashlib
import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile


ROOT = Path(__file__).resolve().parents[1]
ARCHIVES = ROOT / "版本管理区域"
PLIST = ROOT / "Mac小组件/Info.plist"
APP = ROOT / "Mac小组件/dist/留白.app"
DIAGNOSTICS_APP = ROOT / "Mac小组件/dist/留白自检.app"
VERSION_RE = re.compile(r"^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$")
IGNORED = shutil.ignore_patterns(".build", "dist", "__pycache__", ".DS_Store", "*.pyc", "state.json",
                                "health-*.json", "留白自检报告*", "*.log")


def parse_version(value):
    if not VERSION_RE.fullmatch(value):
        raise ValueError("版本号应为「主版本.次版本」，例如 1.1。")
    return tuple(int(part) for part in value.split("."))


def next_version():
    versions = [parse_version(path.name) for path in ARCHIVES.iterdir()
                if path.is_dir() and VERSION_RE.fullmatch(path.name)]
    # Start with the checked-out version even when local archives are absent.
    versions.append(parse_version((ROOT / "VERSION").read_text().strip()))
    major, minor = max(versions)
    return f"{major}.{minor + 1}"


def digest(path):
    hasher = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            hasher.update(block)
    return hasher.hexdigest()


@contextmanager
def release_lock():
    ARCHIVES.mkdir(exist_ok=True)
    with (ARCHIVES / ".release.lock").open("a") as handle:
        try:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("另一个归档任务正在运行，请稍后重试。") from error
        yield


def validate_destination(version):
    parse_version(version)
    destination = ARCHIVES / version
    if destination.exists():
        raise ValueError(f"版本 {version} 已存在；历史版本不可覆盖。")
    return destination


def prepare(version):
    validate_destination(version)
    # Keep the hand-formatted plist readable while changing only version fields.
    original = PLIST.read_text()
    build = str(int(version.split(".")[0]) * 10_000 + int(version.split(".")[1]))
    updated = original
    for key, value in (("CFBundleShortVersionString", version), ("CFBundleVersion", build)):
        updated, count = re.subn(
            rf"(<key>{key}</key>\s*<string>)[^<]*(</string>)",
            lambda match: match.group(1) + value + match.group(2), updated,
        )
        if count != 1:
            raise ValueError(f"Info.plist 中应有且仅有一个 {key}。")
    plistlib.loads(updated.encode())
    PLIST.write_text(updated)
    (ROOT / "VERSION").write_text(version + "\n")
    print(f"已准备版本 {version}。完成修改、构建、验证及预览后，再运行本脚本归档。")


def archive(version, preview, notes):
    destination = validate_destination(version)
    if not notes.strip():
        raise ValueError("请用 --notes 写明本版改动、已完成的验证和已知限制。")
    if (ROOT / "VERSION").read_text().strip() != version:
        raise ValueError(f"VERSION 与 {version} 不一致。先运行 --prepare，再重新构建。")
    with PLIST.open("rb") as handle:
        source_info = plistlib.load(handle)
    built_plist = APP / "Contents/Info.plist"
    if not built_plist.is_file():
        raise ValueError("缺少可运行应用。请先运行 bash 'Mac小组件/build.sh'。")
    with built_plist.open("rb") as handle:
        app_info = plistlib.load(handle)
    for key in ("CFBundleShortVersionString", "CFBundleVersion"):
        if app_info.get(key) != source_info.get(key):
            raise ValueError("应用与源码版本不一致，请重新构建。")
    if app_info.get("CFBundleShortVersionString") != version:
        raise ValueError("应用版本与归档版本不一致，请重新构建。")
    preview = preview.resolve()
    materials = (ROOT / "素材库/时钟类型").resolve()
    if not preview.is_relative_to(materials) or not preview.is_file():
        raise ValueError("预览必须是「素材库/时钟类型」中已保存的成品图片。")
    if preview.read_bytes()[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("归档预览必须是 PNG 图片。")
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(APP)], check=True)
    executable = APP / "Contents/MacOS" / app_info["CFBundleExecutable"]
    architectures = subprocess.check_output(["lipo", "-archs", str(executable)], text=True).strip().split()
    arch_label = "universal" if len(architectures) > 1 else architectures[0]
    with (DIAGNOSTICS_APP / "Contents/Info.plist").open("rb") as handle:
        diagnostics_info = plistlib.load(handle)
    for key in ("CFBundleShortVersionString", "CFBundleVersion"):
        if diagnostics_info.get(key) != app_info.get(key):
            raise ValueError("自检工具版本与应用不一致，请重新构建。")
    subprocess.run(["codesign", "--verify", "--deep", "--strict", str(DIAGNOSTICS_APP)], check=True)
    diagnostics_executable = DIAGNOSTICS_APP / "Contents/MacOS" / diagnostics_info["CFBundleExecutable"]
    diagnostics_architectures = subprocess.check_output(["lipo", "-archs", str(diagnostics_executable)], text=True).strip().split()
    if sorted(diagnostics_architectures) != sorted(architectures):
        raise ValueError("自检工具与应用架构不一致。")
    embedded = APP / "Contents/Resources/留白自检.app"
    tool_files = {p.relative_to(DIAGNOSTICS_APP) for p in DIAGNOSTICS_APP.rglob("*") if p.is_file()}
    if tool_files != {p.relative_to(embedded) for p in embedded.rglob("*") if p.is_file()} or any(
        digest(DIAGNOSTICS_APP / p) != digest(embedded / p) for p in tool_files
    ):
        raise ValueError("应用内自检与独立自检副本不一致。")

    # Stage the complete release before publishing its directory name.
    staging = Path(tempfile.mkdtemp(prefix=".release-", dir=ARCHIVES))
    try:
        source = staging / "源码"
        source.mkdir()
        shutil.copytree(ROOT / "Mac小组件", source / "Mac小组件", ignore=IGNORED)
        shutil.copytree(ROOT / "创意喵", source / "创意喵", ignore=IGNORED)
        # Keep the maintenance map with future source snapshots. Older releases
        # remain immutable and may predate this optional guide directory.
        guide = ROOT / "项目结构与修改指南"
        if guide.is_dir():
            shutil.copytree(guide, source / guide.name, ignore=IGNORED)
        for name in ("AGENTS.md", "README.md", "VERSION", ".gitignore"):
            shutil.copy2(ROOT / name, source / name)
        (source / "scripts").mkdir()
        shutil.copy2(Path(__file__), source / "scripts/release.py")
        shutil.copytree(APP, staging / "留白.app", symlinks=True, ignore=IGNORED)
        shutil.copytree(DIAGNOSTICS_APP, staging / "留白自检.app", symlinks=True, ignore=IGNORED)
        shutil.copy2(preview, staging / "预览.png")
        source_materials = source / "素材库/时钟类型"
        source_materials.mkdir(parents=True)
        shutil.copy2(preview, source_materials / preview.name)
        # Keep this release's settings/theme previews with the archived docs.
        for asset in sorted(materials.glob(f"留白-{version}-*.png")):
            shutil.copy2(asset, source_materials / asset.name)
        # A small UI release may retain unchanged screenshots from an earlier
        # version. Keep those local Markdown references usable in its snapshot.
        for document in source.rglob("*.md"):
            original = ROOT / document.relative_to(source)
            for target in re.findall(r"\]\(([^)\n]+\.png)\)", document.read_text(encoding="utf-8")):
                asset = (original.parent / target).resolve()
                if asset.is_file() and asset.is_relative_to(materials):
                    shutil.copy2(asset, source_materials / asset.name)
        zip_path = staging / f"留白-{version}-macOS-{arch_label}.zip"
        with tempfile.TemporaryDirectory(prefix=".package-", dir=staging) as package_path:
            package = Path(package_path)
            shutil.copytree(staging / "留白.app", package / "留白.app", symlinks=True)
            shutil.copytree(staging / "留白自检.app", package / "留白自检.app", symlinks=True)
            subprocess.run(["ditto", "-c", "-k", "--sequesterRsrc",
                            str(package), str(zip_path)], check=True)
        archived_at = datetime.now().astimezone().isoformat(timespec="seconds")
        manifest = {
            "version": version,
            "bundleVersion": app_info["CFBundleVersion"],
            "archivedAt": archived_at,
            "architectures": architectures,
            "minimumMacOS": app_info.get("LSMinimumSystemVersion"),
            "archive": zip_path.name,
            "archiveSha256": digest(zip_path),
            "diagnosticsVersion": diagnostics_info["CFBundleShortVersionString"],
            "diagnosticsExecutableSha256": digest(diagnostics_executable),
            "previewSource": preview.relative_to(ROOT).as_posix(),
            "previewSha256": digest(staging / "预览.png"),
            "sourceSha256": {path.relative_to(source).as_posix(): digest(path)
                             for path in sorted(source.rglob("*")) if path.is_file()},
        }
        (staging / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
        (staging / "版本说明.md").write_text(
            f"# 留白 {version}\n\n归档时间：{archived_at}\n\n{notes.strip()}\n\n"
            "本文件夹为不可覆盖的版本快照。安装包使用本机 ad-hoc 签名，尚未进行 Apple 公证。\n"
        )
        validate_destination(version)
        staging.rename(destination)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    print(f"已归档版本 {version}：{destination}")
    print(f"安装包：{destination / zip_path.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prepare", action="store_true", help="构建前同步下一版本号")
    parser.add_argument("--version", help="准备下一版时递增版本号，归档时默认使用 VERSION 中的版本")
    parser.add_argument("--preview", type=Path, help="素材库中的 PNG 预览路径")
    parser.add_argument("--notes", default="", help="本版改动、验证结果及已知限制")
    args = parser.parse_args()
    with release_lock():
        version = args.version or (next_version() if args.prepare else (ROOT / "VERSION").read_text().strip())
        if args.prepare:
            prepare(version)
        else:
            preview = args.preview or ROOT / "素材库/时钟类型" / f"留白-{version}.png"
            archive(version, preview, args.notes)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(f"归档未完成：{error}", file=sys.stderr)
        sys.exit(1)
