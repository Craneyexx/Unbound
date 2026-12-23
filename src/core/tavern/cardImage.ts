// Byte-only conversion works without Window, canvas, a network fetch or Node globals.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function decodeCardBytes(input: string): Uint8Array {
  const data = input.replace(/\s+/g, '').replace(/={1,2}$/, '');
  const error = '角色卡数据编码不完整，请检查文件。';
  if (data.length % 4 === 1) throw new Error(error);
  const bytes = new Uint8Array(Math.floor((data.length * 3) / 4));
  let cursor = 0;
  let bits = 0;
  let carry = 0;
  for (let i = 0; i < data.length; i++) {
    const value = alphabet.indexOf(data[i]);
    if (value < 0) throw new Error(error);
    carry = (carry << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[cursor++] = (carry >>> bits) & 255;
    }
  }
  return bytes;
}

function encode(bytes: Uint8Array): string {
  const chunks: string[] = [];
  let block = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    block +=
      alphabet[n >>> 18] +
      alphabet[(n >>> 12) & 63] +
      (i + 1 < bytes.length ? alphabet[(n >>> 6) & 63] : '=') +
      (i + 2 < bytes.length ? alphabet[n & 63] : '=');
    if (block.length >= 8192) {
      chunks.push(block);
      block = '';
    }
  }
  return chunks.join('') + block;
}

export function isPngBytes(bytes: Uint8Array): boolean {
  return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte);
}

export function* pngChunks(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let start = 8; start + 12 <= bytes.length;) {
    const end = start + 12 + view.getUint32(start);
    if (end > bytes.length) break;
    const type = String.fromCharCode(...bytes.subarray(start + 4, start + 8));
    yield { type, start, end, data: bytes.subarray(start + 8, end - 4) };
    if (type === 'IEND') break;
    start = end;
  }
}

// A PNG is both a picture and a data container. Do not smuggle the unsanitized
// chara / ccv3 payload (or a second copy) into local storage and archive exports.
function pictureOnly(bytes: Uint8Array): Uint8Array {
  const clean = new Uint8Array(bytes.length);
  clean.set(bytes.subarray(0, 8));
  let offset = 8;
  for (const { type, start, end } of pngChunks(bytes)) {
    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt' || type === 'eXIf') continue;
    clean.set(bytes.subarray(start, end), offset);
    offset += end - start;
  }
  return clean.subarray(0, offset);
}

export function cardPicture(bytes: Uint8Array): string {
  if (isPngBytes(bytes)) return 'data:image/png;base64,' + encode(pictureOnly(bytes));
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
    return 'data:image/jpeg;base64,' + encode(bytes);
  if (
    String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
    String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP'
  )
    return 'data:image/webp;base64,' + encode(bytes);
  throw new Error('请选择本机的 PNG、JPEG 或 WebP 图片。');
}

export function localPicture(source: unknown): string | undefined {
  if (typeof source !== 'string' || !/^data:image\/(?:png|jpeg|webp);base64,/i.test(source)) return;
  try {
    return cardPicture(decodeCardBytes(source.slice(source.indexOf(',') + 1)));
  } catch {
    return;
  }
}
