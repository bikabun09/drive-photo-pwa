import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  CloudUpload,
  FolderOpen,
  LogIn,
  LogOut,
  RefreshCw,
  Settings,
} from 'lucide-react';
import type { DrivePhotoItem, UploadTask } from './types';
import {
  clearCachedToken,
  loadCachedToken,
  requestGoogleAccessToken,
  revokeGoogleToken,
} from './lib/googleAuth';
import {
  ensureFolder,
  listFolderMedia,
  trashDriveFile,
  uploadPhotoFast,
} from './lib/driveApi';
import { buildDatedFilename, computeFileHash, extractTakenAt } from './lib/photoMeta';
import { PhotoTile } from './components/PhotoTile';
import { Lightbox } from './components/Lightbox';
import { UploadDrawer } from './components/UploadDrawer';

const CLIENT_ID_KEY = 'iphonedrive_google_client_id';
const FOLDER_NAME_KEY = 'iphonedrive_folder_name';

const DEFAULT_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string) || '82950312446-lht2037v16dvmet4tjc6lmubv34h5qa1.apps.googleusercontent.com';
const DEFAULT_FOLDER_NAME = (import.meta.env.VITE_DRIVE_FOLDER_NAME as string) || 'iPhonedrive';
const DRIVE_SCOPE =
  (import.meta.env.VITE_GOOGLE_DRIVE_SCOPE as string) ||
  'https://www.googleapis.com/auth/drive';

