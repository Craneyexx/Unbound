import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { UnboundBridge } from 'unbound-bridge';

export const usesNativePicker = () => Capacitor.isNativePlatform();

function base64(block: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(block);
  });
}

// Stream blocks across the string-only bridge. Export a copy of this one
// temporary file, never grant access to the library or to the whole cache.
export async function exportCopy(blob: Blob, name: string) {
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)))
    .map(n => n.toString(16).padStart(2, '0')).join('');
  const path = 'unbound-export-' + token;
  const directory = Directory.Cache;
  const block = 384 * 1024;
  try {
    for (let start = 0; start < blob.size || start === 0; start += block) {
      const data = await base64(blob.slice(start, start + block));
      if (start) await Filesystem.appendFile({path, directory, data});
      else await Filesystem.writeFile({path, directory, data});
    }
    const {size} = await Filesystem.stat({directory,path});
    if (size !== blob.size) throw new Error('导出副本不完整。');
    const result = await UnboundBridge.exportCopy!({token,name,mime: blob.type.split(';')[0] || 'application/octet-stream'});
    return result.saved ? '已保存副本' : '已取消保存';
  } finally {
    await Filesystem.deleteFile({directory,path}).catch(() => {});
  }
}
