/**
 * Compress a string for the network (gzip, then base64) and back. A saved game is ~10× smaller
 * gzipped. Falls back to plain text where CompressionStream isn't available.
 */
export async function pack(text: string): Promise<string> {
  if (typeof CompressionStream === 'undefined') return `j:${text}`;
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `z:${btoa(bin)}`;
}

/** a whole saved game is a few hundred KB at most; anything bigger is refused (no gzip bombs) */
export const UNPACK_LIMIT = 2 * 1024 * 1024;

export async function unpack(data: string, limit = UNPACK_LIMIT): Promise<string> {
  if (data.startsWith('j:')) {
    if (data.length > limit) throw new Error('too big');
    return data.slice(2);
  }
  const bin = atob(data.slice(2));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      throw new Error('too big');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(out);
}
