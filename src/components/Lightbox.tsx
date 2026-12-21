import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Trash2, X } from 'lucide-react';
import type { DrivePhotoItem } from '../types';
import { fetchMediaBlobUrl } from '../lib/driveApi';

interface LightboxProps {
  items: DrivePhotoItem[];
  currentIndex: number;
  accessToken: string;
  onClose: () => void;
  onChangeIndex: (idx: number) => void;
  onTrash: (item: DrivePhotoItem) => Promise<void>;
}

const formatDateTimeJa = (date: Date) =>
  new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);

const formatBytes = (bytes: number) => {
  if (!bytes) return '-';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export function Lightbox({
  items,
  currentIndex,
  accessToken,
  onClose,
  onChangeIndex,
  onTrash,
}: LightboxProps) {
  const item = items[currentIndex];
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  const isVideo = item.mimeType.startsWith('video/');

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setBlobUrl(null);

    fetchMediaBlobUrl(accessToken, item.id)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch(() => {
        if (active && item.thumbnailLink) {
          setBlobUrl(item.thumbnailLink.replace(/=s\d+$/, '=s1600'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [accessToken, item.id, item.thumbnailLink]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && currentIndex > 0) onChangeIndex(currentIndex - 1);
      if (e.key === 'ArrowRight' && currentIndex < items.length - 1)
        onChangeIndex(currentIndex + 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentIndex, items.length, onChangeIndex, onClose]);

  const handleTrash = async () => {
    if (!window.confirm(`「${item.name}」をGoogleドライブのゴミ箱に移動しますか？`)) return;
    setDeleting(true);
    try {
      await onTrash(item);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="lightbox-backdrop" onClick={onClose}>
      <div className="lightbox-shell" onClick={(e) => e.stopPropagation()}>
        <div className="lightbox-header">
          <div className="lightbox-meta">
            <div className="lightbox-date">{formatDateTimeJa(item.takenAt)}</div>
            <div className="lightbox-sub">
              {item.name} ・ {formatBytes(item.size)}
            </div>
          </div>
          <div className="lightbox-actions">
            {item.webViewLink && (
              <a
                href={item.webViewLink}
                target="_blank"
                rel="noreferrer"
                className="icon-btn"
                title="Googleドライブで開く"
              >
                <ExternalLink size={18} />
              </a>
            )}
            <button
              type="button"
              className="icon-btn danger"
              onClick={handleTrash}
              disabled={deleting}
              title="ゴミ箱へ移動"
            >
              <Trash2 size={18} />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} title="閉じる">
              <X size={20} />
            </button>
          </div>
        </div>

        <div className="lightbox-stage">
          {currentIndex > 0 && (
            <button
              type="button"
              className="nav-arrow left"
              onClick={() => onChangeIndex(currentIndex - 1)}
              aria-label="前へ"
            >
              <ChevronLeft size={28} />
            </button>
          )}

          {loading ? (
            <div className="lightbox-spinner">読み込み中...</div>
          ) : blobUrl ? (
            isVideo ? (
              <video src={blobUrl} controls playsInline className="lightbox-media" />
            ) : (
              <img src={blobUrl} alt={item.name} className="lightbox-media" />
            )
          ) : (
            <div className="lightbox-spinner">プレビューを読み込めませんでした</div>
          )}

          {currentIndex < items.length - 1 && (
            <button
              type="button"
              className="nav-arrow right"
              onClick={() => onChangeIndex(currentIndex + 1)}
              aria-label="次へ"
            >
              <ChevronRight size={28} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