export default function App() {
  const [clientId, setClientId] = useState<string>(
    () => localStorage.getItem(CLIENT_ID_KEY) || DEFAULT_CLIENT_ID
  );
  const [folderName, setFolderName] = useState<string>(
    () => localStorage.getItem(FOLDER_NAME_KEY) || DEFAULT_FOLDER_NAME
  );
  const [showSettings, setShowSettings] = useState(false);

  const [accessToken, setAccessToken] = useState<string | null>(() => loadCachedToken());
  const [folderId, setFolderId] = useState<string | null>(null);
  const [photos, setPhotos] = useState<DrivePhotoItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const syncDrive = useCallback(
    async (token: string) => {
      setLoading(true);
      setError(null);
      try {
        const folder = await ensureFolder(token, folderName.trim() || 'iPhonedrive');
        setFolderId(folder.id);
        const media = await listFolderMedia(token, folder.id);
        setPhotos(media);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Googleドライブの読み込みに失敗しました';
        if (msg.includes('(401)')) {
          clearCachedToken();
          setAccessToken(null);
          setError('セッションの有効期限が切れました。再度Googleでログインしてください。');
        } else {
          setError(msg);
        }
      } finally {
        setLoading(false);
      }
    },
    [folderName]
  );

  useEffect(() => {
    if (accessToken) {
      void syncDrive(accessToken);
    }
  }, [accessToken, syncDrive]);

  const sortedPhotos = useMemo(() => {
    const copy = [...photos];
    copy.sort((a, b) => {
      const diff = a.takenAt.getTime() - b.takenAt.getTime();
      if (diff !== 0) return sortOrder === 'desc' ? -diff : diff;
      return sortOrder === 'desc' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name);
    });
    return copy;
  }, [photos, sortOrder]);

  const groupedByMonth = useMemo(() => {
    const groups: Array<{ key: string; label: string; items: DrivePhotoItem[] }> = [];
    const map = new Map<string, DrivePhotoItem[]>();
    for (const item of sortedPhotos) {
      const y = item.takenAt.getFullYear();
      const m = item.takenAt.getMonth() + 1;
      const key = `${y}-${String(m).padStart(2, '0')}`;
      const list = map.get(key);
      if (list) {
        list.push(item);
      } else {
        const arr = [item];
        map.set(key, arr);
        groups.push({ key, label: `${y}年${m}月`, items: arr });
      }
    }
    return groups;
  }, [sortedPhotos]);

  const handleSignIn = async () => {
    const trimmedId = clientId.trim();
    if (!trimmedId) {
      setShowSettings(true);
      setError('先にGoogle OAuth クライアントIDを設定してください。');
      return;
    }
    setError(null);
    try {
      const token = await requestGoogleAccessToken(trimmedId, DRIVE_SCOPE, '');
      setAccessToken(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ログインに失敗しました');
    }
  };

  const handleSignOut = () => {
    if (accessToken) revokeGoogleToken(accessToken);
    setAccessToken(null);
    setFolderId(null);
    setPhotos([]);
    setSelectedIndex(null);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem(CLIENT_ID_KEY, clientId.trim());
    localStorage.setItem(FOLDER_NAME_KEY, folderName.trim() || 'iPhonedrive');
    setShowSettings(false);
    setError(null);
    if (accessToken) {
      void syncDrive(accessToken);
    }
  };

  const updateTask = (id: string, patch: Partial<UploadTask>) => {
    setUploadTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)));
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || !accessToken || !folderId) return;

    const files = Array.from(fileList);

    const initialTasks: UploadTask[] = files.map((file, idx) => ({
      id: `${Date.now()}-${idx}-${file.name}`,
      file,
      originalName: file.name,
      targetName: file.name,
      status: 'pending',
      progress: 0,
    }));

    setUploadTasks(initialTasks);
    setIsUploading(true);
    setError(null);

    const existingHashes = new Set(photos.map((p) => p.fileHash).filter(Boolean) as string[]);
    const existingNames = new Set(photos.map((p) => p.name));
    const newlyUploaded: DrivePhotoItem[] = [];

    const CONCURRENCY = 3;
    let cursor = 0;

    const processTask = async (task: UploadTask) => {
      try {
        updateTask(task.id, { status: 'reading' });
        const [{ date: takenAt, source }, fileHash] = await Promise.all([
          extractTakenAt(task.file),
          computeFileHash(task.file),
        ]);
        const targetName = buildDatedFilename(task.originalName, takenAt);
        updateTask(task.id, { targetName, takenAt });

        if (existingHashes.has(fileHash) || existingNames.has(targetName)) {
          updateTask(task.id, {
            status: 'skipped',
            progress: 100,
            message: 'すでに iPhonedrive に保存済み',
          });
          return;
        }

        // Reserve immediately so concurrent tasks with the same photo skip cleanly
        existingHashes.add(fileHash);
        existingNames.add(targetName);

        updateTask(task.id, { status: 'uploading', progress: 0 });
        const uploaded = await uploadPhotoFast(
          accessToken,
          folderId,
          task.file,
          targetName,
          takenAt,
          fileHash,
          (pct) => updateTask(task.id, { progress: pct })
        );

        newlyUploaded.push(uploaded);

        const sourceLabel = source === 'exif' ? 'EXIF撮影日' : 'ファイル日時';
        updateTask(task.id, {
          status: 'done',
          progress: 100,
          message: `${sourceLabel}で保存完了`,
        });
      } catch (err) {
        updateTask(task.id, {
          status: 'error',
          message: err instanceof Error ? err.message : 'アップロード失敗',
        });
      }
    };

    const workers = Array.from({ length: Math.min(CONCURRENCY, initialTasks.length) }, async () => {
      while (cursor < initialTasks.length) {
        const current = initialTasks[cursor++];
        await processTask(current);
      }
    });
    await Promise.all(workers);

    if (newlyUploaded.length > 0) {
      setPhotos((prev) => [...newlyUploaded, ...prev]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    setIsUploading(false);
  };

  const handleTrash = async (item: DrivePhotoItem) => {
    if (!accessToken) return;
    await trashDriveFile(accessToken, item.id);
    setPhotos((prev) => prev.filter((p) => p.id !== item.id));
    setSelectedIndex(null);
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <div>
            <div className="brand-title">iPhonedrive</div>
            <div className="brand-sub">
              {accessToken ? `フォルダ: ${folderName} (${photos.length}件)` : 'Googleドライブ写真ギャラリー'}
            </div>
          </div>
        </div>

        <div className="header-actions">
          {accessToken && (
            <>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                title={sortOrder === 'desc' ? '新しい順 → 古い順に切替' : '古い順 → 新しい順に切替'}
              >
                <ArrowDownUp size={17} />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={() => void syncDrive(accessToken)}
                disabled={loading}
                title="再読み込み"
              >
                <RefreshCw size={17} className={loading ? 'spin' : ''} />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => setShowSettings((v) => !v)}
            title="設定"
          >
            <Settings size={17} />
          </button>
          {accessToken ? (
            <button type="button" className="icon-btn" onClick={handleSignOut} title="ログアウト">
              <LogOut size={17} />
            </button>
          ) : (
            <button type="button" className="btn primary" onClick={handleSignIn}>
              <LogIn size={16} />
              ログイン
            </button>
          )}
        </div>
      </header>

      <main className="main-container">
        {error && <div className="error-banner">{error}</div>}

        {showSettings && (
          <form className="setup-card" onSubmit={handleSaveSettings}>
            <h2>接続設定</h2>
            <p>
              Google Cloud Console で作成した「ウェブアプリケーション」の OAuth 2.0 クライアントIDと、保存先フォルダ名を指定します。
            </p>
            <div className="field">
              <label htmlFor="client-id">Google OAuth クライアントID</label>
              <input
                id="client-id"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                placeholder="xxxxxxxxxxxx-xxxxxxxxxxxxxxxx.apps.googleusercontent.com"
              />
            </div>
            <div className="field">
              <label htmlFor="folder-name">Googleドライブの専用フォルダ名</label>
              <input
                id="folder-name"
                type="text"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="iPhonedrive"
              />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" className="btn primary">
                保存
              </button>
              <button type="button" className="btn" onClick={() => setShowSettings(false)}>
                閉じる
              </button>
            </div>
          </form>
        )}

        {!accessToken && !showSettings && (
          <div className="setup-card">
            <h2>iPhonedrive へようこそ</h2>
            <p>
              iPhoneの写真を選んで Googleドライブの専用フォルダ「<strong>{folderName}</strong>」にコピーします。EXIFの撮影日時を自動取得してファイル名（<code>YYYYMMDD_HHmmss_...</code>）と更新日時に反映するため、Googleドライブ上でも撮影日順に並びます。
            </p>
            {!clientId.trim() ? (
              <button type="button" className="btn primary" onClick={() => setShowSettings(true)}>
                <Settings size={16} />
                まずはクライアントIDを設定
              </button>
            ) : (
              <button type="button" className="btn primary" onClick={handleSignIn}>
                <LogIn size={16} />
                Googleアカウントでログイン
              </button>
            )}
          </div>
        )}

        {accessToken && (
          <>
            <div className="status-bar">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <FolderOpen size={15} />
                Googleドライブ / <strong>{folderName}</strong>
              </span>
              <span>
                並び順: <strong>{sortOrder === 'desc' ? '撮影日（新しい順）' : '撮影日（古い順）'}</strong>
              </span>
            </div>

            {loading && photos.length === 0 ? (
              <div className="empty-state">Googleドライブから写真を読み込み中...</div>
            ) : sortedPhotos.length === 0 ? (
              <div className="empty-state">
                <p>「{folderName}」フォルダにまだ写真がありません。</p>
                <p>右下の「写真をコピー」からiPhoneの写真を選んでアップロードできます。</p>
              </div>
            ) : (
              groupedByMonth.map((group) => (
                <section key={group.key} className="month-section">
                  <h2 className="month-heading">
                    <span>{group.label}</span>
                    <span className="month-count">{group.items.length}枚</span>
                  </h2>
                  <div className="photo-grid">
                    {group.items.map((item) => (
                      <PhotoTile
                        key={item.id}
                        item={item}
                        accessToken={accessToken}
                        onSelect={(clicked) => {
                          const idx = sortedPhotos.findIndex((p) => p.id === clicked.id);
                          if (idx >= 0) setSelectedIndex(idx);
                        }}
                      />
                    ))}
                  </div>
                </section>
              ))
            )}
          </>
        )}
      </main>

      {accessToken && folderId && (
        <>
          <input
            id="photo-file-input"
            ref={fileInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            disabled={isUploading}
            className="sr-only-input"
            onChange={handleFilesSelected}
          />
          <label
            htmlFor="photo-file-input"
            className={`fab-upload${isUploading ? ' disabled' : ''}`}
            role="button"
            aria-disabled={isUploading}
          >
            <CloudUpload size={20} />
            {isUploading ? 'コピー中...' : '写真をコピー'}
          </label>
        </>
      )}

      <UploadDrawer
        tasks={uploadTasks}
        isRunning={isUploading}
        onClose={() => setUploadTasks([])}
      />

      {accessToken && selectedIndex !== null && sortedPhotos[selectedIndex] && (
        <Lightbox
          items={sortedPhotos}
          currentIndex={selectedIndex}
          accessToken={accessToken}
          onClose={() => setSelectedIndex(null)}
          onChangeIndex={setSelectedIndex}
          onTrash={handleTrash}
        />
      )}
    </div>
  );
}
