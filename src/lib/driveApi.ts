import type { DrivePhotoItem, TakenAtSource } from '../types';
import { parseExifTimeString, parseFilenameDate } from './photoMeta';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

interface RawDriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  createdTime?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  webViewLink?: string;
  imageMediaMetadata?: {
    time?: string;
    width?: number;
    height?: number;
  };
  appProperties?: {
    takenAt?: string;
    fileHash?: string;
    source?: string;
  };
}

function toDrivePhotoItem(raw: RawDriveFile): DrivePhotoItem {
  let takenAt: Date | null = null;
  let takenAtSource: TakenAtSource = 'modifiedTime';

  if (raw.appProperties?.takenAt) {
    const dt = new Date(raw.appProperties.takenAt);
    if (!Number.isNaN(dt.getTime())) {
      takenAt = dt;
      takenAtSource = 'appProperties';
    }
  }
  if (!takenAt && raw.imageMediaMetadata?.time) {
    const dt = parseExifTimeString(raw.imageMediaMetadata.time);
    if (dt) {
      takenAt = dt;
      takenAtSource = 'exif';
    }
  }
  if (!takenAt) {
    const dt = parseFilenameDate(raw.name);
    if (dt) {
      takenAt = dt;
      takenAtSource = 'filename';
    }
  }
  if (!takenAt) {
    takenAt = new Date(raw.modifiedTime || raw.createdTime || Date.now());
    takenAtSource = 'modifiedTime';
  }

  return {
    id: raw.id,
    name: raw.name,
    mimeType: raw.mimeType,
    size: Number(raw.size || 0),
    takenAt,
    takenAtIso: takenAt.toISOString(),
    takenAtSource,
    thumbnailLink: raw.thumbnailLink,
    webViewLink: raw.webViewLink,
    width: raw.imageMediaMetadata?.width,
    height: raw.imageMediaMetadata?.height,
    fileHash: raw.appProperties?.fileHash,
  };
}

async function driveFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Google Drive API Error (${res.status}): ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

export async function ensureFolder(
  accessToken: string,
  folderName: string
): Promise<{ id: string; name: string }> {
  const escaped = folderName.replace(/'/g, "\\'");
  const q = `mimeType = 'application/vnd.google-apps.folder' and name = '${escaped}' and trashed = false`;
  const params = new URLSearchParams({
    q,
    fields: 'files(id,name)',
    pageSize: '10',
    spaces: 'drive',
  });
  const data = await driveFetch<{ files: Array<{ id: string; name: string }> }>(
    `${DRIVE_API}/files?${params.toString()}`,
    accessToken
  );

  if (data.files && data.files.length > 0) {
    return data.files[0];
  }

  const created = await driveFetch<{ id: string; name: string }>(
    `${DRIVE_API}/files?fields=id,name`,
    accessToken,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    }
  );
  return created;
}

export async function listFolderMedia(
  accessToken: string,
  folderId: string
): Promise<DrivePhotoItem[]> {
  const items: DrivePhotoItem[] = [];
  let pageToken: string | undefined;

  const q = `'${folderId}' in parents and trashed = false and (mimeType contains 'image/' or mimeType contains 'video/')`;
  const fields =
    'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,imageMediaMetadata(time,width,height),appProperties)';

  do {
    const params = new URLSearchParams({
      q,
      fields,
      pageSize: '100',
      orderBy: 'modifiedTime desc',
      spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);

    const data = await driveFetch<{ nextPageToken?: string; files?: RawDriveFile[] }>(
      `${DRIVE_API}/files?${params.toString()}`,
      accessToken
    );

    if (data.files) {
      for (const f of data.files) {
        items.push(toDrivePhotoItem(f));
      }
    }
    pageToken = data.nextPageToken;
  } while (pageToken);

  return items;
}

export async function uploadPhotoResumable(
  accessToken: string,
  folderId: string,
  file: File,
  targetName: string,
  takenAt: Date,
  fileHash: string,
  onProgress?: (pct: number) => void
): Promise<DrivePhotoItem> {
  const mimeType = file.type || 'application/octet-stream';
  const takenAtIso = takenAt.toISOString();

  const metadata = {
    name: targetName,
    parents: [folderId],
    modifiedTime: takenAtIso,
    createdTime: takenAtIso,
    appProperties: {
      takenAt: takenAtIso,
      fileHash,
      source: 'iphonedrive-pwa',
    },
  };

  const fields =
    'id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,imageMediaMetadata(time,width,height),appProperties';

  const initRes = await fetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=resumable&fields=${encodeURIComponent(fields)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify(metadata),
    }
  );

  if (!initRes.ok) {
    const text = await initRes.text().catch(() => '');
    throw new Error(`アップロード初期化失敗 (${initRes.status}): ${text.slice(0, 200)}`);
  }

  const uploadUrl = initRes.headers.get('Location');
  if (!uploadUrl) {
    throw new Error('アップロードURLの取得に失敗しました');
  }

  const rawUploaded = await new Promise<RawDriveFile>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', mimeType);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as RawDriveFile);
        } catch {
          reject(new Error('レスポンスの解析に失敗しました'));
        }
      } else {
        reject(new Error(`アップロード失敗 (${xhr.status}): ${xhr.responseText.slice(0, 200)}`));
      }
    };
    xhr.onerror = () => reject(new Error('ネットワークエラーでアップロードが中断されました'));
    xhr.send(file);
  });

  return toDrivePhotoItem(rawUploaded);
}

