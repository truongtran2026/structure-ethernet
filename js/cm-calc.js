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
      [['calc', '#calc', 'Máy tính tốc độ'], ['cm', '#calc/cm', 'Tính Cm / ánh xạ vào OTN']].map(function (t) {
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
  /** Một bước: tiêu đề, lời thường, công thức ngắn. */
  function step(i, title, say, formula) {
    return '<li class="cm-step"><h3 class="calc-h3">' + i + '. ' + esc(title) + '</h3><p class="calc-note">' + say + '</p>' +
      (formula ? '<p class="cm-f"><code>' + esc(formula) + '</code></p>' : '') + '</li>';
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
    var h = [];
    h.push(step(1, 'Tốc độ client thật',
      esc(p.client.name) + ' chạy danh định ' + esc(rate(p.client.lineKbps)) +
        (t ? '; chuyển mã ' + esc(t.name) + (t.ratio ? ' giữ ' + esc(t.ratio[0] + '/' + t.ratio[1]) : '') + ' → <b>' + esc(rate(p.mappedKbps)) + '</b> vào bộ ánh xạ' : '') +
        '. Lệch ' + esc(pp(r.ppmC)) + ' nên thực tế là <b>' + esc(n(r.clientBps, 0)) + ' bit/s</b>' + (t ? ' (đường dây ' + esc(n(r.lineBps, 0)) + ' bit/s)' : '') + '.',
      'f_client = ' + n(p.mappedKbps * 1000, 0) + ' × (1 ' + (r.ppmC < 0 ? '−' : '+') + ' ' + n(Math.abs(r.ppmC)) + '·10⁻⁶) = ' + n(r.clientBps, 0) + ' bit/s'));
    h.push(step(2, 'Tốc độ server thật',
      (bmp ? 'BMP: đồng hồ ' + esc(srvN) + ' lấy từ client nên lệch cùng ' + esc(pp(r.ppmS)) + '. ' : 'Đồng hồ ' + esc(srvN) + ' riêng, lệch ' + esc(pp(r.ppmS)) + '. ') +
        esc(srvN) + ' danh định ' + esc(n(p.period.kbps * 1000, 0)) + ' bit/s → thực tế <b>' + esc(n(r.serverBps, 0)) + ' bit/s</b>.',
      'f_server = ' + n(p.period.kbps * 1000, 0) + ' × (1 ' + (r.ppmS < 0 ? '−' : '+') + ' ' + n(Math.abs(r.ppmS)) + '·10⁻⁶) = ' + n(r.serverBps, 0) + ' bit/s'));
    h.push(step(3, 'Chu kỳ ' + (p.period.label || 'khung'),
      periodSay(p) + '. Chu kỳ kéo dài <b>≈ ' + esc(n(r.T * 1e6, 6)) + ' µs</b> (≈ ' + esc(n(r.framesPerSec, 1)) + ' chu kỳ/s).',
      'bit/chu kỳ = ' + periodF(p) + ';  T = ' + n(p.period.bits, 0) + ' / f_server = ' + n(r.T * 1e6, 6) + ' µs'));
    h.push(step(4, 'Client gửi tới bao nhiêu trong một chu kỳ',
      'Trong T, client gửi ' + esc(n(r.bitsPer, 1)) + ' bit = <b>' + esc(n(r.bytesPer, 2)) + ' byte</b>' +
        (gmp && p.gmp.m !== 8 ? ' = <b>' + esc(n(r.cm, 3)) + ' từ</b> ' + esc(p.gmp.word) : '') + '.',
      gmp ? 'cm = f_client × T / m = ' + n(r.bitsPer, 1) + ' / ' + p.gmp.m + ' = ' + n(r.cm, p.gmp.m === 8 ? 2 : 3)
        : 'byte/khung = f_client × T / 8 = ' + n(r.bytesPer, 3)));
    if (gmp) {
      var lo = r.Cm[0], hi = r.Cm[1], one = lo === hi;
      h.push(step(5, 'Cm: số ' + unit + ' dữ liệu mỗi khung',
        (one ? 'cm tròn nên mọi khung mang đúng <b>Cm = ' + esc(n(lo, 0)) + '</b>.' :
          'Cm phải là số nguyên nên các khung xen kẽ <b>' + esc(n(lo, 0)) + '</b> và <b>' + esc(n(hi, 0)) + '</b>: khoảng ' + esc(n(r.hiShare * 100, 0)) + ' % khung mang ' + esc(n(hi, 0)) + ', còn lại ' + esc(n(lo, 0)) + ' (trung bình đúng cm).') +
          ' Ở biên ±' + esc(n(Math.abs(r.ppmC))) + ' / ±' + esc(n(Math.abs(r.ppmS))) + ' ppm (ngược chiều): cm ' + esc(n(r.cmMin, 2)) + ' … ' + esc(n(r.cmMax, 2)) + ' → <b>Cm ' + esc(n(r.CmMin, 0)) + ' … ' + esc(n(r.CmMax, 0)) + '</b>.' +
          ' Ở dung sai chuẩn ±' + esc(n(r.std.client)) + ' / ±' + esc(n(r.std.server)) + ' ppm: Cm ' + esc(n(r.stdCmMin, 0)) + ' … ' + esc(n(r.stdCmMax, 0)) + '.',
        'Cm = ⌊cm⌋ hoặc ⌈cm⌉; Cm,min = ⌊cm₀·(1−a)/(1+b)⌋, Cm,max = ⌈cm₀·(1+a)/(1−b)⌉, cm₀ = ' + n(r.cmNom, 3)));
      h.push(step(6, 'S: số ô chèn và chỗ còn dư',
        'Khung có P = ' + esc(n(r.P, 0)) + ' vị trí. Khung mang Cm = ' + esc(n(hi, 0)) + ' có <b>S = ' + esc(n(r.S, 0)) + '</b> ô chèn' + (one ? '' : ' (khung mang ' + esc(n(lo, 0)) + ' có ' + esc(n(r.Slo, 0)) + ')') +
          (r.S > 0 ? ', rải đều: cứ khoảng ' + esc(n(r.P / r.S, 1)) + ' vị trí có 1 ô chèn' : '') + '. ' +
          'Giới hạn sức chứa thật: giữ server ' + esc(pp(r.ppmS)) + ', client nhanh tới <b>≈ ' + esc(pp(Math.round(r.limitPpm))) + '</b> thì cm mới chạm P.',
        'S = P − Cm = ' + n(r.P, 0) + ' − ' + n(hi, 0) + ' = ' + n(r.S, 0) + '; dư = P − cm = ' + n(r.spare, 2)));
    } else if (bmp) {
      h.push(step(5, 'Số byte so với khả năng của khung',
        'Server bám client nên T co giãn theo client: mỗi khung nhận đúng <b>' + esc(n(r.N, 0)) + ' byte</b> = đúng tải danh định, với mọi ppm. ' + (p.amp.jc === false ? 'Khung không có JC/NJO/PJO.' : 'JC luôn 00 (NJO chèn, PJO dữ liệu).'),
        'byte/khung = f·(1+p) × bits / (f_server·(1+p)) / 8 = ' + n(r.N, 0)));
      h.push(step(6, 'Bù', 'Không cần bù' + (p.amp.jc === false ? '.' : ': không bao giờ đặt JC 01/11.') + ' Dung sai client ±' + esc(n(r.std.client)) + ' ppm chỉ giới hạn đồng hồ OTN mà client kéo theo.', ''));
    } else {
      var jc = r.need > 0 ? '01' : r.need < 0 ? '11' : '00';
      h.push(step(5, 'So với khả năng bù của khung',
        'Mỗi kỳ chứa danh định ' + esc(n(r.N, 0)) + ' byte (JC 00)' + (r.std1 ? ', thêm 1 qua NJO (JC 01) hoặc bớt 1 ở PJO (JC 11)' : ', bù được trong') + ' → ' + esc(n(r.capMin, 0)) + ' … ' + esc(n(r.capMax, 0)) + ' byte. ' +
          'Client cần ' + (r.need === 0 ? 'đúng danh định' : '<b>' + esc(sg(r.need, 4)) + ' byte/khung</b> (' + esc(pp(r.offsetPpm)) + ')') +
          (r.need && r.std1 ? ' → khoảng ' + esc(n(Math.abs(r.need) * 100, 2)) + ' % khung đặt <b>JC ' + jc + '</b> ≈ ' + esc(n(r.need > 0 ? r.jc01PerSec : r.jc11PerSec, 0)) + ' lần/s.' : r.need ? ' → ' + (r.need > 0 ? 'thêm' : 'bớt') + ' 1 byte khoảng ' + esc(n(Math.abs(r.need) * r.framesPerSec, 0)) + ' lần/s (mã JC xem dòng Bù ở trên).' : '.') +
          ' Ở biên ±' + esc(n(Math.abs(r.ppmC))) + ' / ±' + esc(n(Math.abs(r.ppmS))) + ' ppm: ' + esc(sg(r.needMin, 4)) + ' … ' + esc(sg(r.needMax, 4)) + ' byte/khung.',
        'cần bù = byte/kỳ − ' + n(r.N, 0) + ' = ' + sg(r.need, 4) + ' (phải trong ' + sg(r.capMin - r.N, 0) + ' … ' + sg(r.capMax - r.N, 0) + ')'));
      h.push(step(6, 'Giới hạn sức chứa',
        'Giữ server ' + esc(pp(r.ppmS)) + ', client được lệch trong <b>≈ ' + esc(pp(r.limitLoPpm)) + ' … ' + esc(pp(r.limitHiPpm)) + '</b> (hết khả năng bù ' + esc(sg(r.capMin - r.N, 0)) + ' … ' + esc(sg(r.capMax - r.N, 0)) + ' byte/kỳ). ' +
          'AMP thiết kế cho tổng lệch ±65 ppm (client ±45, server ±20)' + (r.over65 ? '; <b>tổng đang nhập ' + esc(n(Math.abs(r.ppmC) + Math.abs(r.ppmS))) + ' ppm vượt 65</b>' : '') + '.',
        'giới hạn = (byte biên × (1 + s) / byte₀ − 1) × 10⁶, byte₀ = ' + n(r.N, 0)));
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
      (r.capOk && !r.std.ok ? '<p class="muted calc-small">Khung vẫn đủ chỗ, nhưng đồng hồ ngoài dung sai chuẩn nên thiết bị được phép báo lỗi/không bảo đảm.</p>' : '');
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
