import { AlertCircle, CheckCircle2, Loader2, SkipForward, X } from 'lucide-react';
import type { UploadTask } from '../types';

interface UploadDrawerProps {
  tasks: UploadTask[];
  isRunning: boolean;
  onClose: () => void;
}

export function UploadDrawer({ tasks, isRunning, onClose }: UploadDrawerProps) {
  if (tasks.length === 0) return null;

  const doneCount = tasks.filter((t) => t.status === 'done').length;
  const skippedCount = tasks.filter((t) => t.status === 'skipped').length;
  const errorCount = tasks.filter((t) => t.status === 'error').length;

  return (
    <div className="upload-drawer">
      <div className="upload-drawer-header">
        <div>
          <strong>
            {isRunning
              ? `コピー中 (${doneCount + skippedCount + errorCount}/${tasks.length})`
              : `完了: ${doneCount}件追加 / ${skippedCount}件重複スキップ${errorCount ? ` / ${errorCount}件エラー` : ''}`}
          </strong>
        </div>
        {!isRunning && (
          <button type="button" className="icon-btn small" onClick={onClose} aria-label="閉じる">
            <X size={16} />
          </button>
        )}
      </div>

      <div className="upload-task-list">
        {tasks.map((task) => (
          <div key={task.id} className={`upload-task-row status-${task.status}`}>
            <div className="upload-task-icon">
              {task.status === 'done' && <CheckCircle2 size={16} className="text-green" />}
              {task.status === 'skipped' && <SkipForward size={16} className="text-amber" />}
              {task.status === 'error' && <AlertCircle size={16} className="text-red" />}
              {(task.status === 'reading' ||
                task.status === 'uploading' ||
                task.status === 'pending') && <Loader2 size={16} className="spin" />}
            </div>
            <div className="upload-task-info">
              <div className="upload-task-name">{task.targetName || task.originalName}</div>
              <div className="upload-task-sub">
                {task.status === 'pending' && '待機中'}
                {task.status === 'reading' && '撮影日(EXIF)を読み取り中...'}
                {task.status === 'uploading' && `アップロード中 ${task.progress}%`}
                {task.status === 'done' && (task.message || 'コピー完了')}
                {task.status === 'skipped' && (task.message || '重複のためスキップ')}
                {task.status === 'error' && (task.message || 'エラー')}
              </div>
              {task.status === 'uploading' && (
                <div className="progress-track">
                  <div className="progress-fill" style={{ width: `${task.progress}%` }} />
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
