// png-squeeze-01 entry: rewrite each screenshot as the smallest lossless PNG we can manage with Node's
// standard library alone. For every image we screen the lossless forms that can hold it exactly --
// palette (colour type 3), grey (0), grey+alpha (4), RGB (2), RGBA (6), and tRNS keying where a single
// transparent value allows it -- filter each form's rows (fixed Paeth, or the per-row minimum-sum choice
// among the five PNG filters), deflate at level 9, and keep the smallest whole file. Deterministic:
// the same input always yields the same bytes.
import { deflateSync, inflateSync, constants } from 'node:zlib';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
// The candidate list is FIXED (never pruned by the clock): two executions must write the same bytes,
// and a wall-clock branch could make them differ. The list is sized to finish well inside the 60 s
// wall on the practice set (~13 s on this machine, every instance answered by its first plan already).

// ---------- CRC32 ----------
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------- PNG writing ----------
function chunk(type, data) {
  const out = new Uint8Array(data.length + 12);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function ihdr(width, height, colourType) {
  const d = new Uint8Array(13);
  const dv = new DataView(d.buffer);
  dv.setUint32(0, width);
  dv.setUint32(4, height);
  d[8] = 8; // bit depth
  d[9] = colourType;
  return d;
}
function pngOf(parts) {
  let total = 8;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  let at = 8;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---------- PNG reading (the instance form: colour type 6, 8-bit; unfilters every filter type) ----------
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}
function decodeRgba(bytes) {
  let pos = 8;
  let width = 0;
  let height = 0;
  let colourType = -1;
  const idat = [];
  let idatLen = 0;
  while (pos < bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getUint32(0);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    const data = bytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      const dv = new DataView(bytes.buffer, bytes.byteOffset + pos + 8, 13);
      width = dv.getUint32(0);
      height = dv.getUint32(4);
      if (data[8] !== 8) throw new Error('bit depth not 8');
      colourType = data[9];
      if (data[10] !== 0 || data[11] !== 0 || data[12] !== 0) throw new Error('unsupported IHDR methods');
    } else if (type === 'IDAT') {
      idat.push(data);
      idatLen += len;
    } else if (type === 'IEND') break;
    pos += 12 + len;
  }
  if (colourType !== 6) throw new Error('input colour type not 6: ' + colourType);
  const joined = new Uint8Array(idatLen);
  let at = 0;
  for (const d of idat) {
    joined.set(d, at);
    at += d.length;
  }
  const raw = inflateSync(joined);
  const bpp = 4;
  const stride = width * bpp;
  const rgba = new Uint8Array(stride * height);
  let rp = 0;
  for (let y = 0; y < height; y++) {
    const f = raw[rp++];
    const rowAt = y * stride;
    const upAt = rowAt - stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[rp++];
      const left = x >= bpp ? rgba[rowAt + x - bpp] : 0;
      const up = y > 0 ? rgba[upAt + x] : 0;
      const upLeft = y > 0 && x >= bpp ? rgba[upAt + x - bpp] : 0;
      let out;
      if (f === 0) out = v;
      else if (f === 1) out = v + left;
      else if (f === 2) out = v + up;
      else if (f === 3) out = v + ((left + up) >> 1);
      else if (f === 4) out = v + paeth(left, up, upLeft);
      else throw new Error('bad filter ' + f);
      rgba[rowAt + x] = out & 0xff;
    }
  }
  return { rgba, width, height };
}

// ---------- analysis ----------
function analyse(rgba) {
  const n = rgba.length >>> 2;
  let opaque = true;
  let grey = true;
  const counts = new Map();
  let many = false;
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    if (rgba[d + 3] !== 255) opaque = false;
    if (rgba[d] !== rgba[d + 1] || rgba[d] !== rgba[d + 2]) grey = false;
    if (!many) {
      const c = (rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3];
      const k = counts.get(c);
      if (k === undefined) {
        if (counts.size === 256) many = true;
        else counts.set(c, 1);
      } else counts.set(c, k + 1);
    }
  }
  const colours = many
    ? null
    : [...counts.entries()].map(([c, count]) => ({
        rgba: [(c >>> 24) & 0xff, (c >>> 16) & 0xff, (c >>> 8) & 0xff, c & 0xff],
        count,
      }));
  return { opaque, grey, colours };
}

/** The single fully transparent value (packed RGB) every non-opaque pixel holds, or -1. */
function transparentKey(rgba, grey) {
  let key = -1;
  for (let d = 0; d < rgba.length; d += 4) {
    const a = rgba[d + 3];
    if (a === 255) continue;
    if (a !== 0) return -1;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (key === -1) key = v;
    else if (key !== v) return -1;
  }
  if (key === -1) return -1;
  for (let d = 0; d < rgba.length; d += 4) {
    if (rgba[d + 3] !== 255) continue;
    const v = grey ? rgba[d] : (rgba[d] << 16) | (rgba[d + 1] << 8) | rgba[d + 2];
    if (v === key) return -1;
  }
  return key;
}

