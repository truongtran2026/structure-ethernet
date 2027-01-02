#!/usr/bin/env node
// Kiểm tra dữ liệu mảng Truyền dẫn theo references/transport-schema.md.
// Dùng: node validate-transport.mjs <thư mục project>. Thoát mã 1 nếu có lỗi.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(process.argv[2] || ".");
const dataDir = path.join(root, "data");
const KINDS = ["fas", "soh", "pointer", "poh", "opu-oh", "payload", "stuff", "fec", "reserved", "tributary"];
const UNIT_KINDS = ["client", "container", "vc", "tu", "tug", "au", "aug", "stm", "odu", "opu", "otu", "pdh", "vcg", "flexe", "phy"];
const FAMILIES = ["pdh", "sdh", "otn", "flexe"];
const errors = [], warns = [];
const err = (m) => errors.push(m), warn = (m) => warns.push(m);

const files = fs.existsSync(dataDir) ? fs.readdirSync(dataDir).filter((f) => /^transport-.*\.js$/.test(f)).sort() : [];
if (!files.length) { console.log("Chưa có data/transport-*.js"); process.exit(1); }
const ctx = { window: {}, console };
vm.createContext(ctx);
for (const f of files) {
  try { vm.runInContext(fs.readFileSync(path.join(dataDir, f), "utf8"), ctx, { filename: f }); }
  catch (e) { err(`[${f}] lỗi chạy: ${e.message}`); }
}
const FR = ctx.window.TFRAMES || {}, MUX = ctx.window.TMUX || {}, LABS = ctx.window.TLABS || [];

// Danh sách ô của một rect (hỗ trợ step).
function cells(rect, cols) {
  const out = [];
  const step = rect.step || 1;
  for (let i = 0; i < rect.h; i++)
    for (let j = 0; j < rect.w; j++) out.push((rect.r + i) * cols + rect.c + j * step);
  return out;
}
const validRect = (r) => r && [r.r, r.c, r.h, r.w].every(Number.isInteger) && r.h > 0 && r.w > 0 && (r.step === undefined || (Number.isInteger(r.step) && r.step > 0));

