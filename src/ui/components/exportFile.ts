import { exportCopy, usesNativePicker } from '@adapters/capacitor/exportCopy.js';
import { isTauriRuntime } from '@adapters/tauri/detect.js';
import { tauriExportCopy } from '@adapters/tauri/tauriFiles.js';

export async function exportFile(blob: Blob, filename: string): Promise<string> {
  const cleaned = filename.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim();
  const name = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'unbound-export';
  if (isTauriRuntime()) return tauriExportCopy(blob, name);
  if (usesNativePicker()) return exportCopy(blob, name);
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.download = name;
  link.href = url;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return '已请求下载。若浏览器未响应，请使用复制。';
}
