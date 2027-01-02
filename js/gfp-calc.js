/*
 * gfp-calc.js — "Tính GFP-F" (view #calc/gfp[/<tmapId>?L=<byte>&t=<tải %>&d=<hàng>x<cột>]).
 *  1) GfpCalc.compute(sc, { L, load, rows, cols }) — hàm thuần (module.exports cho test Node), đọc kịch bản GFP-F của window.TMAPS.
 *  2) GfpCalcView — giao diện, do CalcView.show('gfp', sub) gọi, vẽ vào #view-calc.
 * Cùng công thức với mô phỏng #sim (js/map-sim.js: wirePerFrame, gfpExpected, stepGfp).
 */
(function (root) {
  'use strict';

  /** Mọi số trung gian. L = khung MAC (byte), load = tải %, rows × cols = khung đồ chơi. */
  function compute(sc, o) {
    o = o || {};
    var g = sc.gfp, fr = sc.frame;
    var r = { L: +o.L, load: +o.load, pre: +g.preambleSfd, ifg: +g.ifg, core: +g.coreHdr, ph: +g.payloadHdr + (+g.extHdr || 0) + (+g.fcs || 0), idle: +g.idleBytes };
    r.wire = r.L + r.pre + r.ifg;
    r.gfpLen = r.L + r.core + r.ph;
    r.rows = +fr.rows; r.cols = +fr.cols; r.B = +g.capacityBytesPerFrame;
    r.T = +fr.periodUs;
    r.fC = +sc.clientKbps; r.fP = +sc.serverPayloadKbps;
    r.W = r.fC * r.T / 1000 / 8;                    // byte dây client mỗi khung server
    r.ratio = r.W / r.B;                             // = f_client / f_tải
    var ld = r.load / 100;
    r.ethPer = ld * r.W / r.wire;                    // khung Ethernet / khung server (trung bình)
    r.gfpPer = r.ethPer * r.gfpLen;
    r.fill = r.gfpPer / r.B;
    r.idlePer = r.B - r.gfpPer;
    r.loadMax = r.B * r.wire / (r.W * r.gfpLen);      // tải (×100 %) làm vùng tải đầy 100 %
    r.slots = r.wire / r.ratio;                      // số ô (byte vùng tải) trôi qua trong lúc 1 khung đi trên dây
    r.spare = r.slots - r.gfpLen;
    r.N = (+o.rows || 4) * (+o.cols || 24); r.tRows = +o.rows || 4; r.tCols = +o.cols || 24;
    r.Wt = r.W * r.N / r.B;
    // khung #1 sau Đặt lại: bắt đầu đến ở ô 0, vào trọn ở t1 (ô, đếm liên tục); Idle 4 byte từ ô 0 nên header ở bội 4 đầu tiên ≥ t1
    r.speed = Math.max(1, ld);
    r.t1 = r.wire / r.ratio / r.speed;
    r.g = Math.ceil(r.t1 / r.idle - 1e-9) * r.idle;
    r.tk = Math.floor(r.g / r.N) + 1; r.tc = r.g % r.N + 1;
    r.inT = Math.min(r.N - (r.tc - 1), r.gfpLen); r.spill = r.gfpLen - r.inT;
    r.rk = Math.floor(r.g / r.B) + 1; var off = r.g % r.B;
    r.rc = off + 1; r.rRow = Math.floor(off / r.cols) + 1; r.rCol = off % r.cols + 1;
    r.ok = ld > 0 && r.L > 0;
    return r;
  }

  /** Đọc "id?L=128&t=60&d=4x24" (phần sau #calc/gfp/). */
  function parseSub(sub) {
    var out = {}, s = String(sub || ''), q = s.indexOf('?');
    out.id = (q < 0 ? s : s.slice(0, q)) || null;
    if (q >= 0) s.slice(q + 1).split('&').forEach(function (kv) {
      var x = kv.split('='), v = +x[1];
      if (x[0] === 'd' && /^\d+x\d+$/.test(x[1] || '')) { var d = x[1].split('x'); out.rows = +d[0]; out.cols = +d[1]; return; }
      if (x[1] !== '' && isFinite(v)) { if (x[0] === 'L') out.L = v; if (x[0] === 't') out.load = v; }
    });
    return out;
  }

  var api = { compute: compute, parseSub: parseSub, vcgFig: vcgFig };
  root.GfpCalc = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  // =====================================================================
  // Giao diện (chỉ trình duyệt)
  // =====================================================================
  if (typeof document === 'undefined') return;

  var KEY = 'fs.gfpcalc.v1', gs = { active: false, st: null };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function n(x, d) { return root.TransViz ? root.TransViz.fmtNum(x, d == null ? 3 : d) : String(x); }
  function scens() { return (root.TMAPS || []).filter(function (s) { return s.method === 'GFP-F' && s.gfp && s.frame; }); }
  function byId(id) { return scens().filter(function (s) { return s.id === id; })[0] || null; }
  function dims() { var D = root.MapSim && root.MapSim.TOY_DIMS && root.MapSim.TOY_DIMS['GFP-F']; return D || [[4, 24]]; }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(gs.st)); } catch (e) { /* bỏ qua */ } }
  function loadSt(sub) {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { s = null; }
    if (!s || typeof s !== 'object' || !byId(s.id)) s = { id: scens()[0].id, L: 128, load: 60, rows: 4, cols: 24 };
    var q = parseSub(sub);
    if (q.id && byId(q.id)) s.id = q.id;
    ['L', 'load', 'rows', 'cols'].forEach(function (k) { if (q[k] != null) s[k] = q[k]; });
    return s;
  }
  function clampL(sc, L) { return Math.max(+sc.gfp.minEth || 64, Math.min(+sc.gfp.maxEth || 1518, Math.round(+L || 0))); }

  function formHtml(sc) {
    var s = gs.st, D = dims();
    return '<section class="card calc-card" id="gc-f" aria-labelledby="gc-f-t"><div class="section-title"><h2 id="gc-f-t">Chọn kịch bản</h2></div>' +
      '<div class="calc-form"><label><span>Kịch bản (client → server)</span><select data-gcin="id">' + scens().map(function (x) {
        return '<option value="' + esc(x.id) + '"' + (x.id === sc.id ? ' selected' : '') + '>' + esc(x.name) + '</option>';
      }).join('') + '</select></label>' +
      '<div class="cm-ppm"><label><span>L – độ dài khung MAC (byte, ' + esc(sc.gfp.minEth) + '…' + esc(sc.gfp.maxEth) + ')</span><input type="number" min="' + esc(sc.gfp.minEth) + '" max="' + esc(sc.gfp.maxEth) + '" step="1" data-gcin="L" value="' + esc(s.L) + '"></label>' +
      '<label><span>Tải Ethernet (%; &gt; 100 = quá tải giả lập)</span><input type="number" min="1" max="150" step="any" data-gcin="load" value="' + esc(s.load) + '"></label></div>' +
      '<label><span>Cỡ khung đồ chơi (như mô phỏng)</span><select data-gcin="dim">' + D.map(function (d) {
        var v = d[0] + 'x' + d[1];
        return '<option value="' + v + '"' + (d[0] === +s.rows && d[1] === +s.cols ? ' selected' : '') + '>' + d[0] + ' × ' + d[1] + ' = ' + d[0] * d[1] + ' ô</option>';
      }).join('') + '</select></label></div>' +
      '<div class="cm-actions"><a class="btn" href="#sim/' + esc(sc.id) + '" title="Xem kịch bản này chạy từng khung">' + (root.FSIcon ? root.FSIcon('monitor-play') : '') + 'Xem mô phỏng</a></div>' +
      '</section>';
  }

  /** Thắc mắc đã hỏi – mỗi câu một dòng, số lấy từ kết quả đang tính. */
  function faqHtml(sc, r) {
    var vc = /^vc-/.test(sc.server);
    var Q = [
      ['Tải % so với cái gì?', 'Phần trăm thời gian dây client bận chở khung (kể cả preamble + IFG). 100 % = khung nối đuôi liên tục; &gt; 100 % chỉ là quá tải giả lập trong mô phỏng để thấy rớt khung.'],
      ['L là gì?', 'Độ dài khung MAC, từ DA tới hết FCS: ' + esc(sc.gfp.minEth) + '…' + esc(sc.gfp.maxEth) + ' byte. Không gồm preamble/SFD và IFG.'],
      ['Preamble + IFG (20 B) đi đâu?', 'Bị bỏ, không vào GFP. Nhưng chúng vẫn chiếm thời gian trên dây, nên khung vào trọn muộn hơn (bước 1, 7).'],
      ['Sao khung đầu toàn Idle?', 'Core header phải ghi PLI = độ dài khung, nên phải nhận trọn khung rồi mới phát được (bước 7). Trong lúc chờ chỉ có GFP Idle.'],
      ['Sao header không bắt đầu đúng lúc khung vào trọn?', 'Idle là khối ' + r.idle + ' byte; khối đang phát dở phải xong, nên header rơi vào ô bội ' + r.idle + ' kế tiếp (bước 7).'],
      ['' + n(r.wire, 0) + ' byte dây sao thành ' + n(r.slots, 2) + ' ô?', 'Dây ' + (r.ratio < 1 ? 'chậm' : 'nhanh') + ' hơn vùng tải (tỉ lệ ' + n(r.ratio, 4) + '), nên ' + n(r.wire, 0) + ' byte dây kéo dài bằng ' + n(r.slots, 2) + ' ô (bước 5).'],
      ['Số ' + n(r.Wt, 3) + ' (byte dây / khung đồ chơi) ở đâu ra?', 'Byte dây mỗi khung thật thu nhỏ theo tỉ lệ ô đồ chơi / ô thật (bước 6).'],
      ['Khung GFP có bị cắt ở ranh giới khung server không?', 'Không. Luồng byte GFP chạy liên tục; phần còn lại sang khung sau.'],
      [vc ? 'Sao VC-4-7v không có cột OH/RES?' : 'Cột OH/RES của OPU2 ở đâu?', vc ? 'POH có 7 cột, mỗi VC-4 một cột riêng (cột 1 của VC-4 đó), không có cột chung (hình ở bước 2). Mô phỏng vẽ 7 cột này ở cỡ đồ chơi 9 × 32 (đủ 9 hàng J1…N1); cỡ 4 hàng chỉ vẽ vùng tải C-4-7v.' : 'OH OPU ở cột 15–16 (PSI, RES), ngoài 3 808 cột tải 17–3824 nên không tính vào 15 232 byte.'],
      ['Khung thật ' + r.rows + ' hàng, đồ chơi ' + r.tRows + ' hàng?', 'Đồ chơi chỉ thu nhỏ (chọn được cỡ). Tỉ lệ byte dây / ô giữ nguyên, nên vị trí đếm theo ô từ đầu giống khung thật; chỉ cách chia khung khác.']
    ];
    return '<section class="card calc-card" id="gc-q" aria-labelledby="gc-q-t"><div class="section-title"><h2 id="gc-q-t">Thắc mắc thường gặp</h2></div>' +
      '<dl class="gc-faq">' + Q.map(function (q) { return '<dt>' + esc(q[0]) + '</dt><dd>' + q[1] + '</dd>'; }).join('') + '</dl></section>';
  }

  function step(i, title, say, F, extra) {
    F = (F || []).filter(Boolean);
    return '<li class="cm-step"><h3 class="calc-h3">' + i + '. ' + esc(title) + '</h3>' + (say ? '<p class="calc-note">' + say + '</p>' : '') +
      (F.length ? '<div class="cm-fbox">' + F.map(function (f) { return '<p class="cm-f"><code>' + esc(f) + '</code></p>'; }).join('') + '</div>' : '') + (extra || '') + '</li>';
  }

  /** G.707 Hình 11-3 + Phụ lục XIV: C-4-7v (không POH) rải cột lần lượt vào 7 VC-4, mỗi VC-4 một cột POH riêng. */
  function vcgFig() {
    var X = 7, HUE = [212, 150, 32, 335, 268, 95, 188], POH = ['J1', 'B3', 'C2', 'G1', 'F2', 'H4', 'F3', 'K3', 'N1'];
    var fill = function (k) { return 'hsl(' + HUE[k - 1] + ' 70% 55% / .35)'; }, stroke = function (k) { return 'hsl(' + HUE[k - 1] + ' 60% 42%)'; };
    var mem = function (c) { return (c - 1) % X + 1; };
    var t = function (x, y, s, a) { return '<text x="' + x + '" y="' + y + '"' + (a || '') + '>' + s + '</text>'; };
    var s = '', w = 22, x0 = 58, y0 = 26, h0 = 44, cols = [], x, i;
    for (i = 1; i <= 14; i++) cols.push(i);
    cols.push(0);
    for (i = 1814; i <= 1820; i++) cols.push(i);
    s += t(0, y0 + 19, 'C-4-7v', ' font-weight="600"') + t(0, y0 + 33, '(không POH)', ' class="m"');
    x = x0;
    cols.forEach(function (c) {
      if (!c) { s += t(x + 14, y0 + h0 / 2 + 4, '…', ' text-anchor="middle"'); x += 28; return; }
      s += '<rect x="' + x + '" y="' + y0 + '" width="' + w + '" height="' + h0 + '" fill="' + fill(mem(c)) + '" stroke="' + stroke(mem(c)) + '"/>' +
        t(x + w / 2, y0 - 5, c, ' text-anchor="middle" class="m"' + (c > 999 ? ' style="font-size:8px"' : '')) + t(x + w / 2, y0 + h0 / 2 + 4, '#' + mem(c), ' text-anchor="middle" font-size="10"');
      x += w;
    });
    s += t(x + 8, y0 + 17, '9 × 1 820 cột') + t(x + 8, y0 + 31, '= 16 380 byte', ' class="m"');
    var bw = 88, gap = 5, y1 = 136, rh = 11, H = 9 * rh, bx = function (k) { return 2 + (k - 1) * (bw + gap); };
    s += '<line x1="' + (x0 + w / 2) + '" y1="' + (y0 + h0) + '" x2="' + (bx(1) + 28) + '" y2="' + (y1 - 2) + '" class="a"/>';
    for (var k = 1; k <= X; k++) {
      var b = bx(k), cx = b + 18;
      s += t(b + bw / 2, y1 - 19, 'VC-4 #' + k, ' text-anchor="middle" font-weight="600"') + t(b + bw / 2, y1 - 6, 'SQ = ' + (k - 1), ' text-anchor="middle" class="m"');
      s += '<rect x="' + b + '" y="' + y1 + '" width="18" height="' + H + '" class="poh"/>';
      POH.forEach(function (p, r) { s += t(b + 9, y1 + r * rh + 8.5, p, ' text-anchor="middle" font-size="7.5"'); });
      [k, k + X, 0, 1813 + k].forEach(function (c) {
        if (!c) { s += t(cx + 5, y1 + H / 2 + 3, '…', ' text-anchor="middle"'); cx += 10; return; }
        s += '<rect x="' + cx + '" y="' + y1 + '" width="20" height="' + H + '" fill="' + fill(k) + '" stroke="' + stroke(k) + '"/>' +
          t(cx + 10, y1 + H / 2 + 3, c, ' text-anchor="middle" font-size="8"');
        cx += 20;
      });
      [[9, '1'], [28, '2'], [48, '3'], [78, '261']].forEach(function (q) { s += t(b + q[0], y1 + H + 12, q[1], ' text-anchor="middle" class="m"'); });
    }
    s += t(0, y1 + H + 28, 'Số trong ô màu = cột C-4-7v đặt ở cột đó của VC-4. Hàng số nhỏ dưới = cột của VC-4 (1 = POH, 2…261 = C-4).', ' class="m"');
    return '<figure class="gc-fig"><div class="gc-fig-scroll"><svg viewBox="0 0 650 ' + (y1 + H + 34) + '" role="img" aria-label="C-4-7v rải cột vào 7 VC-4, mỗi VC-4 có một cột POH riêng">' + s + '</svg></div>' +
      '<figcaption><ul class="gc-fig-list">' +
      '<li><b>POH: 7 cột, không chung.</b> Mỗi VC-4 có 1 cột POH riêng (cột 1 của nó, 9 byte J1…N1) → 7 × 9 = 63 byte POH mỗi 125 µs. C2 = 0x1B (GFP), H4 mang MFI + SQ.</li>' +
      '<li><b>Không có cột POH nào “ở trước” khối 1 820 cột.</b> 7 VC-4 đi trong 7 AU-4 riêng (có thể khác đường, trễ khác nhau); đầu thu bù trễ theo MFI, xếp theo SQ rồi mới ghép lại thành C-4-7v.</li>' +
      '<li><b>Rải byte:</b> byte 1 → VC-4 #1, byte 2 → #2 … byte 7 → #7, byte 8 quay lại #1 cột kế tiếp. Cột c của C-4-7v ở VC-4 #((c − 1) mod 7) + 1, cột ⌈c / 7⌉ + 1.</li>' +
      '<li><b>Khác VC-4-Xc (ghép liền kề):</b> chỉ 1 bộ POH chung ở cột 1, cột 2…X là chèn cố định (G.707 Hình 11-1).</li>' +
      '</ul>' + vcgFillHtml(fill, stroke) + '<span class="calc-note">Nguồn: ITU-T G.707 (01/2007) §11.2, Hình 11-3; Phụ lục XIV (Hình XIV.1); G.7041 (khung GFP, scramble).</span></figcaption></figure>';
  }

  /** Chiều phát: khung Ethernet → khung GFP → luồng byte → rải vòng qua 7 VC-4 (Phụ lục XIV: VC trước, rồi cột, rồi hàng). */
  function vcgFillHtml(fill, stroke) {
    var F = ['PLI', 'PLI', 'cHEC', 'cHEC', 'Type', 'Type', 'tHEC', 'tHEC'], i, k;
    for (i = 0; i < 6; i++) F.push('DA');
    for (i = 0; i < 6; i++) F.push('SA');
    F.push('EtherType');
    var th = '<th scope="col">cột VC-4</th>';
    for (k = 1; k <= 7; k++) th += '<th scope="col" style="background:' + fill(k) + ';border-bottom:2px solid ' + stroke(k) + '">VC-4 #' + k + '</th>';
    var rows = '';
    for (var rd = 0; rd < 3; rd++) {
      rows += '<tr><th scope="row">' + (rd + 2) + '</th>';
      for (k = 1; k <= 7; k++) { var n = rd * 7 + k; rows += '<td><b>' + n + '</b> ' + F[n - 1] + '</td>'; }
      rows += '</tr>';
    }
    rows += '<tr><th scope="row">…</th><td colspan="7">mỗi vòng 7 byte sang cột kế tiếp của cả 7 VC-4</td></tr>' +
      '<tr><th scope="row">261</th>' + [1814, 1815, 1816, 1817, 1818, 1819, 1820].map(function (n) { return '<td><b>' + n + '</b></td>'; }).join('') + '</tr>';
    return '<h3 class="calc-h3 gc-fill-h">Khung Ethernet vào được chia và điền thế nào (chiều phát)</h3>' +
      '<ol class="gc-fig-list gc-fill-steps">' +
      '<li>Bỏ preamble/SFD (8 B) và IFG (12 B). Giữ khung MAC L byte, từ DA tới FCS.</li>' +
      '<li>Thêm 8 B GFP ở đầu: core header (PLI 2 B = độ dài, cHEC 2 B) và payload header (Type 2 B, tHEC 2 B). Core header XOR 0xB6AB31E0; vùng tải scramble x⁴³+1.</li>' +
      '<li>Nối thành một luồng byte liên tục (khung GFP, hết khung thì Idle 4 B). Luồng không căn theo khung SDH: khung GFP bắt đầu ở đâu cũng được.</li>' +
      '<li>Rải từng byte, lần lượt qua 7 VC-4: byte 1 → #1, byte 2 → #2 … byte 7 → #7, byte 8 quay lại #1 ở cột kế tiếp. Đủ 7 × 260 = 1 820 byte là xong hàng 1, rồi sang hàng 2 … hàng 9 (thứ tự: VC, rồi cột, rồi hàng).</li>' +
      '<li>Mỗi VC-4 thêm cột POH của riêng nó (C2 = 0x1B, H4 = MFI + SQ), vào AU-4 riêng (con trỏ H1H2), 7 AU-4 nằm trong STM-16 (STM-4 chỉ có 4 AU-4).</li>' +
      '</ol>' +
      '<p class="calc-note">Ví dụ hàng 1, giả sử khung GFP bắt đầu đúng byte 1 của hàng (số đậm = thứ tự byte GFP):</p>' +
      '<div class="gc-fig-scroll"><table class="gc-fill"><thead><tr>' + th + '</tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<p class="calc-note"><b>Chiều thu (ngược lại):</b> tách từng VC-4 theo con trỏ AU-4, bù trễ theo MFI, xếp theo SQ, đọc byte đúng thứ tự trên để ghép lại luồng GFP; tìm đầu khung bằng cHEC, bỏ scramble, rồi thêm lại preamble/SFD và IFG khi phát ra cổng Ethernet.</p>';
  }

  function stepsHtml(sc, r) {
    var vc = /^vc-/.test(sc.server), srv = vc ? 'VC-4-7v' : 'OPU2', ld = r.load / 100, h = [];
    var oduBits = 4 * 3824 * 8, fOdu = oduBits * 1000 / r.T;
    h.push(step(1, 'Khung Ethernet trên dây và trong GFP',
      'Preamble/SFD và IFG chỉ có trên dây: bỏ khi vào GFP. GFP thêm core header (PLI + cHEC) và payload header (Type + tHEC).',
      ['trên dây = L + preamble/SFD + IFG = ' + r.L + ' + ' + r.pre + ' + ' + r.ifg + ' = ' + r.wire + ' byte',
        'khung GFP = L + core ' + r.core + ' + payload header ' + r.ph + ' = ' + r.L + ' + ' + (r.core + r.ph) + ' = ' + r.gfpLen + ' byte']));
    h.push(step(2, 'Vùng tải B và chu kỳ T của ' + srv,
      vc ? '7 VC-4 riêng, mỗi VC-4 là 9 hàng × 261 cột: cột 1 là POH của chính nó, 260 cột sau là C-4. Bỏ 7 cột POH, ghép 7 C-4 lại thành C-4-7v (hình dưới). Khung SDH luôn 125 µs.' : 'Vùng tải OPU2 là cột 17–3824 (cột 15–16 là OH OPU). T là thời gian một khung ODU2 (4 × 3 824 cột × 8 bit).',
      [vc ? 'mỗi VC-4 = 1 cột POH + 260 cột C-4 = 261 cột → 7 VC-4 = 7 cột POH + 7 × 260 cột C-4' : '',
        vc ? 'B = 9 hàng × 1 820 cột = 7 × 9 × 260 = ' + n(r.B, 0) + ' byte' : 'B = 4 hàng × 3 808 cột = ' + n(r.B, 0) + ' byte',
        vc ? 'T = ' + n(r.T, 0) + ' µs' : 'T = 4 × 3 824 × 8 bit / f_ODU2 = ' + n(oduBits, 0) + ' / ' + n(fOdu, 3) + ' kbit/s = ' + n(r.T, 4) + ' µs',
        'tốc độ vùng tải = B × 8 / T = ' + n(r.fP, 3) + ' kbit/s'], vc ? vcgFig() : ''));
    h.push(step(3, 'W: byte dây client đến trong một khung ' + srv,
      'So W với B: ' + (r.ratio < 1 ? 'W &lt; B, dây chậm hơn vùng tải nên luôn còn chỗ cho Idle.' : 'W &gt; B một chút, nhưng bỏ 20 B preamble/IFG mà chỉ thêm 8 B header nên GFP vẫn vừa.'),
      ['W = f_client × T / 8 = ' + n(r.fC, 0) + ' kbit/s × ' + n(r.T, 4) + ' µs / 8 = ' + n(r.W, 3) + ' byte',
        'W / B = f_client / tốc độ vùng tải = ' + n(r.fC, 0) + ' / ' + n(r.fP, 3) + ' = ' + n(r.ratio, 5)]));
    h.push(step(4, 'Tải ' + n(r.load, 0) + ' %: phần vùng tải được lấp',
      'Bản chất: byte dây đến (W) nhân độ dài một khung trong GFP (L + 8), chia cho byte vùng tải (B) nhân độ dài một khung trên dây (L + 20), rồi nhân tải. ' +
        'Trung bình mỗi khung ' + srv + ' nhận ' + n(r.ethPer, 2) + ' khung Ethernet; phần còn lại là Idle. ' +
        (r.loadMax > 1 ? 'Cổng chạy 100 % vẫn vừa (cần tải ' + n(r.loadMax * 100, 1) + ' % mới đầy).' : 'Tải trên ' + n(r.loadMax * 100, 1) + ' % là tràn vùng tải.'),
      ['lấp = tải × W × (L + 8) / (B × (L + 20)) = ' + n(ld, 2) + ' × ' + n(r.W, 3) + ' × ' + r.gfpLen + ' / (' + n(r.B, 0) + ' × ' + r.wire + ') = ' + n(r.fill * 100, 2) + ' %',
        'khung Ethernet / khung = tải × W / (L + 20) = ' + n(ld, 2) + ' × ' + n(r.W, 3) + ' / ' + r.wire + ' = ' + n(r.ethPer, 3),
        'byte GFP / khung = ' + n(r.ethPer, 3) + ' × (L + 8) = ' + n(r.ethPer, 3) + ' × ' + r.gfpLen + ' = ' + n(r.gfpPer, 1) + ' byte',
        'kiểm lại: byte GFP / B = ' + n(r.gfpPer, 1) + ' / ' + n(r.B, 0) + ' = ' + n(r.fill * 100, 2) + ' %',
        'Idle = B − byte GFP = ' + n(r.idlePer, 1) + ' byte ≈ ' + n(r.idlePer / r.idle, 1) + ' khối Idle ' + r.idle + ' byte',
        'tải làm đầy 100 % = B × (L + 20) / (W × (L + 8)) = ' + n(r.loadMax * 100, 1) + ' %']));
    h.push(step(5, 'Một khung Ethernet chiếm bao nhiêu ô',
      '1 ô = 1 byte vùng tải. Trong lúc ' + r.wire + ' byte của khung đi qua dây, vùng tải đã trôi ' + n(r.slots, 2) + ' ô. GFP chỉ dùng ' + r.gfpLen + ' ô; ở tải 100 % phần dư thành Idle.',
      ['ô / khung Ethernet = (L + 20) × B / W = ' + r.wire + ' / ' + n(r.ratio, 5) + ' = ' + n(r.slots, 2) + ' ô',
        'dư = ' + n(r.slots, 2) + ' − ' + r.gfpLen + ' = ' + n(r.spare, 2) + ' ô']));
    h.push(step(6, 'Khung đồ chơi ' + r.tRows + ' × ' + r.tCols,
      'Mô phỏng thu nhỏ vùng tải còn N ô nhưng giữ tỉ lệ W / B, nên số ô ở bước 5 và 7 không đổi.',
      ['N = ' + r.tRows + ' × ' + r.tCols + ' = ' + r.N + ' ô',
        'byte dây / khung đồ chơi = W × N / B = ' + n(r.W, 3) + ' × ' + r.N + ' / ' + n(r.B, 0) + ' = ' + n(r.Wt, 3)]));
    h.push(step(7, 'Khung Ethernet #1 (ngay sau Đặt lại) được phát ở đâu',
      'Khung #1 bắt đầu đến ở ô 0. Cần biết độ dài để ghi PLI nên phải chờ nó vào trọn; trong lúc chờ phát Idle ' + r.idle + ' byte liên tục từ ô 1.' +
        (r.speed > 1 ? ' Tải &gt; 100 %: mô phỏng cho khung đến nhanh gấp ' + n(r.speed, 2) + ' lần tốc độ dây.' : ''),
      ['vào trọn ở t₁ = (L + 20) × B / W' + (r.speed > 1 ? ' / ' + n(r.speed, 2) : '') + ' = ' + n(r.t1, 2) + ' ô (đếm liên tục từ đầu)',
        'header bắt đầu ở ô ' + r.idle + ' × ⌈t₁ / ' + r.idle + '⌉ + 1 = ' + r.idle + ' × ' + (r.g / r.idle) + ' + 1 = ' + (r.g + 1),
        'đồ chơi: khung ' + r.tk + ', ô ' + r.tc + ' (Idle ' + (r.tc - 1) + ' ô trước đó); GFP #1 chiếm ' + r.inT + ' ô' + (r.spill ? ', còn ' + r.spill + ' byte sang khung ' + (r.tk + 1) : ''),
        'khung thật: khung ' + r.rk + ', byte ' + n(r.rc, 0) + ' (hàng ' + r.rRow + ', cột ' + n(r.rCol, 0) + ' của vùng tải)']));
    return '<section class="card calc-card" id="gc-s" aria-labelledby="gc-s-t"><div class="section-title"><h2 id="gc-s-t">Tính từng bước</h2></div>' +
      '<ol class="plain cm-steps">' + h.join('') + '</ol>' +
      '<p class="muted calc-small">Từ khung Ethernet #2 trở đi, lúc đến phụ thuộc bộ sinh tải ngẫu nhiên (cụm 1–6 khung rồi nghỉ), nên xem trong mô phỏng.</p></section>';
  }

  function render() {
    var sc = byId(gs.st.id), r = compute(sc, gs.st);
    var out = document.querySelector('#view-calc [data-gcout]'), q = document.querySelector('#view-calc [data-gcq]');
    if (out) out.innerHTML = stepsHtml(sc, r);
    if (q) q.innerHTML = faqHtml(sc, r);
    save();
  }
  function build() {
    var sc = byId(gs.st.id);
    gs.st.L = clampL(sc, gs.st.L);
    document.getElementById('view-calc').innerHTML =
      '<section class="stack-head"><div class="head-top"><span class="eyebrow">Công cụ · tính từ dữ liệu</span>' +
      '<h1 class="stack-title">Tính GFP-F: Ethernet vào vùng tải</h1>' +
      '<p class="stack-summary">Chọn kịch bản, độ dài khung và tải: công cụ tính byte dây, phần lấp, Idle, số ô một khung chiếm và vị trí khung Ethernet đầu tiên, đúng như mô phỏng.</p></div>' +
      (root.CmCalcView ? root.CmCalcView.tabsHtml('gfp') : '') + '</section>' +
      '<div class="page-grid cm-duo"><div class="cm-in">' + formHtml(sc) + '<div data-gcq></div></div><div class="cm-out" data-gcout></div></div>';
    render();
    document.getElementById('detail').innerHTML = '';
    if (root.FSToc) root.FSToc.set([{ id: 'gc-f', label: 'Chọn kịch bản' }, { id: 'gc-q', label: 'Thắc mắc thường gặp' }, { id: 'gc-s', label: 'Tính từng bước' }]);
  }

  function onInput(e) {
    if (!gs.active) return;
    var el = e.target, k = el.getAttribute && el.getAttribute('data-gcin');
    if (!k) return;
    if (k === 'id') { if (e.type !== 'change' || !byId(el.value)) return; gs.st.id = el.value; save(); build(); return; }
    if (k === 'dim') { var d = el.value.split('x'); gs.st.rows = +d[0]; gs.st.cols = +d[1]; render(); return; }
    var v = +el.value, sc = byId(gs.st.id);
    var bad = el.value === '' || !isFinite(v) || (k === 'L' ? v < +sc.gfp.minEth || v > +sc.gfp.maxEth : v <= 0 || v > 150);
    if (bad) { el.setAttribute('aria-invalid', 'true'); return; }
    el.removeAttribute('aria-invalid');
    gs.st[k] = k === 'L' ? Math.round(v) : v;
    render();
  }

  var inited = false;
  function show(sub) {
    var v = document.getElementById('view-calc');
    if (!scens().length) {
      v.innerHTML = '<section class="stack-head"><h1 class="stack-title">Tính GFP-F</h1></section><div class="alert alert--warn">Chưa có kịch bản GFP-F trong <code>data/transport-mapping.js</code>.</div>';
      return;
    }
    if (!inited) { v.addEventListener('input', onInput); v.addEventListener('change', onInput); inited = true; }
    gs.active = true;
    gs.st = loadSt(sub);
    build();
    if (root.FSHelp) root.FSHelp.set('calc-gfp', 'Cách tính GFP-F',
      '<dl class="kv"><dt>Trên dây</dt><dd>L + 20 (preamble/SFD 8 + IFG 12)</dd><dt>Trong GFP</dt><dd>L + 8 (core 4 + payload header 4)</dd>' +
      '<dt>W</dt><dd>byte dây mỗi khung server = f_client × T / 8</dd><dt>Lấp</dt><dd>tải × W × (L + 8) / (L + 20) / B</dd>' +
      '<dt>Khung #1</dt><dd>vào trọn ở (L + 20) × B / W ô; header ở bội 4 kế tiếp</dd></dl>');
  }
  function hide() { gs.active = false; }

  root.GfpCalcView = { show: show, hide: hide };
})(typeof window !== 'undefined' ? window : globalThis);
