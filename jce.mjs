// minimal JCE decoder -> JS values
export class R {
  constructor(buf) { this.b = buf; this.p = 0; }
  u8() { return this.b[this.p++]; }
  i16() { const v = this.b.readInt16BE(this.p); this.p += 2; return v; }
  i32() { const v = this.b.readInt32BE(this.p); this.p += 4; return v; }
  i64() { const v = this.b.readBigInt64BE(this.p); this.p += 8; return v; }
  hdr() { let t = this.u8(); let tag = t >> 4, type = t & 15; if (tag === 15) tag = this.u8(); return { tag, type }; }
  val(type, tag) {
    switch (type) {
      case 0: return this.u8();
      case 1: return this.i16();
      case 2: return this.i32();
      case 3: return this.i64();
      case 4: { const v = this.b.readFloatBE(this.p); this.p += 4; return v; }
      case 5: { const v = this.b.readDoubleBE(this.p); this.p += 8; return v; }
      case 6: { const n = this.u8(); const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
      case 7: { const n = this.i32(); const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
      case 8: { const n = this.readIntVal(); const m = {}; for (let i = 0; i < n; i++) { const k = this.one(); const v = this.one(); m[String(k)] = v; } return m; }
      case 9: { const n = this.readIntVal(); const a = []; for (let i = 0; i < n; i++) a.push(this.one()); return a; }
      case 10: { const o = {}; while (true) { const { tag: t, type: ty } = this.hdr(); if (ty === 11) break; o[t] = this.val(ty, t); } return o; }
      case 11: return undefined;
      case 12: return null;
      case 13: { const etype = this.u8(); const n = this.readIntVal(); const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
      default: throw new Error('type? ' + type + ' at ' + this.p);
    }
  }
  readIntVal() { const { type } = this.hdr(); return this.val(type, 0); }
  one() { const { tag, type } = this.hdr(); return this.val(type, tag); }
  all() { const out = {}; while (this.p < this.b.length) { const { tag, type } = this.hdr(); if (type === 11) continue; out[tag] = this.val(type, tag); } return out; }
}