const table = [];
for (const [key, f] of Object.entries(FR)) {
  const where = `frame "${key}"`;
  if (f.id !== key) err(`${where}: id khác key`);
  if (!FAMILIES.includes(f.family)) err(`${where}: family "${f.family}" không hợp lệ`);
  for (const k of ["name", "category", "summary", "detail", "standard"]) if (!f[k]) err(`${where}: thiếu ${k}`);
  const g = f.grid || {};
  if (![g.rows, g.cols, g.cellBits].every((x) => Number.isInteger(x) && x > 0)) { err(`${where}: grid sai`); continue; }
  const bits = g.rows * g.cols * g.cellBits;
  const rate = (bits * 1000) / f.periodUs;
  if (Math.abs(rate - f.rateKbps) > 1e-6 * Math.max(1, f.rateKbps)) err(`${where}: rateKbps = ${f.rateKbps} nhưng tính được ${rate}`);
  table.push([key, `${g.rows}×${g.cols}`, f.rateKbps]);

  const total = g.rows * g.cols;
  const ids = new Set();
  // Kiểm một nhóm region phủ kín đúng tập ô `parentCells`.
  const checkTiling = (regions, parentSet, label) => {
    const seen = new Map();
    for (const rg of regions) {
      const rw = `${where} › region "${rg.id}"`;
      if (!rg.id || ids.has(rg.id)) err(`${rw}: id thiếu/trùng`); else ids.add(rg.id);
      if (!rg.name) err(`${rw}: thiếu name`);
      if (!rg.desc) err(`${rw}: thiếu desc`);
      if (!KINDS.includes(rg.kind)) err(`${rw}: kind "${rg.kind}" không hợp lệ`);
      if (!validRect(rg.rect)) { err(`${rw}: rect sai`); continue; }
      const cs = cells(rg.rect, g.cols);
      const lastCol = rg.rect.c + (rg.rect.w - 1) * (rg.rect.step || 1);
      if (rg.rect.r + rg.rect.h > g.rows || lastCol >= g.cols) { err(`${rw}: rect vượt lưới`); continue; }
      for (const c of cs) {
        if (!parentSet.has(c)) { err(`${rw}: ô (${Math.floor(c / g.cols)},${c % g.cols}) nằm ngoài ${label}`); break; }
        if (seen.has(c)) { err(`${rw}: chồng với "${seen.get(c)}" tại ô (${Math.floor(c / g.cols)},${c % g.cols})`); break; }
        seen.set(c, rg.id);
      }
      if (rg.bitFields) {
        const sum = rg.bitFields.reduce((s, b) => s + (b.bits || 0), 0);
        if (sum !== cs.length * g.cellBits) err(`${rw}: bitFields = ${sum} bit, cần ${cs.length * g.cellBits}`);
        for (const b of rg.bitFields) if (!b.name || !b.desc || !(b.bits > 0)) err(`${rw}: bitField thiếu name/desc/bits`);
      }
      for (const pf of rg.perFrame || []) {
        const mf = f.multiframe?.frames;
        if (!mf) { err(`${rw}: perFrame cần frame.multiframe`); break; }
        if (!Array.isArray(pf.frames) || !pf.frames.length || pf.frames.some((k) => !Number.isInteger(k) || k < 0 || k >= mf))
          err(`${rw}: perFrame.frames phải là chỉ số 0..${mf - 1}`);
        if (!pf.name && !pf.abbr) err(`${rw}: perFrame thiếu name/abbr`);
        if (pf.bitFields) {
          const sum = pf.bitFields.reduce((s, b) => s + (b.bits || 0), 0);
          if (sum !== cs.length * g.cellBits) err(`${rw}: perFrame ${pf.abbr || pf.name} bitFields = ${sum} bit, cần ${cs.length * g.cellBits}`);
        }
      }
      if (rg.children?.length) checkTiling(rg.children, new Set(cs), `region "${rg.id}"`);
    }
    if (seen.size !== parentSet.size) err(`${where}: các region trong ${label} phủ ${seen.size}/${parentSet.size} ô (thiếu ${parentSet.size - seen.size})`);
  };
  if (!f.regions?.length) err(`${where}: không có regions`);
  else checkTiling(f.regions, new Set(Array.from({ length: total }, (_, i) => i)), "lưới");
  if (f.unit && !MUX[f.unit]) err(`${where}: unit "${f.unit}" không có trong TMUX`);
  if (f.unit && MUX[f.unit]?.rateKbps !== undefined && Math.abs(MUX[f.unit].rateKbps - f.rateKbps) > 1e-6 * f.rateKbps)
    err(`${where}: rateKbps ${f.rateKbps} ≠ unit "${f.unit}" ${MUX[f.unit].rateKbps}`);
  if (f.unit && MUX[f.unit]?.bytesPer125us !== undefined) {
    const b = (bits / 8) * (125 / f.periodUs);
    if (Math.abs(b - MUX[f.unit].bytesPer125us) > 1e-9) err(`${where}: ${b} byte/125µs ≠ unit "${f.unit}" ${MUX[f.unit].bytesPer125us}`);
  }
}

