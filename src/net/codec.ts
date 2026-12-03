/** Little binary writer/reader for network packets (little-endian, growable). */
export class Writer {
  private buf = new ArrayBuffer(4096);
  private view = new DataView(this.buf);
  private bytes = new Uint8Array(this.buf);
  pos = 0;

  private need(n: number) {
    if (this.pos + n <= this.buf.byteLength) return;
    let size = this.buf.byteLength * 2;
    while (size < this.pos + n) size *= 2;
    const next = new ArrayBuffer(size);
    new Uint8Array(next).set(this.bytes.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next);
    this.bytes = new Uint8Array(next);
  }
  u8(v: number) {
    this.need(1);
    this.view.setUint8(this.pos, v);
    this.pos += 1;
  }
  i8(v: number) {
    this.need(1);
    this.view.setInt8(this.pos, Math.max(-128, Math.min(127, Math.round(v))));
    this.pos += 1;
  }
  u16(v: number) {
    this.need(2);
    this.view.setUint16(this.pos, Math.max(0, Math.min(65535, Math.round(v))), true);
    this.pos += 2;
  }
  i16(v: number) {
    this.need(2);
    this.view.setInt16(this.pos, Math.max(-32768, Math.min(32767, Math.round(v))), true);
    this.pos += 2;
  }
  u32(v: number) {
    this.need(4);
    this.view.setUint32(this.pos, v >>> 0, true);
    this.pos += 4;
  }
  f32(v: number) {
    this.need(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
  }
  /** a copy of what's been written */
  done(): ArrayBuffer {
    return this.buf.slice(0, this.pos);
  }
  reset() {
    this.pos = 0;
  }
}

export class Reader {
  private view: DataView;
  pos = 0;
  constructor(buf: ArrayBuffer) {
    this.view = new DataView(buf);
  }
  get left() {
    return this.view.byteLength - this.pos;
  }
  u8() {
    return this.view.getUint8(this.pos++);
  }
  i8() {
    return this.view.getInt8(this.pos++);
  }
  u16() {
    const v = this.view.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }
  i16() {
    const v = this.view.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }
  u32() {
    const v = this.view.getUint32(this.pos, true);
    this.pos += 4;
    return v;
  }
  f32() {
    const v = this.view.getFloat32(this.pos, true);
    this.pos += 4;
    return v;
  }
}
