const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

function deriveKanjiXorshiftSeed(itemId, salt) {
  let h = 0x811c9dc5;
  const prefix = TEXT_ENCODER.encode(`otakufy-k:${itemId}:`);
  for (let i = 0; i < prefix.length; i += 1) {
    h = Math.imul(h ^ prefix[i], 0x01000193) >>> 0;
  }
  for (let i = 0; i < salt.length; i += 1) {
    h = Math.imul(h ^ salt[i], 0x01000193) >>> 0;
  }
  return h || 0x6d2b79f5;
}

export function decodeKanjiAnswerBlob(itemId, blob) {
  if (!blob || typeof blob !== 'string') return null;
  try {
    const bin = atob(blob);
    if (bin.length < 9) return null;
    const raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      raw[i] = bin.charCodeAt(i);
    }
    const salt = raw.subarray(0, 8);
    const cipher = raw.subarray(8);
    let x = deriveKanjiXorshiftSeed(String(itemId), salt);
    const plain = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i += 1) {
      x ^= (x << 13) >>> 0;
      x ^= x >>> 17;
      x ^= (x << 5) >>> 0;
      x >>>= 0;
      plain[i] = cipher[i] ^ (x & 0xff);
    }
    return JSON.parse(TEXT_DECODER.decode(plain));
  } catch {
    return null;
  }
}

export const decodeAnswerBlob = decodeKanjiAnswerBlob;
