import { useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, HardDrive, RotateCcw } from 'lucide-react';
import type { RecordingStorage } from '../storage/recordingStore';

export interface StoragePanelProps {
  storage?: RecordingStorage;
  storageError?: string | null;
  backupBlocked: boolean;
  fileResult: string;
  onBackup: () => Promise<void>;
  onRestore: (file: File) => Promise<void>;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B';
  const unit = bytes < 1024 ** 2 ? 1 : bytes < 1024 ** 3 ? 2 : 3;
  return (bytes / 1024 ** unit).toFixed(1) + [' B', ' KB', ' MB', ' GB'][unit];
}

const action = 'inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#e7f1ff] px-4 text-xs font-semibold text-[#0058c4] hover:bg-[#d8e8ff] disabled:opacity-50 sm:flex-none';

export function StoragePanel({ storage, storageError, backupBlocked, fileResult, onBackup, onRestore }: StoragePanelProps) {
  const picker = useRef<HTMLInputElement>(null);
  const total = storage && storage.audioBytes + storage.frameBytes;
  const free = storage?.quota !== undefined && storage.usage !== undefined
    ? Math.max(0, storage.quota - storage.usage) : undefined;
  const isNative = Capacitor.isNativePlatform();
  return (
    <section aria-label="本机存储" className="rounded-2xl border border-border bg-card p-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-auto">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-foreground">
            <HardDrive className="h-4 w-4 text-brand" />
            本机存储
            <span className="tabular-nums">{total === undefined ? '读取中…' : formatSize(total)}</span>
            {free !== undefined && <span className="ml-auto text-xs font-normal text-muted">预计可用 {formatSize(free)}</span>}
          </div>
          {storage && (
            <>
              <div aria-hidden="true" className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[#e6e8ef]">
                {!!total && <div className="h-full bg-[#83cdf7]">
                  <div className="h-full bg-brand" style={{ width: (100 * storage.audioBytes / total) + '%' }} />
                </div>}
              </div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted">
                <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-brand" />原声 {storage.audioCount} 份 · {formatSize(storage.audioBytes)}</span>
                <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-[#83cdf7]" />曲线 {formatSize(storage.frameBytes)}</span>
              </div>
            </>
          )}
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          <button type="button" className={action} disabled={backupBlocked || !total} onClick={() => void onBackup()}>
            <Download className="h-4 w-4" />导出备份
          </button>
          <button type="button" className={action} disabled={backupBlocked || !storage} onClick={() => picker.current?.click()}>
            <RotateCcw className="h-4 w-4" />恢复备份
          </button>
          {/* 部分 Android 文件提供方无法识别自定义扩展名。选取后由解码器校验文件内容。 */}
          <input hidden ref={picker} type="file" aria-label="选择录音备份" onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file && !backupBlocked && window.confirm('从「' + file.name + '」恢复录音？只添加缺失记录，已有录音和备注保持不变。')) {
              void onRestore(file);
            }
          }} />
        </div>
      </div>
      <p className="mt-3 text-xs leading-relaxed text-muted">
        .vsbackup 包含原声、曲线、备注与分析时的校准信息，不含当前伴奏、全局偏好或独立校准档案，且未加密。恢复时只添加缺失记录。
      </p>
      {!isNative && (
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          浏览器与主屏幕入口的数据相互独立。iPhone 建议先从 Safari「添加到主屏幕」再录音；跨入口迁移请先导出 .vsbackup 并核对恢复后再清理原件。
        </p>
      )}
      {storageError && (
        <p role="alert" className="mt-2 rounded-xl border border-[#e7b56a] bg-[#fff4de] px-3 py-2 text-xs text-[#7c3400]">
          本机存储暂不可用（可能处于隐私浏览或存储受限）。请保留当前页面，优先导出临时 WAV 或稍后重试，切勿通过清除网站数据排障。
        </p>
      )}
      {storage?.lowSpace && <p role="alert" className="mt-2 rounded-xl bg-[#fff5e3] px-3 py-2 text-xs text-[#854100]">
        可用空间不足，录音可能无法保存。请先导出备份，确认文件已保存后再清理旧录音。
      </p>}
      {fileResult && <p role="status" aria-live="polite" className="mt-2 text-sm font-medium text-[#0058c4]">{fileResult}</p>}
    </section>
  );
}