// ---------- sample forms ----------
function samplesOf(rgba, ct) {
  const n = rgba.length >>> 2;
  if (ct === 6) return rgba;
  const ch = ct === 0 ? 1 : ct === 4 ? 2 : 3;
  const out = new Uint8Array(n * ch);
  for (let i = 0, d = 0, s = 0; i < n; i++, d += 4, s += ch) {
    if (ct === 0) out[s] = rgba[d];
    else if (ct === 4) {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 3];
    } else {
      out[s] = rgba[d];
      out[s + 1] = rgba[d + 1];
      out[s + 2] = rgba[d + 2];
    }
  }
  return out;
}

function paletteForm(rgba, colours, order) {
  const lum = (c) => 299 * c.rgba[0] + 587 * c.rgba[1] + 114 * c.rgba[2];
  const entries = [...colours].sort((x, y) => {
    const ta = x.rgba[3] === 255 ? 1 : 0;
    const tb = y.rgba[3] === 255 ? 1 : 0;
    if (ta !== tb) return ta - tb;
    if (ta === 0 && x.rgba[3] !== y.rgba[3]) return x.rgba[3] - y.rgba[3];
    if (order === 'luminance') return lum(x) - lum(y) || y.count - x.count;
    return y.count - x.count || lum(x) - lum(y);
  });
  const indexOf = new Map();
  entries.forEach((c, i) => indexOf.set((c.rgba[0] << 24) | (c.rgba[1] << 16) | (c.rgba[2] << 8) | c.rgba[3], i));
  const n = rgba.length >>> 2;
  const indices = new Uint8Array(n);
  for (let i = 0, d = 0; i < n; i++, d += 4) {
    indices[i] = indexOf.get((rgba[d] << 24) | (rgba[d + 1] << 16) | (rgba[d + 2] << 8) | rgba[d + 3]);
  }
  const plte = new Uint8Array(entries.length * 3);
  entries.forEach((c, i) => {
    plte[i * 3] = c.rgba[0];
    plte[i * 3 + 1] = c.rgba[1];
    plte[i * 3 + 2] = c.rgba[2];
  });
  let trns = null;
  let lastTrans = -1;
  entries.forEach((c, i) => {
    if (c.rgba[3] !== 255) lastTrans = i;
  });
  if (lastTrans >= 0) {
    trns = new Uint8Array(lastTrans + 1);
    entries.forEach((c, i) => {
      if (i <= lastTrans) trns[i] = c.rgba[3];
    });
  }
  return { samples: indices, plte, trns };
}

// ---------- filtering ----------
const FILTERED = new Uint8Array(0); // placeholder to keep shape clear; real buffers are per-call

function filterRowInto(samples, rowAt, stride, bpp, prevAt, f, out, outAt) {
  for (let x = 0; x < stride; x++) {
    const v = samples[rowAt + x];
    const left = x >= bpp ? samples[rowAt + x - bpp] : 0;
    const up = prevAt >= 0 ? samples[prevAt + x] : 0;
    const upLeft = prevAt >= 0 && x >= bpp ? samples[prevAt + x - bpp] : 0;
    let r;
    if (f === 0) r = v;
    else if (f === 1) r = v - left;
    else if (f === 2) r = v - up;
    else if (f === 3) r = v - ((left + up) >> 1);
    else r = v - paeth(left, up, upLeft);
    out[outAt + x] = r & 0xff;
  }
}

/** Filtered scanlines (filter byte + row) for one fixed filter, or per-row minimum-sum choice. */
function filterData(samples, width, height, bpp, mode) {
  const stride = width * bpp;
  const out = new Uint8Array((stride + 1) * height);
  const scratch = new Uint8Array(stride);
  for (let y = 0; y < height; y++) {
    const rowAt = y * stride;
    const prevAt = y > 0 ? rowAt - stride : -1;
    const outAt = y * (stride + 1);
    if (mode !== 'msad') {
      const f = mode === 'paeth' ? 4 : mode === 'up' ? 2 : mode === 'sub' ? 1 : mode === 'avg' ? 3 : 0;
      out[outAt] = f;
      filterRowInto(samples, rowAt, stride, bpp, prevAt, f, out, outAt + 1);
      continue;
    }
    let bestF = 0;
    let bestSum = Infinity;
    const bestRow = new Uint8Array(stride);
    for (let f = 0; f < 5; f++) {
      filterRowInto(samples, rowAt, stride, bpp, prevAt, f, scratch, 0);
      let sum = 0;
      for (let x = 0; x < stride; x++) {
        const b = scratch[x];
        sum += b < 128 ? b : 256 - b;
      }
      if (sum < bestSum) {
        bestSum = sum;
        bestF = f;
        bestRow.set(scratch);
      }
    }
    out[outAt] = bestF;
    out.set(bestRow, outAt + 1);
  }
  return out;
}