for (const [key, u] of Object.entries(MUX)) {
  const where = `unit "${key}"`;
  if (u.id !== key) err(`${where}: id khác key`);
  if (!FAMILIES.includes(u.family)) err(`${where}: family sai`);
  if (!UNIT_KINDS.includes(u.kind)) err(`${where}: kind "${u.kind}" không hợp lệ`);
  for (const k of ["name", "summary", "desc"]) if (!u[k]) err(`${where}: thiếu ${k}`);
  const hasB = u.bytesPer125us !== undefined, hasR = u.rateKbps !== undefined;
  if (hasB === hasR) err(`${where}: cần đúng một trong bytesPer125us / rateKbps`);
  if (u.leafOk !== undefined && !(u.accepts || []).length) err(`${where}: leafOk chỉ dùng khi có accepts`);
  if (u.frame && !FR[u.frame]) err(`${where}: frame "${u.frame}" không tồn tại`);
  if (u.kind === "vcg" || u.members) {
    const m = u.members || {};
    const mu = MUX[m.of], pu = MUX[m.payloadOf];
    if (u.kind !== "vcg") err(`${where}: members chỉ dùng cho kind vcg`);
    if (!mu || !pu || !Number.isInteger(m.count) || m.count < 1) err(`${where}: members {of, count, payloadOf} sai`);
    else {
      if (!(mu.accepts || []).some((a) => a.of === m.payloadOf)) err(`${where}: "${m.of}" không nhận "${m.payloadOf}"`);
      const pk = pu.rateKbps ?? pu.bytesPer125us * 64;
      if (!hasR || Math.abs(u.rateKbps - m.count * pk) > 1e-6 * u.rateKbps) err(`${where}: rateKbps phải = ${m.count} × ${pk} = ${m.count * pk}`);
    }
  }
  if (u.tribSlots && !(u.accepts || []).some((a) => a.slots !== undefined)) err(`${where}: tribSlots nhưng không phương án nào có slots`);
  for (const [i, a] of (u.accepts || []).entries()) {
    const aw = `${where} › accepts[${i}] (${a.count}×${a.of})`;
    const ch = MUX[a.of];
    if (!ch) { err(`${aw}: không có unit "${a.of}"`); continue; }
    if (!(Number.isInteger(a.count) && a.count > 0)) { err(`${aw}: count sai`); continue; }
    const oh = a.overhead?.bytes || 0;
    const childKbps = a.carriedKbps !== undefined ? a.carriedKbps : ch.rateKbps !== undefined ? ch.rateKbps : ch.bytesPer125us * 64;
    if (a.carriedKbps !== undefined && !(a.carriedKbps > 0 && a.carriedKbps <= (ch.rateKbps ?? ch.bytesPer125us * 64) * (1 + 1e-9)))
      err(`${aw}: carriedKbps phải > 0 và ≤ tốc độ con`);
    if (a.slots !== undefined) {
      if ((ch.accepts || []).length && !ch.leafOk) err(`${aw}: con "${a.of}" vào TS phải là client hoặc leafOk`);
      const ts = u.tribSlots;
      if (!ts || !Number.isInteger(ts.n) || !(ts.kbps > 0)) { err(`${aw}: slots cần unit.tribSlots {n, kbps}`); continue; }
      if (ts.maxPorts !== undefined && !(Number.isInteger(ts.maxPorts) && ts.maxPorts >= 1 && ts.maxPorts <= ts.n)) err(`${where}: tribSlots.maxPorts phải là số nguyên 1..n`);
      if (!Number.isInteger(a.slots) || a.slots < 1 || a.slots > ts.n) { err(`${aw}: slots sai`); continue; }
      const cmax = Math.min(Math.floor(ts.n / a.slots), ts.maxPorts ?? Infinity);
      if (a.count !== cmax) err(`${aw}: count phải = min(⌊${ts.n}/${a.slots}⌋, maxPorts) = ${cmax}`);
      if (childKbps > a.slots * ts.kbps * (1 + 1e-9)) err(`${aw}: ${childKbps} kbps > ${a.slots} TS × ${ts.kbps} = ${a.slots * ts.kbps}`);
      if (ts.n * ts.kbps > (hasB ? u.bytesPer125us * 64 : u.rateKbps) * (1 + 1e-9)) err(`${where}: tribSlots n × kbps vượt tốc độ unit`);
      continue;
    }
    if (a.fit !== undefined && a.fit !== "le") err(`${aw}: fit chỉ nhận "le"`);
    if (!hasB && a.fit === "le") {
      const want = a.count * childKbps + (a.overhead?.kbps || 0);
      if (want > u.rateKbps * (1 + 1e-9)) err(`${aw}: ${a.count}×${childKbps} + OH ${a.overhead?.kbps || 0} = ${want} > ${u.rateKbps}`);
      if (a.overhead?.bytes) err(`${aw}: unit theo tốc độ dùng overhead.kbps, không dùng bytes`);
      continue;
    }
    if (!hasB) {
      const want = a.count * childKbps + (a.overhead?.kbps || 0);
      if (Math.abs(want - u.rateKbps) > 1e-6 * u.rateKbps) err(`${aw}: ${a.count}×${childKbps} + OH ${a.overhead?.kbps || 0} kbps = ${want} ≠ ${u.rateKbps}`);
      if (a.overhead?.bytes) err(`${aw}: unit theo tốc độ dùng overhead.kbps, không dùng bytes`);
      continue;
    }
    if (a.overhead?.kbps) err(`${aw}: unit theo byte dùng overhead.bytes, không dùng kbps`);
    if (ch.bytesPer125us !== undefined) {
      const want = a.count * ch.bytesPer125us + oh;
      if (Math.abs(want - u.bytesPer125us) > 1e-9) err(`${aw}: ${a.count}×${ch.bytesPer125us} + OH ${oh} = ${want} ≠ ${u.bytesPer125us}`);
    } else {
      const cap = (u.bytesPer125us - oh) * 64;
      if (a.count * ch.rateKbps > cap) err(`${aw}: ${a.count}×${ch.rateKbps} kbps > dung lượng ${cap} kbps`);
    }
  }
}