export async function fetchMediaBlobUrl(accessToken: string, fileId: string): Promise<string> {
  const res = await fetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw new Error(`メディア取得失敗 (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function trashDriveFile(accessToken: string, fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, accessToken, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}

const MULTIPART_LIMIT_BYTES = 5 * 1024 * 1024;

export async function uploadPhotoFast(
  accessToken: string,
  folderId: string,
  file: File,
  targetName: string,
  takenAt: Date,
  fileHash: string,
  onProgress?: (pct: number) => void
): Promise<DrivePhotoItem> {
  if (file.size > MULTIPART_LIMIT_BYTES) {
    return uploadPhotoResumable(accessToken, folderId, file, targetName, takenAt, fileHash, onProgress);
  }

  const mimeType = file.type || 'application/octet-stream';
  const takenAtIso = takenAt.toISOString();
  const metadata = {
    name: targetName,
    parents: [folderId],
    modifiedTime: takenAtIso,
    createdTime: takenAtIso,
    appProperties: {
      takenAt: takenAtIso,
      fileHash,
      source: 'iphonedrive-pwa',
    },
  };

  const fields =
    'id,name,mimeType,size,createdTime,modifiedTime,thumbnailLink,webViewLink,imageMediaMetadata(time,width,height),appProperties';

  const boundary = `iphonedrive_${Date.now()}_${Math.random().toString(16).slice(2)}`;
  const metaPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n`;
  const endPart = `\r\n--${boundary}--`;
  const body = new Blob([metaPart, file, endPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const rawUploaded = await new Promise<RawDriveFile>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(
      'POST',
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=${encodeURIComponent(fields)}`
    );
    xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`);
    xhr.setRequestHeader('Content-Type', `multipart/related; boundary=${boundary}`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as RawDriveFile);
        } catch {
          reject(new Error('レスポンスの解析に失敗しました'));
        }
      } else {
        reject(new Error(`アップロード失敗 (${xhr.status}): ${xhr.responseText.slice(0, 200)}`));
      }
    };
    xhr.onerror = () => reject(new Error('ネットワークエラーでアップロードが中断されました'));
    xhr.send(body);
  });

  return toDrivePhotoItem(rawUploaded);
}

export async function listFolderMediaRecursive(
  accessToken: string,
  folderId: string
): Promise<DrivePhotoItem[]> {
  const folderIds = [folderId];
  try {
    const subParams = new URLSearchParams({
      q: `'${folderId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`,
      fields: 'files(id,name)',
      pageSize: '50',
      spaces: 'drive',
    });
    const subData = await driveFetch<{ files?: Array<{ id: string; name: string }> }>(
      `${DRIVE_API}/files?${subParams.toString()}`,
      accessToken
    );
    if (subData.files) {
      for (const sf of subData.files) {
        folderIds.push(sf.id);
      }
    }
  } catch {
    // Fallback to root folder only if subfolder lookup fails
  }

  const all = await Promise.all(folderIds.map((fid) => listFolderMedia(accessToken, fid)));
  const seen = new Set<string>();
  const merged: DrivePhotoItem[] = [];
  for (const list of all) {
    for (const item of list) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    }
  }
  return merged;
}
