// Detects image type from file signature (magic bytes), not the client's Content-Type.
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

const TYPES = {
  jpeg: { mime: 'image/jpeg', ext: 'jpg' },
  png: { mime: 'image/png', ext: 'png' },
  webp: { mime: 'image/webp', ext: 'webp' },
};

export function detectImage(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return TYPES.jpeg;
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return TYPES.png;
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return TYPES.webp;
  }
  return null;
}

export function mimeForExt(ext) {
  return Object.values(TYPES).find((t) => t.ext === ext)?.mime ?? 'application/octet-stream';
}
