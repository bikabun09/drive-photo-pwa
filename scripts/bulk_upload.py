#!/usr/bin/env python3
"""Burst uploader for iPhonedrive (100% compatible with the PWA naming & hash rules)."""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import hashlib
import mimetypes
import os
import re
import sys
import threading
from pathlib import Path
from typing import Any

from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient.discovery import build
from googleapiclient.http import MediaFileUpload

try:
    from PIL import Image, ExifTags
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
    except Exception:
        pass
    HAS_PIL = True
except Exception:
    HAS_PIL = False

SCOPES = ["https://www.googleapis.com/auth/drive"]
MEDIA_EXTS = {
    ".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".gif", ".tif", ".tiff",
    ".mov", ".mp4", ".m4v", ".avi", ".3gp",
}
DATED_PREFIX_RE = re.compile(r"^\d{8}_\d{6}_")
MULTIPART_LIMIT = 5 * 1024 * 1024
MAX_HASH_CHUNK = 2 * 1024 * 1024
LARGE_FILE_THRESHOLD = 10 * 1024 * 1024


def compute_file_hash(path: Path) -> str:
    """Matches PWA computeFileHash(): sha256(chunk + f':{size}').hexdigest()[:24]."""
    size = path.stat().st_size
    with path.open("rb") as f:
        data = f.read(MAX_HASH_CHUNK) if size > LARGE_FILE_THRESHOLD else f.read()
    h = hashlib.sha256()
    h.update(data)
    h.update(f":{size}".encode("utf-8"))
    return h.hexdigest()[:24]


def extract_taken_at(path: Path) -> tuple[dt.datetime, str]:
    if HAS_PIL and path.suffix.lower() in {".jpg", ".jpeg", ".heic", ".heif", ".tif", ".tiff", ".webp"}:
        try:
            with Image.open(path) as img:
                exif = img.getexif()
                if exif:
                    # Sub-IFD Exif (0x8769) holds DateTimeOriginal (36867) and CreateDate (36868)
                    exif_ifd = exif.get_ifd(0x8769) if hasattr(exif, "get_ifd") else {}
                    for raw in (
                        exif_ifd.get(36867),
                        exif_ifd.get(36868),
                        exif.get(306),
                    ):
                        if isinstance(raw, str):
                            try:
                                parsed = dt.datetime.strptime(raw.strip()[:19], "%Y:%m:%d %H:%M:%S")
                                return parsed.astimezone(), "exif"
                            except ValueError:
                                pass
        except Exception:
            pass
    mtime = path.stat().st_mtime
    return dt.datetime.fromtimestamp(mtime).astimezone(), "mtime"


def build_target_name(original_name: str, taken_at: dt.datetime) -> str:
    if DATED_PREFIX_RE.match(original_name):
        return original_name
    safe = re.sub(r'[/\\:*?"<>|]', "_", original_name)
    return f"{taken_at.strftime('%Y%m%d_%H%M%S')}_{safe}"


def load_credentials(credentials_path: Path, token_path: Path) -> Credentials:
    creds: Credentials | None = None
    if token_path.exists():
        creds = Credentials.from_authorized_user_file(str(token_path), SCOPES)
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            if not credentials_path.exists():
                sys.exit(f"エラー: OAuth認証ファイルが見つかりません: {credentials_path}")
            flow = InstalledAppFlow.from_client_secrets_file(str(credentials_path), SCOPES)
            creds = flow.run_local_server(port=0)
        token_path.parent.mkdir(parents=True, exist_ok=True)
        token_path.write_text(creds.to_json(), encoding="utf-8")
    return creds


def ensure_folder(service: Any, folder_name: str) -> str:
    escaped = folder_name.replace("'", "\\'")
    q = f"mimeType = 'application/vnd.google-apps.folder' and name = '{escaped}' and trashed = false"
    res = service.files().list(q=q, fields="files(id,name)", pageSize=10, spaces="drive").execute()
    files = res.get("files", [])
    if files:
        return files[0]["id"]
    created = service.files().create(
        body={"name": folder_name, "mimeType": "application/vnd.google-apps.folder"},
        fields="id",
    ).execute()
    return created["id"]


