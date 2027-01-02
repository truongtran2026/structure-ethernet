/*
 * map-sim.js — "Mô phỏng ánh xạ" (view #sim/<id>, #sim/compare): xem khung server được lấp bằng đơn vị client theo các cách
 * ánh xạ AMP / BMP / GMP / GFP-F / IMP / chèn bit PDH.
 *  1) Phần thuần (MapSim, xuất cả module.exports để test bằng Node): prep (chuẩn hoá kịch bản TMAPS thành lưới ô),
 *     prepToy (khung "đồ chơi" thu nhỏ, giữ nguyên luật), create + step (mô phỏng từng khung), describe (một dòng nhật ký).
 *  2) Phần giao diện (MapSimView): hai chế độ
 *     - Minh hoạ: băng chuyền client → bộ đệm FIFO có thanh mức → khung nhỏ lấp từng ô theo thứ tự truyền (canvas, rAF);
 *     - Thực tế: lưới vùng tải thật thu nhỏ có tỉ lệ + kính lúp + bộ đếm (như GD10);
 *     và trang so sánh AMP · BMP · GMP chạy song song.
 * Dữ liệu: window.TMAPS (data/transport-mapping.js), liên kết TMUX/TFRAMES/TLABS nếu có.
 */
(function (root) {
  'use strict';

  // ---------- loại ô ----------
  var T = { EMPTY: 0, DATA: 1, DATA2: 2, FS: 3, JDATA: 4, JSTUFF: 5, GSTUFF: 6, GFPH: 7, GIDLE: 8, BDATA: 9, BIDLE: 10, BINS: 11, OH: 12, JC: 13, OTHER: 14 };
  var TYPE_INFO = [
    { key: 'empty', name: 'Chưa dùng' },
    { key: 'data', name: 'Dữ liệu client' },
    { key: 'data2', name: 'Dữ liệu client (khung Ethernet kế tiếp)' },
    { key: 'fs', name: 'Chèn cố định (fixed stuff)' },
    { key: 'jdata', name: 'Cơ hội chèn mang DỮ LIỆU' },
    { key: 'jstuff', name: 'Cơ hội chèn mang CHÈN (bỏ)' },
    { key: 'gstuff', name: 'Chèn GMP (rải đều)' },
    { key: 'gfph', name: 'GFP header (core + payload) / FCS' },
    { key: 'gidle', name: 'GFP Idle' },
    { key: 'bdata', name: 'Khối 66B của gói' },
    { key: 'bidle', name: 'Khối Idle của client' },
    { key: 'bins', name: 'Khối Idle CHÈN thêm' },
    { key: 'oh', name: 'Overhead khung (FAS, PSI, RES…)' },
    { key: 'jc', name: 'Bit/byte điều khiển chèn (JC/Cj/Cm)' },
    { key: 'other', name: 'Nhánh khác (gồm Cj, cơ hội chèn của chúng)' }
  ];

  // ---------- tiện ích ----------
  /** PRNG xác định (mulberry32) để mô phỏng lặp lại được. */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function isDataWord(s) { return /dữ liệu|du lieu|data/i.test(String(s || '')); }
  function methodOf(sc) { return String(sc && sc.method || '').toUpperCase(); }
  function isJust(m) { return m === 'AMP' || m === 'BMP' || m === 'PDH-BIT'; }
  /** Định dạng số kiểu Việt: dấu cách nghìn, dấu phẩy thập phân, bỏ số 0 thừa. */
  function fmtN(x, d) {
    d = d == null ? 2 : d;
    var neg = x < 0, s = Math.abs(+x || 0).toFixed(d);
    if (d > 0) s = s.replace(/0+$/, '').replace(/\.$/, '');
    var parts = s.split('.'), i = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (neg && +s ? '−' : '') + i + (parts[1] ? ',' + parts[1] : '');
  }
  function unitName(P) { return P.method === 'IMP' ? 'khối' : P.unit === 'bit' ? 'bit' : 'byte'; }

  /** Danh sách số (hàng/cột, đánh số chuẩn từ 1): số · [đầu, cuối] (dải gồm hai đầu) · [a, b, c…] · "a-b" · {from,to}. */
  function listOf(v, max) {
    var out = [], i;
    if (v == null || v === 'all' || v === '*') { for (i = 1; i <= max; i++) out.push(i); return out; }
    if (typeof v === 'number') return [v];
    if (typeof v === 'string') {
      v.split(/[,;]\s*/).forEach(function (p) {
        var m = /^\s*(\d+)\s*(?:[-–…]|\.\.)\s*(\d+)\s*$/.exec(p);
        if (m) { for (var k = +m[1]; k <= +m[2]; k++) out.push(k); } else if (/^\s*\d+\s*$/.test(p)) out.push(+p);
      });
      return out;
    }
    if (Array.isArray(v)) {
      // hai số [đầu, cuối] là dải (schema GD10); nhiều hơn hai số là danh sách
      if (v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' && v[1] >= v[0]) { for (i = v[0]; i <= v[1]; i++) out.push(i); return out; }
      v.forEach(function (x) { out = out.concat(listOf(x, max)); });
      return out;
    }
    if (typeof v === 'object' && v.from != null) { for (i = +v.from; i <= +(v.to != null ? v.to : v.from); i++) out.push(i); }
    return out;
  }
  /** Hàng/cột của một mục (row | rows, col | cols). */
  function rowsOf(o, max) { return o.rows != null ? listOf(o.rows, max) : o.row != null ? [+o.row] : listOf(null, max); }
  function colsOf(o, max) { return o.cols != null ? listOf(o.cols, max) : o.col != null ? [+o.col] : []; }

  // ---------- chuẩn hoá kịch bản ----------
  /**
   * Chuẩn hoá một phần tử TMAPS thành lưới vùng tải:
   *  { sc, method, unit ('byte'|'bit'|'block'), cellBits, rows (hàng một khung), mf (số khung của đa khung), dRows (= rows × mf: hàng hiển thị),
   *    cols, col0 (cột chuẩn của cột lưới đầu), colStep, at(row, col, f) → chỉ số ô | −1, base (Uint8Array loại ô cố định),
   *    order (thứ tự lấp các ô tải: theo hàng; IMP khối 66B: theo cột = thứ tự lịch), cap, rNom (đơn vị client đến mỗi khung/đa khung ở ppm 0),
   *    ohOut: [ô OH ngoài lưới], errors, fifoC (mức bộ đệm gốc), band (độ rộng trễ quanh ngưỡng; thực tế 0) }.
   */
  function prep(sc) {
    var m = methodOf(sc), fr = sc.frame || {}, sim = sc.sim || {}, errs = [];
    var rows = Math.max(1, +fr.rows || 1), cols = Math.max(1, +fr.cols || 1);
    var cellBits = +fr.cellBits || (m === 'PDH-BIT' ? 1 : 8);
    var unit = cellBits === 1 ? 'bit' : cellBits === 66 ? 'block' : 'byte';
    var J = sc.just || {};
    // BMP không có sc.just (vd 400GBASE-R → OPUflex, §17.13: không sinh tín hiệu điều khiển chèn): mọi ô tải là dữ liệu, không JC/NJO/PJO
    var noJust = m === 'BMP' && !sc.just;
    var col0 = +(fr.firstCol || fr.col0 || 0);
    if (!col0) col0 = J.pjo && J.njo && J.pjo.col === J.njo.col + 1 && J.pjo.col > 1 ? J.pjo.col : 1;
    var colStep = Math.max(1, +fr.colStep || 1), mf = Math.max(1, +fr.multiframe || 1);
    var dRows = rows * mf, cellsN = dRows * cols;
    var P = { sc: sc, method: m, unit: unit, cellBits: cellBits, rows: rows, mf: mf, dRows: dRows, cols: cols, col0: col0, colStep: colStep,
      interleave: +fr.interleave || 0, noJust: noJust, block66: sc.block66 || null, errors: errs, ohOut: [], fifoC: 4, band: 0, ppmScale: 1 };
    /** ô (hàng chuẩn r, cột chuẩn c, khung f của đa khung, mặc định 1) → chỉ số trong lưới, −1 nếu ngoài vùng tải. */
    function at(r, c, f) {
      var d = c - col0;
      if (r < 1 || r > rows || d < 0 || d % colStep) return -1;
      var gc = d / colStep;
      return gc < cols ? (((f || 1) - 1) * rows + r - 1) * cols + gc : -1;
    }
    P.at = at;
    var maxCol = col0 + (cols - 1) * colStep;
    var base = new Uint8Array(cellsN);
    function mark(o, type, outLabel) {
      var rs = rowsOf(o, rows), cs = colsOf(o, maxCol), hit = 0, miss = [];
      for (var f = 1; f <= mf; f++) rs.forEach(function (r) { cs.forEach(function (c) { var i = at(r, c, f); if (i >= 0) { base[i] = type; hit++; } else if (f === 1) miss.push([r, c]); }); });
      if (outLabel && !o.noBox && (miss.length || !cs.length)) P.ohOut.push({ abbr: o.abbr || outLabel, note: o.note || '', where: placeText(o) });
      return hit;
    }
    (sc.fixedStuff || []).forEach(function (fs) { mark(fs, T.FS); });
    (sc.oh || []).forEach(function (o) { mark(o, T.OH, 'OH'); });
    var sim1 = !!sim.perTributary;
    if (isJust(m)) {
      var opp = [];
      ['njo', 'pjo'].forEach(function (k) {
        var p = J[k]; if (!p) return;
        opp.push({ key: k, row: +p.row, col: +p.col, cell: at(+p.row, +p.col), note: p.note || '', abbr: p.abbr || k.toUpperCase(), label: p.label || '' });
      });
      var table = (J.table || []).map(function (e) {
        var o = { jc: String(e.jc != null ? e.jc : ''), njo: e.njo, pjo: e.pjo, meaning: e.meaning || '' };
        o.never = /không bao giờ phát|không (được )?(tạo|sinh)|not generated|never sent/i.test(o.meaning);
        o.data = { njo: isDataWord(e.njo), pjo: isDataWord(e.pjo) };
        o.count = opp.reduce(function (a, q) { return a + (o.data[q.key] ? 1 : 0); }, 0);
        return o;
      });
      var usable = table.filter(function (e) { return !e.never; });
      if (J.fixedJc != null) usable = table.filter(function (e) { return e.jc === String(J.fixedJc); });
      var normal = (J.fixedJc != null ? usable[0] : null) || usable.filter(function (e) { return /^0+$/.test(e.jc); })[0] ||
        usable.filter(function (e) { return /bình thường|danh định|normal/i.test(e.meaning); })[0] || usable[0] || null;
      if (!table.length && !noJust) errs.push('Thiếu just.table — mô phỏng không bù.');
      P.just = { opp: opp, table: table, usable: usable, normal: normal, jc: J.jc || null, fixedJc: J.fixedJc != null ? String(J.fixedJc) : null };
      opp.forEach(function (q) { if (q.cell >= 0) base[q.cell] = T.JDATA; });
      if (J.jc) {
        // JC/Cj nằm trong lưới (PDH) → tô; ngoài lưới (OTN: cột OH 16) → hộp OH bên trái
        var jcIn = 0;
        if (Array.isArray(J.jc.sets)) {
          // nhiều nhóm bit điều khiển (G.707 C1/C2): ô → [nhóm, thứ tự bit trong nhóm] để lấy ký tự tương ứng của res.jc ("111 000")
          P.just.sets = J.jc.sets; P.just.jcCell = {};
          J.jc.sets.forEach(function (s, si) { (s.cells || []).forEach(function (rc, k) { var i = at(+rc[0], +rc[1]); if (i >= 0) { base[i] = T.JC; jcIn++; P.just.jcCell[i] = [si, k]; } }); });
        } else listOf(J.jc.rows, rows).forEach(function (r) { var i = at(r, +J.jc.col); if (i >= 0) { base[i] = T.JC; jcIn++; } });
        P.just.jcInGrid = jcIn > 0;
      }
    }
    // nhiều nhánh xen bit (PDH): chỉ mô phỏng nhánh 1; ô của nhánh j = ((cột − 1) mod N) + 1
    if (sim1) {
      var nTrib = 0;
      (sc.budget || []).forEach(function (b) { if (b.kind === 'pjo') nTrib += +b.cells || 0; });
      nTrib = nTrib || 4;
      P.tributaries = nTrib;
      for (var r = 1; r <= rows; r++) for (var gc = 0; gc < cols; gc++) {
        var c = col0 + gc * colStep, i = at(r, c);
        if (base[i] !== T.EMPTY) continue;
        base[i] = ((c - 1) % nTrib) + 1 === 1 ? T.EMPTY : T.OTHER;
      }
    }
    P.base = base;
    // thứ tự lấp: theo hàng; IMP lưới khối 66B (hàng = khe lịch, cột = vòng lịch) → theo cột
    var order = [], colMajor = m === 'IMP' && cellBits === 66 && rows > 1;
    if (colMajor) { for (var cc = 0; cc < cols; cc++) for (var rr = 0; rr < dRows; rr++) { var ix = rr * cols + cc; if (base[ix] === T.EMPTY) order.push(ix); } }
    else for (var k = 0; k < cellsN; k++) if (base[k] === T.EMPTY || base[k] === T.JDATA) order.push(k);
    P.order = order; P.colMajor = colMajor;
    P.cap = order.length;
    // chu kỳ và tốc độ client theo đơn vị ô / khung (ưu tiên sim.perFrame.nom của dữ liệu)
    var spk = +sc.serverPayloadKbps || 0, ck = +sc.clientKbps || 0;
    P.periodUs = +fr.periodUs || (spk ? cellsN * cellBits / spk * 1000 : 0);
    var pf = sim.perFrame || {};
    P.rNom = pf.nom != null && !sim.packet ? +pf.nom : P.periodUs ? ck * P.periodUs / 1000 / cellBits : 0;
    P.locked = !!(sim.locked || (sc.ppm && sc.ppm.locked) || m === 'BMP');
    if (isJust(m)) {
      var inCnt = P.just.opp.filter(function (q) { return q.cell >= 0; }).length;
      P.fixedData = P.cap - inCnt;                                // ô tải luôn mang dữ liệu (nhánh đang xét)
      P.n0 = P.fixedData + (P.just.normal ? P.just.normal.count : 0);
      if (sim.carry && sim.carry.fixed != null && sim.carry.fixed !== P.fixedData && sim.carry.fixed !== P.n0)
        errs.push('Số ô dữ liệu cố định tính từ lưới (' + P.fixedData + ') khác sim.carry.fixed (' + sim.carry.fixed + ').');
      if (P.locked || !P.rNom) P.rNom = P.n0;
      P.carryMin = P.fixedData + Math.min.apply(null, P.just.usable.map(function (e) { return e.count; }).concat([P.n0 - P.fixedData]));
      P.carryMax = P.fixedData + Math.max.apply(null, P.just.usable.map(function (e) { return e.count; }).concat([P.n0 - P.fixedData]));
      P.fifoCap = 10;
    }
    if (m === 'GMP') {
      var g = sc.gmp || {};
      P.wb = Math.max(1, +g.M || (+g.m ? +g.m / 8 : 1));          // byte mỗi từ GMP
      P.Pw = +g.P || +g.Pserver || Math.floor(P.cap / P.wb);
      if (P.Pw * P.wb > P.cap) { errs.push('P × M lớn hơn số ô tải của lưới — cắt bớt.'); P.Pw = Math.floor(P.cap / P.wb); }
      if (P.Pw * P.wb < P.cap) errs.push('Lưới còn ' + (P.cap - P.Pw * P.wb) + ' ô ngoài vùng GMP.');
      P.cmNom = g.cmNom != null ? +g.cmNom : P.rNom / (unit === 'byte' ? P.wb : 1);
      if (pf.nom == null) P.rNom = P.cmNom;
      P.cnBits = +g.cnBits || 14;
      P.fifoCap = 8 * P.wb;
    }
    if (m === 'GFP-F') {
      var gf = sc.gfp || {};
      P.gfp = { core: +gf.coreHdr || 4, type: +gf.payloadHdr || 4, ext: +gf.extHdr || 0, fcs: +gf.fcs || 0, idle: +gf.idleBytes || 4,
        minEth: +gf.minEth || 64, maxEth: +gf.maxEth || 1518, pre: gf.preambleSfd != null ? +gf.preambleSfd : 8, ifg: gf.ifg != null ? +gf.ifg : 12 };
      P.wirePerFrame = P.periodUs ? ck * P.periodUs / 1000 / 8 : P.cap; // byte Ethernet trên dây (tốc độ đường) mỗi khung server
      P.bufBytes = 256 * 1024;
      P.fifoCap = P.bufBytes;
    }
    if (m === 'IMP') {
      var blk = (sc.imp && +sc.imp.block) || 66;
      P.block = blk;
      if (cellBits === blk) { P.blocksExact = P.cap; P.blockCols = cols; }
      else { P.blocksExact = cellsN * cellBits / blk; P.blockCols = Math.ceil(Math.ceil(P.blocksExact) / dRows); P.rNom = P.rNom * cellBits / blk; }
      P.impTarget = 8;
      P.fifoCap = 24;
    }
    return P;
  }
  function placeText(o) {
    var r = o.rows != null ? [].concat(o.rows).join('–') : o.row, c = o.cols != null ? [].concat(o.cols).join('–') : o.col;
    return (r != null ? 'hàng ' + r : '') + (c != null ? (r != null ? ', ' : '') + 'cột ' + c : '');
  }

  // ---------- khung "đồ chơi" (chế độ Minh hoạ) ----------
  /** Kích thước khung đồ chơi theo phương pháp: [hàng, cột] vùng tải. */
  var TOY_DIM = { 'AMP': [4, 16], 'BMP': [4, 16], 'GMP': [4, 16], 'GFP-F': [4, 24], 'IMP': [5, 8], 'PDH-BIT': [4, 32] };
  /** Các cỡ khung đồ chơi cho người dùng chọn ([hàng, cột]); cỡ mặc định là TOY_DIM. */
  var TOY_DIMS = { 'AMP': [[4, 16], [4, 24], [4, 32]], 'BMP': [[4, 16], [4, 24], [4, 32]], 'GMP': [[4, 16], [4, 24], [4, 32]],
    'GFP-F': [[4, 16], [4, 24], [4, 48], [9, 32]] };
  /** Chuỗi "4x24" → { rows, cols } nếu nằm trong danh sách cho phép của phương pháp m, ngược lại null (dùng mặc định). */
  function toyDimOpt(m, key) {
    var mm = /^(\d+)x(\d+)$/.exec(String(key || '')), list = TOY_DIMS[m] || [];
    if (!mm) return null;
    return list.some(function (d) { return d[0] === +mm[1] && d[1] === +mm[2]; }) ? { rows: +mm[1], cols: +mm[2] } : null;
  }

  /**
   * frame.toyMode "runs" (C-12, C-3: lưới bit có R/O/C/S rải khắp hàng): nén các cột thật LIÊN TIẾP có cùng véc-tơ loại ô theo hàng
   * thành 1 cột đồ chơi. Cột có ô JC hoặc cơ hội chèn luôn đứng riêng (không bao giờ gộp 2 ô đặc biệt vào 1 ô).
   * Dải toàn dữ liệu được chia thêm cột (theo độ dài) cho tổng ≈ target; số dải > target thì giữ nguyên số dải.
   * Trả { cols, map: Int32Array (cột lưới thật 0-based → cột đồ chơi 0-based), list: [{ a, b, n }] (cột thật đầu/cuối 0-based, số cột đồ chơi) }.
   */
  function toyRuns(R, sc, target) {
    var ohId = {}, key = [], list = [], r, gc;
    (sc.oh || []).forEach(function (o, j) { rowsOf(o, R.rows).forEach(function (rr) { colsOf(o, 99999).forEach(function (c) { var i = R.at(rr, c); if (i >= 0) ohId[i] = j; }); }); });
    for (gc = 0; gc < R.cols; gc++) {
      var v = [], sp = false, allD = true;
      for (r = 0; r < R.rows; r++) {
        var i = r * R.cols + gc, t = R.base[i];
        if (t === T.JC || t === T.JDATA) sp = true;
        if (t !== T.EMPTY) allD = false;
        v.push(t === T.OH ? 'o' + ohId[i] : t);
      }
      key.push({ k: sp ? 's' + gc : v.join(','), d: allD });
    }
    for (gc = 0; gc < R.cols; gc++) {
      var last = list[list.length - 1];
      if (last && last.k === key[gc].k) last.b = gc; else list.push({ a: gc, b: gc, k: key[gc].k, d: key[gc].d, n: 1 });
    }
    var dRuns = list.filter(function (x) { return x.d; }), dLen = dRuns.reduce(function (s, x) { return s + x.b - x.a + 1; }, 0);
    var slots = Math.max(0, target - (list.length - dRuns.length));
    dRuns.forEach(function (x) { x.n = Math.max(1, Math.min(x.b - x.a + 1, Math.round((x.b - x.a + 1) * slots / Math.max(1, dLen)))); });
    var map = new Int32Array(R.cols), at0 = 0;
    list.forEach(function (x) {
      var len = x.b - x.a + 1;
      for (var c = x.a; c <= x.b; c++) map[c] = at0 + Math.floor((c - x.a) * x.n / len);
      at0 += x.n;
    });
    return { cols: at0, map: map, list: list };
  }

  /**
   * Khung nhỏ cùng luật: giữ OH/NJO/PJO/JC/FS ở vị trí tương đối, chỉ thu nhỏ số cột (và hàng nếu > 5).
   * Ánh xạ cột: cột OH (trước firstCol) giữ nguyên; nửa đầu vùng tải giữ đúng chỉ số (PJO cột 17, bit chèn PDH cột 5…);
   * phần sau co theo tỉ lệ (FS cột 1905–1920 của 3808 → 1 cột giữa khung nhỏ).
   * Tốc độ client: giữ nguyên LƯỢNG LỆCH MỖI KHUNG như khung thật — ppm nhân ppmScale = (đơn vị thật / đơn vị đồ chơi mỗi khung),
   * nên số lần bù mỗi khung (và tỉ lệ chèn PDH, số Idle xoá mỗi khung IMP) giống khung thật.
   */
  function prepToy(sc, opt) {
    var R = prep(sc), m = R.method, fr = sc.frame || {};
    var dim = opt && opt.rows && opt.cols ? [+opt.rows, +opt.cols] : TOY_DIM[m] || [4, 16];
    var rows = opt && opt.rows ? dim[0] : R.rows <= 5 ? R.rows : dim[0], cols = Math.min(R.cols, dim[1]);
    var col0 = R.col0, step = R.colStep, keep = Math.floor(cols / 2);
    var runs = fr.toyMode === 'runs' ? toyRuns(R, sc, dim[1]) : null;
    if (runs) { rows = R.rows; cols = runs.cols; }
    function mc(c) {
      c = +c;
      if (runs) return c < col0 ? c : col0 + runs.map[Math.round((c - col0) / step)];
      if (c < col0) return c;
      var d = Math.round((c - col0) / step);
      if (d < keep) return col0 + d;
      return col0 + keep + Math.min(cols - keep - 1, Math.floor((d - keep) * (cols - keep) / Math.max(1, R.cols - keep)));
    }
    function mr(r) { return Math.max(1, Math.min(rows, +r)); }
    function mapList(v, f) {
      if (v == null) return v;
      if (typeof v === 'number') return f(v);
      if (Array.isArray(v)) {
        if (v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number' && v[1] >= v[0]) return [f(v[0]), f(v[1])];
        var out = []; v.forEach(function (x) { var y = f(x); if (out.indexOf(y) < 0) out.push(y); }); return out.length === 2 ? [out[0], out[1], out[1]] : out;
      }
      var l = listOf(v, 9999), o2 = []; l.forEach(function (x) { var y = f(x); if (o2.indexOf(y) < 0) o2.push(y); }); return o2;
    }
    function mapPos(o) {
      if (!o) return o;
      var c = Object.assign({}, o);
      if (o.rows != null) c.rows = mapList(o.rows, mr); if (o.row != null) c.row = mr(o.row);
      if (o.cols != null) c.cols = mapList(o.cols, mc); if (o.col != null) c.col = mc(o.col);
      return c;
    }
    var d = Object.assign({}, sc, {
      frame: Object.assign({}, fr, { rows: rows, cols: cols, firstCol: col0, colStep: 1, multiframe: 1, interleave: 0 }, fr.ohColsToy === false && rows < R.rows ? { ohCols: [] } : {}),
      oh: fr.ohColsToy === false && rows < R.rows ? [] : (sc.oh || []).map(mapPos), fixedStuff: (sc.fixedStuff || []).map(mapPos), fixedStuffReal: sc.fixedStuffReal || sc.fixedStuff,
      sim: Object.assign({}, sc.sim || {}, { perFrame: null, carry: null })
    });
    if (sc.just) d.just = Object.assign({}, sc.just, { njo: mapPos(sc.just.njo), pjo: mapPos(sc.just.pjo), jc: mapPos(sc.just.jc) });
    if (sc.just && sc.just.jc && Array.isArray(sc.just.jc.sets)) d.just.jc.sets = sc.just.jc.sets.map(function (s) {
      return Object.assign({}, s, { cells: (s.cells || []).map(function (rc) { return [mr(rc[0]), mc(rc[1])]; }) });
    });
    if (m === 'GMP') d.gmp = Object.assign({}, sc.gmp || {}, { M: Math.min(R.wb, 4), m: Math.min(R.wb, 4) * 8, P: null, cmNom: null });
    var P = prep(d), F = 1;
    P.band = 1;
    if (isJust(m)) {
      F = R.n0 / P.n0;
      P.rNom = P.locked ? P.n0 : P.n0 + (R.rNom - R.n0);
    } else if (m === 'GMP') {
      P.cmNom = R.cmNom * P.Pw / R.Pw; P.rNom = P.cmNom;
      // phóng đại theo tỉ lệ kích thước, nhưng giới hạn để biên ppm chỉ ăn ≤ 60 % khoảng trống P − cm (Cm không bao giờ vượt P)
      var tol = (((sc.ppm && +sc.ppm.client) || 0) + ((sc.ppm && +sc.ppm.server) || 0)) * 1e-6 * P.cmNom;
      var Fmax = tol > 0 ? 0.6 * (P.Pw - P.cmNom) / tol : Infinity;
      F = Math.max(1, Math.min(R.Pw / P.Pw, Fmax));
      P.toyFcap = F < R.Pw / P.Pw - 1e-9;
      var a = ((sc.ppm && +sc.ppm.client) || 0) * F * 1e-6, b = ((sc.ppm && +sc.ppm.server) || 0) * F * 1e-6;
      d.gmp.cmNom = P.cmNom; d.gmp.cmMin = P.cmNom * (1 - a) / (1 + b); d.gmp.cmMax = P.cmNom * (1 + a) / (1 - b);
      d.gmp.CmMin = Math.floor(d.gmp.cmMin); d.gmp.CmMax = Math.min(P.Pw, Math.ceil(d.gmp.cmMax));
    } else if (m === 'GFP-F') {
      F = R.cap / P.cap;
      P.wirePerFrame = R.wirePerFrame * P.cap / R.cap;
      P.bufBytes = 3 * P.cap; P.fifoCap = P.bufBytes;
    } else if (m === 'IMP') {
      F = R.blocksExact / P.cap;
      P.blocksExact = P.cap; P.blockCols = cols;
      P.rNom = P.cap + (R.rNom - R.blocksExact);
      P.impTarget = 4; P.fifoCap = 12;
    }
    P.ppmScale = F;
    P.toy = { F: F, real: R, realRows: R.dRows, realCols: R.cols, realCap: R.cap, rows: rows, cols: cols, runs: runs };
    P.rowMod = R.rows;                                          // số hàng của khung thật: nhãn hàng OH lặp theo chu kỳ này khi khung đồ chơi cao hơn
    P.errors = P.errors.filter(function (e) { return !/ngoài vùng GMP/.test(e); });
    return P;
  }

  // ---------- mô phỏng ----------
  /** Trạng thái mô phỏng mới. */
  function create(P, seed) {
    var S = { P: P, k: 0, acc: 0.5, cumSent: 0, cumArr: 0, cumNom: 0, plus: 0, minus: 0, hist: [], rnd: rng(seed || 12345), over: 0, sentU: 0, arrU: 0, nextArr: null };
    if (P.method === 'GMP') {
      // Annex D: Cm báo trong JC của khung n được ÁP DỤNG cho khung n+1. Khung đầu dùng Cm "báo từ trước" = phần nguyên của lượng client đến một khung.
      var a0 = P.cmNom; S.pend = Math.max(0, Math.min(P.Pw, Math.floor(a0 + 1e-9))); S.acc = a0 - S.pend; S.prevCm = null;
    }
    S.fh = []; S.dh = [];                                       // lịch sử % lấp vùng tải và số khung rớt của từng khung server (tối đa 256)
    if (P.method === 'GFP-F') { S.q = []; S.cur = null; S.budget = 0; S.nextL = 0; S.qBytes = 0; S.drops = 0; S.carried = 0; S.ethBytes = 0; S.parity = 0; S.idleBytes = 0; S.totBytes = 0; S.fid = 0; S.pool = []; S.gw = 0; S.gt = null; S.gapDebt = 0; S.lastLoad = null; }
    if (P.method === 'IMP') {
      S.capAcc = 0; S.cliAcc = 0; S.q = []; S.target = P.impTarget || 8;
      for (var i = 0; i < S.target; i++) S.q.push({ t: T.BIDLE, pk: -1, del: false });
      S.ins = 0; S.del = 0; S.pkLeft = 0; S.gapLeft = 2; S.pkLen = 10; S.pkId = 0;
    }
    return S;
  }

  /**
   * Ranh giới khối 66B (dòng khối đặt liền nhau vào vùng tải, không căn byte) trong khung n (0-based).
   * Luồng tải dài cap × 8 bit mỗi khung; khối thứ k (toàn cục) bắt đầu ở bit 66k của luồng. Khung 0: khối k ở byte ⌊66k/8⌋ + 1, bit (66k mod 8) + 1.
   * Khung n bắt đầu khi khối đang dở đã chạy 'lead' = (n × cap × 8) mod 66 bit, nên khối đầu tiên bắt đầu ở bit (66 − lead) mod 66 của khung;
   * vì 15 232 × 8 mod 66 = 20, mẫu lặp lại sau 33 khung (cycleFrames).
   * Trả về { n, lead, first, k0, count, offs (Int32Array: bit bắt đầu mỗi khối trong khung), byteOf(i), bitOf(i) (bit 1 = MSB) }.
   */
  function blockStarts(P, n) {
    var B = P.block66, bits = (B && +B.bits) || 66, capBits = P.order.length * P.cellBits, lead = (n * capBits) % bits, first = (bits - lead) % bits;
    var count = first < capBits ? Math.floor((capBits - 1 - first) / bits) + 1 : 0, offs = new Int32Array(count);
    for (var i = 0; i < count; i++) offs[i] = first + i * bits;
    return { n: n, bits: bits, lead: lead, first: first, k0: Math.ceil(n * capBits / bits), count: count, offs: offs, capBits: capBits };
  }
  /** Khối bắt đầu trong byte (vị trí luồng) j của khung có blk → { k, bit } hoặc null; bit 1–8 (1 = MSB). */
  function blockAtByte(blk, j) {
    var q = Math.max(0, Math.ceil((j * 8 - blk.first) / blk.bits));
    if (q >= blk.count) return null;
    var off = blk.offs[q];
    return off >> 3 === j ? { k: blk.k0 + q, bit: (off & 7) + 1 } : null;
  }

  /** Tỉ lệ tốc độ client/server theo độ lệch ppm (nhân ppmScale của khung đồ chơi). */
  function ppmRatio(o, P) {
    var k = (P && P.ppmScale) || 1;
    return (1 + (+o.ppmC || 0) * k * 1e-6) / (1 + (+o.ppmS || 0) * k * 1e-6);
  }

  /**
   * Chạy một khung server (đa khung với GMP theo đa khung). o = { ppmC, ppmS, load (0–150 %), size (byte | 'mix') }.
   * Trả về { k, cells (Uint8Array loại ô), units (đơn vị client mang trong khung), … tuỳ phương pháp }.
   */
  function step(S, o) {
    o = o || {};
    var P = S.P, m = P.method, res;
    if (isJust(m)) res = stepJust(S, o);
    else if (m === 'GMP') res = stepGmp(S, o);
    else if (m === 'GFP-F') res = stepGfp(S, o);
    else if (m === 'IMP') res = stepImp(S, o);
    else res = { cells: new Uint8Array(P.base), units: 0 };
    S.k++;
    res.k = S.k;
    if (P.block66) res.blk = blockStarts(P, S.k - 1);
    S.hist.push(res.hist != null ? res.hist : 0);
    if (S.hist.length > 64) S.hist.shift();
    return res;
  }

  /**
   * AMP / BMP / chèn bit PDH: số đơn vị client đến trong khung r = rNom × tỉ lệ ppm (BMP: server bám client → r = danh định).
   * Bộ đệm: phần dư so với danh định phải nằm trong [−band, 1 + band); ra ngoài thì chọn mục JC bù (ưu tiên mục bình thường).
   * Thực tế band = 0 (bù ngay khi lệch 1 đơn vị); đồ chơi band = 1 để thấy bộ đệm trôi dần tới ngưỡng.
   */
  function stepJust(S, o) {
    var P = S.P, J = P.just, band = P.band || 0, C = P.fifoC || 4;
    var r = P.locked ? P.n0 : P.rNom * ppmRatio(o, P);
    var acc0 = S.acc, s0 = S.sentU, a0 = S.arrU;
    var avail = S.acc + r;
    var cands = J.usable.length ? J.usable.slice() : [{ jc: '', count: J.normal ? J.normal.count : 0, data: {} }];
    if (J.normal) cands.sort(function (a, b) { return (a === J.normal ? -1 : 0) - (b === J.normal ? -1 : 0); });
    var lo = -band, hi = 1 + band, pick = null, best = Infinity;
    cands.forEach(function (e) {
      var rest = avail - (P.fixedData + e.count);
      var dist = rest < lo ? lo - rest : rest >= hi ? rest - hi + 1e-9 : 0;
      if (dist < best - 1e-12) { best = dist; pick = e; }
    });
    var sent = P.fixedData + pick.count;
    S.acc = avail - sent;
    S.cumSent += sent; S.cumArr += r; S.cumNom += P.n0;
    S.sentU = s0 + sent; S.arrU = a0 + r;
    var delta = sent - P.n0;
    if (delta > 0) S.minus++; else if (delta < 0) S.plus++;   // thêm dữ liệu = chèn âm; bớt = chèn dương
    if (best > 0) S.over++;
    var cells = new Uint8Array(P.base);
    var opp = J.opp.map(function (q) {
      var isData = !!(pick.data && pick.data[q.key]);
      if (q.cell >= 0) cells[q.cell] = isData ? T.JDATA : T.JSTUFF;
      return { key: q.key, abbr: q.abbr, label: q.label, row: q.row, col: q.col, inGrid: q.cell >= 0, data: isData };
    });
    for (var i = 0; i < P.order.length; i++) { var c = P.order[i]; if (cells[c] === T.EMPTY) cells[c] = T.DATA; }
    return { cells: cells, units: sent, nominal: P.n0, delta: delta, jc: P.noJust ? '' : pick.jc, entry: pick, opp: P.noJust ? null : opp, noJc: !!P.noJust, buffer: S.acc, rate: r, outOfRange: best > 0, hist: delta,
      level: C + avail - P.n0, lo: C + lo, hi: C + hi, lvl0: C + acc0, lvl1: C + S.acc, s0: s0, a0: a0, a1: a0 + r };
  }

  /** GMP: Cm = ⌊bộ đệm⌋ (đơn vị từ M byte); từ j (1…P) mang dữ liệu nếu (j × Cm) mod P < Cm — rải đều kiểu sigma-delta. */
  function stepGmp(S, o) {
    var P = S.P, r = P.cmNom * ppmRatio(o, P), C = P.fifoC || 4, wb = P.wb;
    var acc0 = S.acc, s0 = S.sentU, a0 = S.arrU;
    var avail = S.acc + r;
    // Cm áp cho khung NÀY là Cm đã báo ở JC khung trước (S.pend); Cm tính từ client đến trong khung này sẽ báo ở JC khung này, áp cho khung SAU
    var Cm = S.pend, CmNext = Math.max(0, Math.min(P.Pw, Math.floor(avail + 1e-9)));
    S.acc = avail - CmNext; S.pend = CmNext;
    S.cumSent += Cm; S.cumArr += r; S.cumNom += P.cmNom;
    S.sentU = s0 + Cm * wb; S.arrU = a0 + r * wb;
    var cells = new Uint8Array(P.base), Pw = P.Pw;
    for (var j = 1; j <= Pw; j++) {
      var isData = (j * Cm) % Pw < Cm;
      for (var b = 0; b < wb; b++) { var idx = P.order[(j - 1) * wb + b]; if (idx != null) cells[idx] = isData ? T.DATA : T.GSTUFF; }
    }
    for (var i = Pw * wb; i < P.order.length; i++) cells[P.order[i]] = T.GSTUFF;
    var change = S.prevCm == null ? 0 : Cm - S.prevCm;
    S.prevCm = Cm;
    return { cells: cells, units: Cm * wb, cm: Cm, cmNext: CmNext, nextChange: CmNext - Cm, cmNom: P.cmNom, cmRate: r, change: change, buffer: S.acc, nominal: P.cmNom * wb, hist: Cm - Math.round(P.cmNom),
      avail: avail, lvl0: (C + acc0) * wb, lvl1: (C + S.acc) * wb, s0: s0, a0: a0, a1: a0 + r * wb };
  }

  /** Cỡ khung Ethernet tiếp theo: số cố định hoặc 'mix' (IMIX 7:4:1 = 64/594/1518, kẹp theo minEth/maxEth). */
  function drawSize(S, o, g) {
    var sz = o.size;
    if (sz === 'mix' || sz == null) { var x = S.rnd() * 12; sz = x < 7 ? 64 : x < 11 ? 594 : 1518; }
    return Math.max(g.minEth, Math.min(g.maxEth, Math.round(+sz)));
  }

  /**
   * Khung Ethernet đến trong MỘT chu kỳ khung server (cửa sổ thời gian [gw, gw + 1), đơn vị = chu kỳ khung server).
   * Gói đến THEO CỤM như Ethernet thật: một cụm 1…6 gói liền nhau ở tốc độ đường, rồi một khoảng rảnh ngẫu nhiên.
   * Khoảng rảnh có "nợ bù" (gapDebt) nên trung bình dài hạn vẫn đúng bằng tải đặt, còn từng khung thì lúc đầy lúc rỗng.
   * Tải > 100 %: gói dồn nhanh hơn tốc độ đường (quá tải), không có khoảng rảnh.
   * Mỗi gói: { L, len (= L + header GFP), fid, t (lúc byte cuối tới, 0…1 trong cửa sổ — store-and-forward), dur (thời lượng chiếm băng, đơn vị chu kỳ), drop }.
   */
  function genGfpArr(S, o, P) {
    var g = P.gfp, load = Math.max(0, Math.min(150, +o.load || 0)) / 100, w0 = S.gw || 0, w1 = w0 + 1, arr = [], keep = [];
    S.gw = w1;
    if (!S.pool) S.pool = [];
    if (!load) { S.pool = []; S.gt = w1; S.gapDebt = 0; S.lastLoad = 0; return arr; }
    if (S.lastLoad !== load) { S.gapDebt = 0; S.lastLoad = load; }
    var Wf = P.wirePerFrame * ppmRatio(o, P), speed = Wf * Math.max(1, load), hdr = g.core + g.type + g.ext + g.fcs;
    if (S.gt == null || S.gt < w0) S.gt = w0;
    while (S.gt < w1) {
      var k = 1 + Math.floor(S.rnd() * 6), cost = 0;
      for (var i = 0; i < k; i++) {
        var L = drawSize(S, o, g), c = L + g.pre + g.ifg;
        S.gt += c / speed; cost += c;
        S.pool.push({ L: L, len: L + hdr, fid: ++S.fid, tAbs: S.gt, dur: L / speed, drop: false });
      }
      if (load < 1) {
        var want = cost / Wf * (1 / load - 1) + S.gapDebt, gap = want > 0 ? want * (0.2 + 1.6 * S.rnd()) : 0;
        S.gapDebt = want - gap; S.gt += gap;
      }
    }
    S.pool.forEach(function (p) {
      if (p.tAbs < w1) { p.t = Math.max(0, p.tAbs - w0); arr.push(p); } else keep.push(p);
    });
    S.pool = keep;
    return arr;
  }

  /**
   * Bộ đệm khung Ethernet (byte). Khung đồ chơi nhỏ (3 × vùng tải) không chứa nổi một khung 1518 B, nên đồ chơi lấy thêm
   * 2 khung dài nhất đang chọn — vẫn đủ nhỏ để quá tải 150 % thấy rớt sau vài chục khung.
   */
  function gfpBuf(P, o) {
    if (!P.toy) return P.bufBytes || 256 * 1024;
    var g = P.gfp, hdr = g.core + g.type + g.ext + g.fcs, big = 0;
    gfpSizeMix(P, o).forEach(function (e) { big = Math.max(big, e.L + hdr); });
    return Math.max(P.bufBytes, 2 * big);
  }

  /** Cỡ khung Ethernet kỳ vọng: [{ L, w }] (IMIX 7:4:1 hoặc cỡ cố định, kẹp theo minEth/maxEth). */
  function gfpSizeMix(P, o) {
    var g = P.gfp, sz = o.size, clamp = function (x) { return Math.max(g.minEth, Math.min(g.maxEth, Math.round(x))); };
    if (sz === 'mix' || sz == null) return [{ L: clamp(64), w: 7 }, { L: clamp(594), w: 4 }, { L: clamp(1518), w: 1 }];
    return [{ L: clamp(+sz), w: 1 }];
  }
  /**
   * Tỉ lệ lấp vùng tải KỲ VỌNG (%) ở tải đặt o.load: tải × byte dây mỗi khung × (L + header GFP)/(L + preamble + IFG) / vùng tải, tối đa 100.
   * Khung ngắn mất preamble + IFG (20 B) nhưng chỉ thêm header 8 B nên lấp ít hơn tải đặt; đó là giá trị y phải hội tụ về.
   */
  function gfpExpected(P, o) {
    var g = P.gfp, mix = gfpSizeMix(P, o), num = 0, den = 0, hdr = g.core + g.type + g.ext + g.fcs;
    mix.forEach(function (e) { num += e.w * (e.L + hdr); den += e.w * (e.L + g.pre + g.ifg); });
    var load = Math.max(0, Math.min(150, +o.load || 0)) / 100;
    return Math.min(100, load * P.wirePerFrame * ppmRatio(o, P) * (num / den) / P.order.length * 100);
  }
  /** Số đo tải: { last (khung gần nhất, %), avg (trung bình N khung gần nhất, %), n (số khung thực dùng) }. */
  function loadStats(S, N) {
    var fh = S.fh || [], n = Math.min(Math.max(1, N | 0), fh.length), sum = 0;
    for (var i = fh.length - n; i < fh.length; i++) sum += fh[i];
    return { last: fh.length ? fh[fh.length - 1] : 0, avg: n ? sum / n : 0, n: n };
  }

  /**
   * GFP-F: khung Ethernet đến theo thời gian trong chu kỳ, bỏ preamble/IFG, thêm header; lấp vùng tải theo thứ tự truyền;
   * hàng đợi rỗng thì GFP Idle 4 byte. Đến lúc bộ đệm đầy → rớt khung. Khung đến của chu kỳ sau tính trước (nextArr) để vẽ băng chuyền.
   */
  function stepGfp(S, o) {
    var P = S.P, g = P.gfp, bufMax = o.bufBytes || gfpBuf(P, o);
    var arr = S.nextArr || genGfpArr(S, o, P);
    S.nextArr = genGfpArr(S, o, P);
    var q0 = S.qBytes + (S.cur && !S.cur.idle ? S.cur.len - S.cur.pos : 0);
    var N = P.order.length, cells = new Uint8Array(P.base), fids = new Int32Array(cells.length);
    fids.fill(-1);
    var carried = 0, eth = 0, idle = 0, hdrB = g.core + g.type + g.ext, ai = 0, arrived = 0, dropN = 0;
    function admit(a) {
      if (S.qBytes + a.len > bufMax) { a.drop = true; S.drops++; dropN++; }
      else { S.q.push(a); S.qBytes += a.len; arrived++; }
    }
    for (var i = 0; i < N; i++) {
      while (ai < arr.length && arr[ai].t * N <= i) admit(arr[ai++]);
      if (!S.cur) {
        if (S.q.length) { var a = S.q.shift(); S.qBytes -= a.len; S.cur = { L: a.L, pos: 0, len: a.len, idle: false, fid: a.fid, par: (S.parity = 1 - S.parity) }; }
        else S.cur = { pos: 0, len: g.idle, idle: true, fid: -1 };
      }
      var c = S.cur, t;
      if (c.idle) { t = T.GIDLE; idle++; }
      else if (c.pos < hdrB || c.pos >= hdrB + c.L) t = T.GFPH;
      else { t = c.par ? T.DATA : T.DATA2; eth++; }
      cells[P.order[i]] = t;
      fids[P.order[i]] = c.fid;
      if (++c.pos >= c.len) { if (!c.idle) carried++; S.cur = null; }
    }
    while (ai < arr.length) admit(arr[ai++]);
    S.carried += carried; S.ethBytes += eth; S.idleBytes += idle; S.totBytes += N;
    S.cumSent += eth;
    var q1 = S.qBytes + (S.cur && !S.cur.idle ? S.cur.len - S.cur.pos : 0);
    S.fh.push((N - idle) / N * 100); S.dh.push(dropN);
    if (S.fh.length > 256) { S.fh.shift(); S.dh.shift(); }
    var nextStart = S.gw - 1, pool = S.pool.slice(0, 4).map(function (p) { return { L: p.L, fid: p.fid, dur: p.dur, t: p.tAbs - nextStart, drop: false }; });
    var qList = (S.cur && !S.cur.idle ? [{ fid: S.cur.fid, len: S.cur.len - S.cur.pos }] : []).concat(S.q.slice(0, 24).map(function (x) { return { fid: x.fid, len: x.len }; }));
    return { cells: cells, fids: fids, units: eth, frames: carried, arrived: arrived, dropped: dropN, idle: idle, idlePct: idle / N * 100,
      queueBytes: q1, queueFrames: S.q.length, drops: S.drops, q0: q0, q1: q1, qList: qList, arr: arr, nextArr: S.nextArr, pool: pool, bufMax: bufMax, fillPct: (N - idle) / N * 100,
      hist: Math.round(eth / N * 100) };
  }

  /** Luồng khối 66B của client theo tải: gói ⌈(L + 8) / 8⌉ khối (preamble + dữ liệu + /T/) xen khối Idle. */
  function nextClientBlock(S, o) {
    if (S.pkLeft > 0) { S.pkLeft--; if (!S.pkLeft) S.gapLeft = gapBlocks(S, o); return T.BDATA; }
    if (S.gapLeft > 0) { S.gapLeft--; return T.BIDLE; }
    var load = Math.max(0, Math.min(100, +o.load || 0)) / 100;
    if (!load) return T.BIDLE;
    var L0 = o.size === 'mix' || o.size == null ? [64, 64, 64, 64, 64, 64, 64, 594, 594, 594, 594, 1518][Math.floor(S.rnd() * 12)] : +o.size;
    S.pkLen = Math.ceil((L0 + 8) / 8);
    S.pkLeft = S.pkLen - 1;
    S.pkId++;
    if (!S.pkLeft) S.gapLeft = gapBlocks(S, o);
    return T.BDATA;
  }
  function gapBlocks(S, o) {
    var load = Math.max(0.001, Math.min(100, +o.load || 0) / 100);
    var g = S.pkLen * (1 - load) / load; // khoảng trống trung bình để đạt tải
    return Math.max(1, Math.round(g * (0.5 + S.rnd())));
  }
  /** Khối client đến trong một chu kỳ: ⌊rNom × ppm⌋ (tích luỹ phần lẻ), rải đều theo thời gian. */
  function genImpArr(S, o, P) {
    S.cliAcc += P.rNom * ppmRatio(o, P);
    var n = Math.floor(S.cliAcc + 1e-9), arr = [];
    S.cliAcc -= n;
    for (var i = 0; i < n; i++) { var t = nextClientBlock(S, o); arr.push({ t: t, pk: t === T.BDATA ? S.pkId : -1, at: (i + 0.5) / n, del: false }); }
    return arr;
  }

  /**
   * IMP: mỗi khung có cap vị trí khối; client đưa vào các khối đến trong chu kỳ.
   * Bộ đệm vượt mục tiêu → XOÁ khối Idle của client (không bao giờ xoá khối của gói); thiếu → CHÈN khối Idle trước một gói mới.
   */
  function stepImp(S, o) {
    var P = S.P;
    var arr = S.nextArr || genImpArr(S, o, P);
    S.nextArr = genImpArr(S, o, P);
    S.capAcc += P.blocksExact; var cap = Math.floor(S.capAcc + 1e-9); S.capAcc -= cap;
    var buf0 = S.q.length;
    for (var a = 0; a < arr.length; a++) S.q.push(arr[a]);
    S.cumArr += arr.length;
    var out = [], ins = 0, del = 0;
    var excess = S.q.length - cap - S.target;
    for (var d = S.q.length - 1; excess > 0 && d >= 0; d--) {
      if (S.q[d].t === T.BIDLE) { S.q[d].del = true; S.q.splice(d, 1); excess--; del++; }
    }
    while (out.length < cap) {
      // thiếu khối: chỉ chèn ở ranh giới gói (khối kế là Idle hoặc đầu gói) — không cắt giữa gói
      if (!S.q.length || (S.q.length < S.target && S.q[0].t !== T.BDATA)) { out.push({ t: T.BINS, pk: -1 }); ins++; continue; }
      out.push(S.q.shift());
    }
    S.ins += ins; S.del += del;
    var cells = new Uint8Array(P.base), pks = new Int32Array(cells.length);
    pks.fill(-1);
    var nOut = Math.min(out.length, P.order.length);
    for (var k = 0; k < nOut; k++) { cells[P.order[k]] = out[k].t; pks[P.order[k]] = out[k].pk; }
    var dataBlocks = 0; for (k = 0; k < out.length; k++) if (out[k].t === T.BDATA) dataBlocks++;
    S.cumSent += cap - ins;
    S.fh.push(cap ? dataBlocks / cap * 100 : 0); S.dh.push(0);
    if (S.fh.length > 256) { S.fh.shift(); S.dh.shift(); }
    return { cells: cells, pks: pks, units: cap - ins, blocks: cap, data: dataBlocks, ins: ins, del: del, buffer: S.q.length, buf0: buf0,
      arrived: arr.length, arr: arr, nextArr: S.nextArr, qSnap: S.q.slice(0, 40).map(function (x) { return { t: x.t, pk: x.pk }; }), hist: ins - del };
  }

  /** Bảng đếm loại ô trong một khung. */
  function countTypes(cells) {
    var c = []; for (var t = 0; t < TYPE_INFO.length; t++) c.push(0);
    for (var i = 0; i < cells.length; i++) c[cells[i]]++;
    return c;
  }

  /** Số vị trí dữ liệu theo công thức sigma-delta (kiểm: đúng bằng Cm). */
  function gmpDataCount(Cm, Pw) { var n = 0; for (var j = 1; j <= Pw; j++) if ((j * Cm) % Pw < Cm) n++; return n; }
  /** Vị trí từ chèn (1-based) theo sigma-delta. */
  function gmpStuffPositions(Cm, Pw, max) { var out = []; for (var j = 1; j <= Pw && out.length < (max || Pw); j++) if ((j * Cm) % Pw >= Cm) out.push(j); return out; }

  /** Cm min/max trong dải dung sai ppm: lấy từ dữ liệu (CmMin/CmMax) hoặc tính (client ±a, server ±b). */
  function gmpRange(P) {
    var g = P.sc.gmp || {};
    if (g.CmMin != null && g.CmMax != null) return { min: +g.CmMin, max: +g.CmMax };
    var a = ((P.sc.ppm && +P.sc.ppm.client) || 0) * 1e-6, b = ((P.sc.ppm && +P.sc.ppm.server) || 0) * 1e-6;
    return { min: Math.floor(P.cmNom * (1 - a) / (1 + b)), max: Math.ceil(P.cmNom * (1 + a) / (1 - b)) };
  }

  /** II/DI theo mức đổi Cm (Bảng D.2) — từ dữ liệu gmp.iiDi. */
  function iiDiOf(P, change) {
    var key = change === 0 ? '0' : change === 1 ? '+1' : change === -1 ? '−1' : change === 2 ? '+2' : change === -2 ? '−2' : '> ±2';
    return ((P.sc.gmp && P.sc.gmp.iiDi) || []).filter(function (x) { return String(x.change) === key; })[0] || null;
  }

  /** Tên một bước mô phỏng: frame.simUnit ("Đa khung", "Khung con") hoặc Đa khung/Khung; lower = chữ thường. */
  function unitWord(P, lower) {
    var w = (P.sc && P.sc.frame && P.sc.frame.simUnit) || (P.mf > 1 ? 'Đa khung' : 'Khung');
    return lower ? w.toLowerCase() : w;
  }
  /** Tên ô cơ hội chèn: abbr của dữ liệu (S1/S2) hoặc NJO/PJO. */
  function oppAbbr(q) { return q.abbr || q.key.toUpperCase(); }
  /** "C1 = 111 · C2 = 000" khi có just.jc.sets (res.jc = các nhóm cách nhau 1 dấu cách), ngược lại "Cj = 111" / "JC = 01". */
  function jcText(P, jc) {
    var s = P.just && P.just.sets, g = String(jc == null ? '' : jc);
    if (s) { var parts = g.split(' '); return s.map(function (x, i) { return x.name + ' = ' + (parts[i] || '–'); }).join(' · '); }
    return (P.method === 'PDH-BIT' ? 'Cj' : 'JC') + ' = ' + g;
  }

  /** Một dòng nhật ký tiếng Việt cho khung vừa chạy. */
  function describe(P, res) {
    var m = P.method, u = unitName(P), f = unitWord(P) + ' ' + res.k + ': ';
    if (res.noJc) {
      var bk = res.blk && res.blk.count ? '; ' + fmtN(res.blk.count, 0) + ' khối 66B bắt đầu trong khung, khối đầu (#' + res.blk.k0 + ') ở byte ' + ((res.blk.first >> 3) + 1) + ' bit ' + ((res.blk.first & 7) + 1) : '';
      return f + 'đồng hồ server lấy từ client → đến đúng ' + fmtN(res.units, 0) + ' ' + u + ', không có JC/NJO/PJO (§17.13) nên không có gì để bù — toàn bộ vùng tải là dữ liệu' + bk + '.';
    }
    if (isJust(m)) {
      var jn = jcText(P, res.jc);
      var opp = res.opp.map(function (q) { return oppAbbr(q) + (q.data ? ' mang dữ liệu' : ' là chèn'); }).join(', ');
      if (P.locked) return f + 'đồng hồ server lấy từ client → đến đúng ' + fmtN(res.units, 0) + ' ' + u + ', bộ đệm đứng yên → ' + jn + ' (' + opp + ').';
      if (res.delta > 0) return f + 'bộ đệm ' + fmtN(res.level, 1) + '/' + fmtN(res.hi, 0) + ' ' + u + ' vượt ngưỡng trên → ' + jn + ', ' + opp + ' (+' + res.delta + ' ' + u + ').';
      if (res.delta < 0) return f + 'bộ đệm ' + fmtN(res.level, 1) + ' ' + u + ' dưới ngưỡng dưới ' + fmtN(res.lo, 0) + ' → ' + jn + ', ' + opp + ' (−' + (-res.delta) + ' ' + u + ').';
      return f + 'bộ đệm ' + fmtN(res.level, 1) + ' ' + u + ' trong ngưỡng [' + fmtN(res.lo, 0) + ', ' + fmtN(res.hi, 0) + ') → ' + jn + ', ' + opp + '.';
    }
    if (m === 'GMP') {
      var st = gmpStuffPositions(res.cm, P.Pw, 4), nSt = P.Pw - res.cm, w = P.wb > 1 ? 'từ' : 'byte', nx = res.nextChange, ii = iiDiOf(P, nx);
      var ch = nx ? ' (' + (nx > 0 ? '+' : '−') + Math.abs(nx) + ' so với khung này' + (ii ? ', II = ' + ii.ii + ' DI = ' + ii.di : '') + ')' : ' (giữ nguyên)';
      // Annex D: Cm báo trong JC khung n áp cho khung n+1 → dữ liệu khung này theo Cm khung trước đã báo
      return f + 'dữ liệu khung này theo Cm = ' + fmtN(res.cm, 0) + ' (đã báo ở JC khung trước): ' + fmtN(nSt, 0) + ' ' + w + ' chèn' +
        (nSt ? ' ở ' + w + ' ' + st.join(', ') + (nSt > st.length ? ', …' : '') : '') + '. Client đến ' + fmtN(res.avail, 2) + ' ' + w + ' → JC khung này báo Cm = ' + fmtN(res.cmNext, 0) + ch + ' cho khung sau.';
    }
    if (m === 'GFP-F') {
      var ok = res.arr.filter(function (a) { return !a.drop; }), dr = res.arr.filter(function (a) { return a.drop; });
      var list = ok.slice(0, 3).map(function (a) { return '#' + a.fid + ' ' + a.L + ' B'; }).join(', ') + (ok.length > 3 ? ', …' : '');
      return f + (res.arr.length ? 'đến ' + res.arr.length + ' khung Ethernet' + (ok.length ? ' (' + list + ')' : '') : 'không có khung Ethernet đến') +
        '; vùng tải: ' + fmtN(P.cap - res.idle, 0) + ' B khung GFP + ' + fmtN(res.idle, 0) + ' B Idle; hàng đợi ' + fmtN(res.q1, 0) + ' B' +
        (dr.length ? '; RỚT ' + dr.length + ' khung (' + dr.slice(0, 3).map(function (a) { return '#' + a.fid; }).join(', ') + ') vì bộ đệm đầy' : '') + '.';
    }
    if (m === 'IMP') {
      var dataIn = res.arr.filter(function (a) { return a.t === T.BDATA; }).length;
      var act = res.del ? 'XOÁ ' + res.del + ' khối Idle của client (bộ đệm vượt mục tiêu ' + P.impTarget + ')' :
        res.ins ? 'CHÈN ' + res.ins + ' khối Idle (bộ đệm thiếu, chèn ở ranh giới gói)' : 'không chèn/xoá';
      return f + 'đến ' + res.arr.length + ' khối (' + dataIn + ' của gói), khung có ' + res.blocks + ' chỗ → ' + act + '; bộ đệm ' + res.buffer + ' khối.';
    }
    return f + 'xong.';
  }
  /** Lớp màu cho dòng nhật ký: up = thêm dữ liệu / xoá Idle, down = chèn, bad = rớt. */
  function logKind(P, res) {
    var m = P.method;
    if (isJust(m)) return res.delta > 0 ? 'up' : res.delta < 0 ? 'down' : '';
    if (m === 'GMP') return res.nextChange > 0 ? 'up' : res.nextChange < 0 ? 'down' : '';
    if (m === 'GFP-F') return res.dropped ? 'bad' : '';
    if (m === 'IMP') return res.del ? 'up' : res.ins ? 'down' : '';
    return '';
  }

  /** CRC theo G.709 Annex D: bit MSB trước, M(x)·x^deg chia g(x), không đảo, khởi tạo 0. bits = mảng 0/1, poly = hệ số dưới x^deg. */
  function crcBits(bits, deg, poly) {
    var r = 0, top = 1 << (deg - 1), mask = (1 << deg) - 1;
    bits.forEach(function (b) { var fb = ((r & top) ? 1 : 0) ^ b; r = (r << 1) & mask; if (fb) r ^= poly; });
    var out = []; for (var i = deg - 1; i >= 0; i--) out.push((r >> i) & 1);
    return out;
  }
  function toBits(v, L) { var o = []; for (var i = L - 1; i >= 0; i--) o.push(Math.floor(v / Math.pow(2, i)) % 2); return o; }
  /**
   * 6 byte JC của GMP (OPUk / ODTUk.ts, Cm 14 bit) cho JC khung này (báo Cm(t) = res.cmNext, Cm(t−1) = res.cm):
   * JC1 = C1–C8, JC2 = C9–C14 II DI, JC3 = CRC-8 (x⁸+x³+x²+1) trên JC1–JC2 (§19.4, Annex D.3, Bảng D.2);
   * JC4/JC5 bit 1–3 RES + D1–D5 / D6–D10 (ΣCnD, D1 = MSB), JC6 bit 1–3 RES + CRC-5 (x⁵+x+1) trên D1–D10 (Annex D.4.1).
   * ΣCnD = phần client còn trong hàng đợi chưa đủ một từ, tính theo n bit: ⌊phần lẻ × m / n⌋; client không dùng → toàn 0.
   * Trả null nếu không phải GMP 14 bit.
   */
  function gmpJcBytes(P, res) {
    var g = P.sc && P.sc.gmp || {};
    if (P.method !== 'GMP' || (P.cnBits || 14) !== 14 || res.cmNext == null) return null;
    var cur = res.cmNext, prev = res.cm, d = cur - prev, key = d === 0 ? '0' : d === 1 ? '+1' : d === -1 ? '−1' : d === 2 ? '+2' : d === -2 ? '−2' : '> ±2';
    var row = (g.iiDi || []).filter(function (x) { return x.change === key; })[0] || { ii: d ? 1 : 0, di: d ? 1 : 0, invert: '' };
    var small = d !== 0 && Math.abs(d) <= 2, C = toBits(small ? prev : cur, 14);
    if (small) C = C.map(function (b, i) { return row.invert.charAt(i) === 'I' ? 1 - b : b; });
    var jc1 = C.slice(0, 8), jc2 = C.slice(8, 14).concat([row.ii, row.di]), jc3 = crcBits(jc1.concat(jc2), 8, 0x0D);
    var used = g.cndUsed !== false, nb = +g.n || 8, rg = g.cndRange || [0, 1023];
    var cnd = used ? Math.max(rg[0], Math.min(rg[1], Math.floor((res.buffer || 0) * (+g.m || 8) / nb + 1e-9))) : 0;
    var D = toBits(cnd, 10), crc5 = crcBits(D, 5, 0x03);
    var cc = g.jc && g.jc.cm && g.jc.cm.col || 16, dc = g.jc && g.jc.cnd && g.jc.cnd.col || 15;
    var cL = function (a, b) { var o = []; for (var i = a; i <= b; i++) o.push('C' + i); return o; };
    var dL = function (a, b) { var o = ['RES', 'RES', 'RES']; for (var i = a; i <= b; i++) o.push('D' + i); return o; };
    var crcL = function (k, deg) { var o = []; for (var i = 1; i <= deg; i++) o.push('crc' + i); return (k ? ['RES', 'RES', 'RES'] : []).concat(o); };
    return {
      cm: cur, prevCm: prev, change: key, ii: row.ii, di: row.di, inverted: small, cnd: cnd, cndUsed: used, n: nb, m: +g.m || 8,
      bytes: [
        { name: 'JC1', col: cc, row: 1, bits: jc1, lab: cL(1, 8) },
        { name: 'JC2', col: cc, row: 2, bits: jc2, lab: cL(9, 14).concat(['II', 'DI']) },
        { name: 'JC3', col: cc, row: 3, bits: jc3, lab: crcL(0, 8) },
        { name: 'JC4', col: dc, row: 1, bits: [0, 0, 0].concat(D.slice(0, 5)), lab: dL(1, 5) },
        { name: 'JC5', col: dc, row: 2, bits: [0, 0, 0].concat(D.slice(5, 10)), lab: dL(6, 10) },
        { name: 'JC6', col: dc, row: 3, bits: [0, 0, 0].concat(crc5), lab: crcL(1, 5) }
      ]
    };
  }

  /**
   * Phía thu GMP (đã đồng bộ, đang giữ Cm(t−1) = J.prevCm) nhận 6 byte JC sau khi bị đảo các bit trong `flips`
   * ({ 'byte:bit': true }, byte 0…5, bit 0…7). Luật G.709 Annex D.3 (CRC-8 + so mẫu đảo JC1/JC2) và D.4.1 (CRC-5).
   * Trả { rx, crc8, crc8Ok, crc5, crc5Ok, path, cmRx, ok, sync, cndOk, misread } — misread = số vị trí j (1…Pw) mà
   * Cm nhận được và Cm thật xếp khác nhau (dữ liệu ↔ chèn) ở khung sau.
   */
  function gmpJcSink(J, flips, Pw, iiDi) {
    flips = flips || {};
    var rx = J.bytes.map(function (b, bi) { return b.bits.map(function (v, k) { return flips[bi + ':' + k] ? 1 - v : v; }); });
    var c8 = crcBits(rx[0].concat(rx[1], rx[2]), 8, 0x0D), crc8Ok = c8.join('') === '00000000';
    var c5 = crcBits(rx[3].slice(3).concat(rx[4].slice(3), rx[5].slice(3)), 5, 0x03), crc5Ok = c5.join('') === '00000';
    var R = rx[0].concat(rx[1].slice(0, 6)), ii = rx[1][6], di = rx[1][7], prev = J.prevCm, E = toBits(prev, 14);
    var val = function (bits) { return bits.reduce(function (a, b) { return a * 2 + b; }, 0); };
    var delta = { '0': 0, '+1': 1, '−1': -1, '+2': 2, '−2': -2 };
    var rows = (iiDi || []).filter(function (x) { return x.change in delta; });
    // mẫu đảo (so với Cm đang giữ) khớp hàng nào của Bảng D.2: JC1 xét C1–C8; JC2 xét C9–C14 + II + DI
    var diff = R.map(function (b, i) { return b === E[i] ? 'U' : 'I'; }).join('');
    var match1 = rows.filter(function (x) { return x.invert.slice(0, 8) === diff.slice(0, 8); })[0];
    var match2 = rows.filter(function (x) { return x.invert.slice(8, 14) === diff.slice(8, 14) && x.ii === ii && x.di === di; })[0];
    var path, cmRx, sync = true;
    if (crc8Ok && ii === di) { path = 'accept'; cmRx = val(R); }
    else if (crc8Ok) {
      var mt = rows.filter(function (x) { return x.invert === diff && x.ii === ii && x.di === di; })[0];
      if (mt) { path = 'incdec'; cmRx = prev + delta[mt.change]; var chg = mt.change; } else { path = 'nomatch'; cmRx = prev; sync = false; }
    } else if (match1 && match2 && match1.change === match2.change) { path = 'both'; cmRx = prev + delta[match1.change]; }
    else if (match1 && !match2) { path = 'jc1'; cmRx = prev + delta[match1.change]; }
    else if (match2 && !match1) { path = 'jc2'; cmRx = prev + delta[match2.change]; }
    else { path = match1 && match2 ? 'conflict' : 'none'; cmRx = prev; sync = false; }
    var mis = 0, cm = J.cm;
    for (var j = 1; j <= Pw; j++) if (((j * cm) % Pw < cm) !== ((j * cmRx) % Pw < cmRx)) mis++;
    return { rx: rx, crc8: c8, crc8Ok: crc8Ok, crc5: c5, crc5Ok: crc5Ok, ii: ii, di: di, diff: diff, m1: match1 && match1.change, m2: match2 && match2.change,
      path: path, chg: chg || null, cmRx: cmRx, ok: cmRx === J.cm, sync: sync, cndOk: crc5Ok, misread: mis };
  }

  /**
   * Phép chia dài modulo 2 (như trên giấy): bits = bit dữ liệu (đã kèm deg số 0 hoặc kèm CRC nhận được), g = bit của g(x) từ x^deg xuống x⁰.
   * Mỗi bước: vị trí bit 1 cao nhất còn lại → XOR g(x) đặt dưới nó. Trả { steps: [{ at, before }], after, rem }.
   */
  function crcDivSteps(bits, g) {
    var a = bits.slice(), deg = g.length - 1, steps = [];
    for (var i = 0; i + deg < a.length; i++) if (a[i]) { steps.push({ at: i, before: a.join('') }); for (var j = 0; j <= deg; j++) a[i + j] ^= g[j]; }
    return { steps: steps, after: a.join(''), rem: a.slice(a.length - deg) };
  }

  var api = { T: T, TYPE_INFO: TYPE_INFO, gmpJcSink: gmpJcSink, crcDivSteps: crcDivSteps, rng: rng, listOf: listOf, prep: prep, prepToy: prepToy, create: create, step: step, countTypes: countTypes, crcBits: crcBits, gmpJcBytes: gmpJcBytes,
    blockStarts: blockStarts, blockAtByte: blockAtByte, gmpDataCount: gmpDataCount, gmpStuffPositions: gmpStuffPositions, gmpRange: gmpRange, ppmRatio: ppmRatio, methodOf: methodOf,
    describe: describe, logKind: logKind, fmtN: fmtN, unitName: unitName, gfpExpected: gfpExpected, loadStats: loadStats, toyDimOpt: toyDimOpt, TOY_DIMS: TOY_DIMS };
  root.MapSim = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;

  // =====================================================================
  // Giao diện (chỉ trình duyệt)
  // =====================================================================
  if (typeof document === 'undefined') return;

  var STORE_KEY = 'fs.sim.v1';
  var METHOD_ORDER = ['PDH-BIT', 'AMP', 'BMP', 'GMP', 'GFP-F', 'IMP'];
  var METHOD_HINT = {
    'AMP': 'Asynchronous Mapping: client và server chạy clock riêng; lệch tốc độ bù bằng 1 byte NJO/PJO, báo bằng JC (đa số 2/3).',
    'BMP': 'Bit-synchronous Mapping: clock server suy từ clock client → không cần bù; NJO = byte chèn, PJO = dữ liệu, JC cố định 00.',
    'GMP': 'Generic Mapping Procedure: mỗi khung báo Cm = số từ dữ liệu; byte dữ liệu và byte chèn rải đều theo công thức sigma-delta.',
    'GFP-F': 'Frame-mapped GFP: mỗi khung MAC thành một khung GFP (header + payload); không có khung thì phát GFP Idle 4 byte.',
    'IMP': 'Idle Mapping Procedure: luồng khối 64B/66B (FlexE client) được khớp tốc độ bằng chèn/xoá Idle giữa các gói. G.709 §17.11 dùng cách này để đặt vào OPUflex(IMP); FlexE shim dùng cùng cơ chế để đặt vào khe lịch — làn ví dụ là trường hợp này.',
    'PDH-BIT': 'Chèn bit PDH: mỗi khung có bit cơ hội chèn, báo bằng các bit điều khiển chèn (biểu quyết đa số).'
  };
  /** "Nhìn vào đâu" — một câu theo phương pháp (chế độ Minh hoạ). */
  var METHOD_LOOK = {
    'AMP': 'Kéo "lệch clock client" sang +: bộ đệm đầy dần, chạm ngưỡng trên thì JC = 01 và ô NJO (cột OH) chở thêm 1 byte; kéo sang −: bộ đệm vơi, JC = 11 và PJO thành byte chèn (cam).',
    'BMP': 'Kéo ppm thoải mái: đồng hồ server được suy ra từ client nên mỗi khung đến đúng số byte — thanh bộ đệm đứng yên, JC luôn 00, NJO luôn chèn.',
    'GMP': 'Xem Cm (ô JC) đổi theo từng khung và các ô chèn hồng nhảy chỗ nhưng luôn rải đều; dòng dưới khung tính sigma-delta cho ô đang được lấp.',
    'GFP-F': 'Mỗi khung Ethernet là một khối màu có viền (ô tím đầu khối = header GFP 8 byte), ô xám = GFP Idle. Tăng tải → ít Idle; quá 100 % → bộ đệm đầy và khung bị rớt (đỏ).',
    'IMP': 'Khối 66B lấp theo thứ tự lịch (từng cột). Bộ đệm vượt mục tiêu → một khối Idle của client bị xoá (gạch đỏ trên băng chuyền); thiếu → chèn khối Idle (cam).',
    'PDH-BIT': 'Mỗi ô là 1 bit; 4 nhánh E1 xen bit (số 2/3/4 là bit nhánh khác). Theo dõi nhánh 1: Cj = 111 thì bit cơ hội chèn (hàng 4, cột 5) là bit chèn, Cj = 000 thì mang dữ liệu.'
  };
  /** Câu mô tả phương pháp theo kịch bản (BMP khối 66B không có JC nên không dùng câu BMP chung). */
  function hintOf(P) {
    if (P && P.noJust) return 'Bit-synchronous Mapping: clock server suy từ clock client → không cần bù. Ở kịch bản này (G.709 §17.13) KHÔNG có JC, NJO, PJO: mọi ô tải là dữ liệu, chỉ có PSI + RES ở OPU OH.';
    return METHOD_HINT[P && P.method] || '';
  }
  var LOOK_66 = 'Mọi ô tải đều là dữ liệu và không có JC: kéo ppm cũng không đổi gì. Chỉ có ranh giới khối 66B (vạch đen + dải 2 bit sync header ở đầu mỗi khối) dịch khác đi mỗi khung — khối vắt qua byte và qua cả khung, mẫu lặp lại sau 33 khung.';
  var DURS = [[3000, 'Chậm (3 s/khung)'], [1500, 'Vừa (1,5 s/khung)'], [600, 'Nhanh (0,6 s/khung)'], [200, 'Rất nhanh (0,2 s/khung)']];
  var FILL_PART = 0.85;   // phần chu kỳ hoạt ảnh dùng để lấp ô; phần còn lại giữ khung đầy cho mắt kịp nhìn

  var sv = { active: false, id: null, page: 'one', mode: 'toy', sc: null, P: null, S: null, realP: null, last: null, lanes: [], timer: null, raf: 0,
    running: false, anim: { p: 1, t0: 0, playing: false }, st: null, colors: null, zoom: 0, sdKey: '', realLog: [], hist: [], hpos: -1, view: null, jcFlip: {} };

  function $(s, el) { return (el || document).querySelector(s); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /** Icon Lucide (FSIcon của vỏ); chạy trong Node/test không có vỏ → ''. */
  function ico(name, o) { return root.FSIcon ? root.FSIcon(name, o) : ''; }
  function maps() { return (Array.isArray(root.TMAPS) ? root.TMAPS : []).filter(function (x) { return x && x.id; }); }
  function sortedMaps() {
    var key = function (x) { return x.order != null ? +x.order : 1000 + METHOD_ORDER.indexOf(methodOf(x)) * 10; };
    return maps().slice().sort(function (a, b) { return key(a) - key(b); });
  }
  function byId(id) { return maps().filter(function (x) { return x.id === id; })[0] || null; }
  function TV() { return root.TransViz; }
  function n(x, d) { return TV() ? TV().fmtNum(x, d == null ? 2 : d) : fmtN(x, d); }
  function rate(k) { return TV() ? TV().fmtRate(k) : n(k) + ' kbit/s'; }
  function sGet() { try { var v = localStorage.getItem(STORE_KEY); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function sSet() { try { localStorage.setItem(STORE_KEY, JSON.stringify(sv.st)); } catch (e) { /* bỏ qua */ } }
  function nameOfUnit(id) {
    var M = root.TMUX || {};
    if (M[id] && TV() && TV().lab) return TV().lab.nameOf(M, id);
    return M[id] ? M[id].name : id;
  }
  function now() { return root.performance && performance.now ? performance.now() : Date.now(); }
  function reducedMotion() { try { return root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }

  /** Khung TFRAMES liên quan: sc.frameId → frame của server/client trong TMUX → id trùng. */
  function frameLinks(sc) {
    var M = root.TMUX || {}, F = root.TFRAMES || {}, out = [];
    [].concat(sc.frames || []).concat([sc.frameId, sc.serverFrame, M[sc.server] && M[sc.server].frame, sc.server, M[sc.client] && M[sc.client].frame, sc.client]).forEach(function (f) {
      if (f && F[f] && out.indexOf(f) < 0) out.push(f);
    });
    return out;
  }
  /** Lab có client hoặc server trong palette/gốc. */
  function labLink(sc) {
    var labs = Array.isArray(root.TLABS) ? root.TLABS : [], M = root.TMUX || {};
    var want = [sc.server, sc.client].filter(Boolean);
    var has = function (l, w) { return (l.palette || []).indexOf(w) >= 0 || (l.roots || []).indexOf(w) >= 0; };
    var hit = null;
    want.some(function (w) { hit = labs.filter(function (l) { return has(l, w); })[0] || null; return !!hit; });
    if (!hit && M[sc.server]) hit = labs.filter(function (l) { return l.family === M[sc.server].family; })[0];
    return hit || null;
  }

  /**
   * Bộ ba so sánh: AMP đầu tiên, BMP cùng client/server (nếu có), GMP từ 1 byte có tỉ lệ Cm/P gần 1 nhất mà khung đồ chơi
   * vẫn còn chỗ cho lệch ppm của làn so sánh (±45 ppm × phóng đại < khoảng trống P − cm).
   */
  var cmpCache = null;
  function compareSet() {
    if (cmpCache && cmpCache.src === root.TMAPS) return cmpCache.set;
    var L = sortedMaps(), amp = L.filter(function (x) { return methodOf(x) === 'AMP'; })[0], set = null;
    var gm = L.filter(function (x) { return methodOf(x) === 'GMP' && x.gmp && x.gmp.P; });
    if (amp && gm.length) {
      var bmps = L.filter(function (x) { return methodOf(x) === 'BMP'; });
      var bmp = bmps.filter(function (x) { return x.client === amp.client && x.server === amp.server; })[0] || bmps[0] || null;
      var fit = gm.map(function (x) { var P = prepToy(x); return { sc: x, P: P, room: P.Pw - P.cmNom * (1 + 45e-6 * P.ppmScale) }; })
        .filter(function (o) { return o.room > 0.5 && (+o.sc.gmp.M || 1) === 1; });
      var pool = fit.length ? fit : gm.map(function (x) { return { sc: x, P: prepToy(x) }; });
      pool.sort(function (a, b) { return Math.abs(a.P.cmNom / a.P.Pw - 1) - Math.abs(b.P.cmNom / b.P.Pw - 1); });
      set = [amp, bmp, pool[0].sc].filter(Boolean);
    }
    cmpCache = { src: root.TMAPS, set: set };
    return set;
  }

  // ---------- trang so sánh cách ánh xạ (#sim/compare) ----------
  var CMP_NAME = 'So sánh cách ánh xạ';
  var CMP_COLS = ['AMP', 'BMP', 'GMP', 'GFP-F', 'IMP'];
  var CMP_ROWS = [
    ['Client vào', 'dòng bit tốc độ cố định (STM-N, ODU1)', 'dòng bit tốc độ cố định (STM-N, 10GBASE-R, 400GBASE-R)',
      'dòng bit tốc độ cố định bất kỳ (1000BASE-X sau TTT, 100GBASE-R, STM-1, ODUj)', 'khung Ethernet MAC (bỏ preamble, SFD, IFG)', 'dòng khối 64B/66B (FlexE client)'],
    ['Đồng hồ server', 'riêng', 'lấy từ client (× hằng số)', 'riêng', 'riêng', 'riêng (hoặc theo client, §12.2.6)'],
    ['Lệch tốc độ hấp thụ bằng', '±1 byte mỗi khung qua NJO/PJO', 'không cần: server chạy theo client', 'đổi số từ dữ liệu Cm mỗi khung, ô chèn rải đều',
      'chèn khung GFP Idle khi không có gói', 'chèn/xoá Idle 66B (có thể xoá ordered set)'],
    ['Báo cho đầu thu', 'JC ở cột 16 (biểu quyết 2/3)', 'JC luôn 00, hoặc không có JC', 'Cm + CRC-8 ở JC1–JC3; CnD + CRC-5 ở JC4–JC6', 'không cần: Idle có PLI = 0, đầu thu tự nhận ra',
      'không cần: khối Idle nhận ra theo mã điều khiển'],
    ['Chịu lệch', '≈ ±65 ppm giữa client và OPU (1 byte / 15\u00a0232): client ±45 khi OPU ±20', 'độ lệch client đi thẳng vào OTN, bù ở bước ghép sau',
      'rất rộng: chỉ cần cm ≤ P (vd. ODU0 → ODTU2.1 tới ≈\u00a0+4\u00a0199\u00a0ppm; đây là sức chứa, không phải dung sai chuẩn)',
      'không tính theo ppm: chỉ cần lưu lượng gói ≤ dung lượng', 'dựa vào Idle có sẵn trong dòng khối'],
    ['Giữ đồng hồ client', 'có', 'có', 'có (khôi phục từ Cm, ΣCnD)', 'không', 'không']
  ];
  /** Câu "Bù lệch bằng" của một phương pháp, lấy từ hàng bảng so sánh. */
  function cmpFix(m) { return CMP_ROWS[2][CMP_COLS.indexOf(m) + 1]; }
  /** Làn gói/khối: kịch bản đầu tiên của GFP-F và IMP trong dữ liệu. */
  function packetSet() {
    return ['GFP-F', 'IMP'].map(function (m) { return sortedMaps().filter(function (x) { return methodOf(x) === m; })[0]; }).filter(Boolean);
  }
  function cmpTableHtml() {
    var grp = function (i) { return i < 3 ? 'sim-cbr' : 'sim-pkt'; };
    var cells = function (fn) { return CMP_COLS.map(function (m, i) { return '<td class="' + grp(i) + '">' + fn(m, i) + '</td>'; }).join(''); };
    var links = function (m) {
      return sortedMaps().filter(function (x) { return methodOf(x) === m; }).map(function (x) {
        return '<a href="#sim/' + esc(x.id) + '">' + esc(String(x.name || x.id).replace(/\s*\([^()]*\)$/, '')) + '</a>';
      }).join('') || '—';
    };
    return '<section class="card sim-card sim-cmpcard" id="sim-cmp-tbl" aria-labelledby="sim-cmp-tbl-t"><div class="section-title"><h2 id="sim-cmp-tbl-t">Giống và khác nhau</h2></div>' +
      '<div class="tbl-wrap"><table class="values sim-cmptbl"><thead>' +
        '<tr><td></td><th colspan="3" scope="colgroup" class="sim-cbr">Chở nguyên dòng bit (CBR)</th><th colspan="2" scope="colgroup" class="sim-pkt">Chở nội dung (gói / khối)</th></tr>' +
        '<tr><th scope="col">Tiêu chí</th>' + CMP_COLS.map(function (m, i) { return '<th scope="col" class="' + grp(i) + '">' + m + '</th>'; }).join('') + '</tr></thead><tbody>' +
      CMP_ROWS.map(function (r) { return '<tr><th scope="row">' + esc(r[0]) + '</th>' + cells(function (m, i) { return esc(r[i + 1]); }) + '</tr>'; }).join('') +
      '<tr class="sim-cmpgo"><th scope="row">Xem chạy</th>' + cells(links) + '</tr></tbody></table></div>' +
      '<p><b>Giống nhau:</b> cả năm cách đều lấp vùng tải của khung server (OPU, VC hay khe FlexE) và giải cùng một bài toán: client và server khác tốc độ danh định và/hoặc khác đồng hồ.</p>' +
      '<p><b>Khác nhau cốt lõi:</b> nhóm CBR chở mọi bit nên phải chèn ô bù và báo cho đầu thu (trừ BMP vì không có gì để bù); ' +
      'nhóm gói/khối hiểu nội dung nên chỉ thêm/bớt Idle, đầu thu tự nhận ra, nhưng không giữ đồng hồ client.</p></section>';
  }

  // ---------- cặp AMP ⇄ BMP (cùng client + server) và bảng "khác nhau ở đâu" ----------
  /** Kịch bản AMP/BMP cùng client + server nhưng method kia (hoặc null). Sinh từ dữ liệu, không cứng id. */
  function pairOf(sc) {
    var m = methodOf(sc);
    if (!sc || (m !== 'AMP' && m !== 'BMP')) return null;
    var other = m === 'AMP' ? 'BMP' : 'AMP';
    return sortedMaps().filter(function (x) { return x !== sc && methodOf(x) === other && x.client === sc.client && x.server === sc.server; })[0] || null;
  }
  /** Cột (min–max) của các ô fixed stuff, ví dụ "1905–1920". */
  /** Kích thước FS thật theo dữ liệu chuẩn: số cột, số hàng, tổng byte (khung đồ chơi gộp thành 1 cột nên phải ghi rõ). */
  function fsInfo(sc) {
    var cols = 0, rows = 0, bytes = 0, R = (sc.frame && sc.frame.rows) || 4;
    (sc.fixedStuffReal || sc.fixedStuff || []).forEach(function (f) { var c = colsOf(f, 99999).length, r = rowsOf(f, R).length; cols += c; rows = Math.max(rows, r); bytes += c * r; }); // khung đồ chơi: lấy FS thật
    return { cols: cols, rows: rows, bytes: bytes };
  }
  function fsCols(sc) {
    var cs = [];
    (sc.fixedStuff || []).forEach(function (f) { cs = cs.concat(colsOf(f, 99999)); });
    if (!cs.length) return '';
    var a = Math.min.apply(null, cs), b = Math.max.apply(null, cs);
    return a === b ? String(a) : a + '–' + b;
  }
  /** Mô tả một kịch bản AMP/BMP theo các tiêu chí so sánh (chuỗi, tất cả sinh từ dữ liệu). */
  function traitsOf(sc) {
    var P = prep(sc), lock = P.locked, J = P.just || { usable: [], table: [] }, ppm = sc.ppm || {};
    var psi = (sc.oh || []).filter(function (o) { return /PSI/i.test(o.abbr || ''); })[0], pt = psi && /PT\s*(0x[0-9a-f]+)/i.exec(psi.note || '');
    var jcs = J.usable.map(function (e) { return e.jc; });
    var fsN = 0; for (var i = 0; i < P.base.length; i++) if (P.base[i] === T.FS) fsN++;
    return {
      sc: sc, P: P, method: methodOf(sc),
      clock: lock ? 'lấy từ client (bám theo client)' : 'đồng hồ riêng' + (ppm.server ? ' (±' + ppm.server + ' ppm)' : ''),
      jc: lock ? 'luôn ' + (J.fixedJc || (J.normal && J.normal.jc) || '00') : 'chạy ' + jcs.join(' / ') + ' tuỳ độ lệch',
      buf: lock ? 'đứng yên (không có gì để bù)' : 'dao động; vượt ngưỡng thì bù qua NJO/PJO',
      period: lock ? 'co giãn theo client; số ' + unitName(P) + '/khung luôn ' + n(P.n0, 0) : 'cố định (theo đồng hồ riêng); số ' + unitName(P) + '/khung đổi ' + n(P.carryMin, 0) + '…' + n(P.carryMax, 0),
      pt: pt ? pt[1].toLowerCase().replace('0x', '0x') : '',
      tol: ppm.client ? '±' + ppm.client + ' ppm' + (lock ? ' (= dung sai OPU)' : ' (server ±' + (ppm.server || 0) + ' ppm)') : '',
      fsN: fsN / P.mf, fsCols: fsCols(sc)
    };
  }
  /** Hai khung (lưới ô, vị trí NJO/PJO) có giống hệt nhau không. */
  function sameFrame(a, b) {
    if (a.P.base.length !== b.P.base.length) return false;
    for (var i = 0; i < a.P.base.length; i++) if (a.P.base[i] !== b.P.base[i]) return false;
    return true;
  }
  /** Thẻ "AMP khác BMP ở đâu" + liên kết chuyển cặp; '' nếu không phải AMP/BMP. */
  function diffHtml(sc) {
    var m = methodOf(sc);
    if (m !== 'AMP' && m !== 'BMP') return '';
    var pr = pairOf(sc), list = [sc].concat(pr ? [pr] : []).sort(function (a, b) { return methodOf(a) === 'AMP' ? -1 : methodOf(b) === 'AMP' ? 1 : 0; }).map(traitsOf);
    var rows = [['Đồng hồ server', 'clock'], ['JC (byte điều khiển chèn)', 'jc'], ['Bộ đệm client', 'buf'], ['Chu kỳ khung', 'period'], ['PT (PSI[0])', 'pt'], ['Dung sai client', 'tol']];
    var hasFs = list.some(function (t) { return t.fsN > 0; });
    var th = list.map(function (t) { return '<th' + (t.sc === sc ? ' class="sim-diffcur" aria-current="true"' : '') + '>' + esc(t.method) + (t.sc === sc ? ' (đang xem)' : '') + '</th>'; }).join('');
    var body = rows.map(function (r) {
      return '<tr><td>' + esc(r[0]) + '</td>' + list.map(function (t) { return '<td' + (t.sc === sc ? ' class="sim-diffcur"' : '') + '>' + esc(t[r[1]] || '—') + '</td>'; }).join('') + '</tr>';
    }).join('') + '<tr><td>Fixed stuff (FS)</td>' + list.map(function (t) {
      return '<td' + (t.sc === sc ? ' class="sim-diffcur"' : '') + '>' + (t.fsN > 0 ? '<b>' + esc(n(t.fsN, 0)) + ' ' + unitName(t.P) + '</b>, cột ' + esc(t.fsCols) : 'không có') + '</td>'; }).join('') + '</tr>';
    var note = '';
    if (pr) {
      var a = list[0], b = list[1];
      note = sameFrame(a, b) ?
        'Khung giống hệt nhau (cùng ' + (hasFs ? 'FS, ' : '') + 'JC, NJO, PJO) – khác nhau chỉ khi chạy: ' + (hasFs ? '' : 'không có FS nên ') + 'nhìn ảnh tĩnh của hai khung sẽ không phân biệt được AMP với BMP.' :
        'Hai khung có vị trí ô khác nhau; xem chú giải màu của từng kịch bản.';
      if (hasFs) note += ' FS là byte chèn cố định, KHÔNG liên quan đến chèn bù: có ở cả hai vì tốc độ client không lấp vừa vùng tải.';
    } else note = 'Chưa có kịch bản cùng client/server bằng phương pháp còn lại để so sánh.';
    var link = pr ? '<a class="btn btn--sm sim-pairbtn" data-simpair="' + esc(pr.id) + '" href="#sim/' + esc(pr.id) + '" title="Mở kịch bản ' + esc(nameOfUnit(sc.client)) + ' → ' + esc(nameOfUnit(sc.server)) + ' bằng ' + esc(methodOf(pr)) + ' (giữ độ lệch clock)">' +
      ico('arrow-left-right') + 'Cùng ' + esc(nameOfUnit(sc.client)) + ' → ' + esc(nameOfUnit(sc.server)) + ' bằng ' + esc(methodOf(pr)) + '</a>' : '';
    return '<section class="card sim-card sim-diff" id="sim-diff" aria-labelledby="sim-diff-t"><div class="section-title"><h2 id="sim-diff-t">' + (pr ? 'AMP khác BMP ở đâu' : 'Đặc điểm ' + esc(m)) + '</h2>' + link + '</div>' +
      '<div class="tbl-wrap"><table class="values"><thead><tr><th>Tiêu chí</th>' + th + '</tr></thead><tbody>' + body + '</tbody></table></div>' +
      '<p class="muted calc-small">' + esc(note) + '</p></section>';
  }
  /** Chuyển cặp: giữ nguyên độ lệch clock client (AMP: ppmC; BMP: ppmS, vì server bám client). */
  function seedPair(fromSc, toId) {
    var to = byId(toId); if (!to || !fromSc) return;
    var fm = methodOf(fromSc), tm = methodOf(to);
    var fp = sv.st.per[fromSc.id + (sv.mode === 'toy' ? '|toy' : '')] || {};
    var v = fm === 'AMP' ? +fp.ppmC || 0 : +fp.ppmS || 0;
    var lim = function (x, k) { var l = (to.ppm && +to.ppm[k]) || 0; return Math.max(-l, Math.min(l, x)); };
    ['', '|toy'].forEach(function (suf) {
      var q = sv.st.per[to.id + suf] || (sv.st.per[to.id + suf] = {});
      if (tm === 'AMP') { q.ppmC = lim(v, 'client'); q.ppmS = 0; } else { q.ppmC = 0; q.ppmS = lim(v, 'server'); }
      if (suf && q.size == null) { q.size = 64; q.load = 60; }
    });
    sSet();
  }

  // ---------- trạng thái người dùng ----------
  function loadSt() {
    var s = sGet() || {};
    if (typeof s !== 'object') s = {};
    s.per = s.per && typeof s.per === 'object' ? s.per : {};
    s.fps = [1, 3, 8, 20].indexOf(+s.fps) >= 0 ? +s.fps : 3;
    s.dur = DURS.map(function (d) { return d[0]; }).indexOf(+s.dur) >= 0 ? +s.dur : 1500;
    s.mode = s.mode === 'real' ? 'real' : 'toy';
    s.cmpPpm = +s.cmpPpm || 20;
    s.avgN = [8, 32, 128].indexOf(+s.avgN) >= 0 ? +s.avgN : 32;
    return s;
  }
  /** Tham số người dùng của kịch bản (tách theo chế độ: Minh hoạ có mặc định lệch ppm để thấy bù ngay). */
  function params() {
    var toy = sv.mode === 'toy', key = sv.id + (toy ? '|toy' : '');
    var fresh = !sv.st.per[key], p = sv.st.per[key] || (sv.st.per[key] = {});
    var sc = sv.sc, m = methodOf(sc), pc = (sc.ppm && +sc.ppm.client) || 0, ps = (sc.ppm && +sc.ppm.server) || 0;
    if (fresh && toy) {
      if (m === 'AMP') p.ppmC = Math.min(pc, 20);
      if (m === 'BMP') p.ppmS = Math.min(ps, 15);
      if (sc.just && sc.just.jc && sc.just.jc.sets) p.ppmC = pc;   // C-12/C-3: danh định vừa khít 1024/1432 bit → ở 0 ppm không bao giờ bù; mở ở biên cho thấy S1/S2 đổi
      p.size = 64; p.load = 60;
    }
    p.ppmC = Math.max(-pc, Math.min(pc, +p.ppmC || 0));
    p.ppmS = Math.max(-ps, Math.min(ps, +p.ppmS || 0));
    var maxLoad = m === 'GFP-F' ? 150 : 100;
    if (!(p.load >= 0 && p.load <= maxLoad)) p.load = m === 'IMP' ? 60 : 50;
    if (p.size !== 'mix' && !(+p.size > 0)) p.size = 'mix';
    return p;
  }

  // ---------- màu ----------
  function readColors() {
    var cs = getComputedStyle(document.getElementById('view-sim'));
    var g = function (k, d) { return (cs.getPropertyValue(k) || '').trim() || d; };
    sv.colors = TYPE_INFO.map(function (t) { return g('--sim-' + t.key, '#999'); });
    sv.colors.grid = g('--sim-gridline', 'rgba(0,0,0,.15)');
    sv.colors.text = g('--text', '#222');
    sv.colors.muted = g('--muted', '#667');
    sv.colors.bad = g('--sim-bad', '#e03131');
    sv.colors.conv = g('--sim-conv', '#eef1f5');
    sv.colors.surface = g('--surface', '#fff');
    sv.colors.f = [0, 1, 2, 3, 4, 5].map(function (i) { return g('--sim-f' + i, '#8ab'); });
  }
  var lumCache = {};
  /** Chữ trên ô: tối trên nền sáng, trắng trên nền tối. */
  function inkOn(col) {
    if (lumCache[col] != null) return lumCache[col];
    var m = /^#([0-9a-f]{6})$/i.exec(col), v = '#111';
    if (m) { var x = parseInt(m[1], 16), l = 0.299 * (x >> 16) + 0.587 * ((x >> 8) & 255) + 0.114 * (x & 255); v = l < 140 ? '#fff' : '#111'; }
    return (lumCache[col] = v);
  }

  // =====================================================================
  // Dựng trang
  // =====================================================================
  /** Lab chứa đơn vị unit trong palette + khung gốc nhỏ nhất của lab nhận được nó ({lab, root}) hoặc null. */
  function unitInLab(unit) {
    var M = root.TMUX || {}, TVL = root.TransViz && root.TransViz.lab;
    if (!unit || !M[unit] || !TVL) return null;
    var lab = (root.TLABS || []).filter(function (l) { return (l.palette || []).indexOf(unit) >= 0; })[0];
    if (!lab) return null;
    var r = (lab.roots || []).filter(function (x) { return M[x] && TVL.maxCount(M, x, unit) > 0; })[0];
    return r ? { lab: lab, root: r } : null;
  }
  /** Ghi trạng thái lab (cùng khoá với js/mux-lab.js): gốc + đơn vị cầm sẵn, lab dùng một lần khi mở. */
  function seedLab(labId, unit) {
    var hit = unitInLab(unit);
    if (!hit || hit.lab.id !== labId) return;
    try {
      var key = 'fs.lab.v1.' + labId, s = JSON.parse(localStorage.getItem(key) || 'null') || {};
      s.root = hit.root; s.arm = unit;
      localStorage.setItem(key, JSON.stringify(s));
    } catch (err) { /* không có localStorage: lab mở bình thường */ }
  }
  /** Preset của công cụ tính Cm (window.TCM) khớp kịch bản: preset.tmap = id, hoặc cùng method + client + server. */
  function cmPresetOf(sc) {
    var L0 = (root.TCM && root.TCM.presets) || [];
    return L0.filter(function (p) { return p.tmap === sc.id; })[0] || L0.filter(function (p) {
      return p.method === methodOf(sc) && p.server && p.server.id === sc.server && p.client && p.client.id === sc.client;
    })[0] || null;
  }
  function headHtml(sc, eyebrow, title, summary) {
    var lab = sc ? labLink(sc) : null;
    var impU = sc && sc.imp && sc.imp.otn && sc.imp.otn.id, impHit = unitInLab(impU);
    var cm = sc && cmPresetOf(sc);
    return '<section class="stack-head sim-head"><div class="head-top"><span class="eyebrow">' + esc(eyebrow) + '</span>' +
      '<h1 class="stack-title">' + esc(title) + '</h1>' +
      '<p class="stack-summary">' + esc(summary) + '</p></div>' +
      // "Xem khung …" và dòng Chuẩn nằm ở bảng chi tiết (mục Liên quan) để sơ đồ lên màn đầu
      (sc ? '<div class="toolbar sim-links">' +
        (sc.client ? '<span class="chip">client: ' + esc(nameOfUnit(sc.client)) + (sc.clientKbps ? ' · ' + esc(rate(+sc.clientKbps)) : '') + '</span>' : '') +
        (sc.server ? '<span class="chip">server: ' + esc(nameOfUnit(sc.server)) + (sc.serverPayloadKbps ? ' · tải ' + esc(rate(+sc.serverPayloadKbps)) : '') + '</span>' : '') +
        (lab ? '<a class="btn btn--sm" href="#lab/' + esc(lab.id) + '">' + ico('boxes') + 'Mở lab ' + esc(lab.name || lab.id) + '</a>' : '') +
        (impHit ? '<a class="btn btn--sm" data-simlab="' + esc(impHit.lab.id) + '" data-simunit="' + esc(impU) + '" href="#lab/' + esc(impHit.lab.id) + '">' + ico('boxes') + 'Xem ' + esc(nameOfUnit(impU)) + ' trong lab ' + esc(impHit.lab.name || impHit.lab.id) + '</a>' : '') +
        (cm ? '<a class="btn btn--sm" data-simcm="' + esc(cm.id) + '" href="#calc/cm/' + esc(cm.id) + '" title="Mở công cụ Tính Cm với kịch bản và độ lệch clock đang chọn">' + ico('sigma') + 'Tính Cm kịch bản này</a>' : '') +
        (sc.method === 'GFP-F' && root.GfpCalcView ? '<a class="btn btn--sm" data-simgfp="' + esc(sc.id) + '" href="#calc/gfp/' + esc(sc.id) + '" title="Mở công cụ Tính GFP-F với L, tải và cỡ khung đồ chơi đang chọn">' + ico('calculator') + 'Tính GFP-F kịch bản này</a>' : '') +
      '</div>' : '') +
      // VC-4-7v: hình POH từng thành viên (dùng chung với Tính GFP-F), mặc định thu gọn
      (sc && sc.server === 'vc-4-7v' && root.GfpCalc && root.GfpCalc.vcgFig ? '<details class="sim-vcg"><summary>Cột POH của VC-4-7v ở đâu? (7 VC-4, mỗi VC-4 một cột POH riêng)</summary>' + root.GfpCalc.vcgFig() + '</details>' : '') +
      '</section>';
  }
  /** Mục "Liên quan" của bảng chi tiết: khung tra cứu liên quan + chuẩn. */
  function relatedHtml(sc) {
    var fl = frameLinks(sc);
    if (!fl.length && !sc.standard) return '';
    return '<h3>Liên quan</h3>' + (fl.length ? '<ul class="plain sim-rel">' + fl.map(function (f) {
      return '<li><a href="#t/' + esc(f) + '">' + ico('grid-3x3') + 'Xem khung ' + esc((root.TFRAMES[f] || {}).name || f) + '</a></li>'; }).join('') + '</ul>' : '') +
      (sc.standard ? '<p class="muted calc-small"><b>Chuẩn:</b> ' + esc(sc.standard) + '</p>' : '');
  }
  /** Chọn kịch bản trong trang — trùng thanh trái nên chỉ hiện khi thanh trái ẩn (Mở rộng / màn hẹp), xem .nav-dup. */
  function pickerHtml() {
    var cur = sv.page === 'compare' ? 'compare' : sv.id, groups = [], by = {};
    sortedMaps().forEach(function (x) { var g = methodOf(x) === 'PDH-BIT' ? 'PDH' : methodOf(x); if (!by[g]) { by[g] = []; groups.push(g); } by[g].push(x); });
    return '<div class="toolbar nav-dup sim-pick"><label class="toolbar-label" for="sim-pick">Kịch bản</label><select id="sim-pick" data-sin="pick">' +
      (compareSet() ? '<option value="compare"' + (cur === 'compare' ? ' selected' : '') + '>' + CMP_NAME + '</option>' : '') +
      groups.map(function (g) {
        return '<optgroup label="' + esc(g) + '">' + by[g].map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === cur ? ' selected' : '') + '>' + esc(x.name || x.id) + '</option>'; }).join('') + '</optgroup>';
      }).join('') + '</select></div>';
  }
  function runLabel(on) { return on ? ico('pause') + 'Dừng' : ico('play') + 'Chạy'; }
  function runButtons(extra, back, w) {
    w = w || 'khung';
    return '<div class="toolbar sim-runbar"><button type="button" class="btn sim-run" data-sact="run" aria-pressed="false" title="Chạy / dừng hoạt ảnh">' + runLabel(false) + '</button>' +
      (back ? '<button type="button" class="btn" data-sact="back" title="Lùi về ' + w + ' trước để xem lại (nhớ tối đa ' + HIST_MAX + ' ' + w + ' gần nhất)">' + ico('step-back') + 'Lùi ' + w + '</button>' : '') +
      '<button type="button" class="btn" data-sact="step" title="' + (back ? 'Tới ' + w + ' kế tiếp (' + w + ' đã xem thì phát lại, hết thì tính ' + w + ' mới)' : 'Chạy đúng một ' + w + ' rồi dừng') + '">' + ico('step-forward') + 'Từng ' + w + '</button>' +
      '<button type="button" class="btn" data-sact="reset" title="Về khung 0, bộ đệm danh định">' + ico('rotate-ccw') + 'Đặt lại</button>' + (extra || '') + '</div>';
  }
  function durSelect() {
    return '<label class="sim-field"><span>Tốc độ hoạt ảnh</span><select data-sin="dur">' + DURS.map(function (o) {
      return '<option value="' + o[0] + '"' + (sv.st.dur === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>';
  }
  function slider(key, label, min, max, stepv, val) {
    return '<label class="sim-field sim-slider"><span>' + esc(label) + ': <b data-sval="' + key + '">' + fmtSigned(key, val) + '</b></span>' +
      '<input type="range" min="' + min + '" max="' + max + '" step="' + stepv + '" value="' + val + '" data-sin="' + key + '"></label>';
  }
  function fmtSigned(key, v) { return key === 'load' ? v + ' %' : (v > 0 ? '+' : '') + v; }
  function sizeOptions(sel, toy) {
    var g = (sv.P && sv.P.gfp) || { minEth: 64, maxEth: 1518 };
    var sizes = (toy ? [64, 128, 256, 512, 1518] : [64, 128, 512, 1518]).filter(function (x) { return x >= g.minEth && x <= g.maxEth; });
    if (sizes.indexOf(g.maxEth) < 0) sizes.push(g.maxEth);
    return '<option value="mix"' + (sel === 'mix' ? ' selected' : '') + '>Ngẫu nhiên (IMIX 64/594/1518)</option>' +
      sizes.map(function (x) { return '<option value="' + x + '"' + (+sel === x ? ' selected' : '') + '>' + x + ' byte</option>'; }).join('');
  }

  /** Nhãn tỉ lệ khung đồ chơi + mức phóng đại ppm. */
  function scaleText(P) {
    if (!P || !P.toy) return '';
    var R = P.toy.real, u = unitName(P), m = P.method;
    var s = 'Khung đồ chơi ' + P.rows + ' × ' + P.cols + ' ' + u + ' thay cho ' + (R.mf > 1 ? R.mf + ' khung × ' : '') + R.rows + ' × ' + fmtN(R.cols, 0) + (R.colStep > 1 ? ' (1 TS)' : '') + '.';
    var fr0 = R.sc.frame || {}, ohHint = fr0.ohColsToy === false ? (P.rows < R.rows ? ' Cột OH (' + (fr0.ohColLabels || []).length + ' cột POH) chỉ vẽ khi chọn cỡ ' + R.rows + ' hàng (vd ' + R.rows + ' × 32).' : ' Bên trái là ' + (fr0.ohColLabels || []).length + ' cột POH (' + (fr0.ohColLabels || []).join(' ') + '), mỗi VC-4 một cột J1…N1.') : '';
    if (m === 'GFP-F') return s + ' Khung Ethernet giữ ĐÚNG cỡ thật (64…1518 byte) nên một khung dài vắt qua nhiều khung đồ chơi.' + ohHint;
    if (P.locked && isJust(m)) return s + ' BMP không bù nên ppm không làm gì cả.';
    if (P.toyFcap) return s + ' Lệch ppm phóng đại ×' + fmtN(P.ppmScale, 0) + ' — KHÔNG đúng tỉ lệ thực; giới hạn ở mức này vì khung nhỏ chỉ còn ' + fmtN(P.Pw - P.cmNom, 2) + ' từ trống (Cm không được vượt P).';
    return s + ' Lệch ppm phóng đại ×' + fmtN(P.ppmScale, 0) + ' — KHÔNG đúng tỉ lệ thực, nhưng giữ đúng số ' + (m === 'IMP' ? 'khối Idle chèn/xoá' : m === 'GMP' ? 'từ Cm thay đổi' : 'lần bù') + ' mỗi khung như khung thật.';
  }

  function guideHtml(m, toy) {
    var g = toy ? 'Nhìn từ trái sang phải: đơn vị client chạy trên băng chuyền vào bộ đệm (thanh mức), rồi được rót vào khung server theo thứ tự truyền từng ô (khung mờ = khung trước). ' +
      'Ô màu riêng là ô đặc biệt và nhấp nháy khi đổi trạng thái; nhật ký giải thích từng khung. ' :
      'Chế độ Thực tế: lưới là toàn bộ vùng tải chuẩn (thu nhỏ, mỗi ô vẽ gộp nhiều byte) — bù chỉ đổi 1 ô trong hàng chục nghìn, nên dùng kính lúp, bộ đếm và nhật ký. ';
    var P0 = sv.P;
    if (!toy && P0 && P0.block66) g += 'Kính lúp có thêm thước khối 66B: mỗi khối là một đoạn dài 66 bit, 2 bit đầu (đậm) là sync header. ';
    var tip = P0 && P0.sc && P0.sc.sim && P0.sc.sim.tip;   // câu riêng kịch bản (vd E1 → C-12 một nhánh) thay câu chung "4 nhánh E1"
    return '<p><b>Nhìn vào đâu.</b> ' + esc(g) + esc(toy ? (P0 && P0.noJust && P0.block66 ? LOOK_66 : tip || METHOD_LOOK[m] || '') : '') + '</p>' + MODES_HELP;
  }
  var MODES_HELP = '<p><b>Minh hoạ</b>: khung nhỏ cùng luật, ppm phóng đại để thấy bù mỗi vài khung. <b>Thực tế</b>: lưới đúng kích thước chuẩn (thu nhỏ khi vẽ), kính lúp xem từng byte.</p>';

  /** Thanh chọn chế độ Minh hoạ / Thực tế. */
  function modeSeg() {
    var toy = sv.mode === 'toy';
    return '<div class="seg sim-seg" role="group" aria-label="Chế độ mô phỏng">' +
      '<button type="button" data-sact="mode" data-mode="toy" class="' + (toy ? 'is-on' : '') + '" aria-pressed="' + toy + '" title="Khung nhỏ cùng luật, ppm phóng đại để thấy bù mỗi vài khung">Minh hoạ</button>' +
      '<button type="button" data-sact="mode" data-mode="real" class="' + (!toy ? 'is-on' : '') + '" aria-pressed="' + !toy + '" title="Lưới đúng kích thước chuẩn, kính lúp xem từng byte">Thực tế</button></div>';
  }
  function scaleHtml(P) {
    return '<p class="sim-scale" data-sim="scale">' + esc(sv.mode === 'toy' ? scaleText(P) : 'Số liệu chuẩn: kích thước khung, tốc độ và ppm thật.') + '</p>';
  }

  function controlsHtml(P, toy) {
    var sc = sv.sc, m = P.method, p = params();
    var pc = (sc.ppm && +sc.ppm.client) || 0, ps = (sc.ppm && +sc.ppm.server) || 0;
    return '<section class="card sim-card sim-ctlcard" id="sim-ctl" data-zoomctl aria-labelledby="sim-ctl-t"><div class="section-title"><h2 id="sim-ctl-t">Điều khiển</h2><span class="muted" data-sim="frameno"></span>' + zoomBtn() + '</div>' +
      '<div class="toolbar sim-modebar"><span class="toolbar-label">Chế độ</span>' + modeSeg() + '</div>' + scaleHtml(P) +
      runButtons('', true, sc.frame && sc.frame.simUnit ? unitWord(P, true) : '') +
      '<div class="sim-controls">' +
        (toy ? durSelect() : '<label class="sim-field"><span>Tốc độ</span><select data-sin="fps">' + [[1, '1 khung/s'], [3, '3 khung/s'], [8, '8 khung/s'], [20, '20 khung/s']].map(function (o) {
          return '<option value="' + o[0] + '"' + (sv.st.fps === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>') +
        (m !== 'BMP' && pc ? slider('ppmC', 'Lệch clock client (ppm)', -pc, pc, 1, p.ppmC) : '') +
        (ps ? slider('ppmS', m === 'BMP' ? 'Lệch clock (client = server, ppm)' : 'Lệch clock server (ppm)', -ps, ps, ps % 1 ? 0.1 : 1, p.ppmS) : '') +
        (m === 'GFP-F' || m === 'IMP' ? slider('load', m === 'GFP-F' ? 'Tải Ethernet (%; > 100 = quá tải)' : 'Tải Ethernet (%)', 0, m === 'GFP-F' ? 150 : 100, 1, p.load) +
          '<label class="sim-field"><span>Cỡ khung Ethernet</span><select data-sin="size">' + sizeOptions(p.size, toy) + '</select></label>' : '') +
        (toy ? toyDimHtml(P) : '') +
      '</div>' + (toy ? toyNoteHtml(P) : '') + (toy && P.ppmScale > 1 && m !== 'GFP-F' && !(P.locked && isJust(m)) ? '<p class="muted calc-small" data-sim="ppmfx"></p>' : '') + '</section>';
  }

  /** Ô chọn cỡ khung đồ chơi + chú thích tỉ lệ so với khung thật (AMP/BMP/GMP/GFP-F, chế độ Minh hoạ). */
  function toyDimHtml(P) {
    var list = TOY_DIMS[P.method];
    if (!list || !P.toy) return '';
    var cur = P.rows + 'x' + P.cols;
    return '<label class="sim-field"><span>Cỡ khung đồ chơi</span><select data-sin="toydim">' + list.map(function (d) {
      var v = d[0] + 'x' + d[1];
      return '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + d[0] + ' × ' + d[1] + ' (' + d[0] * d[1] + ' ' + unitName(P) + ')</option>';
    }).join('') + '</select></label>';
  }
  function toyNoteHtml(P) {
    if (!TOY_DIMS[P.method] || !P.toy) return '';
    return '<p class="muted calc-small" data-sim="toynote">1 khung đồ chơi = ' + fmtN(P.cap, 0) + ' B; khung thật = ' + fmtN(P.toy.realCap, 0) + ' B (×' + fmtN(P.toy.realCap / P.cap, 1) + ')</p>';
  }

  // "Phóng to sơ đồ" (zoom-in) chỉ phóng khối mô phỏng — khác "Mở rộng" toàn cục (maximize-2) ở thanh trên
  function zoomBtn() { return '<button type="button" class="btn btn--sm sim-zoombtn" data-sact="zoom" title="Phóng to khối mô phỏng ra toàn cửa sổ (Esc để thu nhỏ)">' + ico('zoom-in') + 'Phóng to sơ đồ</button>'; }
  function logBox() { return '<section class="sim-logbox" id="sim-log" aria-labelledby="sim-log-t"><h3 id="sim-log-t">Nhật ký sự kiện</h3><ol class="sim-log" data-sim="log"></ol></section>'; }
  /** Mục lục trang (thanh trái): chỉ các phần có trong trang này. */
  function setToc(list) {
    if (!root.FSToc) return;
    root.FSToc.set(list.filter(function (t) { return document.getElementById(t.id); }));
  }

  function build() {
    var sc = sv.sc, P = sv.P, m = P.method, toy = sv.mode === 'toy';
    var html = headHtml(sc, 'Mô phỏng ánh xạ · ' + (m === 'PDH-BIT' ? 'PDH chèn bit' : m), sc.name || sc.id, sc.summary || METHOD_HINT[m] || '') +
      pickerHtml() +
      (P.errors.length ? '<div class="alert alert--warn">' + ico('triangle-alert') + ' ' + P.errors.map(esc).join('<br>') + '</div>' : '');
    // ≥ 1100 px: [sơ đồ | điều khiển + nhật ký + bộ đếm]; hẹp: điều khiển → sơ đồ → nhật ký → bộ đếm (CSS order)
    html += '<div class="page-grid sim-duo">';
    if (toy) {
      html += '<section class="card sim-card sim-stagecard sim-main" id="sim-stage" aria-labelledby="sim-stage-t"><div class="section-title"><h2 id="sim-stage-t">Băng chuyền → bộ đệm → khung</h2><span class="muted" data-sim="gridcap"></span></div>' +
        '<div class="sim-stagewrap"><div class="sim-stage"><canvas class="sim-stagecv" data-sim="stage" role="img" aria-label="Hoạt ảnh: client vào bộ đệm rồi lấp khung server"></canvas>' +
        '<p class="sim-caption" data-sim="caption" aria-live="polite"></p>' + (m === 'GMP' ? '<p class="sim-sd" data-sim="sd"></p>' : '') + '</div></div>' +
        '<ul class="sim-legend" data-sim="legend"></ul></section>';
    } else {
      html += '<section class="card sim-card sim-gridcard sim-main" id="sim-grid" aria-labelledby="sim-grid-t"><div class="section-title"><h2 id="sim-grid-t">Vùng tải một khung server</h2><span class="muted" data-sim="gridcap"></span></div>' +
        '<div class="sim-gridwrap"><div class="sim-oh" data-sim="oh" aria-label="Overhead điều khiển ánh xạ"></div>' +
        '<div class="sim-canvas-wrap"><canvas class="sim-canvas" data-sim="grid" role="img" aria-label="Lưới vùng tải thu nhỏ"></canvas>' +
        '<div class="sim-axis muted" data-sim="axis"></div></div></div>' +
        '<div class="sim-zoomhead"><span><b>Kính lúp</b> <span class="muted" data-sim="zoomlbl"></span></span>' +
        '<input type="range" min="0" max="1000" step="1" value="' + Math.round(sv.zoom * 1000) + '" data-sin="zoom" aria-label="Vị trí kính lúp"></div>' +
        '<canvas class="sim-zoom" data-sim="zoom" role="img" aria-label="Phóng to từng ô"></canvas>' +
        '<ul class="sim-legend" data-sim="legend"></ul>' +
      '</section>';
    }
    html += '<div class="sim-side">' + controlsHtml(P, toy) + logBox() +
      '<section class="card sim-card sim-cntcard" id="sim-cnt" aria-labelledby="sim-cnt-t"><div class="section-title"><h2 id="sim-cnt-t">Bộ đếm</h2></div>' +
        '<div class="stats" data-sim="stats"></div>' +
        (m === 'GFP-F' ? '' : '<div class="sim-timeline"><span class="muted calc-small" data-sim="tlabel"></span><canvas class="sim-hist" data-sim="hist" role="img" aria-label="Dòng thời gian các khung gần nhất"></canvas></div>') +
      '</section></div>';
    // thẻ riêng cho 6 byte JC: hàng mới chiếm cả bề ngang (rộng), ngay sau sơ đồ (hẹp, theo CSS order)
    if (m === 'GMP' && !toy) html += '<section class="card sim-card sim-jccard span-all" id="sim-jc" aria-labelledby="sim-jc-t"><div class="section-title"><h2 id="sim-jc-t">Overhead GMP: 6 byte JC</h2>' +
      '<span class="muted">' + (P.mf > 1 ? 'đa khung' : 'khung') + ' đang xem · bit 1 = MSB, gửi trước</span></div><div class="sim-jcbits" data-sim="jcbits"></div></section>';
    html += '</div>';
    html += loadCardHtml(m);
    html += diffHtml(sc);
    if (m !== 'PDH-BIT' && !/^vc-/.test(sc.server || '')) html += ohColsBox(m, !!(P.noJust && P.block66));   // cột 15–16 OPU OH không liên quan PDH/SDH
    html += '<section class="card sim-card" id="sim-steps" aria-labelledby="sim-steps-t"><div class="section-title"><h2 id="sim-steps-t">Từng bước (theo chuẩn)</h2></div>' +
        (sc.steps && sc.steps.length ? '<ol class="sim-steps">' + sc.steps.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ol>' : '<p class="muted">' + esc(hintOf(P)) + '</p>') +
        (sc.note ? '<p class="note calc-note">' + esc(sc.note) + '</p>' : '') +
      '</section>';
    $('#view-sim').innerHTML = html;
    readColors();
    renderDetail(sv.realP);
    if (window.FSHelp) FSHelp.set('sim', 'Cách đọc', guideHtml(m, toy));
    updatePpmFx();
    setToc([{ id: toy ? 'sim-stage' : 'sim-grid', label: toy ? 'Băng chuyền → khung' : 'Vùng tải khung server' }, { id: 'sim-jc', label: 'Overhead GMP: 6 byte JC' }, { id: 'sim-ctl', label: 'Điều khiển' },
      { id: 'sim-log', label: 'Nhật ký sự kiện' }, { id: 'sim-cnt', label: 'Bộ đếm' }, { id: 'sim-load', label: 'Tải từng khung' },
      { id: 'sim-diff', label: pairOf(sc) ? 'AMP khác BMP ở đâu' : 'Đặc điểm ' + m }, { id: 'sim-ohc', label: 'Cột 15–16 (OPU OH)' }, { id: 'sim-steps', label: 'Từng bước theo chuẩn' }]);
  }

  /**
   * Thẻ "Tải của từng khung server" (GFP-F có biểu đồ cột; IMP chỉ có số đo): tải khung này, tải trung bình N khung, tải đặt.
   * Mục đích: tải % là trung bình dài hạn, còn từng khung lúc đầy lúc rỗng vì Ethernet đến theo gói.
   */
  function loadCardHtml(m) {
    if (m !== 'GFP-F' && m !== 'IMP') return '';
    var gfp = m === 'GFP-F';
    return '<section class="card sim-card sim-loadcard" id="sim-load" aria-labelledby="sim-load-t"><div class="section-title"><h2 id="sim-load-t">' + (gfp ? 'Tải của từng khung server' : 'Tải khối của từng khung server') + '</h2>' +
      '<label class="sim-field sim-avgn"><span>Trung bình trên</span><select data-sin="avgN">' + [8, 32, 128].map(function (v) {
        return '<option value="' + v + '"' + (sv.st.avgN === v ? ' selected' : '') + '>' + v + ' khung gần nhất</option>'; }).join('') + '</select></label></div>' +
      '<div class="stats sim-meter" data-sim="meterv" aria-live="off"></div>' +
      '<p class="sim-loadnote">' + (gfp ? 'Tải % là trung bình dài hạn; Ethernet đến theo gói nên từng khung lúc đầy lúc rỗng — khác AMP/GMP nơi client đổ đều.' :
        'Tải % là trung bình dài hạn; khối gói đến theo cụm nên số khối dữ liệu mỗi khung dao động quanh mức đặt — khác AMP/GMP nơi client đổ đều.') + '</p>' +
      (gfp ? '<div class="sim-timeline"><span class="muted calc-small" data-sim="tlabel"></span><canvas class="sim-hist" data-sim="hist" role="img" aria-label="Biểu đồ cột: phần trăm vùng tải được lấp của từng khung server gần nhất"></canvas>' +
        '<ul class="sim-legend"><li><span class="sim-sw" style="background:var(--sim-data)"></span> byte GFP (header + dữ liệu)</li>' +
        '<li><span class="sim-sw" style="background:var(--sim-gidle)"></span> GFP Idle</li><li><span class="sim-sw" style="background:var(--sim-bad)"></span> có khung bị rớt</li>' +
        '<li><span class="sim-sw" style="background:var(--sim-jdata)"></span> đường đứt: mức kỳ vọng ở tải đặt</li><li><span class="sim-sw" style="background:var(--sim-jstuff)"></span> đường cam: trung bình trượt</li></ul></div>' : '') +
      '</section>';
  }

  /** Hộp "Cột 15–16 (OPU OH) tuỳ kiểu ánh xạ": 4 dòng, tô dòng của phương pháp đang xem (m = '' → không tô). */
  function ohColsBox(m, p66) {
    var rows = [
      { k: 'BMP66', a: 'BMP khối 66B (400GBASE-R → OPUflex)', t: 'Cột 15: RES ×3 (hàng 1–3) + PSI (hàng 4). Cột 16: RES ×4. Không có JC, NJO, PJO (G.709 §17.13): đồng hồ OPUflex lấy thẳng từ client nên không bao giờ phải bù.' },
      { k: 'AMP BMP', a: 'AMP / BMP (CBR 2G5–10G)', t: 'Cột 15: RES (hàng 1–3) + PSI (hàng 4). Cột 16: JC ×3 (bit 7–8, biểu quyết 2/3) + NJO (hàng 4). PJO ở cột 17 hàng 4 (trong vùng tải).' },
      { k: 'GMP', a: 'GMP', t: 'Cột 15: JC4 · JC5 (ΣCnD) · JC6 (CRC-5), hàng 4 PSI. Cột 16: JC1 (Cm bit 1–8) · JC2 (Cm bit 9–14 + II/DI) · JC3 (CRC-8). Không có NJO/PJO; byte chèn rải đều trong vùng tải.' },
      { k: 'GFP-F', a: 'GFP-F', t: 'Cột 15: PSI (hàng 4) + RES; cột 16: RES. Không có JC: tốc độ khớp bằng khung Idle GFP.' },
      { k: 'ODU', a: 'Ghép ODU (ODTU)', t: 'Cột 15–16 là TSOH: mang JC1–JC6 của từng TS (khe nhánh) theo GMP/AMP của ODTU, lặp theo MFAS.' }
    ];
    var cur = p66 ? 'BMP66' : m === 'AMP' || m === 'BMP' ? 'AMP BMP' : m === 'GMP' ? 'GMP' : m === 'GFP-F' ? 'GFP-F' : '';
    return '<section class="card sim-card sim-ohcols" id="sim-ohc" aria-labelledby="sim-ohc-t"><div class="section-title"><h2 id="sim-ohc-t">Cột 15–16 (OPU OH) tuỳ kiểu ánh xạ</h2></div>' +
      '<p class="muted calc-small">Cùng vị trí cột 15–16 nhưng ý nghĩa ô đổi theo cách ánh xạ — vì vậy khung OTU2 (vẽ theo AMP) và mô phỏng GMP trông khác nhau mà đều đúng.</p>' +
      '<div class="tbl-wrap"><table class="values"><thead><tr><th>Kiểu ánh xạ</th><th>Nội dung cột 15–16</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr' + (r.k === cur ? ' class="sim-ohcur" aria-current="true"' : '') + '><td><b>' + esc(r.a) + '</b></td><td>' + esc(r.t) + '</td></tr>'; }).join('') +
      '</tbody></table></div></section>';
  }

  function buildCompare() {
    var set = compareSet(), gmp = set[2];
    var lane = function (L, i) {
      var sc = L.sc, m = methodOf(sc);
      return '<section class="card sim-lane" aria-label="' + esc(sc.name) + '"><div class="sim-lane-h"><b>' + esc(m) + '</b> <a href="#sim/' + esc(sc.id) + '">' + esc(sc.name) + '</a></div>' +
        '<p class="sim-fix"><b>Bù lệch bằng: ' + esc(cmpFix(m)) + '</b></p>' +
        '<p class="muted calc-small" data-lane-sc="' + i + '"></p>' +
        (sc === gmp ? '<p class="muted calc-small">G.709 không có GMP cho STM-16 → dùng kịch bản GMP gần nhất.</p>' : '') +
        '<canvas class="sim-stagecv" data-lane-cv="' + i + '" role="img" aria-label="Hoạt ảnh ' + esc(m) + '"></canvas>' +
        '<p class="sim-caption" data-lane-st="' + i + '"></p><ol class="sim-log sim-minilog" data-lane-log="' + i + '"></ol></section>';
    };
    var group = function (id, title, from, to) {
      return '<h2 class="sim-cmpgrp" id="' + id + '">' + title + '</h2><div class="sim-cmp">' + sv.lanes.slice(from, to).map(function (L, i) { return lane(L, from + i); }).join('') + '</div>';
    };
    var html = headHtml(null, 'Mô phỏng ánh xạ · So sánh', CMP_NAME, 'Năm cách đưa client vào server, đặt cạnh nhau: bảng trước, hoạt ảnh sau.') +
      pickerHtml() +
      cmpTableHtml() +
      '<section class="card sim-card sim-ctlcard sim-ctlcard--row" id="sim-cmp-ctl" data-zoomctl aria-labelledby="sim-cmp-ctl-t"><div class="section-title"><h2 id="sim-cmp-ctl-t">Điều khiển chung</h2><span class="muted" data-sim="frameno"></span>' + zoomBtn() + '</div>' +
        '<div class="sim-controls">' + runButtons('', true) + durSelect() + slider('cmpPpm', 'Lệch clock client (ppm, mọi làn)', -45, 45, 1, sv.st.cmpPpm) + '</div>' +
        '<p class="muted calc-small">Khung đồ chơi thu nhỏ; đồng hồ server giữ danh định. Mỗi làn phóng đại ppm theo kích thước khung thật của nó (ghi ở đầu làn) nên số lần bù mỗi khung giống thực tế.</p></section>' +
      '<div class="sim-cmpwrap" id="sim-lanes">' + group('sim-g-cbr', 'CBR — cùng độ lệch clock', 0, set.length) +
        group('sim-g-pkt', 'Gói / khối — tải Ethernet 60 %', set.length, sv.lanes.length) + '</div>' + ohColsBox('');
    $('#view-sim').innerHTML = html;
    readColors();
    sv.lanes.forEach(function (L, i) {
      var e = $('#view-sim [data-lane-sc="' + i + '"]');
      if (e) e.textContent = L.P.method === 'GFP-F' ? 'khung Ethernet 64 byte · lệch ppm không ảnh hưởng' : 'ppm ×' + fmtN(L.P.ppmScale, 0) + ' · ' + (L.P.locked ? 'server bám client' : 'đồng hồ riêng');
    });
    document.getElementById('detail').innerHTML = '<div class="detail-card"><span class="eyebrow">So sánh</span><h2>' + CMP_COLS.join(' · ') + '</h2>' +
      CMP_COLS.map(function (k) { return '<p><b>' + k + '</b>: ' + esc(METHOD_HINT[k]) + '</p>'; }).join('') + '</div>';
    if (window.FSHelp) FSHelp.set('sim', 'Cách đọc',
      '<p><b>Nhìn vào đâu.</b> Đọc bảng theo cột, rồi xem làn tương ứng. Nhóm CBR: kéo thanh ppm, <b>AMP</b> để bộ đệm trôi tới ngưỡng rồi bù 1 byte (JC đổi); ' +
      '<b>BMP</b> bộ đệm đứng yên, JC luôn 00; <b>GMP</b> đổi Cm và rải ô chèn đều. Nhóm gói/khối: <b>GFP-F</b> chèn GFP Idle giữa các khung Ethernet; <b>IMP</b> chèn/xoá khối Idle 66B.</p>');
    setToc([{ id: 'sim-cmp-tbl', label: 'Bảng so sánh' }, { id: 'sim-cmp-ctl', label: 'Điều khiển chung' }, { id: 'sim-g-cbr', label: 'Làn CBR' },
      { id: 'sim-g-pkt', label: 'Làn gói / khối' }, { id: 'sim-ohc', label: 'Cột 15–16 (OPU OH)' }]);
  }

  function updatePpmFx() {
    var el = $('#view-sim [data-sim="ppmfx"]');
    if (!el || !sv.P || !sv.P.toy) return;
    var p = params(), k = sv.P.ppmScale, eff = ((ppmRatio(p, sv.P) - 1) * 100);
    el.textContent = 'Trên khung đồ chơi: lệch ' + fmtSigned('x', p.ppmC) + '/' + fmtSigned('x', p.ppmS) + ' ppm × ' + fmtN(k, 0) + ' → client ' + (eff >= 0 ? 'nhanh' : 'chậm') + ' hơn ' + fmtN(Math.abs(eff), 2) + ' %.';
  }

  /** Panel bên phải: ý nghĩa phương pháp + bảng JC / công thức GMP / tham số GFP / IMP (luôn theo số liệu chuẩn). */
  function renderDetail(P) {
    var sc = P.sc, m = P.method, h = '';
    h += '<div class="detail-card"><span class="eyebrow">Mô phỏng ánh xạ</span><h2>' + esc(m === 'PDH-BIT' ? 'Chèn bit PDH' : m) + '</h2><p>' + esc(hintOf(P)) + '</p>' + relatedHtml(sc);
    if (P.noJust) h += '<p class="opu-note"><b>Không có JC.</b> G.709 §17.13: bộ ánh xạ "không sinh tín hiệu điều khiển chèn" — nên mô phỏng không có hộp JC/NJO/PJO và không có bảng JC.</p>';
    if (P.just && P.just.table.length) {
      h += '<h3>Bảng JC</h3><div class="tbl-wrap"><table class="values"><thead><tr><th>' + esc(P.just.sets ? P.just.sets.map(function (x) { return x.name; }).join(' ') : 'JC') + '</th><th>' + esc(oppAbbr(P.just.opp[0] || { key: 'njo' })) + '</th><th>' + esc(oppAbbr(P.just.opp[1] || { key: 'pjo' })) + '</th><th>Ý nghĩa</th></tr></thead><tbody>' +
        P.just.table.map(function (e) { return '<tr' + (e.never ? ' class="is-off"' : '') + '><td><code>' + esc(e.jc) + '</code></td><td>' + esc(e.njo) + '</td><td>' + esc(e.pjo) + '</td><td>' + esc(e.meaning) + '</td></tr>'; }).join('') +
        '</tbody></table></div>';
      if (P.just.jc) h += '<p class="muted calc-small">JC ở ' + esc(jcPlace(P.just.jc)) + (P.just.jc.vote ? ' — biểu quyết ' + esc(P.just.jc.vote) : '') + '. ' + esc(P.just.jc.note || '') + '</p>';
      P.just.opp.forEach(function (q) { if (q.note) h += '<p class="muted calc-small"><b>' + esc(oppAbbr(q)) + '</b> (hàng ' + q.row + ', cột ' + q.col + '): ' + esc(q.note) + '</p>'; });
    }
    if (m === 'GMP') {
      var g = sc.gmp || {}, rg = gmpRange(P);
      h += '<dl class="kv"><dt>P (từ / ' + (P.mf > 1 ? 'đa khung ' + P.mf : 'khung') + ')</dt><dd>' + esc(n(P.Pw, 0)) + ' từ × ' + P.wb + ' byte' + (g.word ? ' (' + esc(g.word) + ')' : '') + '</dd>' +
        '<dt>Cm danh định</dt><dd>' + esc(n(P.cmNom, 3)) + '</dd><dt>Cm trong dải ppm</dt><dd>' + esc(n(rg.min, 0)) + ' … ' + esc(n(rg.max, 0)) + '</dd>' +
        (g.formula ? '<dt>Công thức</dt><dd>' + esc(g.formula) + '</dd>' : '') + '<dt>Rải đều</dt><dd>' + esc(g.sigmaDelta || 'từ j là dữ liệu nếu (j × Cm) mod P < Cm') + '</dd>' +
        (g.jc && g.jc.cm ? '<dt>Cm truyền ở</dt><dd>' + esc(jcPlace(g.jc.cm)) + ' (' + P.cnBits + ' bit) — ' + esc(g.jc.cm.note || '') + '</dd>' : '') +
        (g.jc && g.jc.cnd ? '<dt>ΣCnD</dt><dd>' + esc(jcPlace(g.jc.cnd)) + ' — ' + esc(g.jc.cnd.note || '') + (g.cndUsed === false ? ' (không dùng ở kịch bản này)' : '') + '</dd>' : '') +
        (g.appliesTo ? '<dt>Cm áp dụng cho</dt><dd>' + esc(g.appliesTo) + '</dd>' : '') + '</dl>';
      if (g.iiDi && g.iiDi.length) h += '<h3>Báo thay đổi Cm (II/DI)</h3><div class="tbl-wrap"><table class="values"><thead><tr><th>Đổi</th><th>II</th><th>DI</th><th>Ý nghĩa</th></tr></thead><tbody>' +
        g.iiDi.map(function (x) { return '<tr data-cmchg="' + esc(x.change) + '"><td>' + esc(x.change) + '</td><td>' + esc(x.ii) + '</td><td>' + esc(x.di) + '</td><td>' + esc(x.meaning) + '</td></tr>'; }).join('') + '</tbody></table></div>';
    }
    if (P.block66) h += block66Html(P.block66);
    if (m === 'GFP-F') {
      var f = P.gfp;
      h += '<dl class="kv"><dt>Core header</dt><dd>' + f.core + ' B (PLI + cHEC)</dd><dt>Payload header</dt><dd>' + f.type + ' B (Type + tHEC)</dd>' +
        (f.ext ? '<dt>Extension</dt><dd>' + f.ext + ' B</dd>' : '') + '<dt>pFCS</dt><dd>' + (f.fcs ? f.fcs + ' B' : 'không') + '</dd><dt>GFP Idle</dt><dd>' + f.idle + ' B (PLI = 0)</dd>' +
        '<dt>Khung Ethernet</dt><dd>' + f.minEth + '–' + f.maxEth + ' B (bỏ preamble ' + f.pre + ' + IFG ' + f.ifg + ')</dd>' +
        (sc.gfp && sc.gfp.type ? '<dt>Type</dt><dd>' + esc(sc.gfp.type) + '</dd>' : '') +
        (sc.gfp && sc.gfp.fullLoad ? '<dt>Tải đầy</dt><dd>khung 1518: ' + esc(n(sc.gfp.fullLoad.L1518 * 100, 2)) + '% · khung 64: ' + esc(n(sc.gfp.fullLoad.L64 * 100, 2)) + '% dung lượng</dd>' : '') + '</dl>' +
        (sc.gfp && sc.gfp.rule ? '<p class="muted calc-small">' + esc(sc.gfp.rule) + '</p>' : '');
    }
    if (m === 'IMP') {
      h += '<dl class="kv"><dt>Khối</dt><dd>' + P.block + ' bit (64B/66B)</dd><dt>Khối / khung server</dt><dd>' + esc(n(P.blocksExact, 3)) + '</dd>' +
        '<dt>Bù tốc độ</dt><dd>' + esc((sc.imp && sc.imp.idle) || 'chèn/xoá khối Idle') + '</dd>' +
        (sc.imp && sc.imp.where ? '<dt>Ở đâu</dt><dd>' + esc(sc.imp.where) + '</dd>' : '') +
        (sc.imp && sc.imp.nominalDeletePerFrame != null ? '<dt>Danh định</dt><dd>' + (sc.imp.nominalDeletePerFrame >= 0 ? 'xoá ' : 'chèn ') + esc(n(Math.abs(sc.imp.nominalDeletePerFrame), 3)) + ' khối/khung (' + esc(n(sc.imp.nominalPpm, 1)) + ' ppm)</dd>' : '') + '</dl>' +
        (sc.imp && sc.imp.otn && sc.imp.otn.note ? '<p class="muted calc-small"><b>Trong OTN:</b> ' + esc(sc.imp.otn.note) + '</p>' : '');
    }
    if (sc.ppm && sc.ppm.note) h += '<p class="muted calc-small"><b>Dung sai:</b> client ±' + esc(sc.ppm.client) + ' ppm, server ±' + esc(sc.ppm.server) + ' ppm. ' + esc(sc.ppm.note) + '</p>';
    if (sc.frame && sc.frame.note) h += '<p class="muted calc-small"><b>Lưới:</b> ' + esc(sc.frame.note) + '</p>';
    if (P.ohOut.length || (sc.oh || []).length) {
      h += '<h3>Overhead liên quan</h3><ul class="plain calc-small">' + (sc.oh || []).map(function (o) { return '<li><b>' + esc(o.abbr || 'OH') + '</b> ' + esc(placeText(o)) + (o.note ? ' — ' + esc(o.note) : '') + '</li>'; }).join('') + '</ul>';
    }
    h += '</div>';
    document.getElementById('detail').innerHTML = h;
  }
  /** Panel khối 66B: quy tắc căn 2 bit, bộ xáo trộn, khối RC và chuỗi tốc độ (theo sc.block66). */
  function block66Html(B) {
    var rc = B.rc || {}, h = '<h3>Khối 66B trong vùng tải</h3><dl class="kv">' +
      '<dt>Khối</dt><dd>' + esc(B.bits) + ' bit = 2 bit sync header + 64 bit; ' + esc(n(B.perFrame, 3)) + ' khối / khung</dd>' +
      '<dt>Chu kỳ lặp</dt><dd>' + esc(B.cycleFrames) + ' khung = ' + esc(n(B.cycleBlocks, 0)) + ' khối (mẫu ranh giới lặp lại)</dd>' +
      (B.scrambler ? '<dt>Xáo trộn</dt><dd>' + esc(B.scrambler) + '</dd>' : '') + '</dl>' +
      (B.rule ? '<p class="muted calc-small"><b>Quy tắc:</b> ' + esc(B.rule) + '</p>' : '');
    if (rc.note) h += '<p class="muted calc-small"><b>Khối RC:</b> ' + esc(rc.note) + (rc.rc0Hex ? ' RC0 = ' + esc(rc.rc0Hex) + '; RC1 = ' + esc(rc.rc1Hex) + '.' : '') + '</p>';
    if (B.chain && B.chain.length) {
      h += '<h3>Chuỗi tốc độ</h3><ol class="plain calc-small">' + B.chain.map(function (c) {
        return '<li>' + esc(c.label) + ' — <b>' + esc(rate(c.kbps)) + '</b>' + (c.ratio ? ' <span class="muted">(× ' + esc(c.ratio[0]) + '/' + esc(c.ratio[1]) + ')</span>' : '') + '</li>';
      }).join('') + '</ol>';
    }
    return h;
  }
  function jcPlace(jc) {
    if (Array.isArray(jc.sets)) return jc.sets.map(function (s) { return s.name + ': ' + (s.cells || []).map(function (rc) { return 'hàng ' + rc[0] + ' bit ' + rc[1]; }).join(', '); }).join('; ');
    var rows = [].concat(jc.rows || []).join(', '), bits = [].concat(jc.bits || []).join(', ');
    return 'hàng ' + rows + (jc.col ? ', cột ' + jc.col : '') + (bits ? ', bit ' + bits : '');
  }

  // =====================================================================
  // Làn mô phỏng (chế độ Minh hoạ + so sánh): trạng thái + chuỗi ô theo thứ tự truyền
  // =====================================================================
  function makeLane(sc, dimOpt) {
    var P = prepToy(sc, dimOpt), fr = sc.frame || {};
    var L = { sc: sc, P: P, ohCols: [] };
    if (P.method !== 'IMP' && Array.isArray(fr.ohCols)) L.ohCols = fr.ohCols.map(Number).filter(function (c) { return c < P.col0; }).sort(function (a, b) { return a - b; });
    // vị trí trong thứ tự lấp (để tính từ GMP j của ô)
    L.orderPos = new Int32Array(P.dRows * P.cols); L.orderPos.fill(-1);
    P.order.forEach(function (ix, k) { L.orderPos[ix] = k; });
    laneReset(L);
    return L;
  }
  function laneReset(L) { L.S = create(L.P, 12345); L.cur = null; L.prev = null; L.seq = null; L.prevSeq = null; L.log = []; L.hist = []; L.hpos = -1; L.live = null; }
  // Lịch sử khung của làn: lùi/tiến chỉ phát lại kết quả đã tính; L.live = S thật khi đang xem khung cũ
  function laneSnap(L) { return { S: cloneS(L.S), cur: L.cur, prev: L.prev, seq: L.seq, prevSeq: L.prevSeq, log: L.log.slice() }; }
  function laneShow(L, i) {
    var h = L.hist[i]; if (!h) return;
    if (i === L.hist.length - 1) { if (L.live) { L.S = L.live; L.live = null; } }
    else { if (!L.live) L.live = L.S; L.S = h.S; }
    L.hpos = i; L.cur = h.cur; L.prev = h.prev; L.seq = h.seq; L.prevSeq = h.prevSeq; L.log = h.log.slice();
  }
  function laneAdvance(L, o) {
    if (L.hpos < L.hist.length - 1) { laneShow(L, L.hpos + 1); return; }
    var res = step(L.S, o);
    L.prev = L.cur; L.prevSeq = L.seq; L.cur = res;
    L.seq = buildSeq(L, res, L.prevSeq);
    L.log.unshift({ text: describe(L.P, res), kind: logKind(L.P, res) });
    if (L.log.length > 40) L.log.pop();
    L.hist.push(laneSnap(L));
    if (L.hist.length > HIST_MAX) L.hist.shift();
    L.hpos = L.hist.length - 1;
  }

  /** Ô OH (ngoài vùng tải) tại hàng r, cột chuẩn c: JC/NJO (AMP/BMP), JC1–6 (GMP), PSI/RES… */
  function ohCellInfo(sc, r, c) {
    var J = sc.just, g = sc.gmp, i;
    if (J && J.jc && +J.jc.col === c && (i = listOf(J.jc.rows, 99).indexOf(r)) >= 0) return { kind: 'jc', i: i };
    if (J && J.njo && +J.njo.row === r && +J.njo.col === c) return { kind: 'njo' };
    if (g && g.jc && g.jc.cm && +g.jc.cm.col === c && (i = listOf(g.jc.cm.rows, 99).indexOf(r)) >= 0) return { kind: 'cm', i: i };
    if (g && g.jc && g.jc.cnd && +g.jc.cnd.col === c && (i = listOf(g.jc.cnd.rows, 99).indexOf(r)) >= 0) return { kind: 'cnd', i: i };
    var hit = (sc.oh || []).filter(function (o) { return rowsOf(o, 99).indexOf(r) >= 0 && colsOf(o, 9999).indexOf(c) >= 0; })[0];
    return { kind: 'oh', abbr: hit ? hit.abbr || '' : '' };
  }
  /** Nhãn ô OH trong lưới (PDH: bit FAS từ note "1111010000"). */
  function inGridOhLabel(sc, r, c) {
    var o = (sc.oh || []).filter(function (x) { return rowsOf(x, 99).indexOf(r) >= 0 && colsOf(x, 9999).indexOf(c) >= 0; })[0];
    if (!o) return '';
    var cs = colsOf(o, 9999), k = cs.indexOf(c);
    if (/^[01]+$/.test(String(o.note || '')) && String(o.note).length === cs.length) return String(o.note).charAt(k);
    return k === 0 ? (o.abbr || '') : '';
  }

  var SPECIAL = {}; [T.JDATA, T.JSTUFF, T.GSTUFF, T.BINS, T.JC].forEach(function (t) { SPECIAL[t] = 1; });

  /**
   * Chuỗi ô theo THỨ TỰ TRUYỀN của một khung: mỗi hàng gồm cột OH (15, 16) rồi vùng tải; IMP theo cột (thứ tự lịch).
   * Mỗi ô: x, y (ô hiển thị), t (loại), id (số thứ tự đơn vị client — để màu chảy liên tục từ băng chuyền vào khung),
   * fid (khung Ethernet / gói), lab, fl (nhấp nháy vì đổi trạng thái so với khung trước).
   */
  function buildSeq(L, res, prevSeq) {
    var P = L.P, sc = P.sc, m = P.method, ohc = L.ohCols, nx = ohc.length + P.cols, items = [], byPos = new Array(nx * P.dRows);
    var uid = res.s0 || 0, wantId = isJust(m) || m === 'GMP', jcStr = String(res.jc || ''), lastF = -2;
    var njoOpp = res.opp ? res.opp.filter(function (q) { return q.key === 'njo'; })[0] : null;
    var oppByCell = {}; if (P.just) P.just.opp.forEach(function (q) { if (q.cell >= 0) oppByCell[q.cell] = oppAbbr(q); });
    var jcRows = P.just && P.just.jc ? listOf(P.just.jc.rows, P.rows) : [];
    function push(it) { items.push(it); byPos[it.y * nx + it.x] = it; }
    function ohItem(y, k) {
      var r = (y % (P.rowMod || P.rows)) + 1, inf = ohCellInfo(sc, r, ohc[k]), it = { x: k, y: y, t: T.OH, id: -1, fid: -1, lab: inf.abbr || '', oh: 1 };
      if (inf.kind === 'jc') {
        var jj = sc.just.jc;
        it.t = T.JC; it.lab = m === 'PDH-BIT' ? 'Cj' : 'JC'; it.val = jcStr;
        it.lab2 = m === 'PDH-BIT' ? 'Cj · biểu quyết ' + (jj.vote || '2/3') : 'bit ' + (jj.bits || [7, 8]).join('–') + ' · biểu quyết ' + (jj.vote || '2/3');
      }
      else if (inf.kind === 'njo') { var dat = !!(njoOpp && njoOpp.data); it.t = dat ? T.JDATA : T.JSTUFF; it.lab = 'NJO'; it.lab2 = 'cơ hội chèn âm'; if (dat) it.id = ++uid; }
      else if (inf.kind === 'cm') {
        // Cm không nằm "trần" trong ô: JC1 = Cm bit 1–8, JC2 = Cm bit 9–cnBits + II/DI, JC3 = CRC-8; giá trị Cm hiện ở dòng trạng thái
        var cb = P.cnBits || 14;
        it.t = T.JC; it.val = String(res.cmNext);   // JC của khung này báo Cm cho khung SAU
        it.lab = 'JC' + (1 + inf.i);
        it.lab2 = inf.i === 0 ? 'Cm bit 1–8 (cho khung sau)' : inf.i === 1 ? 'Cm bit 9–' + cb + ' + II/DI' : 'CRC-8';
      }
      else if (inf.kind === 'cnd') {
        var used = !(sc.gmp && sc.gmp.cndUsed === false);
        it.lab = 'JC' + (4 + inf.i);
        it.lab2 = inf.i === 2 ? 'CRC-5' : used ? 'ΣCnD' : 'ΣCnD = 0, không dùng';
      }
      push(it);
    }
    function gridItem(y, gc) {
      var idx = y * P.cols + gc, t = res.cells[idx], c = P.col0 + gc, r = (y % (P.rowMod || P.rows)) + 1;
      var it = { x: ohc.length + gc, y: y, t: t, id: -1, fid: -1, lab: '', cell: idx };
      if (res.fids) it.fid = res.fids[idx];
      else if (res.pks) it.fid = res.pks[idx];
      else if (wantId && (t === T.DATA || t === T.DATA2 || t === T.JDATA)) it.id = ++uid;
      if (oppByCell[idx] != null) it.lab = oppByCell[idx];
      else if (t === T.FS && P.toy && P.toy.runs) it.lab = 'R';
      else if (t === T.FS) { it.lab = P.toy && fsInfo(sc).cols > 1 ? 'FS×' + fsInfo(sc).cols : 'FS'; it.labShort = 'FS'; }
      else if (t === T.GSTUFF) it.lab = 'S';
      else if (t === T.GIDLE) it.lab = 'I';
      else if (t === T.BIDLE) it.lab = 'I';
      else if (t === T.BINS) it.lab = '+I';
      else if (t === T.GFPH && it.fid !== lastF) it.lab = '#' + it.fid;
      else if (t === T.BDATA && it.fid !== lastF) it.lab = 'P' + it.fid;
      else if (t === T.OH) it.lab = inGridOhLabel(sc, r, c);
      else if (t === T.JC && P.just.jcCell) { var jk = P.just.jcCell[idx]; it.lab = jk ? (jcStr.split(' ')[jk[0]] || '').charAt(jk[1]) : ''; it.val = jcStr; }
      else if (t === T.JC) { var bi = jcRows.indexOf(r); it.lab = jcStr.charAt(bi >= 0 ? bi : 0) || ''; it.val = jcStr; }
      else if (t === T.OTHER && P.tributaries) it.lab = String(((c - 1) % P.tributaries) + 1);
      if (m === 'GMP' && L.orderPos[idx] >= 0) it.j = Math.floor(L.orderPos[idx] / P.wb) + 1;
      if (res.blk && L.orderPos[idx] >= 0) { var bb = blockAtByte(res.blk, L.orderPos[idx]); if (bb) { it.blk = bb.bit; it.blkK = bb.k; } }
      if (res.fids || res.pks) lastF = t === T.GIDLE || t === T.BIDLE || t === T.BINS ? -1 : it.fid;
      push(it);
    }
    var y, gc, k;
    if (P.colMajor) { for (gc = 0; gc < P.cols; gc++) for (y = 0; y < P.dRows; y++) gridItem(y, gc); }
    else for (y = 0; y < P.dRows; y++) { for (k = 0; k < ohc.length; k++) ohItem(y, k); for (gc = 0; gc < P.cols; gc++) gridItem(y, gc); }
    // số đơn vị đã rời bộ đệm sau i ô đầu (bộ đệm byte của AMP/BMP/GMP/PDH)
    var cum = new Int32Array(items.length + 1);
    for (var i = 0; i < items.length; i++) cum[i + 1] = cum[i] + (items[i].id > 0 ? 1 : 0);
    if (prevSeq) items.forEach(function (it) {
      var pv = prevSeq.byPos[it.y * nx + it.x];
      if (pv && (SPECIAL[it.t] || SPECIAL[pv.t]) && (pv.t !== it.t || (it.val != null && it.val !== pv.val))) it.fl = 1;
    });
    return { items: items, byPos: byPos, nx: nx, cum: cum };
  }

  /**
   * Dòng đều (AMP/BMP/GMP/PDH): số đơn vị đã rời bộ đệm (có phần lẻ của ô đang lấp) và tỉ lệ so với cả khung.
   * Đơn vị đến được rải theo tỉ lệ này (không theo thời gian) để ô OH — không lấy byte nào — không làm thanh mức rung:
   * BMP đứng yên tuyệt đối, AMP/GMP trôi tuyến tính từ mức đầu khung tới mức cuối khung.
   */
  function sentFrac(L, p) {
    var items = L.seq.items, nI = items.length, hp = Math.max(0, Math.min(nI, p * nI)), head = Math.floor(hp);
    var tot = L.seq.cum[nI], sent = L.seq.cum[head] + (head < nI && items[head].id > 0 ? hp - head : 0);
    return { sent: sent, frac: tot ? sent / tot : p };
  }
  /** Mức bộ đệm (đơn vị client) ở tiến độ p. */
  function fifoLevel(L, p) {
    var r = L.cur, m = L.P.method;
    if (m === 'GFP-F') return Math.max(0, r.q0 + (r.q1 - r.q0) * p);
    if (m === 'IMP') return Math.max(0, r.buf0 + (r.buffer - r.buf0) * p);
    return Math.max(0, r.lvl0 + (r.lvl1 - r.lvl0) * sentFrac(L, p).frac);
  }

  // ---------- vẽ làn ----------
  function layoutLane(L, W, compact, Z) {
    var P = L.P, rows = P.dRows, cols = P.cols, nx = L.ohCols.length + cols, pad = 6, lbl = 22, o = { W: W };
    if (!compact && !(Z > 1) && W >= 900) {
      o.horiz = true;
      o.convX = pad; o.convW = Math.round(W * 0.2); o.fifoX = o.convX + o.convW + 6; o.fifoW = Math.round(W * 0.16);
      o.gridX = o.fifoX + o.fifoW + 30 + lbl; o.gridY = 56;
      o.cs = Math.max(10, Math.min(44, Math.floor((W - o.gridX - pad) / nx)));
      o.tubeH = Math.max(18, Math.min(32, o.cs)); o.tubeY = Math.round(o.gridY + rows * o.cs / 2 - o.tubeH / 2);
      o.H = o.gridY + rows * o.cs + 10;
    } else {
      o.convX = pad; o.convW = Math.round((W - 2 * pad) * 0.52); o.fifoX = o.convX + o.convW + 10; o.fifoW = W - pad - o.fifoX;
      o.tubeY = 20; o.tubeH = compact ? 20 : 24;
      o.gridX = pad + lbl; o.gridY = o.tubeY + o.tubeH + 66;
      o.cs = Math.max(6, Math.min(Z > 1 ? Math.floor((compact ? 60 : 84) / Z) : compact ? 30 : 42, Math.floor((W - o.gridX - pad) / nx)));
      o.H = o.gridY + rows * o.cs + 8;
    }
    o.slotW = o.fifoW / Math.max(1, P.fifoCap);
    return o;
  }

  function unitColor(id) { var C = sv.colors; return Math.floor((id - 1) / 4) % 2 ? C[T.DATA2] : C[T.DATA]; }
  function fidColor(fid) { var f = sv.colors.f; return f[((fid % f.length) + f.length) % f.length]; }
  function cellColor(it) {
    var C = sv.colors;
    if (it.t === T.JDATA) return C[T.JDATA];
    if ((it.t === T.DATA || it.t === T.DATA2 || it.t === T.BDATA) && it.fid >= 0) return fidColor(it.fid);
    if ((it.t === T.DATA || it.t === T.DATA2) && it.id > 0) return unitColor(it.id);
    return C[it.t] || C[0];
  }

  function rrect(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  /** Băng chuyền: đơn vị client chạy từ trái vào cửa bộ đệm. */
  function drawConveyor(ctx, L, o, p, head, t) {
    var C = sv.colors, P = L.P, r = L.cur, m = P.method, x0 = o.convX, w = o.convW, y = o.tubeY, h = o.tubeH, ent = x0 + w;
    ctx.fillStyle = C.conv; rrect(ctx, x0, y, w, h, 5); ctx.fill();
    ctx.save(); rrect(ctx, x0, y, w, h, 5); ctx.clip();
    var u, j, xx, unitPx;
    if (m === 'GFP-F' || m === 'IMP') {
      var list = [], k;
      (r.arr || []).forEach(function (a) { list.push({ a: a, T: m === 'IMP' ? a.at : a.t }); });
      (r.nextArr || []).forEach(function (a) { list.push({ a: a, T: 1 + (m === 'IMP' ? a.at : a.t) }); });
      (r.pool || []).forEach(function (a) { list.push({ a: a, T: 1 + a.t }); });   // gói đang đến dở (dài hơn vài khung đồ chơi)
      if (m === 'GFP-F') {
        // Mỗi gói là một khối: độ dài ∝ thời gian chiếm băng (≈ cỡ khung), khoảng trống giữa các khối = thời gian rảnh của client
        var pxPer = w / 1.9, bpx = pxPer / Math.max(1, P.wirePerFrame);
        // vạch băng chuyền chạy theo thời gian
        drawBelt(ctx, x0, y, w, h, (t / 40) % 14);
        for (k = 0; k < list.length; k++) {
          var a = list[k].a, rel = list[k].T - p, wd = Math.max(5, a.dur != null ? a.dur * pxPer : a.L * bpx);
          if (rel < 0) {
            if (a.drop && rel > -0.5) { ctx.globalAlpha = 1 + rel * 2; ctx.fillStyle = C.bad; ctx.fillRect(ent - Math.min(wd, 30), y + 3 - rel * 60, Math.min(wd, 30), h - 6); ctx.globalAlpha = 1; }
            continue;
          }
          if (rel * pxPer - wd > w + 2) continue;
          xx = ent - rel * pxPer;
          ctx.fillStyle = a.drop && rel < 0.15 ? C.bad : fidColor(a.fid); ctx.fillRect(xx - wd + 1, y + 3, wd - 2, h - 6);
          ctx.fillStyle = C[T.GFPH]; ctx.fillRect(xx - 3, y + 3, 2, h - 6);
          if (wd > 26) { ctx.fillStyle = inkOn(fidColor(a.fid)); ctx.font = '600 10px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.fillText('#' + a.fid + ' ' + a.L + 'B', Math.max(x0 + 2, xx - wd + 4), y + h / 2 + 3.5); }
        }
      } else {
        unitPx = w / 14;
        var nPer = Math.max(1, (r.arr || []).length || P.rNom), pxP = unitPx * nPer;
        drawBelt(ctx, x0, y, w, h, (p * pxP) % 14);
        for (k = 0; k < list.length; k++) {
          var b = list[k].a, rl = list[k].T - p;
          if (rl < 0) { if (b.del && rl > -0.25) { var yy = y + 3 - rl * 120; ctx.globalAlpha = 1 + rl * 4; drawCross(ctx, ent - unitPx, yy, unitPx - 2, h - 6, C); ctx.globalAlpha = 1; } continue; }
          xx = ent - rl * pxP;
          if (xx < x0 - unitPx) continue;
          ctx.fillStyle = b.t === T.BDATA ? fidColor(b.pk) : C[T.BIDLE]; ctx.fillRect(xx - unitPx + 1, y + 3, unitPx - 2, h - 6);
          if (b.del) drawCross(ctx, xx - unitPx + 1, y + 3, unitPx - 2, h - 6, C);
        }
      }
    } else {
      // dòng đều: đơn vị thứ j tới cửa bộ đệm khi tổng đã vào vượt j
      unitPx = o.slotW;
      u = r.s0 + r.lvl0 + (r.a1 - r.a0) * sentFrac(L, p).frac;
      drawBelt(ctx, x0, y, w, h, (u * unitPx) % 14);
      for (j = Math.floor(u) + 1; ; j++) {
        xx = ent - (j - u) * unitPx;
        if (xx < x0) break;
        ctx.fillStyle = unitColor(j); ctx.fillRect(xx - unitPx + 1, y + 3, Math.max(1, unitPx - 2), h - 6);
      }
    }
    ctx.restore();
    // nhãn
    ctx.fillStyle = C.muted; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('Client →', x0, y - 6);
    var rateTxt = m === 'GFP-F' ? 'tải ' + toyParams().load + ' %' :
      m === 'IMP' ? fmtN((r.arr || []).length, 0) + ' khối/khung' : fmtN(r.a1 - r.a0, 2) + ' ' + unitName(P) + '/khung';
    ctx.font = '11px system-ui, sans-serif'; ctx.fillText(rateTxt, x0, y + h + 13);
  }
  function drawBelt(ctx, x, y, w, h, off) {
    ctx.strokeStyle = sv.colors.grid; ctx.lineWidth = 1;
    for (var xx = x + w - off; xx > x; xx -= 14) { ctx.beginPath(); ctx.moveTo(xx + 0.5, y + h - 2); ctx.lineTo(xx + 0.5, y + h); ctx.stroke(); }
  }
  function drawCross(ctx, x, y, w, h, C) {
    ctx.fillStyle = C[T.BIDLE]; ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = C.bad; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); ctx.moveTo(x + w, y); ctx.lineTo(x, y + h); ctx.stroke();
  }

  /** Bộ đệm FIFO: ống nằm ngang, cửa ra bên phải; thanh mức + ngưỡng. */
  function drawFifo(ctx, L, o, p, head) {
    var C = sv.colors, P = L.P, r = L.cur, m = P.method, x = o.fifoX, y = o.tubeY, w = o.fifoW, h = o.tubeH, cap = m === 'GFP-F' && r.bufMax ? r.bufMax : P.fifoCap;
    var lvl = fifoLevel(L, p), full = lvl >= cap - 0.5 || (m === 'GFP-F' && r.dropped && p > 0.5);
    ctx.fillStyle = C.surface; rrect(ctx, x, y, w, h, 4); ctx.fill();
    ctx.save(); rrect(ctx, x, y, w, h, 4); ctx.clip();
    var s, xx;
    if (m === 'GFP-F') {
      var fillW = Math.min(1, lvl / cap) * w, used = 0;
      for (s = 0; s < r.qList.length && used < fillW; s++) {
        var sw = Math.min(fillW - used, Math.max(2, r.qList[s].len / cap * w));
        ctx.fillStyle = fidColor(r.qList[s].fid); ctx.fillRect(x + w - used - sw, y + 2, sw - 1, h - 4); used += sw;
      }
      if (used < fillW) { ctx.fillStyle = C[T.DATA]; ctx.fillRect(x + w - fillW, y + 2, fillW - used, h - 4); }
    } else if (m === 'IMP') {
      var nI = Math.min(cap, Math.round(lvl)), sl = o.slotW;
      for (s = 0; s < nI; s++) { var q = r.qSnap[s] || { t: T.BIDLE, pk: -1 }; ctx.fillStyle = q.t === T.BDATA ? fidColor(q.pk) : C[T.BIDLE]; ctx.fillRect(x + w - (s + 1) * sl + 1, y + 2, sl - 2, h - 4); }
    } else {
      var sl2 = o.slotW, nn = Math.floor(lvl), fr = lvl - nn, exitId = r.s0 + Math.floor(sentFrac(L, p).sent) + 1;
      for (s = 0; s < Math.min(nn, cap); s++) { ctx.fillStyle = unitColor(exitId + s); ctx.fillRect(x + w - (s + 1) * sl2 + (sl2 > 4 ? 1 : 0), y + 2, Math.max(1, sl2 - (sl2 > 4 ? 2 : 0)), h - 4); }
      if (fr > 0.02 && nn < cap) { ctx.fillStyle = unitColor(exitId + nn); ctx.globalAlpha = 0.55; ctx.fillRect(x + w - nn * sl2 - fr * sl2, y + 2, fr * sl2, h - 4); ctx.globalAlpha = 1; }
    }
    ctx.restore();
    ctx.strokeStyle = full ? C.bad : C.muted; ctx.lineWidth = full ? 2.5 : 1.2; rrect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 4); ctx.stroke();
    // ngưỡng
    ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
    function mark(level, txt, col) {
      var mx = x + w - level * o.slotW;
      if (mx < x || mx > x + w) return;
      ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.setLineDash([3, 2]); ctx.beginPath(); ctx.moveTo(mx, y - 3); ctx.lineTo(mx, y + h + 3); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = col; ctx.fillText(txt, mx, y + h + 13);
    }
    if (isJust(m) && !P.locked) { mark(r.lo, 'dưới', C[T.JSTUFF]); mark(r.hi, 'trên', C[T.JDATA]); }
    if (m === 'IMP') mark(P.impTarget, 'mục tiêu', C[T.BINS]);
    ctx.fillStyle = C.muted; ctx.font = '600 11px system-ui, sans-serif'; ctx.textAlign = 'left';
    ctx.fillText('Bộ đệm (FIFO)', x, y - 6);
    ctx.textAlign = 'right'; ctx.fillStyle = full ? C.bad : C.text; ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(fmtN(lvl, m === 'GFP-F' || m === 'IMP' ? 0 : 1) + ' ' + unitName(P) + (full ? ' — ĐẦY' : ''), x + w, y - 6);
    ctx.textAlign = 'left';
  }

  /** Lưới khung: cột OH + vùng tải; ô đã truyền vẽ đậm, ô chưa tới vẽ mờ theo khung trước; con trỏ ghi tại ô head. */
  function drawCells(ctx, L, o, p, head, t) {
    var C = sv.colors, P = L.P, seq = L.seq, items = seq.items, cs = o.cs, gx = o.gridX, gy = o.gridY, ohN = L.ohCols.length;
    var font = Math.max(7, Math.min(12, Math.floor(cs * 0.36)));
    // tiêu đề cột
    ctx.fillStyle = C.muted; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
    var ohLab = (P.sc.frame && P.sc.frame.ohColLabels) || [];
    L.ohCols.forEach(function (c, k) { ctx.fillText(String(ohLab[k] || c), gx + k * cs + cs / 2, gy - 4); });
    if (ohN) ctx.fillText('OH', gx + ohN * cs / 2, gy - 17);
    ctx.textAlign = 'left'; ctx.font = '600 12px system-ui, sans-serif'; ctx.fillStyle = C.text;
    var title = unitWord(P) + ' #' + L.cur.k + ' — lấp theo thứ tự truyền' + (P.colMajor ? ' (theo cột lịch)' : '');
    ctx.fillText(fitText(ctx, title, o.W - gx + 18), gx - 18, gy - 34);
    ctx.font = '10px system-ui, sans-serif'; ctx.fillStyle = C.muted;
    var fsI = P.toy ? fsInfo(P.sc) : null;
    var sub = 'vùng tải: ' + P.cols + ' cột thay cho ' + fmtN(P.toy ? P.toy.realCols : P.cols, 0) + (P.colMajor ? ' · hàng = khe lịch' : '') +
      (fsI && fsI.cols > 1 && !P.toy.runs ? ' · cột FS = ' + fsI.cols + ' cột thật (' + fsI.bytes + ' byte)' : '');
    ctx.fillText(fitText(ctx, sub, o.W - gx - ohN * cs - 4), gx + ohN * cs + 3, ohN ? gy - 17 : gy - 4);
    // nhãn hàng
    ctx.textAlign = 'right';
    for (var y = 0; y < P.dRows; y++) ctx.fillText(String(y + 1), gx - 4, gy + y * cs + cs / 2 + 3);
    ctx.textAlign = 'center';
    var pulse = 0.5 + 0.5 * Math.sin(t / 110);
    for (var i = 0; i < items.length; i++) {
      var it = items[i], x = gx + it.x * cs, yy = gy + it.y * cs, shown = i < head;
      var src = shown ? it : (L.prevSeq && L.prevSeq.byPos[it.y * seq.nx + it.x]) || null;
      if (!shown) ctx.globalAlpha = 0.22;
      var col = src ? cellColor(src) : C[T.EMPTY];
      ctx.fillStyle = col; ctx.fillRect(x + 0.5, yy + 0.5, cs - 1, cs - 1);
      if (src && cs >= 14) {
        var lab = src.lab;
        if (!lab && src.id > 0 && cs >= 24) lab = String(src.id % 1000);
        if (lab) {
          ctx.fillStyle = inkOn(col);
          var fs = src.oh || src.t === T.JC || src.lab ? font : Math.max(7, font - 2);
          ctx.font = (src.lab ? '600 ' : '') + fs + 'px system-ui, sans-serif';
          if (src.lab2 && src.oh && sv.zoomed && cs >= 16) {
            // chế độ Phóng to (ô logic nhỏ nhưng vẽ scale Z): dòng 1 = nhãn (+ giá trị JC), các dòng sau = tên đầy đủ, ngắt từ theo bề rộng ô
            var l1 = (src.t === T.JC && src.val != null && (src.lab === 'JC' || src.lab === 'Cj')) ? src.lab + ' ' + src.val : src.lab;
            var sf = Math.max(4, Math.min(fs - 1, cs / 4.4)), lines = wrapText(ctx, src.lab2, cs - 2, sf, 3), lh = sf + 0.6;
            var y0 = yy + cs / 2 - ((lines.length) * lh) / 2 + fs * 0.4;
            ctx.font = '700 ' + sf + 'px system-ui, sans-serif';
            ctx.fillText(fitText(ctx, l1, cs - 2), x + cs / 2, y0);
            ctx.font = sf + 'px system-ui, sans-serif';
            lines.forEach(function (ln, li) { ctx.fillText(ln, x + cs / 2, y0 + (li + 1) * lh); });
          } else if (src.t === T.JC && src.val != null && src.oh && cs >= 26 && (src.lab === 'JC' || src.lab === 'Cj')) {
            ctx.fillText(src.lab, x + cs / 2, yy + cs / 2 - 2); ctx.fillText(src.val, x + cs / 2, yy + cs / 2 + fs - 1);
          } else ctx.fillText(fitText(ctx, src.labShort && ctx.measureText(lab).width > cs - 2 ? src.labShort : lab, cs - 2), x + cs / 2, yy + cs / 2 + fs / 2 - 1); // không cắt "FS×16" thành "FS×1" gây hiểu sai
        }
      }
      ctx.globalAlpha = 1;
      if (shown && it.fl) {
        ctx.strokeStyle = it.t === T.JSTUFF || it.t === T.GSTUFF || it.t === T.BINS ? C[T.JSTUFF] : C[T.JC];
        ctx.globalAlpha = 0.45 + 0.55 * pulse; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, yy + 1.5, cs - 3, cs - 3); ctx.globalAlpha = 1;
      }
    }
    // khối 66B (BMP §17.13): vạch đứng tại bit bắt đầu khối + dải 2 bit sync header ở mép trên ô
    if (P.block66) {
      ctx.fillStyle = C.text; ctx.globalAlpha = 0.9;
      for (i = 0; i < Math.min(head, items.length); i++) {
        var bi = items[i]; if (!bi.blk) continue;
        var bx = gx + bi.x * cs + (bi.blk - 1) / 8 * cs, by = gy + bi.y * cs;
        ctx.fillRect(bx - 1, by, 2, cs); ctx.fillRect(bx, by, cs / 4, Math.max(3, cs * 0.2));
      }
      ctx.globalAlpha = 1;
    }
    // viền khối khung Ethernet / gói (GFP-F, IMP): đường dày ở ranh giới giữa hai khung khác nhau
    if (P.method === 'GFP-F' || P.method === 'IMP') {
      ctx.strokeStyle = C.text; ctx.lineWidth = 2;
      ctx.beginPath();
      for (i = 0; i < Math.min(head, items.length); i++) {
        var a = items[i]; if (a.fid < 0 || a.t === T.GIDLE) continue;
        var ax = gx + a.x * cs, ay = gy + a.y * cs;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          var nb = seq.byPos[(a.y + d[1]) * seq.nx + (a.x + d[0])];
          var inside = a.x + d[0] >= ohN && a.x + d[0] < seq.nx && a.y + d[1] >= 0 && a.y + d[1] < P.dRows;
          if (inside && nb && nb.fid === a.fid && nb.t !== T.GIDLE) return;
          if (d[0] === 1) { ctx.moveTo(ax + cs, ay); ctx.lineTo(ax + cs, ay + cs); }
          if (d[0] === -1) { ctx.moveTo(ax, ay); ctx.lineTo(ax, ay + cs); }
          if (d[1] === 1) { ctx.moveTo(ax, ay + cs); ctx.lineTo(ax + cs, ay + cs); }
          if (d[1] === -1) { ctx.moveTo(ax, ay); ctx.lineTo(ax + cs, ay); }
        });
      }
      ctx.stroke();
    }
    // con trỏ ghi
    if (head < items.length) {
      var hi = items[head];
      ctx.strokeStyle = C.text; ctx.lineWidth = 2.5; ctx.strokeRect(gx + hi.x * cs + 1, gy + hi.y * cs + 1, cs - 2, cs - 2);
    }
    // vạch ngăn cột OH
    if (ohN) { ctx.strokeStyle = C.muted; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(gx + ohN * cs + 0.5, gy - 2); ctx.lineTo(gx + ohN * cs + 0.5, gy + P.dRows * cs + 2); ctx.stroke(); }
    ctx.textAlign = 'left';
  }
  /** Ngắt s theo từ thành tối đa maxLines dòng vừa bề rộng w (font px cỡ size); dòng cuối bị cắt nếu vẫn dài. */
  function wrapText(ctx, s, w, size, maxLines) {
    ctx.font = size + 'px system-ui, sans-serif';
    var words = String(s).split(' '), out = [], cur = '';
    words.forEach(function (wd) {
      var t = cur ? cur + ' ' + wd : wd;
      if (cur && ctx.measureText(t).width > w) { out.push(cur); cur = wd; } else cur = t;
    });
    if (cur) out.push(cur);
    if (out.length > maxLines) out = out.slice(0, maxLines - 1).concat([out.slice(maxLines - 1).join(' ')]);
    return out.map(function (l) { return fitText(ctx, l, w); });
  }
  function fitText(ctx, s, w) {
    if (ctx.measureText(s).width <= w) return s;
    while (s.length > 1 && ctx.measureText(s).width > w) s = s.slice(0, -1);
    return s;
  }
  function drawArrow(ctx, o) {
    var C = sv.colors; ctx.strokeStyle = C.muted; ctx.fillStyle = C.muted; ctx.lineWidth = 1.5;
    var x1 = o.fifoX + o.fifoW, y1 = o.tubeY + o.tubeH / 2;
    ctx.beginPath();
    if (o.horiz) { ctx.moveTo(x1 + 2, y1); ctx.lineTo(o.gridX - 26, y1); ctx.stroke(); tri(ctx, o.gridX - 26, y1, 0); }
    else { var xm = o.fifoX + o.fifoW - 10, y2 = o.gridY - 24; ctx.moveTo(xm, o.tubeY + o.tubeH + 16); ctx.lineTo(xm, y2); ctx.stroke(); tri(ctx, xm, y2 + 2, 1); }
  }
  function tri(ctx, x, y, down) {
    ctx.beginPath();
    if (down) { ctx.moveTo(x - 5, y - 6); ctx.lineTo(x + 5, y - 6); ctx.lineTo(x, y); }
    else { ctx.moveTo(x - 6, y - 5); ctx.lineTo(x - 6, y + 5); ctx.lineTo(x, y); }
    ctx.closePath(); ctx.fill();
  }

  /** Vẽ một làn lên canvas; trả về chỉ số ô đang lấp. */
  function drawLane(cv, L, p, t, compact) {
    if (!cv || !L.cur) return 0;
    var W = Math.max(260, Math.floor(cv.parentNode.clientWidth || 600)), dpr = root.devicePixelRatio || 1;
    // Phóng to: bố cục tính ở bề rộng logic W/Z rồi vẽ với scale Z -> ô, chữ, nét đều to Z lần mà vẫn sắc nét.
    var Z = sv.zoomed ? Math.max(1.4, Math.min(compact ? 1.9 : 2.6, W / (compact ? 560 : 640))) : 1;
    var Wl = W / Z, o = layoutLane(L, Wl, compact, Z), Hp = Math.round(o.H * Z);
    if (cv._w !== W || cv._h !== Hp || cv._dpr !== dpr) {
      cv.style.height = Hp + 'px'; cv.width = Math.round(W * dpr); cv.height = Math.round(Hp * dpr);
      cv._w = W; cv._h = Hp; cv._dpr = dpr;
    }
    cv._cs = o.cs * Z; // cỡ ô thực (px), để kiểm thử
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr * Z, 0, 0, dpr * Z, 0, 0); ctx.clearRect(0, 0, Wl, o.H);
    ctx.textBaseline = 'alphabetic';
    var n0 = L.seq.items.length, head = p >= 1 ? n0 : Math.max(0, Math.min(n0, Math.floor(p * n0)));
    drawConveyor(ctx, L, o, p, head, t);
    drawFifo(ctx, L, o, p, head);
    drawArrow(ctx, o);
    drawCells(ctx, L, o, p, head, t);
    return head;
  }

  // ---------- DOM theo khung (Minh hoạ) ----------
  function captionOf(L) {
    var P = L.P, r = L.cur, m = P.method, u = unitName(P);
    if (r.noJc) {
      return 'Không JC/NJO/PJO (§17.13) · khung mang <b>' + fmtN(r.units, 0) + '</b> ' + u + ', toàn bộ là dữ liệu' +
        (r.blk && r.blk.count ? ' · <b>' + fmtN(r.blk.count, 0) + '</b> khối 66B bắt đầu trong khung, khối đầu ở byte ' + ((r.blk.first >> 3) + 1) + ' bit ' + ((r.blk.first & 7) + 1) : '') +
        ' · <i>BMP: đồng hồ server suy từ client → không bù.</i>';
    }
    if (isJust(m)) {
      var jn = P.just.sets ? esc(jcText(P, r.jc)).replace(/= (\S+)/g, '= <b>$1</b>') : (m === 'PDH-BIT' ? 'Cj' : 'JC') + ' = <b>' + esc(r.jc) + '</b>';
      return jn + ' · ' + r.opp.map(function (q) { return esc(oppAbbr(q)) + ' ' + (q.data ? '<span class="sim-k-jdata">dữ liệu</span>' : '<span class="sim-k-jstuff">chèn</span>'); }).join(' · ') +
        ' · ' + unitWord(P, true) + ' mang <b>' + fmtN(r.units, 0) + '</b> ' + u + ' (danh định ' + fmtN(r.nominal, 0) + (r.delta ? ', ' + (r.delta > 0 ? '+' : '−') + Math.abs(r.delta) : '') + ')' +
        (P.locked ? ' · <i>BMP: đồng hồ server suy từ client → bộ đệm đứng yên, không bao giờ bù.</i>' : '');
    }
    if (m === 'GMP') return 'Khung này dùng Cm = <b>' + r.cm + '</b> (JC khung trước đã báo): ' + r.cm + ' ' + (P.wb > 1 ? 'từ' : 'byte') + ' dữ liệu, ' + (P.Pw - r.cm) + ' chèn trên P = ' + P.Pw + (P.wb > 1 ? ' (từ ' + P.wb + ' byte)' : '') + '. JC khung này báo Cm = <b>' + r.cmNext + '</b>' + (r.nextChange ? ' (' + (r.nextChange > 0 ? '+' : '−') + Math.abs(r.nextChange) + ')' : '') + ' cho khung sau.';
    if (m === 'GFP-F') return '<b>' + r.frames + '</b> khung GFP xong · Idle <b>' + fmtN(r.idle, 0) + '</b> B (' + fmtN(r.idlePct, 0) + ' %) · hàng đợi ' + fmtN(r.q1, 0) + '/' + fmtN(r.bufMax, 0) + ' B' + (r.drops ? ' · <span class="sim-k-bad">đã rớt ' + r.drops + ' khung</span>' : '');
    if (m === 'IMP') return '<b>' + r.blocks + '</b> chỗ khối · ' + r.data + ' khối gói · Idle <span class="sim-k-jdata">xoá ' + r.del + '</span> / <span class="sim-k-bins">chèn ' + r.ins + '</span> · bộ đệm ' + r.buffer + ' (mục tiêu ' + P.impTarget + ')';
    return '';
  }
  function logHtml(log, max) {
    return log.slice(0, max || 40).map(function (e) { return '<li' + (e.kind ? ' class="lk-' + e.kind + '"' : '') + '>' + esc(e.text) + '</li>'; }).join('');
  }
  function renderToyDom() {
    if (sv.page === 'compare') {
      sv.lanes.forEach(function (L, i) {
        var st = $('#view-sim [data-lane-st="' + i + '"]'), lg = $('#view-sim [data-lane-log="' + i + '"]');
        if (st) st.innerHTML = captionOf(L);
        if (lg) lg.innerHTML = logHtml(L.log, 2);
      });
      var fn = $('#view-sim [data-sim="frameno"]'); if (fn && sv.lanes[0]) fn.textContent = 'khung #' + sv.lanes[0].cur.k;
      return;
    }
    var L = sv.lanes[0];
    sv.S = L.S; sv.P = L.P;
    renderStats(L.cur);
    drawHist();
    renderLegend(L.cur.cells, true);
    var c = $('#view-sim [data-sim="caption"]'); if (c) c.innerHTML = captionOf(L);
    var lg2 = $('#view-sim [data-sim="log"]'); if (lg2) lg2.innerHTML = logHtml(L.log);
  }
  /** GMP: phép tính sigma-delta cho ô đang được lấp. */
  function updateSd(L, head) {
    var el = $('#view-sim [data-sim="sd"]');
    if (!el || !L.seq) return;
    // ô đang lấp; nếu là ô OH thì lấy ô vùng tải kế tiếp (sigma-delta chỉ áp cho vùng tải)
    var items = L.seq.items, i = Math.min(head, items.length - 1), k;
    for (k = i; k < items.length && items[k].j == null; k++);
    if (k >= items.length) for (k = i; k > 0 && items[k].j == null; k--);
    var it = items[k], key = L.cur.k + ':' + (it && it.j);
    if (key === sv.sdKey) return;
    sv.sdKey = key;
    if (!it || it.j == null) { el.textContent = ''; return; }
    var Cm = L.cur.cm, Pw = L.P.Pw, v = (it.j * Cm) % Pw;
    el.textContent = 'Ô đang lấp: từ j = ' + it.j + ' → (' + it.j + ' × ' + Cm + ') mod ' + Pw + ' = ' + v + (v < Cm ? ' < ' + Cm + ' → DỮ LIỆU' : ' ≥ ' + Cm + ' → CHÈN');
  }

  function drawToy(t) {
    var p = Math.min(1, sv.anim.p / FILL_PART);
    if (sv.page === 'compare') {
      sv.lanes.forEach(function (L, i) { drawLane($('#view-sim [data-lane-cv="' + i + '"]'), L, p, t, true); });
      return;
    }
    var L = sv.lanes[0], head = drawLane($('#view-sim [data-sim="stage"]'), L, p, t, false);
    if (L.P.method === 'GMP') updateSd(L, head);
  }

  // ---------- vòng hoạt ảnh (Minh hoạ) ----------
  function loop(t) {
    sv.raf = 0;
    if (!sv.active || (sv.page === 'one' && sv.mode === 'real')) return;
    var A = sv.anim;
    if (A.playing) {
      var p = (t - A.t0) / sv.st.dur;
      if (p >= 1) {
        if (sv.running) { advanceAll(); A.t0 = t; p = 0; }
        else { p = 1; A.playing = false; }
      }
      A.p = p;
    }
    drawToy(t);
    if (A.playing) sv.raf = requestAnimationFrame(loop);
  }
  function requestDraw() { if (!sv.raf && sv.active) sv.raf = requestAnimationFrame(loop); }
  function toyParams() { return sv.page === 'compare' ? { ppmC: +sv.st.cmpPpm || 0, ppmS: 0, load: 60, size: 64 } : params(); }
  function advanceAll() {
    var o = toyParams();
    sv.lanes.forEach(function (L) { laneAdvance(L, o); });
    renderToyDom(); updBack();
  }
  /** Lùi một khung ở mọi làn (Minh hoạ / So sánh): hiện trạng thái đã lấp xong của khung trước, không chạy hoạt ảnh. */
  function backToy() {
    setRunning(false);
    if (!sv.lanes.length || !(sv.lanes[0].hpos > 0)) return;
    sv.lanes.forEach(function (L) { if (L.hpos > 0) laneShow(L, L.hpos - 1); });
    sv.anim = { p: 1, t0: 0, playing: false };
    renderToyDom(); updBack(); requestDraw();
  }
  /** Nút Lùi khung: khoá ở khung đầu; nhãn khung ghi "(xem lại)" khi đang ở khung cũ. */
  function updBack() {
    var L = sv.lanes[0], bk = $('#view-sim [data-sact="back"]');
    if (!L || isReal()) return;
    if (bk) bk.disabled = !(L.hpos > 0);
    var fn = $('#view-sim [data-sim="frameno"]');
    if (fn && L.cur && L.hpos < L.hist.length - 1 && fn.textContent.indexOf('xem lại') < 0) fn.textContent += ' (xem lại · mới nhất #' + L.hist[L.hist.length - 1].cur.k + ')';
  }
  function resetToy() {
    sv.lanes.forEach(laneReset);
    advanceAll();
    sv.anim = { p: 1, t0: 0, playing: false };
    sv.sdKey = '';
    requestDraw();
  }

  // =====================================================================
  // Chế độ Thực tế (lưới thật thu nhỏ, kính lúp)
  // =====================================================================
  function gridDims() { return { rows: sv.P.dRows, cols: sv.P.cols }; }

  /** Vẽ lưới thu nhỏ: gộp `bw` ô liền nhau trên một hàng thành một ô hiển thị; loại hiếm vẽ thành vạch tối thiểu 1,5 px. */
  function drawGrid(cells) {
    var cv = $('#view-sim [data-sim="grid"]');
    if (!cv) return;
    var d = gridDims(), wrap = cv.parentNode, cssW = Math.max(240, wrap.clientWidth || 600);
    var dpr = root.devicePixelRatio || 1;
    var visCols = Math.max(1, Math.min(d.cols, Math.floor(cssW / 4)));
    var bw = Math.ceil(d.cols / visCols); visCols = Math.ceil(d.cols / bw);
    var rh = d.rows <= 2 ? 34 : d.rows <= 4 ? 26 : d.rows <= 9 ? 16 : Math.max(4, Math.floor(200 / d.rows));
    if (sv.zoomed) rh = Math.min(rh * 2, 64);
    var cssH = rh * d.rows;
    cv.style.height = cssH + 'px';
    cv.width = Math.round(cssW * dpr); cv.height = Math.round(cssH * dpr);
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    var cw = cssW / visCols, C = sv.colors, cnt = new Array(TYPE_INFO.length);
    // loại hiếm (vài ô trong cả khung: PJO, JC…) vẽ tối thiểu 1,5 px để thấy được; loại có mặt ở nhiều ô hiển thị
    // (vd chèn GMP rải đều) vẽ đúng tỉ lệ — nếu không, lưới trông như một nửa là chèn
    var tot = countTypes(cells), rare = [];
    for (var q = 0; q < tot.length; q++) rare.push(tot[q] > 0 && tot[q] <= visCols * d.rows / 8);
    for (var r = 0; r < d.rows; r++) {
      for (var b = 0; b < visCols; b++) {
        var c0 = b * bw, c1 = Math.min(d.cols, c0 + bw), first = {};
        for (var t = 0; t < cnt.length; t++) cnt[t] = 0;
        for (var c = c0; c < c1; c++) { var ty = cells[r * d.cols + c] || 0; if (!cnt[ty]) first[ty] = c - c0; cnt[ty]++; }
        var maj = 0; for (t = 1; t < cnt.length; t++) if (cnt[t] > cnt[maj]) maj = t;
        var x = b * cw, y = r * rh;
        ctx.fillStyle = C[maj]; ctx.fillRect(x, y, cw + 0.5, rh);
        for (t = 0; t < cnt.length; t++) {
          if (t === maj || !cnt[t]) continue;
          var w = rare[t] ? Math.max(1.5, cnt[t] / (c1 - c0) * cw) : cnt[t] / (c1 - c0) * cw;
          ctx.fillStyle = C[t]; ctx.fillRect(x + first[t] / (c1 - c0) * cw, y, w, rh);
        }
      }
    }
    ctx.strokeStyle = C.grid; ctx.lineWidth = 1;
    for (r = 1; r < d.rows; r++) { ctx.beginPath(); ctx.moveTo(0, r * rh + 0.5); ctx.lineTo(cssW, r * rh + 0.5); ctx.stroke(); }
    var z = zoomRange(d);
    ctx.strokeStyle = C.text; ctx.lineWidth = 2;
    ctx.strokeRect(z.c0 / d.cols * cssW, z.r * rh + 1, Math.max(3, z.len / d.cols * cssW), rh - 2);
    $('#view-sim [data-sim="axis"]').textContent = axisText(d, bw, unitName(sv.P));
  }

  /** Chú thích trục lưới: kích thước, tỉ lệ gộp, cột chuẩn, đa khung / TS / VCAT / lịch FlexE. */
  function axisText(d, bw, unit) {
    var P = sv.P, parts = [];
    parts.push((P.mf > 1 ? P.mf + ' khung × ' + P.rows + ' hàng' : d.rows + ' hàng') + ' × ' + n(d.cols, 0) + ' ' + unit);
    parts.push('mỗi ô hiển thị = ' + bw + ' ' + unit);
    if (P.colStep > 1) parts.push('cột chuẩn ' + P.col0 + ', ' + (P.col0 + P.colStep) + ', ' + (P.col0 + 2 * P.colStep) + ' … ' + (P.col0 + (d.cols - 1) * P.colStep) + ' (1 TS, cách ' + P.colStep + ' cột)');
    else if (P.cellBits !== 66) parts.push('cột ' + P.col0 + '–' + (P.col0 + d.cols - 1) + ' của khung server');
    if (P.interleave) parts.push('cột xen ' + P.interleave + ' thành viên VCAT');
    if (P.colMajor) parts.push('hàng = khe lịch, cột = vòng lịch; khối lấp theo cột');
    if (P.block66) parts.push('khối 66B dày ~8 byte nên chỉ vẽ ranh giới ở kính lúp');
    return parts.join(' · ');
  }

  function zoomRange(d) {
    var len = Math.min(d.cols, 64), total = d.rows * d.cols;
    var start = Math.min(total - len, Math.round(sv.zoom * (total - len)));
    var r = Math.floor(start / d.cols), c0 = start % d.cols;
    if (c0 + len > d.cols) c0 = d.cols - len;
    return { r: r, c0: c0, len: len };
  }

  /**
   * Thước khối 66B dưới kính lúp: cửa sổ là `len` byte từ byte thứ j0 của luồng tải; mỗi khối là đoạn 66 bit
   * (xen hai sắc), 2 bit đầu (sync header) tô đậm; vạch dọc xuyên qua hàng byte tại bit bắt đầu khối.
   */
  function drawBlockRuler(ctx, blk, j0, len, cw, y0, hr, C) {
    var bitW = cw / 8, b0 = j0 * 8, b1 = (j0 + len) * 8, bits = blk.bits;
    var q = Math.floor((b0 - blk.first) / bits);                 // khối đang phủ bit đầu cửa sổ (có thể là khối dở từ khung trước, q < 0)
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (; blk.first + q * bits < b1; q++) {
      var st = blk.first + q * bits, x0 = (st - b0) * bitW, x1 = x0 + bits * bitW, k = blk.k0 + q;
      var cx0 = Math.max(0, x0), cx1 = Math.min(len * cw, x1);
      ctx.globalAlpha = 0.55; ctx.fillStyle = (k & 1) ? C[T.DATA] : C[T.DATA2];
      ctx.fillRect(cx0 + 0.5, y0 + 2, cx1 - cx0 - 1, hr - 4); ctx.globalAlpha = 1;
      if (x0 >= 0) {                                              // sync header chỉ vẽ khi đầu khối nằm trong cửa sổ
        ctx.fillStyle = C.text; ctx.fillRect(x0, y0, Math.max(2, 2 * bitW), hr);
        ctx.fillRect(x0 - 0.5, 0, 1.5, y0);                       // vạch xuyên hàng byte
      }
      if (cx1 - cx0 > 34) { ctx.fillStyle = C.text; ctx.font = '600 10px system-ui, sans-serif'; ctx.fillText('66B #' + (k % 100000), Math.max(cx0 + 2 * bitW + 18, (cx0 + cx1) / 2 + bitW), y0 + hr / 2); }
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }

  function drawZoom(cells) {
    var cv = $('#view-sim [data-sim="zoom"]');
    if (!cv) return;
    var d = gridDims(), z = zoomRange(d), cssW = Math.max(240, cv.parentNode.clientWidth || 600), dpr = root.devicePixelRatio || 1;
    // khối 66B: thêm thước phía dưới (chỉ khi mọi ô tải liền nhau theo thứ tự lưới)
    var blk = sv.last && sv.last.blk && sv.P.block66 && sv.P.order.length === d.rows * d.cols ? sv.last.blk : null;
    var cw = cssW / z.len, hb = sv.zoomed ? 64 : 30, rulerH = blk ? (sv.zoomed ? 34 : 26) : 0, h = hb + rulerH;
    cv.style.height = h + 'px'; cv.width = Math.round(cssW * dpr); cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var C = sv.colors;
    for (var i = 0; i < z.len; i++) {
      var ty = cells[z.r * d.cols + z.c0 + i] || 0;
      ctx.fillStyle = C[ty]; ctx.fillRect(i * cw + 0.5, 0.5, cw - 1, hb - 1);
    }
    if (blk) drawBlockRuler(ctx, blk, z.r * d.cols + z.c0, z.len, cw, hb, rulerH, C);
    var unit = unitName(sv.P);
    $('#view-sim [data-sim="zoomlbl"]').textContent = 'hàng ' + (z.r + 1) + ', ' + unit + ' ' + (z.c0 + 1) + '–' + (z.c0 + z.len) + ' của vùng tải' +
      (sv.P.method === 'IMP' ? '' : ' (cột ' + (sv.P.col0 + z.c0) + '–' + (sv.P.col0 + z.c0 + z.len - 1) + ')') + ' — mỗi ô = 1 ' + unit +
      (sv.P.method === 'GMP' && sv.P.wb > 1 ? (function (P) {
        // vị trí ô trong thứ tự lấp (bỏ qua FS) → số thứ tự từ GMP
        if (!P._inv) { P._inv = new Int32Array(d.rows * d.cols).fill(-1); P.order.forEach(function (c, i) { P._inv[c] = i; }); }
        var a = 1e9, b = -1;
        for (var i = 0; i < z.len; i++) { var q = P._inv[z.r * d.cols + z.c0 + i]; if (q >= 0) { q = Math.floor(q / P.wb) + 1; a = Math.min(a, q); b = Math.max(b, q); } }
        return b < 0 ? '' : ' · thuộc từ GMP ' + a + (b > a ? '–' + b : '') + ' (mỗi từ ' + P.wb + ' byte; từ chèn thì cả ' + P.wb + ' byte đều đỏ)';
      })(sv.P) : '');
  }

  /**
   * GFP-F: mỗi cột = % vùng tải được lấp của một khung server (xanh = byte GFP, xám = Idle); khung có rớt tô đỏ ở đỉnh cột.
   * Đường đứt = mức kỳ vọng ở tải đặt; đường cam = trung bình trượt N khung (N chọn ở thẻ).
   */
  function drawLoadChart(cv) {
    var S = viewS(), C = sv.colors, dpr = root.devicePixelRatio || 1, cssW = Math.max(240, cv.parentNode.clientWidth || 600), h = 128;
    cv.style.height = h + 'px'; cv.width = Math.round(cssW * dpr); cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var padL = 36, padR = 6, padT = 14, padB = 4, plotW = cssW - padL - padR, plotH = h - padT - padB;
    var cols = Math.max(8, Math.min(48, Math.floor(plotW / 7))), bw = plotW / cols, fh = S.fh, dh = S.dh, N = sv.st.avgN || 32;
    var cnt = Math.min(cols, fh.length), start = fh.length - cnt;
    var yOf = function (pct) { return padT + plotH * (1 - pct / 100); };
    ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    [0, 50, 100].forEach(function (v) {
      ctx.fillStyle = C.muted; ctx.fillText(v + ' %', padL - 5, yOf(v));
      ctx.fillStyle = C.grid; ctx.fillRect(padL, Math.round(yOf(v)) - (v === 100 ? 0 : 0.5), plotW, 1);
    });
    var i, j, x;
    for (i = 0; i < cnt; i++) {
      j = start + i; x = padL + (cols - cnt + i) * bw;
      ctx.fillStyle = C[T.GIDLE]; ctx.fillRect(x + 1, padT, Math.max(1, bw - 2), plotH);
      var hh = plotH * Math.max(0, Math.min(100, fh[j])) / 100;
      ctx.fillStyle = C[T.DATA]; ctx.fillRect(x + 1, padT + plotH - hh, Math.max(1, bw - 2), hh);
      if (dh[j] > 0) {                                   // có khung rớt: dải đỏ phía trên cột + viền đỏ
        ctx.fillStyle = C.bad; ctx.fillRect(x + 1, 1, Math.max(1, bw - 2), padT - 3);
        ctx.strokeStyle = C.bad; ctx.lineWidth = 1.5; ctx.strokeRect(x + 1.5, padT + 0.5, Math.max(1, bw - 3), plotH - 1);
      }
    }
    ctx.textBaseline = 'alphabetic';
    // mức kỳ vọng ở tải đặt (đường đứt)
    var p = params(), k = gfpExpected(sv.P, p);
    ctx.strokeStyle = C[T.JDATA]; ctx.lineWidth = 1.6; ctx.setLineDash([5, 3]);
    ctx.beginPath(); ctx.moveTo(padL, yOf(k)); ctx.lineTo(padL + plotW, yOf(k)); ctx.stroke(); ctx.setLineDash([]);
    // trung bình trượt N khung
    if (cnt) {
      ctx.strokeStyle = C[T.JSTUFF]; ctx.lineWidth = 2.2; ctx.beginPath();
      for (i = 0; i < cnt; i++) {
        j = start + i; var lo = Math.max(0, j - N + 1), sum = 0, q;
        for (q = lo; q <= j; q++) sum += fh[q];
        x = padL + (cols - cnt + i + 0.5) * bw;
        if (i) ctx.lineTo(x, yOf(sum / (j - lo + 1))); else ctx.moveTo(x, yOf(sum / (j - lo + 1)));
      }
      ctx.stroke();
    }
    $('#view-sim [data-sim="tlabel"]').textContent = 'Mỗi cột là một khung server (' + cnt + ' khung gần nhất): phần xanh = byte GFP, phần xám = Idle, dải đỏ ở đỉnh = có khung Ethernet bị rớt. Đường đứt = mức kỳ vọng ' + fmtN(k, 1) + ' % ở tải đặt ' + fmtN(+p.load || 0, 0) + ' %; đường cam = trung bình trượt ' + N + ' khung.';
  }

  function drawHist() {
    var cv = $('#view-sim [data-sim="hist"]');
    if (!cv || !sv.S) return;
    if (sv.P.method === 'GFP-F') { drawLoadChart(cv); return; }
    var hst = viewS().hist, cssW = Math.max(240, cv.parentNode.clientWidth || 600), h = 46, dpr = root.devicePixelRatio || 1;
    cv.style.height = h + 'px'; cv.width = Math.round(cssW * dpr); cv.height = Math.round(h * dpr);
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var C = sv.colors, N = 64, w = cssW / N, m = sv.P.method;
    var maxAbs = 1; hst.forEach(function (v) { maxAbs = Math.max(maxAbs, Math.abs(v)); });
    var mid = m === 'GFP-F' ? h - 2 : h / 2;
    ctx.fillStyle = C.grid; ctx.fillRect(0, mid, cssW, 1);
    hst.forEach(function (v, i) {
      var x = (N - hst.length + i) * w;
      if (m === 'GFP-F') { var hh = v / 100 * (h - 4); ctx.fillStyle = C[T.DATA]; ctx.fillRect(x + 1, mid - hh, w - 2, hh); return; }
      var col = v > 0 ? (m === 'IMP' ? C[T.BINS] : C[T.JDATA]) : v < 0 ? (m === 'IMP' ? C[T.JDATA] : C[T.JSTUFF]) : C[T.DATA];
      var hh2 = v ? Math.max(3, Math.abs(v) / maxAbs * (h / 2 - 3)) : 2;
      ctx.fillStyle = col; ctx.fillRect(x + 1, v >= 0 ? mid - hh2 : mid, w - 2, hh2);
    });
    var lbl = { AMP: 'Dòng thời gian 64 khung: cột lên = thêm 1 byte dữ liệu (chèn âm), cột xuống = bớt 1 byte (chèn dương), vạch giữa = bình thường.',
      BMP: 'Dòng thời gian: BMP không bù — luôn ở vạch giữa.', GMP: 'Dòng thời gian: Cm − Cm danh định (làm tròn) mỗi khung.',
      'GFP-F': 'Dòng thời gian: % vùng tải mang dữ liệu Ethernet mỗi khung (phần còn lại là header + Idle).',
      IMP: 'Dòng thời gian: cột lên = chèn khối Idle, cột xuống = xoá khối Idle của client.', 'PDH-BIT': sv.P.just && sv.P.just.sets ? 'Dòng thời gian: cột lên = ' + oppAbbr(sv.P.just.opp[0]) + ' mang thêm dữ liệu (client nhanh), cột xuống = ' + oppAbbr(sv.P.just.opp[1]) + ' thành bit chèn (client chậm), vạch giữa = danh định.' : 'Dòng thời gian: cột xuống = bit cơ hội chèn là bit chèn (Cj = 111).' }[m];
    $('#view-sim [data-sim="tlabel"]').textContent = lbl || '';
  }

  function stat(label, value, sub, cls) {
    return '<div class="stat' + (cls ? ' ' + cls : '') + '"><div class="stat-label">' + esc(label) + '</div><div class="stat-value">' + value + '</div>' + (sub ? '<div class="stat-sub">' + sub + '</div>' : '') + '</div>';
  }

  function renderStats(res) {
    var P = sv.P, S = viewS(), m = P.method, u = unitName(P), h = '';
    var dev = S.cumSent - S.cumNom;
    if (res.noJc) {
      var bk = res.blk;
      h += stat(u + ' client / khung', esc(n(res.units, 0)), 'mọi ô tải đều là dữ liệu') +
        stat('Khối 66B bắt đầu', esc(n(bk ? bk.count : 0, 0)), bk && bk.count ? 'khối đầu ở byte ' + ((bk.first >> 3) + 1) + ', bit ' + ((bk.first & 7) + 1) + (bk.lead ? ' (' + bk.lead + ' bit đầu khung là đuôi khối dở)' : '') : '') +
        stat('Bù tốc độ', 'không có', 'không JC/NJO/PJO (§17.13)') +
        stat('Chu kỳ ranh giới', esc(n(P.block66 ? P.block66.cycleFrames : 0, 0)) + ' khung', 'đang ở vị trí ' + (res.k - 1) % (P.block66 ? P.block66.cycleFrames : 1) + ' trong chu kỳ' + (P.toy ? ' (đồ chơi)' : '')) +
        stat('Bộ đệm', 'đứng yên', 'BMP: server bám client');
    } else if (isJust(m)) {
      h += stat(u + (P.tributaries ? ' nhánh 1' : ' client') + ' / ' + unitWord(P, true), esc(n(res.units, 0)), 'danh định ' + esc(n(P.n0, 0)) + (res.delta ? ' (' + (res.delta > 0 ? '+' : '') + res.delta + ')' : '')) +
        stat((P.just.sets ? P.just.sets.map(function (x) { return x.name; }).join(' / ') : m === 'PDH-BIT' ? 'Cj' : 'JC') + ' ' + unitWord(P, true) + ' này', '<code>' + (P.just.sets ? esc(jcText(P, res.jc)).split(' · ').join('<br>') : esc(res.jc || '–')) + '</code>', esc(res.entry && res.entry.meaning || '')) +
        stat('Chèn dương / âm', esc(S.plus) + ' / ' + esc(S.minus), 'tổng từ khi chạy') +
        stat('Lệch tích luỹ', (dev > 0 ? '+' : '') + esc(n(dev, 0)) + ' ' + u, 'so với ' + esc(n(P.n0, 0)) + ' × ' + S.k + ' ' + unitWord(P, true)) +
        stat('Bộ đệm', esc(n(res.lvl1, 2)) + ' ' + u, res.outOfRange ? '<span class="vcg-bad">' + ico('triangle-alert', { size: 14 }) + ' vượt khả năng bù!</span>' : P.locked ? 'đứng yên (BMP)' : 'ngưỡng ' + esc(n(res.lo, 0)) + ' … ' + esc(n(res.hi, 0)));
    } else if (m === 'GMP') {
      var rg = gmpRange(P);
      h += stat('Cm áp cho ' + (P.mf > 1 ? 'đa khung' : 'khung') + ' này', esc(n(res.cm, 0)) + (res.change ? ' <small>(' + (res.change > 0 ? '+' : '−') + Math.abs(res.change) + ')</small>' : ''), 'JC khung trước đã báo · danh định ' + esc(n(P.cmNom, 3)) + ' · dải ' + esc(n(rg.min, 0)) + '…' + esc(n(rg.max, 0))) +
        stat('JC khung này báo Cm', esc(n(res.cmNext, 0)) + (res.nextChange ? ' <small>(' + (res.nextChange > 0 ? '+' : '−') + Math.abs(res.nextChange) + ')</small>' : ''), 'áp cho ' + (P.mf > 1 ? 'đa khung' : 'khung') + ' SAU (Annex D)') +
        (P.wb > 1 ? stat('Từ dữ liệu / chèn', esc(n(res.cm, 0)) + ' / ' + esc(n(P.Pw - res.cm, 0)), 'mỗi từ ' + P.wb + ' byte · ' + esc(n(res.units, 0)) + ' byte dữ liệu')
          : stat('Byte dữ liệu / chèn', esc(n(res.units, 0)) + ' / ' + esc(n(P.cap - res.units, 0)), 'trên ' + esc(n(P.cap, 0)) + ' byte tải')) +
        stat('Cm trung bình', esc(n(S.k ? S.cumSent / S.k : 0, 3)), 'client đến ' + esc(n(S.cumArr / Math.max(1, S.k), 3)) + ' từ / ' + (P.mf > 1 ? 'đa khung' : 'khung')) +
        stat('Lệch so với danh định', (dev > 0 ? '+' : '') + esc(n(dev, 2)) + ' từ', 'tích luỹ ' + S.k + (P.mf > 1 ? ' đa khung' : ' khung') + ' (luôn < 1)') +
        stat('Bộ đệm (phần lẻ)', esc(n(res.buffer, 3)) + ' từ', 'ΣCnD mang phần lẻ (bit) cho đồng hồ');
    } else if (m === 'GFP-F') {
      h += stat('Khung Ethernet / khung server', esc(n(res.frames, 0)), 'đến ' + esc(n(res.arrived, 0)) + ' · tổng ' + esc(n(S.carried, 0))) +
        stat('Byte MAC trong khung', esc(n(res.units, 0)), esc(n(res.units / P.cap * 100, 1)) + '% vùng tải') +
        stat('GFP Idle', esc(n(res.idle, 0)) + ' B', esc(n(res.idlePct, 1)) + '% vùng tải') +
        stat('Hàng đợi', esc(n(res.queueBytes, 0)) + ' B', esc(res.queueFrames) + ' khung chờ') +
        stat('Rớt (đệm đầy)', esc(n(res.drops, 0)), res.drops ? '<span class="vcg-bad">tải vượt dung lượng</span>' : 'không');
    } else if (m === 'IMP') {
      h += stat('Khối 66B / khung', esc(n(res.blocks, 0)), esc(n(P.blocksExact, 3)) + ' trung bình') +
        stat('Khối dữ liệu', esc(n(res.data, 0)), 'không bao giờ bị xoá') +
        stat('Idle chèn / xoá', esc(res.ins) + ' / ' + esc(res.del), 'tổng ' + esc(S.ins) + ' / ' + esc(S.del)) +
        stat('Bộ đệm', esc(n(res.buffer, 0)) + ' khối', 'mục tiêu ' + S.target);
    }
    var st = $('#view-sim [data-sim="stats"]'); if (st) st.innerHTML = h;
    renderLoad(res);
    var fn = $('#view-sim [data-sim="frameno"]');
    if (fn) fn.textContent = unitWord(P, true) + ' #' + S.k + (sv.view ? ' (xem lại · mới nhất #' + sv.S.k + ')' : '') + (P.periodUs ? ' · chu kỳ thật ' + n(P.periodUs, 3) + ' µs' : '');
    var bk = $('#view-sim [data-sact="back"]'); if (bk) bk.disabled = !(sv.hpos > 0);
    var gc = $('#view-sim [data-sim="gridcap"]');
    if (gc) gc.textContent = n(m === 'IMP' ? P.blocksExact : P.cap, m === 'IMP' && !P.toy ? 2 : 0) + ' ' + u + ' tải mỗi khung' + (P.toy ? ' (đồ chơi)' : '');
  }

  /** Kết quả khung vừa chạy (Minh hoạ: làn đầu; Thực tế: sv.last). */
  function lastRes() { return sv.mode === 'real' || sv.page !== 'one' ? sv.last : sv.lanes[0] && sv.lanes[0].cur; }
  /** Ba số đo tải (GFP-F, IMP): khung này, trung bình N khung gần nhất, tải đặt (kèm mức kỳ vọng với GFP-F). */
  function renderLoad(res) {
    var el = $('#view-sim [data-sim="meterv"]');
    if (!el || !sv.S || !res) return;
    var P = sv.P, m = P.method, N = sv.st.avgN || 32, ls = loadStats(viewS(), N), p = params(), cap = P.order.length, h;
    var load = fmtN(+p.load || 0, 0), f1 = function (x) { return fmtN(x, 1) + ' %'; };
    if (m === 'GFP-F') {
      var k = gfpExpected(P, p), d = ls.avg - k;
      h = stat('Tải khung này', f1(ls.last), fmtN(cap - res.idle, 0) + ' B GFP + ' + fmtN(res.idle, 0) + ' B Idle trên ' + fmtN(cap, 0) + ' B') +
        stat('Tải trung bình ' + ls.n + ' khung gần nhất', f1(ls.avg), ls.n < N ? 'mới có ' + ls.n + '/' + N + ' khung' : 'kỳ vọng ' + f1(k) + ' · lệch ' + (d >= 0 ? '+' : '−') + fmtN(Math.abs(d), 1) + ' điểm %') +
        stat('Tải đặt', load + ' %', 'của tốc độ đường client → kỳ vọng lấp ' + f1(k) + ' vùng tải (khung ngắn mất preamble + IFG)');
    } else {
      h = stat('Tải khung này', f1(ls.last), fmtN(res.data, 0) + ' khối gói / ' + fmtN(res.blocks, 0) + ' khối') +
        stat('Tải trung bình ' + ls.n + ' khung gần nhất', f1(ls.avg), ls.n < N ? 'mới có ' + ls.n + '/' + N + ' khung' : 'khối gói / khối server') +
        stat('Tải đặt', load + ' %', 'tải của client; khối gói còn xen Idle khi bù tốc độ');
    }
    el.innerHTML = h;
  }

  /** Ô OH (JC, NJO, Cm…) — vài phần tử DOM bên trái lưới (chế độ Thực tế). */
  function renderOh(res) {
    var P = sv.P, m = P.method, h = '';
    if (res.opp) {
      var bits = String(res.jc || ''), jn = P.just.jc ? listOf(P.just.jc.rows, P.rows).length : 0;
      if (P.just.sets) P.just.sets.forEach(function (s, i) {
        var ctl = P.just.opp.filter(function (q) { return q.key === s.controls; })[0];
        h += '<div class="sim-ohbox sim-t-jc" title="' + esc(s.name + (ctl ? ' điều khiển ' + oppAbbr(ctl) : '') + ' · ' + jcPlace(P.just.jc)) + '"><span>' + esc(s.name) + '</span><b>' + esc(bits.split(' ')[i] || '–') + '</b><small>×' + (s.cells || []).length + ' (' + esc(P.just.jc.vote || 'đa số') + ')</small></div>';
      });
      else h += '<div class="sim-ohbox sim-t-jc" title="' + esc(P.just.jc ? jcPlace(P.just.jc) : 'Justification Control') + '"><span>' + (m === 'PDH-BIT' ? 'Cj' : 'JC') + '</span><b>' + esc(bits || '–') + '</b><small>' + (jn ? '×' + jn + ' (đa số)' : '') + '</small></div>';
      res.opp.forEach(function (q) {
        h += '<div class="sim-ohbox ' + (q.data ? 'sim-t-jdata' : 'sim-t-jstuff') + '" title="hàng ' + q.row + ', cột ' + q.col + (q.inGrid ? ' (trong vùng tải)' : ' (cột OH)') + (q.label ? ' · ' + q.label : '') + '"><span>' + esc(oppAbbr(q)) + '</span><b>' + (q.data ? 'dữ liệu' : 'chèn') + '</b><small>h' + q.row + ' c' + q.col + '</small></div>';
      });
    } else if (res.noJc) {
      h += '<div class="sim-ohbox sim-t-oh" title="G.709 §17.13: không sinh JC, NJO, PJO"><span>JC</span><b>không có</b><small>§17.13</small></div>';
    } else if (m === 'GMP') {
      // chi tiết từng bit ở thẻ "Overhead GMP" (#sim-jc); ở đây chỉ một ô dẫn tới đó
      h += '<div class="sim-ohbox sim-t-jc" title="JC1–JC3: Cm + CRC-8; JC4–JC6: ΣCnD + CRC-5"><span>JC1–JC6</span><b>Cm = ' + esc(n(res.cmNext, 0)) + (P.wb > 1 ? ' từ' : ' byte') + '</b>' +
        '<small><button type="button" class="link-btn" data-sact="tojc">xem thẻ Overhead GMP ↓</button></small></div>';
    } else if (m === 'GFP-F') {
      h += '<div class="sim-ohbox sim-t-gfph"><span>GFP</span><b>' + esc(res.frames) + ' khung</b><small>' + esc(n(res.idlePct, 0)) + '% Idle</small></div>';
    } else if (m === 'IMP') {
      h += '<div class="sim-ohbox sim-t-bins"><span>Idle</span><b>+' + res.ins + ' / −' + res.del + '</b><small>chèn / xoá</small></div>';
    }
    P.ohOut.forEach(function (o) { h += '<div class="sim-ohbox sim-t-oh" title="' + esc(o.note) + '"><span>' + esc(o.abbr) + '</span><small>' + esc(o.where || '') + '</small></div>'; });
    $('#view-sim [data-sim="oh"]').innerHTML = h;
    var jb = $('#view-sim [data-sim="jcbits"]'); if (jb) jb.innerHTML = jcBitsHtml(P, res);
  }

  /** Bảng soi 6 byte JC của GMP: mỗi byte 8 ô bit (giá trị 0/1 + tên bit), bit đảo theo Bảng D.2 có gạch dưới. */
  function jcBitsHtml(P, res) {
    var J = MapSim.gmpJcBytes(P, res);
    if (!J) return '';
    var w = P.wb > 1 ? 'từ' : 'byte', mf = P.mf > 1 ? 'đa khung' : 'khung';
    var cBin = J.bytes[0].bits.concat(J.bytes[1].bits.slice(0, 6)).join('');
    var head = J.change === '0' ? 'Cm giữ nguyên = <b>' + J.cm + '</b> → C1…C14 = <code>' + cBin + '</code> là đúng nhị phân của ' + J.cm + ', II = 0, DI = 0.'
      : J.inverted ? 'Cm đổi <b>' + J.change + '</b> (' + J.prevCm + ' → ' + J.cm + '): C1…C14 = <code>' + cBin + '</code> <b>không</b> phải ' + J.cm + ' mà là Cm cũ ' + J.prevCm +
        ' đảo các bit gạch dưới (Bảng D.2), ' + (J.ii ? 'II = 1' : 'DI = 1') + '. Đầu thu thấy mẫu đảo nên ' + (J.ii ? 'cộng ' + Math.abs(J.cm - J.prevCm) + ' vào' : 'trừ ' + Math.abs(J.cm - J.prevCm) + ' khỏi') + ' Cm đang giữ.'
      : 'Cm đổi quá ±2 (' + J.prevCm + ' → ' + J.cm + '): II = DI = 1, C1…C14 = <code>' + cBin + '</code> chứa thẳng giá trị mới.';
    var cnd = J.cndUsed ? 'ΣC' + J.n + 'D = <b>' + J.cnd + '</b>: phần client còn trong hàng đợi chưa đủ một ' + w + ' (⌊' + fmtN(res.buffer, 3) + ' ' + w + ' × ' + (J.m / J.n) + '⌋ = ' + J.cnd + ' nhóm ' + J.n + ' bit), D1 = MSB.'
      : 'ΣCnD không dùng ở kịch bản này (từ GMP chỉ ' + J.m + ' bit = n, không còn phần lẻ dưới một từ) nên JC4–JC6 toàn 0.';
    var grp = function (l) { return /^C\d/.test(l) ? 'c' : l === 'II' || l === 'DI' ? 'i' : /^D/.test(l) ? 'd' : /^crc/.test(l) ? 'k' : 'r'; };
    var inv = J.inverted ? ((P.sc.gmp.iiDi || []).filter(function (x) { return x.change === J.change; })[0] || {}).invert || '' : '';
    var fl = sv.jcFlip || {}, nFl = Object.keys(fl).length;
    var rows = J.bytes.map(function (b, bi) {
      var cells = b.bits.map(function (v, i) {
        var l = b.lab[i], ci = /^C(\d+)$/.exec(l), isInv = ci && inv.charAt(+ci[1] - 1) === 'I', bad = !!fl[bi + ':' + i], lv = bad ? 1 - v : v;
        return '<td class="sim-jb sim-jb--' + grp(l) + (isInv ? ' is-inv' : '') + (bad ? ' is-err' : '') + '"><button type="button" data-sact="jcflip" data-jb="' + bi + '" data-jk="' + i + '" aria-pressed="' + bad + '" title="' +
          esc(b.name + ' bit ' + (i + 1) + ': ' + l + (isInv ? ' (đảo theo Bảng D.2)' : '') + (bad ? ' — LỖI: phát ' + v + ', trên đường thành ' + lv + '. Bấm để bỏ lỗi' : ' — bấm để gây lỗi bit này')) + '"><b>' + lv + '</b><small>' + esc(l) + '</small></button></td>';
      }).join('');
      var mean = ['Cm bit 1–8', 'Cm bit 9–14 + II, DI', 'CRC-8 trên JC1–JC2', 'RES + ΣCnD D1–D5', 'RES + ΣCnD D6–D10', 'RES + CRC-5 trên D1–D10'][bi];
      return '<tr><th scope="row">' + b.name + '<small>h' + b.row + ' c' + b.col + '</small></th>' + cells + '<td class="sim-jbm">' + mean + '</td></tr>';
    }).join('');
    var pre = [['1', '1 bit ở JC1'], ['2', '1 bit JC1 + 1 bit JC2'], ['3', 'Chỉ hỏng JC3 (CRC)'], ['4', 'II và DI'], ['5', '1 bit ΣCnD']].map(function (x) {
      return '<button type="button" class="btn btn--sm" data-sact="jcpre" data-p="' + x[0] + '">' + x[1] + '</button>'; }).join('');
    // tóm tắt một dòng: cái nguồn gửi + kết quả kiểm ở đầu thu (theo bit đã gây lỗi)
    var R = MapSim.gmpJcSink(J, fl, P.Pw, (P.sc.gmp || {}).iiDi), rxBad = !(R.ok && R.sync);
    var invBits = inv ? inv.split('').map(function (c, i) { return c === 'I' ? 'C' + (i + 1) : ''; }).filter(Boolean) : [];
    var ok2 = function (x) { return x ? '<b class="sim-ok">tốt</b>' : '<b class="sim-bad">LỖI</b>'; };
    var sum = [
      J.change === '0' ? 'Cm giữ nguyên = <b>' + J.cm + '</b>' : 'Cm đổi <b>' + J.change + '</b>: ' + J.prevCm + ' → <b>' + J.cm + '</b>',
      J.cndUsed ? 'ΣC' + J.n + 'D = <b>' + J.cnd + '</b>' : 'ΣCnD không dùng',
      'CRC-8 ' + ok2(R.crc8Ok), 'CRC-5 ' + ok2(R.crc5Ok)];
    if (nFl) sum.unshift('<b class="sim-bad">' + nFl + ' bit lỗi</b>');
    if (nFl) sum.push('Đầu thu: ' + (rxBad ? '<b class="sim-bad">' + (R.ok ? 'mất đồng bộ JC' : 'Cm = ' + R.cmRx + ' sai') + '</b>' : '<b class="sim-ok">Cm = ' + R.cmRx + ' đúng</b>'));
    var key = [['c', 'C1–C14 = Cm'], ['i', 'II / DI'], ['k', 'CRC'], ['d', 'D1–D10 = ΣCnD'], ['r', 'RES']].map(function (x) {
      return '<span><i class="sim-jb sim-jb--' + x[0] + '"></i>' + x[1] + '</span>'; }).join('') + (J.inverted ? '<span><u class="sim-jbinv">0</u>bit đảo (Bảng D.2)</span>' : '');
    // tab: mỗi tab một ý; vẽ cả 5, chỉ hiện tab đang chọn (đổi tab không cần vẽ lại)
    var crc = crcHowHtml(J, fl);
    var tabs = [
      ['cm', 'Cm & II/DI', false, '<p>JC của ' + mf + ' này báo Cm cho ' + mf + ' <b>sau</b>. ' + head + '</p>' +
        (invBits.length ? '<p>Bit gạch dưới trong bảng (bị đảo so với Cm cũ ' + J.prevCm + '): <b>' + invBits.join(', ') + '</b>.</p>' : '')],
      ['cnd', 'ΣCnD', false, cndTabHtml(P, J, cnd)],
      ['c8', 'CRC-8', !R.crc8Ok, '<p>JC3 = CRC-8 (x⁸ + x³ + x² + 1) tính trên 16 bit JC1–JC2.</p>' + crc.c8],
      ['c5', 'CRC-5', !R.crc5Ok, '<p>JC6 = CRC-5 (x⁵ + x + 1) trên D1–D10.</p>' + crc.c5],
      ['rx', 'Phía thu', nFl > 0 || rxBad, jcSinkHtml(P, J, fl)]];
    var cur = sv.st.jcTab && tabs.some(function (t) { return t[0] === sv.st.jcTab; }) ? sv.st.jcTab : 'cm';
    return '<div class="sim-jctop"><div class="sim-jcleft">' +
        '<div class="tbl-wrap"><table class="sim-jbtbl"><tbody>' + rows + '</tbody></table></div>' +
        '<div class="toolbar sim-jbbar"><span class="toolbar-label">Gây lỗi trên đường truyền: bấm ô bit, hoặc</span>' + pre +
          (nFl ? '<button type="button" class="btn btn--sm" data-sact="jcclear">' + ico('x', { size: 14 }) + 'Xoá ' + nFl + ' lỗi</button>' : '') + '</div></div>' +
      '<div class="sim-jcright"><p class="sim-jcsum' + (nFl || rxBad ? ' is-bad' : '') + '">' + sum.join('<span class="sim-jcdot" aria-hidden="true"> · </span>') + '</p>' +
        '<p class="sim-jckey">' + key + '</p>' +
        // đọc nhanh: hai nhóm trường, mỗi nhóm một CRC gác — CRC không mang tin, chỉ kiểm nhận đúng
        '<div class="sim-jcquick"><b>Đọc nhanh: hai nhóm, hai CRC</b><table><thead><tr><th scope="col">Byte</th><th scope="col">Mang gì</th><th scope="col">CRC gác</th><th scope="col">Hỏng thì</th></tr></thead><tbody>' +
          '<tr><td>JC1–JC2</td><td><b>Cm</b> + II/DI: số từ dữ liệu của ' + mf + ' sau</td><td>CRC-8 (JC3)</td><td>có thể đọc sai dữ liệu</td></tr>' +
          '<tr><td>JC4–JC5</td><td><b>ΣCnD</b>: byte lẻ đang chờ trong hàng đợi' + (J.cndUsed ? '' : ' (kịch bản này: toàn 0)') + '</td><td>CRC-5 (JC6)</td><td>chỉ rung đồng hồ, dữ liệu không hỏng</td></tr>' +
        '</tbody></table><p>CRC không mang thông tin, chỉ để đầu thu kiểm "nhận đúng chưa". Hàng đợi đủ 1 từ (' + P.wb + ' byte) thì nguồn <b>tăng Cm thêm 1</b> (II = 1, báo ở JC1–JC2) để ' + mf + ' sau chở thêm từ đó; ΣCnD chỉ báo phần còn lẻ để đầu thu dựng đồng hồ mịn.</p></div>' +
        '</div></div>' +
      '<div class="seg sim-jctabs" role="group" aria-label="Giải nghĩa 6 byte JC">' + tabs.map(function (t) {
        return '<button type="button" data-sact="jctab" data-tab="' + t[0] + '" aria-pressed="' + (t[0] === cur) + '">' + t[1] +
          (t[2] ? '<span class="sim-tabdot" title="có lỗi"></span>' : '') + '</button>'; }).join('') + '</div>' +
      tabs.map(function (t) { return '<div class="sim-jcpanel" data-jcpanel="' + t[0] + '"' + (t[0] === cur ? '' : ' hidden') + '>' + t[3] + '</div>'; }).join('') +
      '<p class="muted sim-jcsrc">Nguồn: G.709 06/2020 §17.7 / §19.4, Annex D.3 (Bảng D.2, CRC-8, luật đầu thu), D.4.1 (ΣCnD, CRC-5). Ô kính lúp phía trên chỉ là vùng tải (từ cột 17); JC nằm ở cột OH 15–16 nên soi ở bảng này. Lỗi chỉ áp cho ' + mf + ' đang xem; sang ' + mf + ' khác là hết.</p>';
  }

  /**
   * Tab ΣCnD: bảng tính lại từ lịch sử khung (tối đa 8 khung tới khung đang xem). Đơn vị byte (n = 8):
   * hàng đợi = phần lẻ (từ) × M; ΣC8D = ⌊hàng đợi⌋ (gmpJcBytes); CnD = ΣC8D(t) − ΣC8D(t−1).
   */
  function cndTabHtml(P, J, cndSentence) {
    if (!J.cndUsed) return '<p>' + cndSentence + '</p>';
    var wb = P.wb, g = P.sc.gmp || {}, rg = g.cndRange || [0, 1023], H = sv.hist || [], at = sv.hpos;
    if (!H[at]) return '<p>' + cndSentence + '</p>';
    var r0 = H[at].last, sig = function (i) { return MapSim.gmpJcBytes(P, H[i].last).cnd; };
    var rows = '';
    for (var i = Math.max(0, at - 7); i <= at; i++) {
      var r = H[i].last, s = sig(i), d = i > 0 ? s - sig(i - 1) : null;
      rows += '<tr' + (i === at ? ' class="sim-ohcur"' : '') + '><td class="num">#' + H[i].S.k + '</td><td class="num">' + r.cmNext + '</td><td class="num">' + n(r.cmNext * wb, 0) +
        '</td><td class="num">' + fmtN(r.cmRate * wb, 3) + '</td><td class="num">' + fmtN(r.buffer * wb, 3) + ' byte</td><td class="num"><b>' + s + '</b></td><td class="num">' + (d == null ? '–' : (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d)) + '</td></tr>';
    }
    var q0 = fmtN(r0.buffer * wb, 3);
    return '<p>Mỗi khung client đến <b>' + fmtN(r0.cmRate * wb, 3) + ' byte</b> (' + n(r0.cmRate, 4) + ' từ × ' + wb + ' byte), nhưng Cm chỉ chở được số nguyên từ. Phần lẻ chưa đủ một từ nằm chờ trong hàng đợi và được cộng dồn qua các khung: ΣC8D là số byte đang chờ (lấy phần nguyên), CnD là phần thay đổi của nó trong khung. Khi hàng đợi vượt một từ (' + wb + ' byte), nguồn tăng Cm thêm 1 để chở luôn từ đó, hàng đợi tụt về gần 0. Vì vậy ΣC8D luôn trong ' + rg[0] + '…' + rg[1] + ' byte.</p>' +
      '<div class="tbl-wrap"><table class="values lab-table sim-cndtbl"><thead><tr><th class="num">Khung</th><th class="num">Cm báo (từ)</th><th class="num">Byte Cm chở (= Cm × ' + wb + ')</th><th class="num">Byte client đến khung này</th><th class="num">Hàng đợi lẻ (byte)</th><th class="num">ΣC8D = ⌊hàng đợi⌋</th><th class="num">CnD = ΣC8D(t) − ΣC8D(t−1)</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
      '<div class="cm-fbox calc-small"><span>hàng đợi(t) = hàng đợi(t−1) + byte client đến − Cm(t) × ' + wb + '; ΣC8D(t) = ⌊hàng đợi(t)⌋</span><span>Cn(t) = (m/n)·Cm(t) + ΣCnD(t) − ΣCnD(t−1) (G.709 §19.4, Annex D)</span></div>' +
      '<p class="muted calc-small">Số viết kiểu Việt Nam: dấu phẩy là phần thập phân (' + q0 + ' byte = ' + Math.floor(r0.buffer * wb + 1e-9) + ' byte trọn + 0,' + (q0.split(',')[1] || '0') + ' byte lẻ), dấu cách tách hàng nghìn (' + fmtN(r0.cmRate * wb, 3) + '). ΣC8D chỉ đếm byte trọn nên lấy ⌊' + q0 + '⌋ = ' + sig(at) + '; phần lẻ ở lại hàng đợi, cộng sang khung sau.</p>' +
      '<p class="muted calc-small">' + cndSentence + '</p>';
  }

  /**
   * "Cách tính CRC": phép chia dài của khung đang xem — phía phát (dữ liệu + số 0 → dư = CRC) và phía thu (bit nhận được → dư phải 0).
   * Bit bị gây lỗi tô đỏ trong dòng đầu của phía thu.
   */
  function crcHowHtml(J, fl) {
    var rx = J.bytes.map(function (b, bi) { return b.bits.map(function (v, k) { return fl[bi + ':' + k] ? 1 - v : v; }); });
    var G8 = [1, 0, 0, 0, 0, 1, 1, 0, 1], G5 = [1, 0, 0, 0, 1, 1];
    // dòng chia: chèn khoảng trắng tại `cut` (ranh dữ liệu | CRC) cho dễ nhìn; `bad` = chỉ số bit lỗi (tô đỏ dòng đầu)
    function div(bits, g, cut, lab, bad) {
      var D = MapSim.crcDivSteps(bits, g), N = bits.length, deg = g.length - 1, out = [];
      var fmt = function (str, mark) {
        var h = ''; for (var i = 0; i < N; i++) { if (i === cut) h += ' '; var c = str.charAt(i) || ' '; h += mark && mark.indexOf(i) >= 0 && c !== ' ' ? '<span class="sim-crcbad">' + c + '</span>' : c; } return h; };
      var gl = function (at) { var t = ''; for (var i = 0; i < N; i++) t += i >= at && i <= at + deg ? String(g[i - at]) : ' '; return t; };
      D.steps.forEach(function (st, k) {
        out.push(fmt(st.before, k === 0 ? bad : null) + (k === 0 ? '   ← ' + lab : ''));
        out.push('<span class="sim-crcg">' + fmt(gl(st.at)) + '</span>  ⊕ bậc ' + (N - 1 - st.at));
      });
      if (!D.steps.length) out.push(fmt(bits.join(''), bad) + '   ← ' + lab + ' (toàn 0, không cần XOR)');
      out.push(fmt(D.after) + '   ← dư = ' + D.rem.join(''));
      return { pre: '<pre class="sim-crcpre">' + out.join('\n') + '</pre>', rem: D.rem.join(''), n: D.steps.length };
    }
    var badIdx = function (bytes, from, off) { var o = []; Object.keys(fl).forEach(function (k) { var a = k.split(':').map(Number), bi = bytes.indexOf(a[0]); if (bi >= 0 && a[1] >= from) o.push(bi * (8 - from) + a[1] - from + (off || 0)); }); return o; };
    var m8 = J.bytes[0].bits.concat(J.bytes[1].bits), tx8 = div(m8.concat([0, 0, 0, 0, 0, 0, 0, 0]), G8, 16, 'JC1 JC2 + 8 số 0', null);
    var rx8 = div(rx[0].concat(rx[1], rx[2]), G8, 16, 'JC1 JC2 JC3 nhận được', badIdx([0, 1, 2], 0));
    var d10 = J.bytes[3].bits.slice(3).concat(J.bytes[4].bits.slice(3)), tx5 = div(d10.concat([0, 0, 0, 0, 0]), G5, 10, 'D1–D10 + 5 số 0', null);
    var rx5 = div(rx[3].slice(3).concat(rx[4].slice(3), rx[5].slice(3)), G5, 10, 'D1–D10 + CRC-5 nhận được', badIdx([3, 4, 5], 3));
    var verdict = function (r) { return r.rem.indexOf('1') < 0 ? '<b class="sim-ok">dư 0 → chấp nhận</b>' : '<b class="sim-bad">dư ≠ 0 → có lỗi</b>'; };
    var box = function (key, title, g, tx, rx, crcName) {
      return '<div class="sim-crchow" data-crc="' + key + '"><h4>' + title + '</h4>' +
        '<p class="calc-small">Đa thức sinh <b>g(x) = ' + g + '</b> do chuẩn quy định sẵn: <b>mọi khung, mọi thiết bị dùng cùng một g(x)</b>, không gửi kèm. Thứ đổi theo từng khung là đa thức dữ liệu M(x) (mỗi bit là một hệ số, MSB = bậc cao nhất). Cộng/trừ là XOR, không có nhớ. Cách đọc: mỗi dòng <span class="sim-crcg">xanh</span> là g(x) đặt dưới bit 1 cao nhất còn lại (⊕ bậc k = bit đó ứng với x<sup>k</sup>), XOR xong được dòng kế tiếp; lặp tới khi chỉ còn phần dư bên phải dấu cách.</p>' +
        '<div class="sim-crcduo"><div><h5>Phía phát: tạo ' + crcName + '</h5>' + tx.pre + '<p class="calc-small">Phần dư <code>' + tx.rem + '</code> chính là ' + crcName + ' được gửi đi (' + tx.n + ' lần XOR).</p></div>' +
        '<div><h5>Phía thu: chia lại bit nhận được</h5>' + rx.pre + '<p class="calc-small">' + verdict(rx) + (Object.keys(fl).length ? ' (bit đỏ = bit bị gây lỗi)' : '') + '. Gửi kèm phần dư làm cả chuỗi chia hết cho g(x), nên không lỗi thì dư luôn 0.</p></div></div>' +
        '<p class="muted calc-small">Trong mạch thật, phép chia này là một thanh ghi dịch ' + (g.indexOf('x⁸') >= 0 ? 8 : 5) + ' flip-flop có cổng XOR đặt đúng ở các số hạng của g(x) (LFSR): bit vào từng nhịp clock, hết dữ liệu thì thanh ghi chứa phần dư. Ở tốc độ cao dùng bản song song (mỗi bit CRC = XOR một nhóm bit cố định, G.709 Phụ lục VI).</p></div>';
    };
    return { c8: box('c8', 'Cách tính CRC-8 (JC3) từng bước — phép chia đa thức', 'x⁸ + x³ + x² + 1 (bit 1 0000 1101)', tx8, rx8, 'JC3'),
      c5: box('c5', 'Cách tính CRC-5 (JC6) từng bước', 'x⁵ + x + 1 (bit 10 0011)', tx5, rx5, 'CRC-5') };
  }

  /** Mẫu lỗi có sẵn: byte:bit cần đảo. */
  var JC_PRESET = { '1': ['0:7'], '2': ['0:7', '1:4'], '3': ['2:0', '2:5'], '4': ['1:6', '1:7'], '5': ['4:7'] };

  /** Khối "Phía thu": CRC (phần dư), quyết định theo Annex D.3, hậu quả ở khung sau. */
  function jcSinkHtml(P, J, fl) {
    var R = MapSim.gmpJcSink(J, fl, P.Pw, (P.sc.gmp || {}).iiDi), mf = P.mf > 1 ? 'đa khung' : 'khung';
    var anyCm = Object.keys(fl).some(function (k) { return +k.split(':')[0] < 3; });
    var anyD = Object.keys(fl).some(function (k) { var a = k.split(':'); return +a[0] >= 3 && +a[1] >= 3; });
    var anyRes = Object.keys(fl).some(function (k) { var a = k.split(':'); return +a[0] >= 3 && +a[1] < 3; });
    var good = function (ok) { return ok ? '<b class="sim-ok">tốt</b>' : '<b class="sim-bad">LỖI</b>'; };
    var rxC = R.rx[0].concat(R.rx[1].slice(0, 6)).join(''), cmv = parseInt(rxC, 2), st = [];
    st.push('CRC-8: chia 24 bit JC1 JC2 JC3 nhận được cho x⁸ + x³ + x² + 1 → dư <code>' + R.crc8.join('') + '</code> → ' + good(R.crc8Ok) + (R.crc8Ok ? ' (dư 0)' : ' (dư khác 0)') +
      (R.crc8Ok && anyCm ? ' <span class="sim-bad">— lỗi lọt qua CRC: mẫu lỗi chia hết cho g(x), hiếm nhưng có thể xảy ra</span>' : '') + '.');
    var cmp = function (k, ch) { return ch ? 'khớp mẫu <b>' + (ch === '0' ? 'không đổi' : ch) + '</b>' : '<b class="sim-bad">không khớp mẫu nào</b>'; };
    var dl = { '0': 0, '+1': 1, '−1': -1, '+2': 2, '−2': -2 };
    if (R.path === 'accept') st.push('CRC tốt và II = DI = ' + R.ii + ' → nhận thẳng C1…C14 = <code>' + rxC + '</code> = <b>' + cmv + '</b>' + (R.ii ? ' (giá trị mới)' : '') + '.');
    else if (R.path === 'incdec') st.push('CRC tốt nhưng II ≠ DI → so C1…C14 với Cm đang giữ (' + J.prevCm + '): các bit khác nhau khớp mẫu <b>' + R.chg + '</b> của Bảng D.2 → Cm = ' + J.prevCm + ' ' + (R.cmRx >= J.prevCm ? '+ ' : '− ') + Math.abs(R.cmRx - J.prevCm) + ' = <b>' + R.cmRx + '</b>.');
    else if (R.path === 'nomatch') st.push('CRC tốt, II ≠ DI nhưng các bit khác Cm đang giữ không khớp hàng nào của Bảng D.2 → giữ Cm ' + J.prevCm + ', <b class="sim-bad">dò lại đồng bộ</b>.');
    else {
      st.push('CRC sai → không tin cả JC1–JC2, đem từng byte so với Cm đang giữ (' + J.prevCm + '): JC1 (C1–C8) ' + cmp(1, R.m1) + '; JC2 (C9–C14, II, DI) ' + cmp(2, R.m2) + '.');
      if (R.path === 'both') st.push('Cả JC1 và JC2 cùng chỉ báo <b>' + (R.m1 === '0' ? 'không đổi' : R.m1) + '</b> → nhận → Cm = <b>' + R.cmRx + '</b>.');
      else if (R.path === 'jc1' || R.path === 'jc2') { var ch = R.path === 'jc1' ? R.m1 : R.m2; st.push('Chỉ ' + (R.path === 'jc1' ? 'JC1' : 'JC2') + ' còn mẫu hợp lệ → nhận chỉ báo của nó (' + (ch === '0' ? 'không đổi' : ch) + ') → Cm = ' + J.prevCm + (dl[ch] ? (dl[ch] > 0 ? ' + ' : ' − ') + Math.abs(dl[ch]) : '') + ' = <b>' + R.cmRx + '</b>.'); }
      else if (R.path === 'conflict') st.push('JC1 và JC2 khớp hai mẫu khác nhau → giữ Cm ' + J.prevCm + ' và <b class="sim-bad">dò lại đồng bộ</b> (chuẩn cũng cho phép dùng CRC để chọn byte đúng).');
      else st.push('Không byte nào còn mẫu hợp lệ → giữ Cm ' + J.prevCm + ' và <b class="sim-bad">dò lại đồng bộ</b>.');
    }
    var res = R.ok ? (R.sync ? '<b class="sim-ok">Đầu thu dùng Cm = ' + R.cmRx + ', đúng Cm nguồn báo</b> → ' + mf + ' sau đọc đúng cả ' + P.Pw + ' vị trí.' + (!R.crc8Ok ? ' CRC sai mà vẫn cứu được: đầu thu đã biết Cm cũ, còn nguồn chỉ được đổi Cm theo mẫu đảo của Bảng D.2, mẫu này trải trên cả JC1 (C1–C8) lẫn JC2 (C9–C14 + II, DI). Chỉ cần một byte còn nguyên mẫu hợp lệ là đủ biết nguồn giữ, tăng hay giảm Cm.' : '')
        : '<b>Cm vẫn đúng (' + R.cmRx + ')</b> vì lần này Cm không đổi, nhưng đầu thu đã <b class="sim-bad">mất đồng bộ JC</b>, phải dò lại ở các ' + mf + ' sau (Hình D.7/D.8).')
      : '<b class="sim-bad">Đầu thu dùng Cm = ' + R.cmRx + ' trong khi nguồn dùng ' + J.cm + '</b> → ở ' + mf + ' sau đầu thu coi sai loại <b>' + R.misread + ' / ' + P.Pw + '</b> vị trí (dữ liệu ↔ chèn): client ' + (R.cmRx < J.cm ? 'mất' : 'nhận thừa') + ' ' + Math.abs(R.cmRx - J.cm) * P.wb + ' byte, và mọi byte sau vị trí sai đầu tiên bị trượt trong ' + mf + ' đó. Các ' + mf + ' sau đọc đúng vị trí nhưng luồng client đã lệch ' + Math.abs(R.cmRx - J.cm) * P.wb + ' byte, nên bên client mất khoá (vd. khoá khối 66B của 100GBASE-R, khung ODU0 của ODTU) và báo lỗi. Nếu ' + mf + ' sau lại là tăng/giảm, đầu thu cộng trên Cm sai nên lỗi kéo dài tới khi nhận được một ' + mf + ' II = DI có CRC tốt.';
    st.push(res);
    var c5 = 'CRC-5: chia 15 bit (D1–D10 + CRC-5) cho x⁵ + x + 1 → dư <code>' + R.crc5.join('') + '</code> → ' + good(R.crc5Ok) + '.' +
      (!R.crc5Ok ? ' Không tin ΣCnD ' + mf + ' này: chỉ mất thông tin pha để khôi phục đồng hồ client mịn, <b>dữ liệu không hỏng</b> (Cm nằm ở JC1–JC3); vì ΣCnD là giá trị tích luỹ nên ' + mf + ' sau tự hồi phục (§19.4).' : anyD ? ' <span class="sim-bad">— lỗi lọt qua CRC-5</span>.' : '') +
      (anyRes ? ' Bit RES (bit 1–3 của JC4–JC6) không được CRC-5 che, đầu thu bỏ qua.' : '');
    var strip = '';
    if (P.Pw <= 400) {                                  // shortcut: chỉ vẽ dải vị trí khi P nhỏ (OPU4 190 từ); P lớn chỉ ghi số đếm
      for (var j = 1; j <= P.Pw; j++) {
        var d0 = (j * J.cm) % P.Pw < J.cm, d1 = (j * R.cmRx) % P.Pw < R.cmRx;
        strip += '<i class="' + (d0 !== d1 ? 'x' : d0 ? 'd' : 's') + '" title="từ ' + j + ': nguồn ' + (d0 ? 'dữ liệu' : 'chèn') + ', đầu thu đọc ' + (d1 ? 'dữ liệu' : 'chèn') + '"></i>';
      }
      strip = '<div class="sim-jbstrip" role="img" aria-label="' + P.Pw + ' vị trí của ' + mf + ' sau theo Cm đầu thu">' + strip + '</div>' +
        '<p class="muted calc-small"><span class="sim-jbkey d"></span> dữ liệu đọc đúng · <span class="sim-jbkey s"></span> chèn đọc đúng · <span class="sim-jbkey x"></span> đọc nhầm — ' + P.Pw + ' từ của ' + mf + ' sau theo Cm đầu thu.</p>';
    }
    return '<div class="sim-jbsink' + (R.ok && R.sync ? '' : ' is-bad') + '"><h4>Phía thu' + (Object.keys(fl).length ? '' : ' (chưa có lỗi)') + '</h4><ol>' + st.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '<li>' + c5 + '</li></ol>' + strip + '</div>';
  }

  function renderLegend(cells, toy) {
    var c = countTypes(cells), u = unitName(sv.P), m = sv.P.method;
    var extra = toy ? (isJust(m) && !sv.P.noJust || m === 'GMP' ? '<li class="sim-legnote"><span class="swatch sim-sw" style="background:' + esc(sv.colors[T.DATA]) + '"></span><span class="swatch sim-sw" style="background:' + esc(sv.colors[T.DATA2]) + '"></span> hai sắc xanh đổi mỗi 4 ' + u + ' client (số nhỏ = thứ tự ' + u + ') — để thấy dòng chảy từ băng chuyền vào khung</li>' :
      m === 'GFP-F' || m === 'IMP' ? '<li class="sim-legnote">' + sv.colors.f.map(function (x) { return '<span class="swatch sim-sw" style="background:' + esc(x) + '"></span>'; }).join('') + ' mỗi ' + (m === 'IMP' ? 'gói (Pn)' : 'khung Ethernet (#n)') + ' một màu, viền đậm bao quanh</li>' : '') : '';
    var runs = toy && sv.P.toy && sv.P.toy.runs;
    if (c[T.FS] && runs) extra += '<li class="sim-legnote"><span class="swatch sim-sw" style="background:' + esc(sv.colors[T.FS]) + '"></span> <b>R</b> = ' + u + ' chèn cố định, không mang dữ liệu client — khung đồ chơi gộp mỗi dải cột liền nhau cùng kiểu ô (R, O, POH…) thành 1 cột; khung thật có <b>' + n(countTypes(sv.P.toy.real.base)[T.FS], 0) + '</b> ' + u + ' R</li>';
    else if (c[T.FS]) extra += '<li class="sim-legnote"><span class="swatch sim-sw" style="background:' + esc(sv.colors[T.FS]) + '"></span> <b>FS</b> = ' + u + ' chèn cố định (cột ' + esc(fsCols(sv.sc)) + '), không mang dữ liệu client' + (toy ? (function (f) { return ' — khung thật có ' + f.cols + ' cột × ' + f.rows + ' hàng = <b>' + f.bytes + ' byte</b> FS; khung đồ chơi gộp thành 1 cột ' + f.rows + ' ô, mỗi ô FS×' + f.cols + ' đại diện ' + f.cols + ' byte thật'; })(fsInfo(sv.sc)) :' <button type="button" class="btn btn--sm" data-sact="zoomfs" title="Đặt kính lúp lên cột fixed stuff đầu tiên">' + ico('locate-fixed', { size: 14 }) + 'Kính lúp tới FS</button>') + '</li>';
    if (sv.P.block66) extra += '<li class="sim-legnote"><span class="swatch sim-sw" style="background:' + esc(sv.colors.text) + '"></span> vạch + dải trên cùng = đầu khối 66B (2 bit sync header)</li>';
    $('#view-sim [data-sim="legend"]').innerHTML = TYPE_INFO.map(function (t, i) {
      if (!c[i] && !legendAlways(i)) return '';
      if (toy && (i === T.DATA2 || (i === T.DATA && (m === 'GFP-F'))) ) return '';
      // khung đồ chơi gộp cột FS → đếm ô không phải số byte FS thật; ghi cả hai để khỏi hiểu nhầm "chỉ có 4 FS"
      var cnt = runs && (i === T.FS || i === T.OH) ? n(c[i], 0) + '</b> ô' : toy && i === T.FS ? n(c[i], 0) + '</b> ô (khung thật: <b>' + fsInfo(sv.sc).bytes + '</b> byte)' : n(c[i], 0) + '</b> ' + u;
      return '<li><span class="swatch sim-sw" style="background:' + esc(sv.colors[i]) + '"></span> ' + esc(t.name) + ': <b>' + cnt + '</li>';
    }).join('') + extra;
  }
  function legendAlways(i) {
    var m = sv.P.method;
    if (isJust(m)) return i === T.DATA || i === T.JDATA || i === T.JSTUFF;
    if (m === 'GMP') return i === T.DATA || i === T.GSTUFF;
    if (m === 'GFP-F') return i === T.DATA || i === T.GFPH || i === T.GIDLE;
    if (m === 'IMP') return i === T.BDATA || i === T.BIDLE || i === T.BINS;
    return false;
  }

  function paintReal() {
    if (!sv.last || !sv.active || sv.mode !== 'real' || sv.page !== 'one') return;
    drawGrid(sv.last.cells); drawZoom(sv.last.cells); drawHist();
    renderStats(sv.last); renderOh(sv.last); renderLegend(sv.last.cells, false);
    var lg = $('#view-sim [data-sim="log"]'); if (lg) lg.innerHTML = logHtml(sv.realLog, 20);
  }
  // Lịch sử khung (chế độ Thực tế): lùi/tiến chỉ xem lại kết quả đã tính; sv.view = bản chụp S đang xem (null = khung mới nhất)
  var HIST_MAX = 200;
  function viewS() { return sv.view || sv.S; }
  function snapS(S) { return cloneS(S); }
  /** Bản chụp sâu trạng thái S (mảng, mảng kiểu, object con) — trừ P (dùng chung) và hàm (rnd); để khung cũ không bị khung sau sửa đè. */
  function cloneS(v) {
    if (v == null || typeof v !== 'object') return v;
    if (ArrayBuffer.isView(v)) return v.slice();
    if (Array.isArray(v)) return v.map(function (x) { return cloneS(x); });
    var o = {}; for (var k in v) o[k] = k === 'P' || typeof v[k] === 'function' ? v[k] : cloneS(v[k]);
    return o;
  }
  function showHist(i) {
    var h = sv.hist[i]; if (!h) return;
    sv.hpos = i; sv.last = h.last; sv.realLog = h.log.slice(); sv.view = i === sv.hist.length - 1 ? null : h.S; sv.jcFlip = {};
    paintReal();
  }
  function tickReal() {
    if (!sv.active || !sv.S) return;
    if (sv.hpos < sv.hist.length - 1) { showHist(sv.hpos + 1); return; }
    sv.last = step(sv.S, params());
    sv.realLog.unshift({ text: describe(sv.P, sv.last), kind: logKind(sv.P, sv.last) });
    if (sv.realLog.length > 20) sv.realLog.pop();
    sv.hist.push({ last: sv.last, S: snapS(sv.S), log: sv.realLog.slice() });
    if (sv.hist.length > HIST_MAX) sv.hist.shift();
    sv.hpos = sv.hist.length - 1; sv.view = null; sv.jcFlip = {};
    if (root.requestAnimationFrame) root.requestAnimationFrame(paintReal); else paintReal();
  }
  function backReal() { setRunning(false); if (sv.hpos > 0) showHist(sv.hpos - 1); }
  function resetReal() {
    sv.S = create(sv.P, 12345);
    sv.realLog = []; sv.hist = []; sv.hpos = -1; sv.view = null;
    tickReal();
  }

  // ---------- chạy / dừng ----------
  function isReal() { return sv.page === 'one' && sv.mode === 'real'; }
  function setRunning(on) {
    sv.running = !!on && sv.active;
    if (sv.timer) { clearInterval(sv.timer); sv.timer = null; }
    if (isReal()) { if (sv.running) sv.timer = setInterval(tickReal, 1000 / sv.st.fps); }
    else if (sv.running) {
      var A = sv.anim;
      if (!A.playing) { A.playing = true; A.t0 = now() - (A.p >= 1 ? sv.st.dur : A.p * sv.st.dur); }
      requestDraw();
    } else sv.anim.playing = false;
    var b = $('#view-sim [data-sact="run"]');
    if (b) { b.innerHTML = runLabel(sv.running); b.setAttribute('aria-pressed', String(sv.running)); b.classList.toggle('is-on', sv.running); }
  }
  function stopAll() {
    sv.running = false;
    if (sv.timer) { clearInterval(sv.timer); sv.timer = null; }
    if (sv.raf) { cancelAnimationFrame(sv.raf); sv.raf = 0; }
    sv.anim.playing = false;
  }
  function stepOnce() {
    setRunning(false);
    if (isReal()) { tickReal(); return; }
    advanceAll();
    sv.anim.p = 0; sv.anim.t0 = now(); sv.anim.playing = true;
    requestDraw();
  }

  // ---------- sự kiện ----------
  /** Đặt kính lúp (chế độ Thực tế) lên ô fixed stuff đầu tiên, lùi 8 ô để thấy cả ô liền trước. */
  function zoomToFs() {
    var d = gridDims(), len = Math.min(d.cols, 64), total = d.rows * d.cols, at = -1;
    for (var i = 0; i < sv.P.base.length; i++) if (sv.P.base[i] === T.FS) { at = i; break; }
    if (at < 0) return;
    sv.zoom = Math.max(0, Math.min(1, (at - 8) / Math.max(1, total - len)));
    var zi = $('#view-sim [data-sin="zoom"]'); if (zi) zi.value = Math.round(sv.zoom * 1000);
    paintReal();
  }
  function onClick(e) {
    if (!sv.active) return;
    var lk = e.target.closest && e.target.closest('[data-simlab]');
    if (lk) { seedLab(lk.getAttribute('data-simlab'), lk.getAttribute('data-simunit')); return; } // rồi để liên kết #lab/… chạy
    var cl = e.target.closest && e.target.closest('[data-simcm]');
    if (cl) { var q = params(), c = methodOf(sv.sc) === 'BMP' ? q.ppmS : q.ppmC; cl.setAttribute('href', '#calc/cm/' + cl.getAttribute('data-simcm') + '?c=' + c + '&s=' + q.ppmS); return; } // ppm đang kéo
    var gl = e.target.closest && e.target.closest('[data-simgfp]');
    if (gl) { // L, tải, cỡ khung đồ chơi đang chọn (IMIX → để công cụ giữ L cũ)
      var qg = params(), P0 = sv.mode === 'toy' && sv.lanes && sv.lanes[0] && sv.lanes[0].P, dm = P0 && P0.toy ? '&d=' + P0.rows + 'x' + P0.cols : '';
      gl.setAttribute('href', '#calc/gfp/' + gl.getAttribute('data-simgfp') + '?t=' + qg.load + (qg.size !== 'mix' ? '&L=' + qg.size : '') + dm); return;
    }
    var pl = e.target.closest && e.target.closest('[data-simpair]');
    if (pl) { seedPair(sv.sc, pl.getAttribute('data-simpair')); return; } // rồi để liên kết #sim/… chạy
    var b = e.target.closest && e.target.closest('[data-sact]');
    if (b) {
      var a = b.getAttribute('data-sact');
      if (a === 'run') setRunning(!sv.running);
      else if (a === 'step') stepOnce();
      else if (a === 'back') { if (isReal()) backReal(); else backToy(); }
      else if (a === 'jcflip' || a === 'jcpre' || a === 'jcclear') {
        var key = b.getAttribute('data-jb') + ':' + b.getAttribute('data-jk');
        if (a === 'jcflip') { if (sv.jcFlip[key]) delete sv.jcFlip[key]; else sv.jcFlip[key] = true; }
        else if (a === 'jcpre') { sv.jcFlip = {}; (JC_PRESET[b.getAttribute('data-p')] || []).forEach(function (k) { sv.jcFlip[k] = true; }); }
        else sv.jcFlip = {};
        // lần gây lỗi đầu tiên trong phiên: tự mở tab "Phía thu" để thấy hậu quả
        if (a !== 'jcclear' && !sv.jcAuto) { sv.jcAuto = true; sv.st.jcTab = 'rx'; sSet(); }
        setRunning(false);
        var jb = $('#view-sim [data-sim="jcbits"]');
        if (jb && sv.last) {
          jb.innerHTML = jcBitsHtml(sv.P, sv.last);
          var f = a === 'jcflip' ? $('[data-sact="jcflip"][data-jb="' + key.split(':')[0] + '"][data-jk="' + key.split(':')[1] + '"]', jb) : $('[data-sact="' + a + '"]' + (a === 'jcpre' ? '[data-p="' + b.getAttribute('data-p') + '"]' : ''), jb);
          if (f) f.focus();
        }
      }
      else if (a === 'jctab') {
        sv.st.jcTab = b.getAttribute('data-tab'); sSet();
        var tb = b.parentNode, card = tb.parentNode;
        [].forEach.call(tb.querySelectorAll('[data-sact="jctab"]'), function (x) { x.setAttribute('aria-pressed', String(x === b)); });
        [].forEach.call(card.querySelectorAll('[data-jcpanel]'), function (p) { p.hidden = p.getAttribute('data-jcpanel') !== sv.st.jcTab; });
      }
      else if (a === 'tojc') { var jc = document.getElementById('sim-jc'); if (jc) jc.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
      else if (a === 'zoomfs') zoomToFs();
      else if (a === 'zoom') openZoom();
      else if (a === 'unzoom') closeZoom();
      else if (a === 'reset') { var was = sv.running; setRunning(false); if (isReal()) resetReal(); else resetToy(); if (was) setRunning(true); }
      else if (a === 'mode') { var md = b.getAttribute('data-mode'); if (md !== sv.mode) { sv.st.mode = md; sSet(); show(sv.id); } }
      return;
    }
    var cv = e.target.closest && e.target.closest('[data-sim="grid"]');
    if (cv && sv.last) {
      // bấm lên lưới → đặt kính lúp tại đó
      var rc = cv.getBoundingClientRect(), d = gridDims();
      var r = Math.min(d.rows - 1, Math.floor((e.clientY - rc.top) / rc.height * d.rows));
      var c = Math.floor((e.clientX - rc.left) / rc.width * d.cols);
      var len = Math.min(d.cols, 64), total = d.rows * d.cols;
      sv.zoom = Math.max(0, Math.min(1, (r * d.cols + Math.max(0, c - len / 2)) / Math.max(1, total - len)));
      var zi = $('#view-sim [data-sin="zoom"]'); if (zi) zi.value = Math.round(sv.zoom * 1000);
      paintReal();
    }
  }
  function onInput(e) {
    if (!sv.active) return;
    var el = e.target, k = el.getAttribute && el.getAttribute('data-sin');
    if (!k) return;
    if (k === 'fps') { sv.st.fps = +el.value; sSet(); if (sv.timer) setRunning(true); return; }
    if (k === 'dur') { var p0 = sv.anim.p; sv.st.dur = +el.value; sSet(); if (sv.anim.playing) sv.anim.t0 = now() - p0 * sv.st.dur; return; }
    if (k === 'zoom') { sv.zoom = +el.value / 1000; paintReal(); return; }
    if (k === 'pick') { if (e.type === 'change' && el.value) location.hash = '#sim/' + el.value; return; }
    if (k === 'cmpPpm') { sv.st.cmpPpm = +el.value; var oc = $('#view-sim [data-sval="cmpPpm"]'); if (oc) oc.textContent = fmtSigned(k, sv.st.cmpPpm); sSet(); return; }
    var p = params();
    if (k === 'avgN') { sv.st.avgN = +el.value; sSet(); renderLoad(lastRes()); drawHist(); return; }
    if (k === 'toydim') { if (p.toyDim !== el.value) { p.toyDim = el.value; sSet(); show(sv.id); } return; }
    if (k === 'size') p.size = el.value === 'mix' ? 'mix' : +el.value;
    else { p[k] = +el.value; var o = $('#view-sim [data-sval="' + k + '"]'); if (o) o.textContent = fmtSigned(k, p[k]); }
    sSet();
    updatePpmFx();
    if (sv.S && sv.P && (sv.P.method === 'GFP-F' || sv.P.method === 'IMP')) { renderLoad(lastRes()); drawHist(); }
    if (isReal() && !sv.timer) tickReal(); // đang dừng: chạy một khung để thấy ngay tác dụng
  }

  function defaultZoom(P) {
    // AMP/BMP: đặt kính lúp quanh PJO nếu PJO trong vùng tải; còn lại: đầu vùng tải
    if (P.just) {
      var q = P.just.opp.filter(function (x) { return x.cell >= 0; })[0];
      if (q) { var total = P.rows * P.cols, len = Math.min(P.cols, 64); return Math.max(0, Math.min(1, q.cell / Math.max(1, total - len))); }
    }
    return 0;
  }

  // ---------- phóng to (lớp phủ trong trang) ----------
  // Chuyển CHÍNH các nút DOM (canvas, điều khiển, nhật ký) sang lớp phủ rồi trả về chỗ cũ (đánh dấu bằng comment),
  // nên trạng thái mô phỏng, listener và rAF không đổi; chỉ vẽ lại theo kích thước mới.
  function zoomTargets() {
    var q = function (s) { return $('#view-sim ' + s); };
    var ctl = q('[data-zoomctl]');
    if (sv.page === 'compare') return { main: [q('.sim-cmpwrap')], side: [ctl] };
    return { main: [q(isReal() ? '.sim-gridcard' : '.sim-stagecard')], side: [ctl, q('.sim-logbox')] };
  }
  function moveInto(el, host, moved) {
    if (!el) return;
    var ph = document.createComment('sim-zoom'); el.parentNode.replaceChild(ph, el);
    host.appendChild(el); moved.push({ el: el, ph: ph });
  }
  function openZoom() {
    if (sv.zoomed || !sv.active) return;
    var tg = zoomTargets(), v = $('#view-sim');
    var ov = document.createElement('div');
    ov.className = 'sim-zoomov' + (sv.page === 'compare' ? ' sim-zoomov--cmp' : '');
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Mô phỏng phóng to');
    ov.innerHTML = '<div class="sim-zoombar"><b>' + esc(sv.sc ? sv.sc.name || sv.sc.id : CMP_NAME) + '</b><span class="muted">Esc để thu nhỏ</span>' +
      '<button type="button" class="btn sim-zoomclose" data-sact="unzoom" title="Thu nhỏ về trang (Esc)">' + ico('x') + 'Thu nhỏ</button></div>' +
      '<div class="sim-zoombody"><div class="sim-zoommain"></div><div class="sim-zoomside"></div></div>';
    v.appendChild(ov);
    sv.ov = ov; sv.moved = [];
    tg.main.forEach(function (e) { moveInto(e, $('.sim-zoommain', ov), sv.moved); });
    tg.side.forEach(function (e) { moveInto(e, $('.sim-zoomside', ov), sv.moved); });
    sv.zoomed = true;
    document.documentElement.classList.add('sim-zoom-lock');
    try { var rf = ov.requestFullscreen && ov.requestFullscreen(); if (rf && rf.catch) rf.catch(function () { /* bỏ qua */ }); } catch (e) { /* bỏ qua */ }
    $('.sim-zoomclose', ov).focus();
    redraw();
  }
  function closeZoom(silent) {
    if (!sv.zoomed) return;
    sv.zoomed = false;
    var hadFs = document.fullscreenElement && document.fullscreenElement === sv.ov;
    sv.moved.reverse().forEach(function (m) { if (m.ph.parentNode) m.ph.parentNode.replaceChild(m.el, m.ph); });
    sv.moved = [];
    if (sv.ov && sv.ov.parentNode) sv.ov.parentNode.removeChild(sv.ov);
    sv.ov = null;
    document.documentElement.classList.remove('sim-zoom-lock');
    if (hadFs && document.exitFullscreen) { try { var r = document.exitFullscreen(); if (r && r.catch) r.catch(function () { /* bỏ qua */ }); } catch (e) { /* bỏ qua */ } }
    if (silent !== true) {
      var zb = $('#view-sim [data-sact="zoom"]'); if (zb) zb.focus();
      redraw();
    }
  }

  // ---------- vòng đời view ----------
  function redraw() {
    if (!sv.active) return;
    if (isReal()) paintReal();
    else { var cvs = document.querySelectorAll('#view-sim canvas'); for (var i = 0; i < cvs.length; i++) cvs[i]._w = 0; if (sv.page === 'one') renderToyDom(); requestDraw(); }
  }
  function init() {
    var v = document.getElementById('view-sim');
    if (!v) throw new Error('Thiếu #view-sim trong index.html');
    v.addEventListener('click', onClick);
    v.addEventListener('input', onInput);
    v.addEventListener('change', onInput);
    document.addEventListener('keydown', function (e) { if (sv.zoomed && (e.key === 'Escape' || e.key === 'Esc')) { e.preventDefault(); closeZoom(); } });
    // thoát toàn màn hình bằng Esc của trình duyệt -> thu nhỏ luôn
    document.addEventListener('fullscreenchange', function () {
      if (sv.zoomed && sv.ov) { if (document.fullscreenElement === sv.ov) sv.inFs = true; else if (sv.inFs) { sv.inFs = false; closeZoom(); } }
      else sv.inFs = false;
      if (sv.zoomed) setTimeout(redraw, 60);
    });
    var rt = null;
    root.addEventListener('resize', function () { if (!sv.active) return; clearTimeout(rt); rt = setTimeout(redraw, 120); });
    if (root.matchMedia) {
      var mq = root.matchMedia('(prefers-color-scheme: dark)');
      var re = function () { if (sv.active) { readColors(); lumCache = {}; redraw(); } };
      if (mq.addEventListener) mq.addEventListener('change', re);
    }
    // đổi giao diện sáng/tối bằng nút → đọc lại màu
    document.addEventListener('click', function (e) { if (sv.active && e.target.closest && e.target.closest('#theme-btn')) setTimeout(function () { readColors(); lumCache = {}; redraw(); }, 0); });
    // tab ẩn → dừng vẽ (rAF tự dừng); quay lại → vẽ tiếp
    document.addEventListener('visibilitychange', function () { if (sv.active && !document.hidden && !isReal()) { if (sv.anim.playing) sv.anim.t0 = now() - sv.anim.p * sv.st.dur; requestDraw(); } });
  }
  function show(id) {
    closeZoom(true);
    stopAll();
    sv.active = true;
    sv.st = sv.st || loadSt();
    if (id === 'compare' && compareSet()) {
      sv.page = 'compare'; sv.id = 'compare'; sv.sc = null;
      sv.lanes = compareSet().concat(packetSet()).map(function (x) { return makeLane(x); });
      sv.P = sv.lanes[0].P; sv.S = sv.lanes[0].S;
      buildCompare();
      resetToy();
      if (!reducedMotion()) setRunning(true);
      return;
    }
    var sc = byId(id) || sortedMaps()[0];
    if (!sc) { $('#view-sim').innerHTML = '<p class="muted">Chưa có dữ liệu ánh xạ (data/transport-mapping.js).</p>'; return; }
    sv.page = 'one';
    if (sv.id !== sc.id || !sv.realP) { sv.realP = prep(sc); sv.zoom = defaultZoom(sv.realP); }
    sv.id = sc.id; sv.sc = sc;
    sv.st.last = sc.id; sSet();
    sv.mode = sv.st.mode;
    if (sv.mode === 'real') {
      sv.lanes = []; sv.P = sv.realP;
      build(); resetReal();
    } else {
      sv.lanes = [makeLane(sc, toyDimOpt(methodOf(sc), params().toyDim))]; sv.P = sv.lanes[0].P; sv.S = sv.lanes[0].S;
      build(); resetToy();
      if (!reducedMotion()) setRunning(true);
    }
  }
  function hide() { closeZoom(true); sv.active = false; stopAll(); }
  function items() {
    var list = sortedMaps().map(function (x) { return { id: x.id, name: x.name || x.id, method: methodOf(x) === 'PDH-BIT' ? 'PDH' : methodOf(x), hint: x.summary || '' }; });
    if (compareSet()) list.unshift({ id: 'compare', name: CMP_NAME, method: 'SO SÁNH', hint: 'Bảng AMP · BMP · GMP · GFP-F · IMP và các làn chạy song song' });
    return list;
  }

  root.MapSimView = { init: init, show: show, hide: hide, items: items, _state: sv };
})(typeof window !== 'undefined' ? window : globalThis);