for (const lab of LABS) {
  const where = `lab "${lab.id}"`;
  if (!lab.id || !lab.name || !lab.intro) err(`${where}: thiếu id/name/intro`);
  for (const id of [...(lab.roots || []), ...(lab.palette || [])]) if (!MUX[id]) err(`${where}: "${id}" không có trong TMUX`);
}

// Công cụ tính Cm (GD15) – schema mục 8.
const TCM = ctx.window.TCM, TMAPS = ctx.window.TMAPS || [], tcmRows = [];
if (TCM) {
  const seen = new Set();
  const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  for (const p of TCM.presets || []) {
    const w = `TCM "${p.id}"`;
    if (!p.id || seen.has(p.id)) err(`${w}: id thiếu/trùng`); seen.add(p.id);
    for (const k of ["name", "group", "standard", "pt"]) if (!p[k]) err(`${w}: thiếu ${k}`);
    if (!/^0x[0-9A-F]{2}$/.test(p.pt || "")) err(`${w}: pt phải dạng 0xHH`);
    if (!["GMP", "AMP", "BMP"].includes(p.method)) err(`${w}: method "${p.method}" không hợp lệ`);
    const c = p.client || {}, s = p.server || {}, pd = p.period || {};
    if (!c.name || !(c.lineKbps > 0) || !(c.ppm > 0)) err(`${w}: client cần name, lineKbps, ppm`);
    if (!s.name || !s.oduName || !(s.oduKbps > 0) || !(s.opuKbps > 0) || !(s.ppm > 0)) err(`${w}: server cần name, oduName, oduKbps, opuKbps, ppm`);
    for (const id of [c.id, s.id]) if (id && !MUX[id]) err(`${w}: id "${id}" không có trong TMUX`);
    if (!Number.isInteger(pd.bits) || !(pd.kbps > 0) || !pd.label) { err(`${w}: period cần bits (nguyên), kbps, label`); continue; }
    const tc = p.transcode;
    if (tc) {
      if (!tc.name || !tc.source || !Array.isArray(tc.ratio) || tc.ratio.length !== 2) err(`${w}: transcode cần name, ratio [a, b], source`);
      else if (!near(tc.kbps, c.lineKbps * tc.ratio[0] / tc.ratio[1])) err(`${w}: transcode.kbps ${tc.kbps} ≠ lineKbps × ${tc.ratio[0]}/${tc.ratio[1]}`);
      if (!near(p.mappedKbps, tc.kbps)) err(`${w}: mappedKbps phải = transcode.kbps`);
    } else if (!near(p.mappedKbps, c.lineKbps)) err(`${w}: không chuyển mã thì mappedKbps phải = client.lineKbps`);
    const unitBits = p.gmp ? p.gmp.m : 8;
    const nom = p.mappedKbps * pd.bits / pd.kbps / unitBits;                // đơn vị client / kỳ, danh định
    const pc = c.ppm * 1e-6, ps = s.ppm * 1e-6;
    const lo = nom * (1 - pc) / (1 + ps), hi = nom * (1 + pc) / (1 - ps);
    if (p.method === "GMP") {
      const g = p.gmp || {};
      if (p.amp || ![g.m, g.P, g.n, g.cmBits].every(Number.isInteger) || !g.word) { err(`${w}: GMP cần gmp {m, P, n, cmBits, word} và không có amp`); continue; }
      if (g.P >= 2 ** g.cmBits) err(`${w}: P = ${g.P} không vừa ${g.cmBits} bit Cm`);
      if (Math.ceil(hi) > g.P) err(`${w}: Cm,max = ${Math.ceil(hi)} > P = ${g.P} ở ±${c.ppm}/±${s.ppm} ppm`);
    } else {
      const a = p.amp || {};
      if (p.gmp || ![a.fixedBytes, a.nominalBytes, a.minBytes, a.maxBytes, a.fsBytes].every(Number.isInteger)) { err(`${w}: ${p.method} cần amp {fixedBytes, nominalBytes, minBytes, maxBytes, fsBytes} và không có gmp`); continue; }
      if (!(a.fixedBytes <= a.minBytes && a.minBytes <= a.nominalBytes && a.nominalBytes <= a.maxBytes)) err(`${w}: cần fixedBytes ≤ minBytes ≤ nominalBytes ≤ maxBytes`);
      if ((p.method === "BMP") !== !!a.locked) err(`${w}: amp.locked phải = (method BMP)`);
      if (a.locked) { if (Math.abs(nom - a.nominalBytes) > 1e-6) err(`${w}: BMP ${nom} byte/khung ≠ nominalBytes ${a.nominalBytes}`); }
      else if (lo < a.minBytes || hi > a.maxBytes) err(`${w}: AMP ${lo.toFixed(3)}…${hi.toFixed(3)} byte ở ±${c.ppm}/±${s.ppm} ppm vượt khả năng ${a.minBytes}…${a.maxBytes}`);
    }
    if (p.tmap) {
      const t = TMAPS.find((x) => x.id === p.tmap);
      if (!t) err(`${w}: tmap "${p.tmap}" không có trong TMAPS`);
      else { const ref = t.gmp ? t.gmp.cmNom : t.sim?.perFrame?.nom; if (!(Math.abs(ref - nom) < 1e-6)) err(`${w}: cm ${nom} ≠ TMAPS ${p.tmap} ${ref}`); }
    }
    if (p.sample && !(Number.isFinite(p.sample.ppmC) && Number.isFinite(p.sample.ppmS))) err(`${w}: sample cần ppmC, ppmS`);
    tcmRows.push(`  ${p.id.padEnd(24)} ${p.method}  ${nom.toFixed(3)} ${p.gmp ? `từ ${p.gmp.m} bit (P ${p.gmp.P})` : "byte"}`);
  }
}