def list_existing(service: Any, folder_id: str) -> tuple[set[str], set[str]]:
    hashes: set[str] = set()
    names: set[str] = set()
    page_token: str | None = None
    q = f"'{folder_id}' in parents and trashed = false"
    while True:
        res = service.files().list(
            q=q,
            fields="nextPageToken,files(name,appProperties)",
            pageSize=1000,
            pageToken=page_token,
            spaces="drive",
        ).execute()
        for f in res.get("files", []):
            if f.get("name"):
                names.add(f["name"])
            fh = (f.get("appProperties") or {}).get("fileHash")
            if fh:
                hashes.add(fh)
        page_token = res.get("nextPageToken")
        if not page_token:
            break
    return hashes, names


def scan_media_files(source_dir: Path) -> list[Path]:
    result: list[Path] = []
    for root, _, files in os.walk(source_dir):
        for name in files:
            p = Path(root) / name
            if p.suffix.lower() in MEDIA_EXTS and not name.startswith("._"):
                result.append(p)
    result.sort()
    return result


def main() -> None:
    parser = argparse.ArgumentParser(
        description="iPhoneから移した写真をGoogleドライブの iPhonedrive フォルダへ撮影日順に一括転送します。"
    )
    parser.add_argument("source", type=Path, help="写真・動画が入ったローカルフォルダ")
    parser.add_argument("--folder", default="iPhonedrive", help="Googleドライブの保存先フォルダ名")
    parser.add_argument(
        "--credentials",
        type=Path,
        default=Path.home() / "client_secret.json",
        help="デスクトップアプリ用 OAuth client_secret.json のパス",
    )
    parser.add_argument(
        "--token",
        type=Path,
        default=Path.home() / ".config" / "iphonedrive" / "token.json",
        help="認証トークン保存先",
    )
    parser.add_argument("--workers", type=int, default=4, help="同時アップロード数（デフォルト: 4）")
    parser.add_argument("--dry-run", action="store_true", help="実際にはアップロードせず対象だけ表示")
    args = parser.parse_args()

    if not args.source.exists() or not args.source.is_dir():
        sys.exit(f"エラー: フォルダが見つかりません: {args.source}")

    files = scan_media_files(args.source)
    print(f"対象メディア検出: {len(files)} 件 ({args.source})")
    if not files:
        return

    creds = load_credentials(args.credentials, args.token)
    service = build("drive", "v3", credentials=creds, cache_discovery=False)
    folder_id = ensure_folder(service, args.folder)
    existing_hashes, existing_names = list_existing(service, folder_id)
    print(f"ドライブ既存ファイル: {len(existing_names)} 件（ハッシュ登録済み: {len(existing_hashes)} 件）")

    lock = threading.Lock()
    stats = {"done": 0, "skipped": 0, "error": 0}
    tls = threading.local()

    def get_service() -> Any:
        if not hasattr(tls, "service"):
            tls.service = build("drive", "v3", credentials=creds, cache_discovery=False)
        return tls.service

    def process_one(path: Path) -> str:
        try:
            taken_at, src = extract_taken_at(path)
            target_name = build_target_name(path.name, taken_at)
            file_hash = compute_file_hash(path)

            with lock:
                if file_hash in existing_hashes or target_name in existing_names:
                    stats["skipped"] += 1
                    return f"[SKIP] {target_name}"
                existing_hashes.add(file_hash)
                existing_names.add(target_name)

            if args.dry_run:
                stats["done"] += 1
                return f"[DRY]  {target_name} ({src})"

            mime_type, _ = mimetypes.guess_type(path.name)
            mime_type = mime_type or "application/octet-stream"
            taken_iso = taken_at.astimezone(dt.timezone.utc).isoformat().replace("+00:00", "Z")
            metadata = {
                "name": target_name,
                "parents": [folder_id],
                "modifiedTime": taken_iso,
                "createdTime": taken_iso,
                "appProperties": {
                    "takenAt": taken_iso,
                    "fileHash": file_hash,
                    "source": "iphonedrive-bulk",
                },
            }
            resumable = path.stat().st_size > MULTIPART_LIMIT
            media = MediaFileUpload(str(path), mimetype=mime_type, resumable=resumable)
            get_service().files().create(
                body=metadata,
                media_body=media,
                fields="id",
            ).execute()

            with lock:
                stats["done"] += 1
            return f"[OK]   {target_name} ({src})"
        except Exception as exc:
            with lock:
                stats["error"] += 1
            return f"[ERR]  {path.name}: {exc}"

    total = len(files)
    done_so_far = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        for msg in pool.map(process_one, files):
            done_so_far += 1
            print(f"({done_so_far}/{total}) {msg}")

    print(
        f"\n完了: 追加={stats['done']} / 重複スキップ={stats['skipped']} / エラー={stats['error']}"
    )


if __name__ == "__main__":
    main()
