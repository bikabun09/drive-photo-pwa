import { useEffect, useState } from 'react';
import { Film, Image as ImageIcon } from 'lucide-react';
import type { DrivePhotoItem } from '../types';
import { fetchMediaBlobUrl } from '../lib/driveApi';

interface PhotoTileProps {
  item: DrivePhotoItem;
  accessToken: string;
  onSelect: (item: DrivePhotoItem) => void;
}

export function PhotoTile({ item, accessToken, onSelect }: PhotoTileProps) {
  const initialSrc = item.thumbnailLink
    ? item.thumbnailLink.replace(/=s\d+$/, '=s400')
    : null;
  const [imgSrc, setImgSrc] = useState<string | null>(initialSrc);
  const [failed, setFailed] = useState(false);

  const isVideo = item.mimeType.startsWith('video/');

  useEffect(() => {
    let revokedUrl: string | null = null;
    if (!imgSrc && !failed && !isVideo) {
      fetchMediaBlobUrl(accessToken, item.id)
        .then((url) => {
          revokedUrl = url;
          setImgSrc(url);
        })
        .catch(() => setFailed(true));
    }
    return () => {
      if (revokedUrl) URL.revokeObjectURL(revokedUrl);
    };
  }, [accessToken, item.id, imgSrc, failed, isVideo]);

  const handleImgError = () => {
    if (imgSrc && imgSrc.startsWith('http') && !isVideo) {
      setImgSrc(null);
    } else {
      setFailed(true);
    }
  };

  const dayLabel = `${item.takenAt.getMonth() + 1}/${item.takenAt.getDate()}`;

  return (
    <button
      type="button"
      className="photo-tile"
      onClick={() => onSelect(item)}
      aria-label={item.name}
    >
      {imgSrc && !failed ? (
        <img
          src={imgSrc}
          alt={item.name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={handleImgError}
        />
      ) : (
        <div className="photo-tile-fallback">
          {isVideo ? <Film size={24} /> : <ImageIcon size={24} />}
          <span>{item.name.slice(0, 14)}</span>
        </div>
      )}
      {isVideo && (
        <span className="tile-badge video-badge">
          <Film size={12} />
        </span>
      )}
      <span className="tile-date">{dayLabel}</span>
    </button>
  );
}