// ---------- one image ----------
function squeeze(rgba, width, height) {
  const { opaque, grey, colours } = analyse(rgba);
  const key = opaque ? -1 : transparentKey(rgba, grey);

  // Candidate forms: {ct, samples, plte?, trns?, plans:[{mode, strategy}...]} in priority order.
  // NB: zlib's default memLevel (8) beat memLevel 9 on every practice instance, so it is left unset.
  // The fixed-filter plans are the ones that actually won on the practice set (per-row MSAD and
  // Average never won outside palette indices, whose data is small enough to keep MSAD for).
  const S0 = constants.Z_DEFAULT_STRATEGY;
  const SF = constants.Z_FILTERED;
  const fullPlans = [
    { mode: 'paeth', strategy: S0 },
    { mode: 'up', strategy: S0 },
    { mode: 'sub', strategy: S0 },
    { mode: 'paeth', strategy: SF },
  ];
  // The house baseline itself (RGBA, every row Paeth, level 9): screened in as a safety candidate on
  // the branches that would otherwise lack it, so no instance is ever written larger than the baseline.
  const baselineForm = { ct: 6, samples: rgba, plans: [{ mode: 'paeth', strategy: S0 }] };
  const forms = [];
  if (colours && !grey) {
    for (const order of ['count', 'luminance']) {
      const p = paletteForm(rgba, colours, order);
      forms.push({
        ct: 3, samples: p.samples, plte: p.plte, trns: p.trns,
        plans: [
          { mode: 'msad', strategy: S0 },
          { mode: 'none', strategy: S0 },
          { mode: 'msad', strategy: SF },
          { mode: 'paeth', strategy: S0 },
        ],
      });
    }
  }
  if (grey) {
    if (opaque) forms.push({ ct: 0, samples: samplesOf(rgba, 0), plans: fullPlans });
    else if (key >= 0) {
      const trns = new Uint8Array(2);
      new DataView(trns.buffer).setUint16(0, key);
      forms.push({ ct: 0, samples: samplesOf(rgba, 0), trns, plans: fullPlans });
      forms.push({ ct: 4, samples: samplesOf(rgba, 4), plans: [{ mode: 'paeth', strategy: S0 }, { mode: 'up', strategy: S0 }] });
    } else forms.push({ ct: 4, samples: samplesOf(rgba, 4), plans: fullPlans });
    forms.push(baselineForm);
  } else if (!colours) {
    if (opaque) {
      forms.push({ ct: 2, samples: samplesOf(rgba, 2), plans: fullPlans });
      forms.push(baselineForm);
    } else if (key >= 0) {
      const trns = new Uint8Array(6);
      const dv = new DataView(trns.buffer);
      dv.setUint16(0, (key >> 16) & 0xff);
      dv.setUint16(2, (key >> 8) & 0xff);
      dv.setUint16(4, key & 0xff);
      forms.push({ ct: 2, samples: samplesOf(rgba, 2), trns, plans: fullPlans });
      forms.push(baselineForm);
    } else forms.push({ ct: 6, samples: rgba, plans: fullPlans });
  } else {
    // palette exists and is not grey: the palette forms above lead; RGBA fixed-Paeth is the safety net
    forms.push(baselineForm);
  }

  let best = null;
  for (const form of forms) {
    const bpp = form.ct === 3 || form.ct === 0 ? 1 : form.ct === 4 ? 2 : form.ct === 2 ? 3 : 4;
    const filteredByMode = new Map();
    for (let pi = 0; pi < form.plans.length; pi++) {
      const plan = form.plans[pi];
      if (!filteredByMode.has(plan.mode)) {
        filteredByMode.set(plan.mode, filterData(form.samples, width, height, bpp, plan.mode));
      }
      const compressed = deflateSync(filteredByMode.get(plan.mode), {
        chunkSize: 32 * 1024,
        level: 9,
        strategy: plan.strategy,
      });
      const parts = [chunk('IHDR', ihdr(width, height, form.ct))];
      if (form.plte) parts.push(chunk('PLTE', form.plte));
      if (form.trns) parts.push(chunk('tRNS', form.trns));
      parts.push(chunk('IDAT', new Uint8Array(compressed)));
      parts.push(chunk('IEND', new Uint8Array(0)));
      const png = pngOf(parts);
      if (!best || png.length < best.length) best = png;
    }
  }
  return best;
}

for (const id of readdirSync(I).sort()) {
  const { rgba, width, height } = decodeRgba(new Uint8Array(readFileSync(join(I, id, 'image.png'))));
  const out = squeeze(rgba, width, height);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'image.png'), out);
}
