// FNV-1a 64-bit state split into two 32-bit lanes. The prime is
// 0x100000001b3 = 0x100 * 2^32 + 0x1b3; because 0x1b3 is small, the full
// low-lane product is exactly representable as a Number (< 2^53), so the
// multiply can be done with Math.imul and plain arithmetic instead of BigInt.

function utf8Bytes(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) {
    let cp = text.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < text.length) {
      const low = text.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  return bytes;
}

export function fnv1a64Hex(text) {
  let hi = 0xcbf29ce4;
  let lo = 0x84222325;
  for (const byte of utf8Bytes(String(text))) {
    const mixed = (lo ^ byte) >>> 0;
    const product = mixed * 0x1b3;
    lo = product >>> 0;
    hi =
      (Math.imul(hi, 0x1b3) +
        Math.imul(mixed, 0x100) +
        Math.floor(product / 0x100000000)) >>>
      0;
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}
