export type TakenAtSource = 'appProperties' | 'exif' | 'filename' | 'modifiedTime';

export interface DrivePhotoItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  takenAt: Date;
  takenAtIso: string;
  takenAtSource: TakenAtSource;
  thumbnailLink?: string;
  webViewLink?: string;
  width?: number;
  height?: number;
  fileHash?: string;
}

export type UploadStatus =
  | 'pending'
  | 'reading'
  | 'uploading'
  | 'done'
  | 'skipped'
  | 'error';

export interface UploadTask {
  id: string;
  file: File;
  originalName: string;
  targetName: string;
  takenAt?: Date;
  status: UploadStatus;
  progress: number;
  message?: string;
}