// TMAPS PDH-bit có just.jc.sets (Z18, schema mục 5): tô từng ô theo loại, kiểm phủ kín lưới, carry, budget, bảng JC.
// Các kiểm TMAPS khác vẫn ở _workspace/I1_transport-expert_tmaps-check.cjs.
const span = (v, max) => v == null ? Array.from({ length: max }, (_, i) => i + 1) : typeof v === "number" ? [v]
  : v.length === 2 && v[1] >= v[0] ? Array.from({ length: v[1] - v[0] + 1 }, (_, i) => v[0] + i) : v.slice();
for (const t of TMAPS) {
  const J = t.just, sets = J?.jc?.sets;
  if (!sets) continue;
  const w = `TMAPS "${t.id}"`, fr = t.frame, R = fr.rows, C = fr.cols, c0 = fr.firstCol || 1;
  const grid = new Array(R * C).fill(null), n = {};
  const put = (r, c, k) => {
    const gc = c - c0;
    if (!(r >= 1 && r <= R && gc >= 0 && gc < C)) { err(`${w}: ô ${k} (${r}, ${c}) ngoài lưới ${R}×${C}`); return; }
    const i = (r - 1) * C + gc;
    if (grid[i]) err(`${w}: ô (${r}, ${c}) vừa là ${grid[i]} vừa là ${k}`); else { grid[i] = k; n[k] = (n[k] || 0) + 1; }
  };
  const area = (o, k) => { for (const r of o.row != null ? [o.row] : span(o.rows, R)) for (const c of o.col != null ? [o.col] : span(o.cols, C)) put(r, c, k); };
  (t.oh || []).forEach((o) => area(o, "oh"));
  (t.fixedStuff || []).forEach((o) => area(o, "fs"));
  sets.forEach((s) => (s.cells || []).forEach(([r, c]) => put(r, c, "jc")));
  for (const k of ["njo", "pjo"]) if (J[k]) { put(J[k].row, J[k].col, k); if (!J[k].abbr || !J[k].label) err(`${w}: just.${k} cần abbr + label khi có jc.sets`); }
  n.data = grid.filter((x) => !x).length;
  const opp = (n.njo || 0) + (n.pjo || 0);
  if (t.sim.carry.fixed !== n.data || t.sim.carry.min !== n.data || t.sim.carry.max !== n.data + opp) err(`${w}: carry phải {fixed: ${n.data}, min: ${n.data}, max: ${n.data + opp}} theo ô đếm được`);
  for (const k of ["oh", "fs", "jc", "data", "njo", "pjo"]) {
    const b = (t.budget || []).filter((x) => x.kind === k).reduce((a, x) => a + x.cells, 0);
    if (b !== (n[k] || 0)) err(`${w}: budget ${k} ${b} ≠ ô đếm được ${n[k] || 0}`);
  }
  if (!J.jc.vote) err(`${w}: jc.vote thiếu`);
  if (J.jc.rows || J.jc.col) err(`${w}: có jc.sets thì bỏ jc.rows/col`);
  for (const s of sets) if (!s.name || !J[s.controls]) err(`${w}: jc.sets "${s.name}" controls "${s.controls}" không có trong just`);
  for (const e of J.table || []) {
    const g = String(e.jc).split(" ");
    if (g.length !== sets.length || g.some((x, i) => x.length !== sets[i].cells.length || !/^(0+|1+)$/.test(x))) { err(`${w}: table jc "${e.jc}" không khớp độ dài nhóm ${sets.map((s) => s.cells.length).join(" ")}`); continue; }
    g.forEach((x, i) => { const want = x[0] === "0" ? "dữ liệu" : "chèn"; if (e[sets[i].controls] !== want) err(`${w}: table "${e.jc}": ${sets[i].controls} phải "${want}"`); });
  }
  if (!(J.table || []).some((e) => /danh định/.test(e.meaning))) err(`${w}: table cần một dòng "danh định"`);
  tcmRows.push(`  [TMAPS] ${t.id.padEnd(16)} ${R}×${C}: ` + ["oh", "fs", "jc", "njo", "pjo", "data"].map((k) => `${k} ${n[k] || 0}`).join(", "));
}

console.log(`Frame: ${Object.keys(FR).length}, Unit: ${Object.keys(MUX).length}, Lab: ${LABS.length}, TCM: ${TCM?.presets?.length || 0}, File: ${files.join(", ")}`);
for (const [k, s, r] of table) console.log(`  ${k.padEnd(14)} ${s.padEnd(10)} ${r} kbps`);
if (tcmRows.length) console.log("TCM – cm danh định mỗi kỳ:\n" + tcmRows.join("\n"));
if (warns.length) console.log(`\nCẢNH BÁO (${warns.length}):\n  - ` + warns.join("\n  - "));
if (errors.length) { console.log(`\nLỖI (${errors.length}):\n  - ` + errors.slice(0, 80).join("\n  - ")); process.exit(1); }
console.log("\nOK – dữ liệu truyền dẫn hợp lệ.");
