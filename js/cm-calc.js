/*
 * cm-calc.js — "Tính Cm / ánh xạ CBR vào OTN" (view #calc/cm[/<presetId>?c=<ppm client>&s=<ppm server>]).
 *  1) CmCalc.compute(preset, { ppmC, ppmS }) — hàm thuần (module.exports cho test Node), đọc preset của window.TCM.
 *  2) CmCalcView — giao diện, do CalcView.show('cm', sub) gọi, vẽ vào #view-calc.
 */
(function (root) {
  'use strict';
  var E = 1e-6;

  /** Tỉ lệ client/server theo độ lệch: (1 + c) / (1 + s). */
  function ratio(c, s) { return (1 + c * E) / (1 + s * E); }

  /**
   * Mọi số trung gian của 7 bước. ppm có dấu (−20 = chậm 20 ppm). BMP: server bám client nên ppmS := ppmC.
   * Biên (cm,min/max) = lệch ngược chiều ở độ lớn đã nhập: client chậm + server nhanh và ngược lại.
   */
  function compute(p, o) {
    o = o || {};
    var bmp = p.method === 'BMP' || !!(p.amp && p.amp.locked), gmp = p.method === 'GMP';
    var ppmC = +o.ppmC || 0, ppmS = bmp ? ppmC : (+o.ppmS || 0);
    var a = Math.abs(ppmC), b = Math.abs(ppmS);
    var r = { method: p.method, ppmC: ppmC, ppmS: ppmS, locked: bmp };
    r.lineBps = p.client.lineKbps * 1000 * (1 + ppmC * E);
    r.clientBps = p.mappedKbps * 1000 * (1 + ppmC * E);
    r.serverBps = p.period.kbps * 1000 * (1 + ppmS * E);
    r.T = p.period.bits / r.serverBps;
    r.framesPerSec = 1 / r.T;
    r.bitsPer = r.clientBps * r.T;
    r.bytesPer = r.bitsPer / 8;
    var nomBits = p.mappedKbps * p.period.bits / p.period.kbps;   // bit client mỗi kỳ ở 0 ppm
    var loR = bmp ? 1 : ratio(-a, b), hiR = bmp ? 1 : ratio(a, -b);
    var aStd = +p.client.ppm || 0, bStd = +p.server.ppm || 0;
    r.std = { client: aStd, server: bStd, okClient: a <= aStd + 1e-9, okServer: bmp || b <= bStd + 1e-9 };
    r.std.ok = r.std.okClient && r.std.okServer;
    if (gmp) {
      var m = p.gmp.m, P = p.gmp.P, s0 = 1 + ppmS * E;
      r.m = m; r.P = P;
      r.cmNom = nomBits / m;
      r.cm = r.bitsPer / m;
      r.Cm = [Math.floor(r.cm), Math.ceil(r.cm)];
      r.hiShare = r.cm - r.Cm[0];                       // tỉ lệ khung mang Cm cao
      r.cmMin = r.cmNom * loR; r.cmMax = r.cmNom * hiR;
      r.CmMin = Math.floor(r.cmMin); r.CmMax = Math.ceil(r.cmMax);
      r.S = P - r.Cm[1]; r.Slo = P - r.Cm[0];
      r.spare = P - r.cm;
      r.limitPpm = (P * s0 / r.cmNom - 1) / E;          // ppm client để cm chạm P (giữ ppm server)
      r.stdCmMin = Math.floor(r.cmNom * ratio(-aStd, bStd)); r.stdCmMax = Math.ceil(r.cmNom * ratio(aStd, -bStd));
      r.capOkNow = r.Cm[1] <= P;
      r.capOk = r.CmMax <= P;
      r.stdCapOk = r.stdCmMax <= P;
    } else {
      var am = p.amp, N = am.nominalBytes, F = am.fixedBytes != null ? am.fixedBytes : N - 1, nomB = nomBits / 8, s1 = 1 + ppmS * E;
      // khả năng byte/kỳ: dữ liệu minBytes…maxBytes nếu có (ODTU12: 15 230…15 233), không thì ±1 quanh N (NJO/PJO)
      var lo = bmp ? N : am.minBytes != null ? am.minBytes : F, hi = bmp ? N : am.maxBytes != null ? am.maxBytes : F + 2;
      r.N = N; r.capMin = lo; r.capMax = hi; r.std1 = lo === N - 1 && hi === N + 1;
      r.need = bmp ? 0 : r.bytesPer - N;                // > 0: client nhanh → JC 01 (NJO mang dữ liệu); < 0 → JC 11
      if (bmp) r.bytesPer = N;                          // T co giãn theo client: đúng N byte (khử sai số làm tròn)
      r.offsetPpm = bmp ? 0 : (r.bytesPer / N - 1) / E;
      r.jc01 = Math.max(0, r.need); r.jc11 = Math.max(0, -r.need);
      r.jc01PerSec = r.jc01 * r.framesPerSec; r.jc11PerSec = r.jc11 * r.framesPerSec;
      r.needMin = nomB * loR - N; r.needMax = nomB * hiR - N;
      r.limitHiPpm = (hi * s1 / nomB - 1) / E; r.limitLoPpm = (lo * s1 / nomB - 1) / E;
      r.capOkNow = r.bytesPer >= lo - 1e-9 && r.bytesPer <= hi + 1e-9;
      r.capOk = bmp || (r.needMax <= hi - N + 1e-9 && r.needMin >= lo - N - 1e-9);
      r.over65 = !bmp && a + b > 65;
    }
    r.ok = r.capOk && r.std.ok;
    return r;
  }

  /** Đọc "id?c=120&s=-20" (phần sau #calc/cm/). */
  function parseSub(sub) {
    var out = {}, s = String(sub || ''), q = s.indexOf('?');
    out.id = (q < 0 ? s : s.slice(0, q)) || null;
    if (q >= 0) s.slice(q + 1).split('&').forEach(function (kv) {
      var x = kv.split('='), v = +x[1];
      if (x[1] !== '' && isFinite(v)) { if (x[0] === 'c') out.ppmC = v; if (x[0] === 's') out.ppmS = v; }
    });
    return out;
  }

  var api = { compute: compute, parseSub: parseSub };
  root.CmCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  // =====================================================================
  // Giao diện (chỉ trình duyệt)
  // =====================================================================
  if (typeof document === 'undefined') return;

  var KEY = 'fs.cmcalc.v1', cs = { active: false, st: null };
  function $(s) { return document.querySelector('#view-calc ' + s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function n(x, d) { return root.TransViz ? root.TransViz.fmtNum(x, d == null ? 3 : d) : String(x); }
  function rate(k) { return n(k, 3) + ' kbit/s'; }   // giữ đủ chữ số: 1 171 875 kbit/s, không làm tròn thành 1,172 Gbit/s
  function sg(x, d) { return (x > 0 ? '+' : x < 0 ? '−' : '') + n(Math.abs(x), d == null ? 3 : d); }
  function pp(x) { return sg(x) + ' ppm'; }
  function presets() { return ((root.TCM && root.TCM.presets) || []).slice().sort(function (a, b) { return (a.order || 0) - (b.order || 0); }); }
  function byId(id) { return presets().filter(function (p) { return p.id === id; })[0] || null; }
  /** Bài mẫu: preset có `sample` trong dữ liệu, không thì 1000BASE-X → OPU0 +120 / −20 (bài đã giảng, Y0). */
  function example() {
    var d = presets().filter(function (q) { return q.sample; })[0];
    if (d) return { id: d.id, ppmC: +d.sample.ppmC || 0, ppmS: +d.sample.ppmS || 0 };
    var p = presets().filter(function (q) { return q.method === 'GMP' && q.server.id === 'opu0' && /1000BASE-X/.test(q.client.name); })[0];
    return p ? { id: p.id, ppmC: 120, ppmS: -20 } : null;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cs.st)); } catch (e) { /* bỏ qua */ } }
  function loadSt(sub) {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { s = null; }
    if (!s || typeof s !== 'object' || !byId(s.id)) s = example() || { id: presets()[0].id, ppmC: 0, ppmS: 0 };
    var q = parseSub(sub);
    if (q.id && byId(q.id)) { s.id = q.id; s.ppmC = q.ppmC != null ? q.ppmC : 0; s.ppmS = q.ppmS != null ? q.ppmS : 0; }
    s.ppmC = +s.ppmC || 0; s.ppmS = +s.ppmS || 0;
    return s;
  }

  function tabsHtml(on) {
    // trùng thanh trái (mục Công cụ) → chỉ hiện khi thanh trái ẩn (.nav-dup)
    return '<nav class="toolbar nav-dup calc-tabs" aria-label="Công cụ tính"><div class="seg">' +
      [['calc', '#calc', 'Máy tính tốc độ'], ['cm', '#calc/cm', 'Tính Cm / ánh xạ vào OTN']].concat(root.GfpCalcView ? [['gfp', '#calc/gfp', 'Tính GFP-F']] : []).map(function (t) {
        return '<a href="' + t[1] + '"' + (t[0] === on ? ' aria-current="page"' : '') + '>' + esc(t[2]) + '</a>';
      }).join('') + '</div></nav>';
  }

  function presetOptions(cur) {
    var groups = [], by = {};
    presets().forEach(function (p) { var g = p.group || 'Khác'; if (!by[g]) { by[g] = []; groups.push(g); } by[g].push(p); });
    return groups.map(function (g) {
      return '<optgroup label="' + esc(g) + '">' + by[g].map(function (p) {
        return '<option value="' + esc(p.id) + '"' + (p.id === cur ? ' selected' : '') + '>' + esc(p.name) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  /** Các preset cùng client (khác server hoặc cách ánh xạ) — dùng cho ô "Server". */
  function siblings(p) { return presets().filter(function (q) { return q.client.name === p.client.name; }); }

  function exampleBtn() {
    var x = example(), q = x && byId(x.id);
    return q ? '<button type="button" class="btn" data-cmact="example" title="Nạp bài mẫu đã giảng">' + (root.FSIcon ? root.FSIcon('lightbulb') : '') + 'Bài mẫu (' + esc(q.client.name.replace(/\s*\(.*\)$/, '') + ' ' + pp(x.ppmC) + ' / ' + pp(x.ppmS)) + ')</button>' : '';
  }
  function formHtml(p) {
    var s = cs.st, bmp = p.method === 'BMP', sib = siblings(p);
    return '<section class="card calc-card" id="cm-f" aria-labelledby="cm-f-t"><div class="section-title"><h2 id="cm-f-t">Chọn kịch bản và độ lệch clock</h2></div>' +
      '<div class="calc-form"><label><span>Kịch bản (client → server)</span><select data-cmin="id">' + presetOptions(p.id) + '</select></label>' +
      (sib.length > 1 ? '<label><span>Server / cách ánh xạ cho ' + esc(p.client.name) + '</span><select data-cmin="id">' + sib.map(function (q) {
        return '<option value="' + esc(q.id) + '"' + (q.id === p.id ? ' selected' : '') + '>' + esc(q.server.name + ' (' + q.method + ')') + '</option>';
      }).join('') + '</select></label>' : '') +
      '<div class="cm-ppm"><label><span>Lệch clock client (ppm, chuẩn ±' + esc(n(p.client.ppm)) + ')</span><input type="number" step="any" data-cmin="ppmC" value="' + s.ppmC + '"></label>' +
      '<label' + (bmp ? ' title="BMP: đồng hồ server lấy từ client nên lệch đúng bằng client"' : '') + '><span>Lệch clock server ' + esc(p.server.oduName || p.server.name) + ' (ppm, chuẩn ±' + esc(n(p.server.ppm)) + ')</span>' +
        '<input type="number" step="any" data-cmin="ppmS" value="' + (bmp ? s.ppmC : s.ppmS) + '"' + (bmp ? ' disabled' : '') + '></label></div></div>' +
      '<div class="cm-actions">' + exampleBtn() +
      '<button type="button" class="btn" data-cmact="std" title="Đặt client và server ở dung sai chuẩn, lệch ngược chiều (trường hợp xấu nhất)">' + (root.FSIcon ? root.FSIcon('gauge') : '') + 'Biên chuẩn (client +' + esc(n(p.client.ppm)) + (bmp ? '' : ', server −' + esc(n(p.server.ppm))) + ')</button>' +
      simLink(p) + '</div>' +
      (bmp ? '<p class="muted calc-small">BMP: server bám client — đồng hồ OPU được suy ra từ client nên lệch server luôn bằng lệch client (ô server bị khoá).</p>' : '') +
      '</section>';
  }
  /** Liên kết sang mô phỏng #sim cùng kịch bản (trước nằm ở bảng chi tiết; đưa vào trang để bảng chi tiết trống → trang dùng hết bề ngang). */
  function simLink(p) {
    var sc = simFor(p);
    return sc ? '<a class="btn" href="#sim/' + esc(sc.id) + '" title="Xem bộ ánh xạ này chạy từng khung">' + (root.FSIcon ? root.FSIcon('monitor-play') : '') + 'Xem mô phỏng</a>' : '';
  }

  function cliNote(p) { return String(p.client.note || '').replace(/\.\s*$/, ''); }   // ghi chú nguồn dung sai, bỏ dấu chấm cuối để lồng trong câu
  function kv(dt, dd) { return dd == null || dd === '' ? '' : '<dt>' + esc(dt) + '</dt><dd>' + dd + '</dd>'; }
  function infoHtml(p) {
    var c = p.client, t = p.transcode, sv = p.server, g = p.gmp, am = p.amp;
    return '<section class="card calc-card" id="cm-i" aria-labelledby="cm-i-t"><div class="section-title"><h2 id="cm-i-t">Thông tin kịch bản</h2></div>' +
      '<dl class="kv cm-kv">' +
      kv('Client', esc(c.name) + ' — danh định ' + esc(rate(c.lineKbps)) + (c.code ? ', mã đường dây ' + esc(c.code) : '') + (c.dataKbps ? ' (dữ liệu ' + esc(rate(c.dataKbps)) + ')' : '')) +
      kv('Chuyển mã', t ? esc(t.name) + (t.ratio ? ', tỉ lệ ' + esc(t.ratio[0] + '/' + t.ratio[1]) : '') + ' → ' + esc(rate(t.kbps)) : 'không (đưa nguyên tốc độ đường dây vào bộ ánh xạ)') +
      kv('Vào bộ ánh xạ', esc(rate(p.mappedKbps))) +
      kv('Dung sai client', '±' + esc(n(c.ppm)) + ' ppm') +
      kv('Server', esc(sv.name) + (sv.opuKbps ? ' ' + esc(rate(sv.opuKbps)) : '') + (sv.oduName ? ' trong ' + esc(sv.oduName) + ' ' + esc(rate(sv.oduKbps)) : '') + (sv.tribKbps ? ', tải nhánh ' + esc(rate(sv.tribKbps)) : '') + ', dung sai ±' + esc(n(sv.ppm)) + ' ppm' + (p.method === 'BMP' ? ' (bám client)' : '')) +
      kv('Chu kỳ tính', esc(p.period.label || '') + ' = ' + esc(periodF(p)) + ' ở ' + esc(rate(p.period.kbps))) +
      kv('Cách ánh xạ', esc(p.method) + (g ? ' — m = ' + esc(n(g.m, 0)) + ' bit (từ ' + esc(g.word || '') + '), P = ' + esc(n(g.P, 0)) + ' vị trí' + (g.n ? ', n = ' + esc(n(g.n, 0)) : '') : '') +
        (am ? ' — ' + esc(n(am.nominalBytes, 0)) + ' byte tải danh định/kỳ' + (p.method === 'AMP' && am.minBytes != null ? ' (khả năng ' + esc(n(am.minBytes, 0)) + '…' + esc(n(am.maxBytes, 0)) + ' nhờ byte bù)' : '') : '')) +
      kv('Bù', am && am.justNote ? esc(am.justNote) : '') +
      kv('Fixed stuff (FS)', ((g || am).fsBytes ? esc(n((g || am).fsBytes, 0)) + ' byte/khung' : 'không')) +
      kv('PT', p.pt ? '<code>' + esc(p.pt) + '</code>' : '') +
      kv('Chuẩn', esc(p.standard || '')) +
      '</dl>' + (p.note ? '<p class="muted calc-small">' + esc(p.note) + '</p>' : '') +
      (p.sample && p.sample.note ? '<p class="muted calc-small">' + esc(p.sample.note) + '</p>' : '') + notesHtml(p) + '</section>';
  }

  /** Ghi chú nguồn số (client, chuyển mã, server) trong khối gập — dài nên không đặt trong bảng. */
  function notesHtml(p) {
    var L0 = [['Client', p.client.note], ['Chuyển mã', p.transcode && p.transcode.note], ['Server', p.server.note]].filter(function (x) { return x[1]; });
    return L0.length ? '<details class="stack-detail"><summary>Số liệu lấy từ đâu</summary><dl class="kv cm-kv">' +
      L0.map(function (x) { return kv(x[0], esc(x[1])); }).join('') + '</dl></details>' : '';
  }
  /** Một bước: tiêu đề, lời thường, công thức (chuỗi hoặc mảng dòng — mỗi dòng một phép tính có số). */
  function step(i, title, say, formula) {
    var F = (Array.isArray(formula) ? formula : [formula]).filter(Boolean);
    return '<li class="cm-step"><h3 class="calc-h3">' + i + '. ' + esc(title) + '</h3><p class="calc-note">' + say + '</p>' +
      (F.length ? '<div class="cm-fbox">' + F.map(function (f) { return '<p class="cm-f"><code>' + esc(f) + '</code></p>'; }).join('') + '</div>' : '') + '</li>';
  }

  // ---- Giải thích nguồn gốc m, P (GMP) và N (AMP/BMP) từ cấu trúc khung; kiểm chéo với dữ liệu, không khớp → null ----
  var PAY = 4 * 3808;                                         // vùng tải OPU mỗi khung: 4 hàng × cột 17…3824
  function srvOpu(p) { return (p.server.oduName || '').replace(/^ODU/, 'OPU') || p.server.name; }
  /** m: số bit một từ GMP. */
  function mWhy(p) {
    var m = p.gmp.m, opu = srvOpu(p);
    if (/^opuc/.test(p.server.id) && m % 128 === 0) {
      var t = m / 128;
      return { say: 'Server là khe 5G của ' + esc(opu) + ': client chiếm <b>' + t + ' TS</b>; mỗi từ GMP lấy 16 byte từ mỗi TS nó chiếm (M = ' + t + ' nhóm 16 byte), nên <b>m = ' + t + ' × 16 × 8 = ' + n(m, 0) + ' bit</b> (' + n(m / 8, 0) + ' byte)',
        f: 'm = số TS × 16 byte × 8 bit = ' + t + ' × 16 × 8 = ' + n(m, 0) + ' bit' };
    }
    if (m % 8) return null;
    var k = m / 8;
    if (p.server.tribKbps) return { say: 'Client chiếm <b>' + k + ' TS</b> của ' + esc(opu) + '; mỗi từ GMP gồm 1 byte của mỗi TS đó (M = ' + k + '), nên <b>m = 8 × M = 8 × ' + k + ' = ' + m + ' bit</b> (' + k + ' byte)',
      f: 'm = 8 bit × M = 8 × ' + k + ' = ' + m + ' bit   (M = số TS client chiếm)' };
    return { say: 'GMP vào thẳng ' + esc(opu) + ': một từ dài bằng số khe 1,25G của ' + esc(opu) + ' (OPU0 1, OPU1 2, OPU2 8, OPU3 32, OPU4 80), mỗi khe góp 1 byte, nên <b>m = 8 × ' + k + ' = ' + m + ' bit</b> (' + k + ' byte)',
      f: 'm = 8 bit × số khe 1,25G của ' + opu + ' = 8 × ' + k + ' = ' + m + ' bit' };
  }
  /** P: số vị trí (từ) trong một chu kỳ. */
  function pWhy(p) {
    var g = p.gmp, P = g.P, N = p.period.frames || 1, opu = srvOpu(p);
    if (/^opuc/.test(p.server.id)) {
      var b = P * 16;                                         // byte 1 TS trong đa khung
      return b === PAY ? { say: 'Một TS 5G trong đa khung ' + N + ' khung có 4 × 3 808 × ' + N + ' / ' + N + ' TS = ' + n(b, 0) + ' byte; mỗi từ lấy 16 byte của TS đó, nên <b>P = ' + n(b, 0) + ' / 16 = ' + n(P, 0) + '</b>',
        f: 'P = (4 hàng × 3 808 cột × ' + N + ' khung / ' + N + ' TS) / 16 byte = ' + n(b, 0) + ' / 16 = ' + n(P, 0) } : null;
    }
    if (p.server.tribKbps) {
      var C = P / 4;                                          // cột tải thật của OPU mỗi khung (N khung = N TS nên 1 TS nhận đúng 4 × C byte)
      if (C !== Math.floor(C) || C > 3808) return null;
      return { say: 'Một TS trong đa khung ' + N + ' khung nhận 4 hàng × ' + n(C, 0) + ' cột' + (C < 3808 ? ' (' + esc(opu) + ' có ' + (3808 - C) + ' cột fixed stuff)' : '') + ' × ' + N + ' khung / ' + N + ' TS = ' + n(P, 0) + ' byte; mỗi từ lấy 1 byte của mỗi TS, nên số từ = số byte một TS: <b>P = ' + n(P, 0) + '</b>',
        f: 'P = 4 hàng × ' + n(C, 0) + ' cột × ' + N + ' khung / ' + N + ' TS = ' + n(P, 0) + ' từ' };
    }
    var k = g.m / 8, fs = g.fsBytes || 0;
    return P * k === PAY - fs ? { say: 'Vùng tải ' + esc(opu) + ' = 4 hàng × 3 808 cột = 15 232 byte' + (fs ? ' trừ ' + fs + ' byte fixed stuff = ' + n(PAY - fs, 0) : '') + '; chia cho ' + k + ' byte mỗi từ: <b>P = ' + n(P, 0) + '</b>',
      f: 'P = (4 × 3 808' + (fs ? ' − ' + fs + ' FS' : '') + ') / ' + k + ' byte = ' + n(PAY - fs, 0) + ' / ' + k + ' = ' + n(P, 0) } : null;
  }
  /** N: byte tải danh định một chu kỳ (AMP/BMP). */
  function nWhy(p) {
    var a = p.amp, N = a.nominalBytes, fs = a.fsBytes || 0, F = p.period.frames || 1, opu = srvOpu(p);
    if (p.server.tribKbps && F > 1) {
      var C = 3808 / F;
      return 4 * C * F === N && C === Math.floor(C) ? { say: esc(opu) + ' chia ' + F + ' TS 2,5G xen kẽ theo cột: một TS nhận 3 808 / ' + F + ' = ' + n(C, 0) + ' cột × 4 hàng = ' + n(4 * C, 0) + ' byte mỗi khung; đa khung ' + F + ' khung → <b>N = ' + n(4 * C, 0) + ' × ' + F + ' = ' + n(N, 0) + ' byte</b>',
        f: 'N = (3 808 / ' + F + ' TS) cột × 4 hàng × ' + F + ' khung = ' + n(C, 0) + ' × 4 × ' + F + ' = ' + n(N, 0) + ' byte' } : null;
    }
    return N === PAY - fs ? { say: 'Vùng tải ' + esc(opu) + ' = 4 hàng × 3 808 cột = 15 232 byte' + (fs ? ' trừ ' + fs + ' byte fixed stuff (cột chèn cố định, không bao giờ mang dữ liệu)' : '') + ' → <b>N = ' + n(N, 0) + ' byte</b> mỗi khung ở tốc độ danh định',
      f: 'N = 4 × 3 808' + (fs ? ' − ' + fs + ' FS' : '') + ' = ' + n(N, 0) + ' byte' } : null;
  }

  /** Bit một chu kỳ tách thành: khung ODUk 4 × 3824 × 8 (cả OH, không FEC) × số khung của đa khung. null nếu số không khớp. */
  var FRAME_BITS = 4 * 3824 * 8;
  function periodParts(p) {
    var N = p.period.frames || 1;
    return p.period.bits === N * FRAME_BITS ? { N: N, odu: p.server.oduName || 'ODU' } : null;
  }
  function periodSay(p) {
    var q = periodParts(p);
    if (!q) return 'Một chu kỳ có ' + esc(n(p.period.bits, 0)) + ' bit server';
    var one = '1 khung ' + esc(q.odu) + ' = 4 hàng × 3 824 cột × 8 bit = <b>' + esc(n(FRAME_BITS, 0)) + ' bit</b> (tính cả overhead, không gồm FEC của OTU)';
    if (q.N === 1) return one + '. Mỗi khung tự mang thông tin bù của nó (' + (p.method === 'GMP' ? 'Cm' : 'JC') + ') nên chu kỳ = 1 khung = ' + esc(n(p.period.bits, 0)) + ' bit';
    return one + '. OPU chia thành ' + q.N + ' TS; overhead của mỗi TS (TSOH, có JC mang Cm) chỉ nằm ở 1 trong ' + q.N +
      ' khung (theo MFAS), nên Cm báo một lần cho cả đa khung ' + q.N + ' khung: ' + q.N + ' × ' + esc(n(FRAME_BITS, 0)) +
      ' = <b>' + esc(n(p.period.bits, 0)) + ' bit</b>. Số ' + q.N + ' là số TS của cả OPU, không phải số TS kịch bản này chiếm';
  }
  function periodF(p) {
    var q = periodParts(p);
    return q ? (q.N > 1 ? q.N + ' × ' : '') + '4 × 3 824 × 8 = ' + n(p.period.bits, 0) + ' bit' : n(p.period.bits, 0) + ' bit';
  }

  function stepsHtml(p, r) {
    var gmp = p.method === 'GMP', bmp = p.method === 'BMP', t = p.transcode, srvN = p.server.oduName || p.server.name;
    var unit = gmp ? (p.gmp.m === 8 ? 'byte' : 'từ ' + p.gmp.word) : 'byte';
    var a = Math.abs(r.ppmC), b = Math.abs(r.ppmS), fIn = p.mappedKbps * 1000, fSrv0 = p.period.kbps * 1000, bits = p.period.bits;
    var ppmF = function (x) { return '(1 ' + (x < 0 ? '−' : '+') + ' ' + n(Math.abs(x)) + '·10⁻⁶)'; };
    var Tus = n(r.T * 1e6, 6) + ' µs';
    var h = [];
    // 1. client
    h.push(step(1, 'Tốc độ client thật',
      esc(p.client.name) + ' chạy danh định ' + esc(rate(p.client.lineKbps)) +
        (t ? '; chuyển mã ' + esc(t.name) + (t.ratio ? ' giữ ' + esc(t.ratio[0] + '/' + t.ratio[1]) + ' số bit' : '') + ' → <b>' + esc(rate(p.mappedKbps)) + '</b> mới là tốc độ đi vào bộ ánh xạ' : ' và đi thẳng vào bộ ánh xạ') +
        '. Đồng hồ client lệch ' + esc(pp(r.ppmC)) + ' nên nhân với ' + esc(ppmF(r.ppmC)) + ': thực tế <b>' + esc(n(r.clientBps, 0)) + ' bit/s</b>' + (t ? ' (đường dây ' + esc(n(r.lineBps, 0)) + ' bit/s)' : '') + '.',
      [t && t.ratio ? 'f_vào = ' + n(p.client.lineKbps * 1000, 0) + ' × ' + t.ratio[0] + '/' + t.ratio[1] + ' = ' + n(fIn, 0) + ' bit/s' : '',
        'f_client = f_vào × ' + ppmF(r.ppmC) + ' = ' + n(fIn, 0) + ' × ' + ppmF(r.ppmC) + ' = ' + n(r.clientBps, 0) + ' bit/s']));
    // 2. server
    h.push(step(2, 'Tốc độ server thật',
      (bmp ? 'BMP: đồng hồ ' + esc(srvN) + ' lấy từ client nên lệch cùng ' + esc(pp(r.ppmS)) + '. ' : 'Đồng hồ ' + esc(srvN) + ' chạy riêng, lệch ' + esc(pp(r.ppmS)) + '. ') +
        'Dùng tốc độ <b>cả khung ' + esc(srvN) + '</b> (gồm overhead), vì bước 3 đếm bit của cả khung: danh định ' + esc(n(fSrv0, 0)) + ' bit/s → thực tế <b>' + esc(n(r.serverBps, 0)) + ' bit/s</b>.',
      'f_server = ' + n(fSrv0, 0) + ' × ' + ppmF(r.ppmS) + ' = ' + n(r.serverBps, 0) + ' bit/s'));
    // 3. chu kỳ
    h.push(step(3, 'Chu kỳ ' + (p.period.label || 'khung'),
      periodSay(p) + '. Thời gian một chu kỳ = số bit đó chia cho tốc độ server ở bước 2: <b>≈ ' + esc(Tus) + '</b> (≈ ' + esc(n(r.framesPerSec, 1)) + ' chu kỳ mỗi giây).',
      ['bit/chu kỳ = ' + periodF(p),
        'T = bit/chu kỳ / f_server = ' + n(bits, 0) + ' / ' + n(r.serverBps, 0) + ' = ' + Tus,
        'chu kỳ/s = 1 / T = ' + n(r.framesPerSec, 1)]));
    // 4. client đổ vào một chu kỳ
    var mw = gmp ? mWhy(p) : null;
    h.push(step(4, 'Client gửi tới bao nhiêu trong một chu kỳ',
      'Mỗi giây client gửi f_client = ' + esc(n(r.clientBps, 0)) + ' bit (bước 1); một chu kỳ kéo dài T = ' + esc(Tus) + ' (bước 3). ' +
        'Vậy trong một chu kỳ client gửi <b>f_client × T = ' + esc(n(r.clientBps, 0)) + ' × ' + esc(n(r.T * 1e6, 6)) + '·10⁻⁶ = ' + esc(n(r.bitsPer, 1)) + ' bit</b>, chia 8 được <b>' + esc(n(r.bytesPer, 2)) + ' byte</b>. ' +
        'Tính cách khác, không qua T: chu kỳ có ' + esc(n(bits, 0)) + ' bit server, client nhanh/chậm hơn server theo tỉ lệ f_client / f_server, nên số bit client = ' + esc(n(bits, 0)) + ' × f_client / f_server (cùng kết quả).' +
        (gmp ? ' GMP đếm theo <b>từ m bit</b>. ' + (mw ? mw.say + '.' : 'm = ' + esc(n(p.gmp.m, 0)) + ' bit (' + esc(p.gmp.word) + ').') +
          ' Chia số bit cho m: <b>cm = ' + esc(n(r.cm, 3)) + ' từ</b> mỗi chu kỳ (số lẻ: trung bình, chưa phải số nguyên).' : ''),
      ['bit/chu kỳ = f_client × T = ' + n(r.clientBps, 0) + ' bit/s × ' + n(r.T * 1e6, 6) + '·10⁻⁶ s = ' + n(r.bitsPer, 1) + ' bit',
        'cách khác: bit/chu kỳ = bit server/chu kỳ × f_client / f_server = ' + n(bits, 0) + ' × ' + n(r.clientBps, 0) + ' / ' + n(r.serverBps, 0) + ' = ' + n(r.bitsPer, 1) + ' bit',
        'byte/chu kỳ = bit / 8 = ' + n(r.bitsPer, 1) + ' / 8 = ' + n(r.bytesPer, 3) + ' byte',
        gmp && mw ? mw.f : '',
        gmp ? 'cm = bit/chu kỳ / m = ' + n(r.bitsPer, 1) + ' / ' + n(p.gmp.m, 0) + ' = ' + n(r.cm, 3) + ' từ' : '']));
    if (gmp) {
      var lo = r.Cm[0], hi = r.Cm[1], one = lo === hi, pw = pWhy(p), spare0 = (r.P / r.cmNom - 1) * 1e6;
      var cmNomF = 'cm₀ (0 ppm) = f_vào × bit/chu kỳ / f_server danh định / m = ' + n(fIn, 0) + ' × ' + n(bits, 0) + ' / ' + n(fSrv0, 0) + ' / ' + n(p.gmp.m, 0) + ' = ' + n(r.cmNom, 3);
      h.push(step(5, 'Cm: số ' + unit + ' dữ liệu mỗi chu kỳ',
        (one ? 'cm tròn nên mọi chu kỳ mang đúng <b>Cm = ' + esc(n(lo, 0)) + '</b>.' :
          'Cm phải là số nguyên nên các chu kỳ xen kẽ <b>' + esc(n(lo, 0)) + '</b> (⌊cm⌋) và <b>' + esc(n(hi, 0)) + '</b> (⌈cm⌉): phần lẻ ' + esc(n(r.hiShare, 3)) + ' của cm nghĩa là khoảng ' + esc(n(r.hiShare * 100, 0)) + ' % chu kỳ mang ' + esc(n(hi, 0)) + ', còn lại mang ' + esc(n(lo, 0)) + ', trung bình đúng bằng cm.') +
          ' Biên xấu nhất ở độ lệch đang nhập là hai đồng hồ lệch <b>ngược chiều</b> (a = |client| = ' + esc(n(a)) + ' ppm, b = |server| = ' + esc(n(b)) + ' ppm): client chậm + server nhanh cho cm nhỏ nhất, ngược lại cho cm lớn nhất → <b>Cm ' + esc(n(r.CmMin, 0)) + ' … ' + esc(n(r.CmMax, 0)) + '</b>.' +
          ' Thay a, b bằng dung sai chuẩn ±' + esc(n(r.std.client)) + ' / ±' + esc(n(r.std.server)) + ' ppm: Cm ' + esc(n(r.stdCmMin, 0)) + ' … ' + esc(n(r.stdCmMax, 0)) + '.',
        [one ? 'Cm = cm = ' + n(lo, 0) : 'Cm = ⌊' + n(r.cm, 3) + '⌋ = ' + n(lo, 0) + ' hoặc ⌈' + n(r.cm, 3) + '⌉ = ' + n(hi, 0),
          cmNomF,
          'cm,min = cm₀ × (1 − a·10⁻⁶) / (1 + b·10⁻⁶) = ' + n(r.cmNom, 3) + ' × (1 − ' + n(a) + '·10⁻⁶) / (1 + ' + n(b) + '·10⁻⁶) = ' + n(r.cmMin, 3) + ' → Cm,min = ⌊' + n(r.cmMin, 3) + '⌋ = ' + n(r.CmMin, 0),
          'cm,max = cm₀ × (1 + a·10⁻⁶) / (1 − b·10⁻⁶) = ' + n(r.cmNom, 3) + ' × (1 + ' + n(a) + '·10⁻⁶) / (1 − ' + n(b) + '·10⁻⁶) = ' + n(r.cmMax, 3) + ' → Cm,max = ⌈' + n(r.cmMax, 3) + '⌉ = ' + n(r.CmMax, 0)]));
      h.push(step(6, 'S: số ô chèn và chỗ còn dư',
        'P là số vị trí (từ) một chu kỳ có. ' + (pw ? pw.say + '.' : 'P = ' + esc(n(r.P, 0)) + ' vị trí.') +
          ' Chu kỳ mang Cm = ' + esc(n(hi, 0)) + ' từ dữ liệu thì còn <b>S = P − Cm = ' + esc(n(r.S, 0)) + '</b> ô chèn' + (one ? '' : ' (chu kỳ mang ' + esc(n(lo, 0)) + ' còn ' + esc(n(r.Slo, 0)) + ')') +
          (r.S > 0 ? ', rải đều: cứ khoảng P / S = ' + esc(n(r.P / r.S, 1)) + ' vị trí có 1 ô chèn' : '') + '. ' +
          '<br><b>Client nhanh tới đâu thì hết chỗ?</b> Ở 0 ppm mỗi chu kỳ cần cm₀ = ' + esc(n(r.cmNom, 3)) + ' từ, khung có P = ' + esc(n(r.P, 0)) + ' vị trí → dư sẵn <b>P − cm₀ = ' + esc(n(r.P - r.cmNom, 3)) + ' từ</b>. Tính theo tỉ lệ so với cm₀, phần dư này là ' + esc(n(r.P - r.cmNom, 3)) + ' / ' + esc(n(r.cmNom, 3)) + ' × 10⁶ ≈ ' + esc(pp(Math.round(spare0))) + ': client nhanh thêm chừng đó ppm là lấp hết ' + esc(n(r.P - r.cmNom, 3)) + ' từ dư (khi server đúng danh định). ' +
          'Client lệch x, server lệch s thì cm = cm₀ × (1 + x) / (1 + s): client nhanh thì gửi nhiều bit hơn, server chậm thì chu kỳ dài ra nên client cũng đổ được nhiều bit hơn vào mỗi chu kỳ. Còn chứa được khi cm ≤ P, nên x ≤ P × (1 + s) / cm₀ − 1. ' +
          'Server đang ' + esc(pp(r.ppmS)) + (r.ppmS < 0 ? ' (chậm) ăn bớt ≈ ' + esc(n(-r.ppmS)) + ' ppm của phần dư' : r.ppmS > 0 ? ' (nhanh) nới thêm ≈ ' + esc(n(r.ppmS)) + ' ppm' : '') + ' → client được nhanh tới <b>≈ ' + esc(pp(Math.round(r.limitPpm))) + '</b> thì cm mới bằng P (S = 0, hết ô chèn). ' +
          'Đây là <b>sức chứa của khung</b>, không phải dung sai cho phép: chuẩn chỉ cho ' + esc(p.client.name) + ' lệch ±' + esc(n(r.std.client)) + ' ppm' + (p.client.note ? ' (' + esc(cliNote(p)) + ')' : '') + '; vượt mức đó thì bước 7 báo "Chuẩn: KHÔNG ĐẠT" dù khung còn chỗ.',
        [pw ? pw.f : '',
          'S = P − Cm = ' + n(r.P, 0) + ' − ' + n(hi, 0) + ' = ' + n(r.S, 0) + ';  dư = P − cm = ' + n(r.P, 0) + ' − ' + n(r.cm, 3) + ' = ' + n(r.spare, 3),
          'dư ở 0 ppm = P − cm₀ = ' + n(r.P, 0) + ' − ' + n(r.cmNom, 3) + ' = ' + n(r.P - r.cmNom, 3) + ' từ',
          'tỉ lệ dư so với cm₀ = (P − cm₀) / cm₀ × 10⁶ = ' + n(r.P - r.cmNom, 3) + ' / ' + n(r.cmNom, 3) + ' × 10⁶ ≈ ' + sg(spare0, 0) + ' ppm',
          'chứa được khi cm = cm₀ × (1 + x·10⁻⁶) / (1 + s·10⁻⁶) ≤ P  ⇒  x ≤ (P × (1 + s·10⁻⁶) / cm₀ − 1) × 10⁶',
          'client tối đa = (P × ' + ppmF(r.ppmS) + ' / cm₀ − 1) × 10⁶ = (' + n(r.P, 0) + ' × ' + ppmF(r.ppmS) + ' / ' + n(r.cmNom, 3) + ' − 1) × 10⁶ ≈ ' + sg(r.limitPpm, 0) + ' ppm']));
    } else {
      var nw = nWhy(p), nomB = p.mappedKbps * bits / p.period.kbps / 8;
      if (bmp) {
        h.push(step(5, 'Số byte so với khả năng của khung',
          (nw ? nw.say + '. ' : 'Tải danh định N = ' + esc(n(r.N, 0)) + ' byte. ') +
            'Server bám client: cả f_client và f_server cùng nhân ' + esc(ppmF(r.ppmC)) + ', thừa số này triệt tiêu, nên mỗi chu kỳ nhận đúng <b>' + esc(n(r.N, 0)) + ' byte</b> với mọi ppm. ' + (p.amp.jc === false ? 'Khung không có JC/NJO/PJO.' : 'JC luôn 00 (NJO chèn, PJO dữ liệu).'),
          [nw ? nw.f : '',
            'byte/chu kỳ = f_vào·(1+p) × bit/chu kỳ / (f_server·(1+p)) / 8 = ' + n(fIn, 0) + ' × ' + n(bits, 0) + ' / ' + n(fSrv0, 0) + ' / 8 = ' + n(nomB, 3) + ' ≈ ' + n(r.N, 0)]));
        h.push(step(6, 'Bù', 'Không cần bù' + (p.amp.jc === false ? '.' : ': không bao giờ đặt JC 01/11.') + ' Dung sai client ±' + esc(n(r.std.client)) + ' ppm chỉ giới hạn đồng hồ OTN mà client kéo theo.', ''));
      } else {
        var jc = r.need > 0 ? '01' : r.need < 0 ? '11' : '00', s1 = ppmF(r.ppmS);
        h.push(step(5, 'So với khả năng bù của khung',
          (nw ? nw.say + '. ' : 'Tải danh định N = ' + esc(n(r.N, 0)) + ' byte. ') +
            'Byte bù cho phép mỗi chu kỳ chứa ' + esc(n(r.capMin, 0)) + ' … ' + esc(n(r.capMax, 0)) + ' byte' + (r.std1 ? ' (thêm 1 qua NJO = JC 01, bớt 1 ở PJO = JC 11)' : '') + '. ' +
            'Client cần ' + (r.need === 0 ? 'đúng danh định' : '<b>' + esc(sg(r.need, 4)) + ' byte/chu kỳ</b> so với N (' + esc(pp(r.offsetPpm)) + ')') +
            (r.need && r.std1 ? ': mỗi chu kỳ chỉ bù được trọn 1 byte, nên khoảng |cần bù| × 100 = ' + esc(n(Math.abs(r.need) * 100, 2)) + ' % số chu kỳ đặt <b>JC ' + jc + '</b> ≈ ' + esc(n(r.need > 0 ? r.jc01PerSec : r.jc11PerSec, 0)) + ' lần/s.' : r.need ? ' → ' + (r.need > 0 ? 'thêm' : 'bớt') + ' 1 byte khoảng ' + esc(n(Math.abs(r.need) * r.framesPerSec, 0)) + ' lần/s (mã JC xem dòng Bù ở trên).' : '.') +
            ' Ở biên ngược chiều (a = ' + esc(n(a)) + ', b = ' + esc(n(b)) + ' ppm): ' + esc(sg(r.needMin, 4)) + ' … ' + esc(sg(r.needMax, 4)) + ' byte/chu kỳ.',
          [nw ? nw.f : '',
            'cần bù = byte/chu kỳ − N = ' + n(r.bytesPer, 4) + ' − ' + n(r.N, 0) + ' = ' + sg(r.need, 4) + '   (phải nằm trong ' + sg(r.capMin - r.N, 0) + ' … ' + sg(r.capMax - r.N, 0) + ')',
            r.need ? 'lần bù/s = |cần bù| × chu kỳ/s = ' + n(Math.abs(r.need), 4) + ' × ' + n(r.framesPerSec, 1) + ' = ' + n(Math.abs(r.need) * r.framesPerSec, 0) : '',
            'biên = byte₀ × (1 ∓ a·10⁻⁶)/(1 ± b·10⁻⁶) − N, byte₀ (0 ppm) = ' + n(nomB, 3) + ' → ' + sg(r.needMin, 4) + ' … ' + sg(r.needMax, 4)]));
        h.push(step(6, 'Giới hạn sức chứa',
          'Giữ server ' + esc(pp(r.ppmS)) + ', client được lệch trong <b>≈ ' + esc(pp(r.limitLoPpm)) + ' … ' + esc(pp(r.limitHiPpm)) + '</b>: tới đó số byte/chu kỳ chạm ' + esc(n(r.capMin, 0)) + ' hoặc ' + esc(n(r.capMax, 0)) + ', hết khả năng bù. ' +
            'AMP thiết kế cho tổng lệch ±65 ppm (client ±45, server ±20): ±1 byte / ' + esc(n(r.N, 0)) + ' byte ≈ ' + esc(n(1e6 / r.N, 1)) + ' ppm' + (r.over65 ? '; <b>tổng đang nhập ' + esc(n(a + b)) + ' ppm vượt 65</b>' : '') + '.',
          ['client tối đa = (' + n(r.capMax, 0) + ' × ' + s1 + ' / ' + n(nomB, 3) + ' − 1) × 10⁶ = ' + sg(r.limitHiPpm, 1) + ' ppm',
            'client tối thiểu = (' + n(r.capMin, 0) + ' × ' + s1 + ' / ' + n(nomB, 3) + ' − 1) × 10⁶ = ' + sg(r.limitLoPpm, 1) + ' ppm']));
      }
    }
    return '<section class="card calc-card" id="cm-s" aria-labelledby="cm-s-t"><div class="section-title"><h2 id="cm-s-t">Tính từng bước</h2></div>' +
      '<ol class="plain cm-steps">' + h.join('') + '<li class="cm-step"><h3 class="calc-h3">7. Kết luận</h3>' + verdictHtml(p, r) + '</li></ol></section>';
  }

  function zone(ok, html) { return '<div class="calc-zone calc-zone--' + (ok ? 'ok' : 'error') + '">' + html + '</div>'; }
  function verdictHtml(p, r) {
    var cap = p.method === 'GMP'
      ? 'Sức chứa: ' + (r.capOk ? 'ĐẠT' : 'KHÔNG ĐẠT') + ' — Cm,max ' + n(r.CmMax, 0) + (r.capOk ? ' ≤ ' : ' > ') + 'P ' + n(r.P, 0) + '.'
      : p.method === 'BMP' ? 'Sức chứa: ĐẠT — BMP luôn khớp đúng ' + n(r.N, 0) + ' byte/khung.'
        : 'Sức chứa: ' + (r.capOk ? 'ĐẠT' : 'KHÔNG ĐẠT') + ' — cần bù ' + sg(r.needMin, 3) + ' … ' + sg(r.needMax, 3) + ' byte/kỳ ' + (r.capOk ? 'trong' : 'ngoài') + ' khả năng ' + sg(r.capMin - r.N, 0) + ' … ' + sg(r.capMax - r.N, 0) + '.';
    var std = 'Chuẩn: ' + (r.std.ok ? 'ĐẠT' : 'KHÔNG ĐẠT') + ' — client ' + pp(r.ppmC) + (r.std.okClient ? ' trong' : ' ngoài') + ' ±' + n(r.std.client) + ' ppm' +
      (p.method === 'BMP' ? '' : ', server ' + pp(r.ppmS) + (r.std.okServer ? ' trong' : ' ngoài') + ' ±' + n(r.std.server) + ' ppm') + '.';
    return zone(r.capOk, esc(cap)) + zone(r.std.ok, esc(std)) +
      (r.over65 ? '<div class="calc-zone calc-zone--warn">' + esc('AMP: tổng lệch vượt ±65 ppm mà G.709 bảo đảm — thiết bị không cam kết bù.') + '</div>' : '') +
      (r.capOk && !r.std.ok ? '<p class="muted calc-small">Khung vẫn đủ chỗ (sức chứa bước 6), nhưng "Chuẩn" so với dung sai riêng của từng đồng hồ: ' +
        esc(p.client.name) + ' ±' + esc(n(r.std.client)) + ' ppm' + (p.client.note ? ' — ' + esc(cliNote(p)) : '') +
        (p.method === 'BMP' ? '' : '; server ' + esc(p.server.oduName || p.server.name) + ' ±' + esc(n(r.std.server)) + ' ppm') +
        '. Mức ±100 ppm chỉ áp cho client gốc Ethernet/FC (vd. 10GBASE-R, ODU2e), không áp cho mọi client. Ngoài dung sai thì thiết bị không bắt buộc phải nhận.</p>' : '');
  }

  function render() {
    var p = byId(cs.st.id), r = compute(p, cs.st);
    var el = $('[data-cmout]'), inf = $('[data-cminfo]');
    if (inf) inf.innerHTML = infoHtml(p);
    if (el) el.innerHTML = stepsHtml(p, r);
    save();
  }
  function build() {
    var p = byId(cs.st.id);
    // ≥ 1100 px: [chọn kịch bản + thông tin | 7 bước tính]; hẹp: xếp dọc như cũ
    document.getElementById('view-calc').innerHTML =
      '<section class="stack-head"><div class="head-top"><span class="eyebrow">Công cụ · tính từ dữ liệu</span>' +
      '<h1 class="stack-title">Tính Cm / ánh xạ CBR vào OTN</h1>' +
      '<p class="stack-summary">Chọn một client CBR và server OTN, nhập độ lệch clock: công cụ tính từng bước tốc độ thật, chu kỳ khung, số byte (từ) client mỗi khung, Cm và ô chèn (GMP) hoặc số lần bù JC (AMP), rồi kết luận khung có đủ chỗ và có trong dung sai chuẩn không.</p></div>' +
      tabsHtml('cm') + '</section>' +
      '<div class="page-grid cm-duo"><div class="cm-in">' + formHtml(p) + '<div data-cminfo></div></div><div class="cm-out" data-cmout></div></div>';
    render();
    detail(p);
    if (root.FSToc) root.FSToc.set([{ id: 'cm-f', label: 'Kịch bản và độ lệch clock' }, { id: 'cm-i', label: 'Thông tin kịch bản' }, { id: 'cm-s', label: 'Tính từng bước' }]);
  }
  function simFor(p) {
    var M = root.TMAPS || [];
    return M.filter(function (sc) { return sc.id === p.tmap; })[0] || M.filter(function (sc) {
      return String(sc.method).toUpperCase() === p.method && sc.server === p.server.id && sc.client === p.client.id;
    })[0] || null;
  }
  // bảng chi tiết để trống (liên kết mô phỏng đã ở khối nhập) → cột phải biến mất, hai cột trang rộng hơn
  function detail() { document.getElementById('detail').innerHTML = ''; }

  function onInput(e) {
    if (!cs.active) return;
    var el = e.target, k = el.getAttribute && el.getAttribute('data-cmin');
    if (!k) return;
    if (k === 'id') { if (e.type !== 'change' || !byId(el.value)) return; cs.st.id = el.value; save(); build(); return; }
    var v = +el.value;
    if (el.value === '' || !isFinite(v) || Math.abs(v) > 1e5) { el.setAttribute('aria-invalid', 'true'); return; }
    el.removeAttribute('aria-invalid');
    cs.st[k] = v;
    if (k === 'ppmC' && byId(cs.st.id).method === 'BMP') { var s = $('[data-cmin="ppmS"]'); if (s) s.value = v; }
    render();
  }
  function onClick(e) {
    if (!cs.active) return;
    var b = e.target.closest && e.target.closest('[data-cmact]');
    if (!b) return;
    var p = byId(cs.st.id), a = b.getAttribute('data-cmact');
    if (a === 'example') { var x = example(); if (!x) return; cs.st = x; }
    if (a === 'std') { cs.st.ppmC = +p.client.ppm || 0; cs.st.ppmS = -(+p.server.ppm || 0); }
    save(); build();
  }

  var inited = false;
  function show(sub) {
    var v = document.getElementById('view-calc');
    if (!presets().length) {
      v.innerHTML = '<section class="stack-head"><h1 class="stack-title">Tính Cm / ánh xạ CBR vào OTN</h1></section>' + tabsHtml('cm') +
        '<div class="alert alert--warn">Chưa có dữ liệu <code>data/transport-cmcalc.js</code> (window.TCM).</div>';
      return;
    }
    if (!inited) { v.addEventListener('input', onInput); v.addEventListener('change', onInput); v.addEventListener('click', onClick); inited = true; }
    cs.active = true;
    cs.st = loadSt(sub);
    build();
    if (root.FSHelp) root.FSHelp.set('calc-cm', 'Cách tính Cm',
      '<dl class="kv"><dt>Tốc độ thật</dt><dd>danh định × (1 + ppm·10⁻⁶); BMP: server lệch cùng client</dd>' +
      '<dt>Chu kỳ</dt><dd>T = số bit chu kỳ / tốc độ server thật</dd>' +
      '<dt>cm (GMP)</dt><dd>f_client × T / m; Cm = ⌊cm⌋ hoặc ⌈cm⌉ xen kẽ; S = P − Cm</dd>' +
      '<dt>Biên</dt><dd>lệch ngược chiều: cm·(1−a)/(1+b) … cm·(1+a)/(1−b)</dd>' +
      '<dt>AMP</dt><dd>byte/khung − danh định phải trong ±1 (NJO/PJO); JC 01 khi client nhanh, 11 khi chậm</dd>' +
      '<dt>Kết luận</dt><dd>Sức chứa (khung đủ chỗ) tách khỏi Chuẩn (ppm trong dung sai)</dd></dl>');
  }
  function hide() { cs.active = false; }

  root.CmCalcView = { show: show, hide: hide, tabsHtml: tabsHtml };
})(typeof window !== 'undefined' ? window : globalThis);
