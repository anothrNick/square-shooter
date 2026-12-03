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

export async function unpack(data: string): Promise<string> {
  if (data.startsWith('j:')) return data.slice(2);
  const bin = atob(data.slice(2));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}
