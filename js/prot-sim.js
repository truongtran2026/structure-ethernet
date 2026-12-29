/*
 * prot-sim.js — trang "Chuyển mạch bảo vệ" (#prot/<schemeId>, #prot/compare), đọc window.TPROT (transport-schema.md mục 7).
 *  1) Phần thuần ProtModel (xuất cả module.exports để kiểm bằng Node): bộ máy sự kiện rời rạc theo µs cho 4 kind
 *     sncp / linear / ring2f / ring4f. Mọi mã bit lấy từ requests/status/aps.bytes theo role/scope — không hardcode giá trị.
 *     Chuỗi: lỗi vật lý → phát hiện (triggers.detectMs) → hold-off → phát APS → trễ sợi (km × propUsPerKm)
 *     + acceptFrames × chu kỳ khung → nút đầu xa hành động → … → WTR.
 *  2) Phần giao diện ProtView (chỉ khi có document): sơ đồ SVG bấm được, công tắc bridge/selector, thẻ byte APS,
 *     bảng ưu tiên, dòng thời gian ms, điều khiển, ví dụ chuẩn ✓/✗, trang So sánh.
 */
(function (root) {
  'use strict';

  // =====================================================================
  // Phần thuần: ProtModel
  // =====================================================================
  var KINDS = ['sncp', 'linear', 'ring2f', 'ring4f'];
  var SIDES = ['cw', 'ccw'];
  var MAX_EVENTS = 40000;

  function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
  function num(x, d) { return typeof x === 'number' && isFinite(x) ? x : d; }
  function opp(s) { return s === 'cw' ? 'ccw' : 'cw'; }
  function bin(n, len) { var s = (Math.max(0, n | 0)).toString(2); while (s.length < len) s = '0' + s; return s.slice(-len); }
  function flat(s) { return String(s == null ? '' : s).replace(/[^01]/g, ''); }
  function copy(o) { return o == null ? o : JSON.parse(JSON.stringify(o)); }
  function isRing(kind) { return kind === 'ring2f' || kind === 'ring4f'; }

  // ---------- bảng yêu cầu: tìm theo role/scope, xếp hạng theo thứ tự ----------
  var ROLE_ALIASES = { sf: ['sf', 'sfl', 'sfh'], sd: ['sd', 'sdl', 'sdh'], sfh: ['sfh', 'sf', 'sfl'], sfl: ['sfl', 'sf', 'sfh'],
    sdh: ['sdh', 'sd', 'sdl'], sdl: ['sdl', 'sd', 'sdh'], sfp: ['sfp'], sdp: ['sdp'], dnr: ['dnr'], rr: ['rr'] };
  /** Mục request theo role (+ scope cho ring). Không có scope trùng thì nhận mục không ghi scope. */
  function findReq(sc, role, scope) {
    var list = sc.requests || [], names = ROLE_ALIASES[role] || [role];
    for (var k = 0; k < names.length; k++) {
      var hit = null, loose = null;
      for (var i = 0; i < list.length; i++) {
        var r = list[i];
        if (!r || r.role !== names[k]) continue;
        if (scope && r.scope === scope) { hit = r; break; }
        if (!r.scope && !loose) loose = r;
        if (!scope && !hit) hit = r;
      }
      if (hit || loose) return hit || loose;
    }
    return null;
  }
  /** Hạng ưu tiên: 0 = cao nhất (vị trí trong requests). Không có trong bảng → Infinity. */
  function rankOf(sc, role, scope) {
    var r = findReq(sc, role, scope);
    if (r) return sc.requests.indexOf(r);
    // Không có SF-P/SD-P riêng trong bảng: P hỏng mang cùng ưu tiên SF/SD (SNCP G.841 Bảng 8-1: FS không bị SF trên P ghi đè;
    // cùng mức thì kênh 0 thắng → giữ W khi W và P cùng hỏng).
    if (role === 'sfp') { var sf = findReq(sc, 'sf', scope); return sf ? sc.requests.indexOf(sf) : Infinity; }
    if (role === 'sdp') { var sd = findReq(sc, 'sd', scope); return sd ? sc.requests.indexOf(sd) : Infinity; }
    return Infinity;
  }
  /** role → mục request để mã hoá: sfp/sdp không có thì mượn SF/SD (kênh 0 = bảo vệ). */
  function reqEntry(sc, role, scope) {
    return findReq(sc, role, scope) || (role === 'sfp' ? findReq(sc, 'sf', scope) : role === 'sdp' ? findReq(sc, 'sd', scope) : null) ||
      (role === 'dnr' ? findReq(sc, 'nr') : null);
  }
  function statusEntry(sc, role) { return (sc.status || []).filter(function (s) { return s && s.role === role; })[0] || null; }

  // ---------- cấu hình mặc định ----------
  function defaults(sc) {
    var t = sc.timers || {}, mon = sc.monitoring || null;
    return {
      direction: (sc.direction || ['uni'])[0],
      revertive: (sc.revertive && sc.revertive.default) || (isRing(sc.kind) ? 'revertive' : 'non-revertive'),
      monitoring: mon && mon.default ? mon.default : (mon && mon.types && mon.types[0] ? mon.types[0].id : null),
      holdOffMs: num(t.holdOffMs && t.holdOffMs.default, 0),
      wtrS: num(t.wtrS && t.wtrS.default, 300)
    };
  }

  // ---------- topo ----------
  function prepTopo(sc) {
    var T = sc.topology || {}, nodes = (T.nodes || []).filter(Boolean), links = (T.links || []).filter(Boolean);
    var byId = {}, linkById = {}, fib = {}, problems = [];
    nodes.forEach(function (n, i) { byId[n.id] = { i: i, n: n, links: [] }; });
    links.forEach(function (l) {
      linkById[l.id] = l;
      if (!byId[l.a] || !byId[l.b]) { problems.push('nhịp ' + l.id + ' trỏ tới nút không có'); return; }
      byId[l.a].links.push(l); byId[l.b].links.push(l);
      (l.fibers || []).forEach(function (f) { fib[f.id] = { f: f, link: l }; });
    });
    var topo = { nodes: nodes, byId: byId, links: links, linkById: linkById, fib: fib, problems: problems };
    if (isRing(sc.kind)) buildRing(topo);
    return topo;
  }
  /** Thứ tự vòng: đi từ nút đầu theo các nhịp; cw = theo thứ tự, ccw = ngược lại. */
  function buildRing(topo) {
    var order = [], side = {}, n0 = topo.nodes[0];
    if (!n0) return;
    var cur = n0.id, prevLink = null, guard = 0;
    while (guard++ < 64) {
      order.push(cur);
      var ls = topo.byId[cur].links.filter(function (l) { return l !== prevLink; });
      var nx = ls[0];
      if (!nx) break;
      var other = nx.a === cur ? nx.b : nx.a;
      side[cur] = side[cur] || {}; side[cur].cw = { link: nx, nb: other };
      side[other] = side[other] || {}; side[other].ccw = { link: nx, nb: cur };
      prevLink = nx; cur = other;
      if (cur === n0.id) break;
    }
    topo.ring = { order: order, side: side };
    if (order.length !== topo.nodes.length) topo.problems.push('topology không thành một vòng khép kín');
  }
  /** Sợi trên nhịp l mang hướng from → to. */
  function carries(f, l, from) {
    if (f.dir === 'both' || !f.dir) return true;
    return (f.dir === 'a2b' && l.a === from) || (f.dir === 'b2a' && l.b === from);
  }
  function fibersFrom(l, from, roles) {
    return (l.fibers || []).filter(function (f) { return carries(f, l, from) && (!roles || roles.indexOf(f.role) >= 0); });
  }
  function nodeNum(topo, id) { var b = topo.byId[id]; return b ? num(b.n.nodeId, b.i) : -1; }
  function nodeByNum(topo, k) { for (var i = 0; i < topo.nodes.length; i++) if (nodeNum(topo, topo.nodes[i].id) === k) return topo.nodes[i].id; return null; }

  /** Dãy nút của đường đi (danh sách linkId) bắt đầu từ `from`. */
  function pathNodes(topo, from, linkIds) {
    var seq = [from], cur = from;
    for (var i = 0; i < (linkIds || []).length; i++) {
      var l = topo.linkById[linkIds[i]];
      if (!l || (l.a !== cur && l.b !== cur)) return null;
      cur = l.a === cur ? l.b : l.a; seq.push(cur);
    }
    return seq;
  }
  /** BFS đường vòng tránh các nhịp `avoid` (SNCP/ODU: đường P không ghi sẵn). */
  function bfs(topo, from, to, avoid) {
    var prev = {}, q = [from], seen = {}; seen[from] = true;
    while (q.length) {
      var u = q.shift();
      if (u === to) break;
      topo.byId[u].links.forEach(function (l) {
        if (avoid.indexOf(l.id) >= 0) return;
        var v = l.a === u ? l.b : l.a;
        if (seen[v]) return;
        seen[v] = true; prev[v] = { u: u, l: l.id }; q.push(v);
      });
    }
    if (!seen[to]) return null;
    var out = [], c = to;
    while (c !== from) { out.unshift(prev[c].l); c = prev[c].u; }
    return out;
  }

  // ---------- nhóm tuyến tính (sncp / linear): đầu H, đầu T, kênh 0 = P, 1…n = W ----------
  function buildGroups(sc, topo) {
    var svcs = (sc.services || []).filter(Boolean), groups = [];
    var normals = svcs.filter(function (s) { return s.kind !== 'extra'; });
    function mk(id, from, to, list) {
      var g = { id: id, H: from, T: to, chans: {}, svc: [], n: 0 };
      var used = {}, w0 = null;
      list.forEach(function (s, k) {
        // SNCP: mỗi luồng là một nhóm riêng → kênh 1 (số ch của dịch vụ chỉ là nhãn)
        var c = sc.kind === 'sncp' ? 1 : num(s.ch, k + 1); if (c < 1 || used[c]) c = k + 1; used[c] = true;
        var seq = pathNodes(topo, s.from, s.path);
        if (!seq) { topo.problems.push('dịch vụ ' + s.id + ': path không liên thông'); return; }
        if (s.from !== from) seq = seq.reverse();
        g.chans[c] = { c: c, links: s.from === from ? s.path.slice() : s.path.slice().reverse(), nodes: seq, role: 'w' };
        g.svc.push({ s: s, ch: c });
        g.n = Math.max(g.n, c);
        if (!w0) w0 = s;
      });
      var w1 = g.chans[1] || g.chans[Object.keys(g.chans)[0]];
      if (!w1) return null;
      // P: protPath nếu dữ liệu ghi; cùng nhịp nếu nhịp có sợi p; không thì đường vòng tránh nhịp W
      var pl = null;
      if (w0 && Array.isArray(w0.protPath) && w0.protPath.length) {
        var pseq = pathNodes(topo, w0.from, w0.protPath);
        if (pseq && pseq[pseq.length - 1] === w0.to) pl = w0.from === from ? w0.protPath.slice() : w0.protPath.slice().reverse();
        else topo.problems.push('dịch vụ ' + w0.id + ': protPath không liên thông ' + w0.from + ' → ' + w0.to);
      }
      if (!pl) {
        var same = w1.links.every(function (lid) { return (topo.linkById[lid].fibers || []).some(function (f) { return f.role === 'p'; }); });
        pl = same ? w1.links.slice() : bfs(topo, from, to, w1.links);
      }
      if (!pl) { topo.problems.push('không tìm được đường bảo vệ cho ' + id); return null; }
      g.chans[0] = { c: 0, links: pl, nodes: pathNodes(topo, from, pl), role: 'p' };
      if (sc.kind !== 'sncp') svcs.filter(function (s) { return s.kind === 'extra'; }).forEach(function (s) {
        // extra traffic: số kênh trong K1/APS (MSP 15, ODU 255); dữ liệu không ghi thì 15
        g.extraCh = num(s.ch, 15) > g.n ? num(s.ch, 15) : 15;
        g.svc.push({ s: s, ch: g.extraCh, extra: true });
      });
      return g;
    }
    if (sc.kind === 'sncp') {
      normals.forEach(function (s) { var g = mk(s.id, s.from, s.to, [s]); if (g) groups.push(g); });
    } else if (normals.length) {
      var f = normals[0].from, t = normals[0].to;
      var same = normals.filter(function (s) { return (s.from === f && s.to === t) || (s.from === t && s.to === f); });
      var g = mk('g', f, t, same);
      if (g) groups.push(g);
    }
    return groups;
  }
  /** Sợi mang kênh c theo chiều from → to trên nhịp l. */
  function chanFiber(l, from, c, isP) {
    var cand = fibersFrom(l, from).filter(function (f) { return isP ? f.role === 'p' : f.role !== 'p'; });
    if (!cand.length) cand = fibersFrom(l, from).filter(function (f) { return f.role === 'wp'; });
    var exact = cand.filter(function (f) { return f.ch === c; });
    if (exact.length) return exact[0];
    var loose = cand.filter(function (f) { return f.ch == null; });
    return loose[0] || (isP ? null : cand.filter(function (f) { return f.ch == null || f.ch === c; })[0]) || null;
  }
  /** Các chặng (link, from, to, fiber) của kênh c theo chiều tới nút `dst`. */
  function chanHops(sim, g, c, dst) {
    var ch = g.chans[c]; if (!ch) return null;
    var seq = ch.nodes.slice(), links = ch.links.slice();
    if (dst === g.H) { seq.reverse(); links.reverse(); }
    var out = [];
    for (var i = 0; i < links.length; i++) {
      var l = sim.topo.linkById[links[i]];
      out.push({ link: l, from: seq[i], to: seq[i + 1], fiber: chanFiber(l, seq[i], c, c === 0) });
    }
    return out;
  }

  // ---------- trạng thái vật lý ----------
  function fiberState(sim, f) { return sim.fib[f.id] || 'ok'; }
  /** Tình trạng một dãy chặng tới đầu thu: mức xấu nhất + chặng hỏng có phải chặng cuối (kề đầu thu) không. */
  function hopsCond(sim, hops) {
    var lvl = null, last = false;
    if (!hops) return { level: 'sf', lastHop: true };
    hops.forEach(function (h, i) {
      var st = !h.fiber ? 'sf' : fiberState(sim, h.fiber);
      if (sim.down[h.from]) st = 'sf';
      if (st === 'sf' || (st === 'sd' && lvl !== 'sf')) { lvl = st; last = i === hops.length - 1; }
    });
    return { level: lvl, lastHop: last };
  }

  // ---------- trigger ----------
  function triggersFor(sim, level) {
    var mon = sim.opts.monitoring;
    return (sim.sc.triggers || []).filter(function (t) {
      return t && t.level === level.toUpperCase() && (!t.types || !mon || t.types.indexOf(mon) >= 0);
    });
  }
  /** Chọn trigger: lỗi kề đầu thu → LOS; lỗi xa hơn → AIS; không có thì trigger đầu tiên cùng mức. */
  function pickTrigger(sim, level, lastHop) {
    var ts = triggersFor(sim, level);
    if (!ts.length) return null;
    if (level === 'sf') {
      var re = lastHop ? /LOS/i : /AIS/i;
      var hit = ts.filter(function (t) { return re.test(t.id + ' ' + (t.label || '')); })[0];
      if (!hit && lastHop) hit = ts.filter(function (t) { return /AIS/i.test(t.id); })[0];
      return hit || ts[0];
    }
    return ts[0];
  }

  // ---------- hàng đợi sự kiện ----------
  function push(sim, at, ev) {
    ev.at = at; ev.seq = ++sim.seq;
    var q = sim.q, i = q.length;
    while (i > 0 && (q[i - 1].at > at || (q[i - 1].at === at && q[i - 1].seq > ev.seq))) i--;
    q.splice(i, 0, ev);
  }
  function mark(sim, type, node, text, extra) {
    var m = { t: sim.t, type: type, node: node || null, text: text };
    if (extra) for (var k in extra) m[k] = extra[k];
    sim.marks.push(m);
    if (sim.marks.length > 3000) sim.marks.splice(0, 500);
    sim.ver++;
    traceMark(sim, m);
  }

  // ---------- nhật ký từng bước (GD14b) ----------
  // Mỗi lần một nút đổi byte phát (hoặc đổi trạng thái) là một bước: { t, node, type, see, path, acts, tx, res, snap }.
  // Bộ máy ghi lại nhánh lưu đồ đã đi (dp) trong lúc tính → UI tô đúng nhánh thật, không ước lượng.
  // Chỉ ghi, không đổi hành vi: runExample cho kết quả y như trước.
  var ACT_TYPES = { bridge: 1, switch: 1, info: 1 };
  var MAX_TRACE = 1500;
  function stateOf(sim, nid) { return sim.down[nid] ? 'down' : isRing(sim.kind) ? ringState(sim, nid) : linState(sim, nid); }
  /** Nhãn ngắn trạng thái nút cho sơ đồ thu nhỏ. */
  function nodeShort(sim, nid) {
    if (sim.down[nid]) return 'hỏng';
    if (isRing(sim.kind)) {
      var N = sim.rs && sim.rs[nid]; if (!N) return '';
      if (N.mode === 'pass') return '⇉';
      if (N.mode === 'kpass') return '⇉K';
      if (N.sw.cw === 'ring' || N.sw.ccw === 'ring') return (N.wtr ? 'WTR ' : '') + '↺ vòng';
      if (N.sw.cw === 'span' || N.sw.ccw === 'span') return (N.wtr ? 'WTR ' : '') + '⇄ span';
      if (N.br && (N.br.cw || N.br.ccw)) return N.mode === 'release' ? 'gỡ (Br)' : 'Br';
      return '';
    }
    var out = '';
    (sim.groups || []).forEach(function (g) {
      var e = g.end && g.end[nid]; if (!e || out) return;
      if (e.select > 0 && e.select <= g.n) out = 'chọn P' + (e.wtr ? ' · WTR' : '');
      else if (e.bridge > 0 && e.bridge <= g.n && (sim.sc.arch || '1+1') !== '1+1') out = 'cầu → P';
    });
    return out;
  }
  /** Hai chiều của một luồng, tách riêng: { from, to, lane: 'w'|'p', ok, why, trig, segs } (fwd = đầu H → đầu T của nhóm / from → to của luồng). */
  function svcDirs(x) {
    var a = x.g ? x.g.H : x.s.from, b = x.g ? x.g.T : x.s.to;
    return [[a, b, x.fwd], [b, a, x.rev]].map(function (d) {
      var r = d[2] || {};
      return { from: d[0], to: d[1], lane: r.viaP ? 'p' : 'w', ok: !!r.ok, why: r.why || '', trig: r.trig || '', at: r.breakAt || '', cf: r.cutFiber || null, segs: (r.segs || []).map(function (q) { return [q.from, q.to, q.lane, q.fiber || null]; }) };
    });
  }
  function snapshot(sim) {
    var st = {}, bd = {};
    sim.topo.nodes.forEach(function (n) { st[n.id] = stateOf(sim, n.id); bd[n.id] = nodeShort(sim, n.id); });
    var sv = services(sim).map(function (x) {
      return { id: x.id, label: x.s.label || x.id, up: x.up, extra: !!x.extra, squelch: !!x.squelch, segs: (x.fwd.segs || []).map(function (s) { return [s.from, s.to, s.lane]; }), dirs: svcDirs(x) };
    });
    return { fib: copy(sim.fib), defect: copy(sim.defect || {}), down: copy(sim.down), st: st, bd: bd, svc: sv, probes: probes(sim), sel: selectors(sim) };
  }
  /** GD14f: mỗi bộ chọn SNCP (ở đầu thu của từng chiều từng luồng): { node, far, svc, lane, forced, cmd, up, why }. Chỉ kind sncp. */
  function selectors(sim) {
    var out = [];
    if (sim.kind !== 'sncp') return out;
    (sim.groups || []).forEach(function (g) {
      var gs = g.svc[0]; if (!gs) return;
      [g.H, g.T].forEach(function (nid) {
        var e = g.end && g.end[nid]; if (!e || sim.down[nid]) return;
        var r = linRoute(sim, g, gs, nid), lane = e.select > 0 ? 'p' : 'w', cmd = e.cmd ? ((reqEntry(sim.sc, e.cmd.role) || {}).abbr || e.cmd.role.toUpperCase()) : '';
        var w = e.lastWin, we = w && w.role && w.role !== 'nr' ? reqEntry(sim.sc, w.role) : null, why;
        if (cmd) why = 'bị ép bởi lệnh ' + cmd;
        else if (e.wtr) why = 'đang chờ WTR rồi mới quay về W';
        else if (we) why = (we.plain || we.name || we.abbr) + (we.abbr ? ' (' + we.abbr + ')' : '');
        else why = lane === 'p' ? 'ở lại P (không tự quay về)' : 'không có yêu cầu';
        out.push({ node: nid, far: e.far, svc: gs.s.id, label: gs.s.label || gs.s.id, lane: lane, forced: !!e.cmd, cmd: cmd, up: !!r.ok, why: why });
      });
    });
    return out;
  }
  /** Đầu dò ở đầu vào bộ chọn (tuyến tính): mỗi kênh một mục { node, svc, c, cond, trig, miss }. */
  function probes(sim) {
    return (sim.mps || []).filter(function (mp) { return mp.kind === 'lin'; }).map(function (mp) {
      return { node: mp.e.node, far: mp.e.far, svc: mp.g.svc[0] ? mp.g.svc[0].s.id : mp.g.id, g: mp.g.id, c: mp.c, cond: mp.cond || null, trig: mp.cond && mp.trig ? mp.trig.id : null, miss: mp.miss ? copy(mp.miss) : null };
    });
  }
  function pushStep(sim, s) {
    s.res = s.res || []; s.acts = s.acts || []; s.tx = s.tx || []; s.see = s.see || [];
    var np = sim._np;
    if (np && s.node) np.done[s.node] = true;
    if (np && s.type === 'eval' && np.evalT == null) np.evalT = s.t;
    sim.trace.push(s);
    if (sim.trace.length > MAX_TRACE) sim.trace.splice(0, 200);
  }
  // ---------- GD14f: bước "không làm gì" (SNCP) ----------
  // Sau mỗi sự kiện người dùng/ví dụ, nút có bộ chọn mà không có bước nào trong đợt đó được ghi một bước 'noop':
  // người học thấy rõ "nút này đã xét và không phải làm gì" thay vì tưởng bị thiếu.
  var NOOP_EVENTS = { fault: 1, repair: 1, cmd: 1 };
  function noopArm(sim, m) {
    sim._np = { t: sim.t, evalT: null, done: {} };
    if (m.node) sim._np.done[m.node] = true;
  }
  /** Ghi các bước noop của đợt đang chờ (gọi trước khi thời gian tiến qua evalT, hoặc khi hàng đợi cạn). */
  function noopFlush(sim) {
    var np = sim._np; if (!np) return;
    sim._np = null;
    if (!sim.trace || sim.kind !== 'sncp') return;
    var last = sim.trace[sim.trace.length - 1], t = Math.max(np.evalT != null ? np.evalT : np.t, last ? last.t : 0), by = {}, order = [];
    (sim.groups || []).forEach(function (g) {
      [g.H, g.T].forEach(function (nid) { var e = g.end && g.end[nid]; if (e && !sim.down[nid] && !np.done[nid]) { if (!by[nid]) { by[nid] = []; } by[nid].push(g); } });
    });
    sim.topo.nodes.forEach(function (n) { if (by[n.id]) order.push(n.id); });
    var sels = selectors(sim), snap = null;
    order.forEach(function (nid) {
      var items = by[nid].map(function (g) {
        var sv = sels.filter(function (x) { return x.node === nid && x.svc === g.svc[0].s.id; })[0];
        var lane = sv ? sv.lane.toUpperCase() : 'W', id = g.svc[0].s.id, far = sv ? sv.far : '';
        return { svc: id, far: far, lane: lane, text: 'chiều ' + far + '→' + nid + ' của ' + id + ' vẫn nhận tốt trên ' + lane + ' → giữ ' + lane };
      });
      var tail = 'Cầu phát ở ' + nid + ' luôn gửi cả W và P; SNCP một chiều không có APS nên không ai báo ' + nid + ' → không làm gì.';
      var say = nid + ': ' + items.map(function (x) { return x.text; }).join('; ') + '. ' + tail;
      snap = snap || snapshot(sim);
      var st = stateOf(sim, nid);
      sim.marks.push({ t: t, type: 'noop', node: nid, text: 'không làm gì: ' + items.map(function (x) { return x.text; }).join('; ') }); sim.ver++;
      pushStep(sim, { t: t, node: nid, type: 'noop', see: [], acts: [], tx: [], res: [], path: ['det', 'dF:no', 'aKeep'], st0: st, st: st, info: { noop: { items: items, say: say } }, snap: snap });
    });
  }
  function traceMark(sim, m) {
    if (!sim.trace || m.type === 'tx') return;
    var d = sim._dc;
    if (d && m.node === d.node && !m.user) { (ACT_TYPES[m.type] || m.preempt ? d.acts : d.see).push(m); return; }
    if (m.user || m.type === 'info' || m.wait) {
      if (m.user && sim._np) noopFlush(sim);
      pushStep(sim, { t: sim.t, node: m.node, type: m.user ? (m.type === 'cmd' ? 'cmd' : m.type) : m.wait ? 'holdoff' : 'info',
        see: [m], path: m.user && m.type !== 'cmd' ? ['ev'] : ['det'], snap: snapshot(sim) });
      if (m.type === 'cmd' && m.node) (sim.obs[m.node] = sim.obs[m.node] || []).push(m);
      if (m.user && sim.kind === 'sncp' && NOOP_EVENTS[m.type]) noopArm(sim, m);
      return;
    }
    if (m.type === 'lost' || m.type === 'restore') {
      var L = sim.trace[sim.trace.length - 1];
      if (L) { L.res.push(m); L.snap = snapshot(sim); } else pushStep(sim, { t: sim.t, node: null, type: 'info', see: [m], path: ['ev'], snap: snapshot(sim) });
      return;
    }
    if (m.node) (sim.obs[m.node] = sim.obs[m.node] || []).push(m);
  }
  function decBegin(sim, nid) {
    sim._dc = sim.trace ? { node: nid, t: sim.t, st0: stateOf(sim, nid), path: [], acts: [], see: (sim.obs[nid] || []).slice(), tx: [], info: {} } : null;
    if (sim.trace) sim.obs[nid] = [];
  }
  /** Ghi một nút lưu đồ đã đi qua (out = nhánh của ô quyết định). */
  function dp(sim, id, out) { var d = sim._dc; if (!d) return; var k = out == null ? id : id + ':' + out; if (d.path.indexOf(k) < 0) d.path.push(k); }
  function dinfo(sim, k, v) { if (sim._dc) sim._dc.info[k] = v; }
  function decEnd(sim) {
    var d = sim._dc; if (!d) return;
    sim._dc = null;
    var st = stateOf(sim, d.node);
    var hard = d.see.some(function (m) { return m.type !== 'rx'; });
    if (!d.tx.length && !d.acts.length && st === d.st0 && !hard) return;
    var pre = [];
    d.see.forEach(function (m) { var p = m.type === 'rx' ? 'rx' : 'det'; if (pre.indexOf(p) < 0) pre.push(p); });
    var path = pre.concat(sim.kind === 'sncp' ? ['dF:yes', 'in'] : ['in'], d.path), snap = snapshot(sim);
    // mỗi byte phát đổi là một bước; các bước cùng một lần tính dùng chung "thấy gì" và nhánh lưu đồ
    var txs = d.tx.length ? d.tx : [null];
    txs.forEach(function (x, i) {
      pushStep(sim, { t: d.t, node: d.node, type: 'eval', see: d.see, acts: i === 0 ? d.acts : [], tx: x ? [x] : [], path: path, st0: d.st0, st: st,
        info: d.info, part: txs.length > 1 ? { k: i + 1, n: txs.length } : null, snap: snap });
    });
  }
  function apsDelayUs(sim, km) {
    var a = sim.sc.aps || {}, t = sim.sc.timers || {};
    return km * num(t.propUsPerKm, 5) + num(a.acceptFrames, 3) * num(a.framePeriodUs, 125);
  }
  function acceptUs(sim) { var a = sim.sc.aps || {}; return num(a.acceptFrames, 3) * num(a.framePeriodUs, 125); }

  // ---------- tạo mô phỏng ----------
  function create(sc, opts) {
    var o = defaults(sc);
    for (var k in (opts || {})) if (opts[k] != null) o[k] = opts[k];
    if ((sc.direction || []).length && sc.direction.indexOf(o.direction) < 0) o.direction = sc.direction[0];
    var sim = { sc: sc, kind: sc.kind, opts: o, t: 0, q: [], seq: 0, ver: 0, nEv: 0,
      fib: {}, defect: {}, down: {}, marks: [], flights: [], hist: {}, stHist: {}, txChange: {}, svc: {}, mps: [], episode: 0 };
    sim.topo = prepTopo(sc);
    sim.problems = sim.topo.problems.slice();
    if (KINDS.indexOf(sc.kind) < 0) sim.problems.push('kind "' + sc.kind + '" chưa có bộ máy');
    sim.extraOn = true;
    sim.trace = null; sim.obs = {}; sim._dc = null;
    if (isRing(sc.kind)) initRing(sim); else initLinear(sim);
    evalAll(sim);
    // trạng thái ban đầu coi như đã ổn định (mọi nút đã nhận byte của hàng xóm)
    settleInitial(sim);
    sim.marks = []; sim.flights = [];
    sim.trace = []; sim.obs = {};
    checkServices(sim, true);
    return sim;
  }
  function settleInitial(sim) {
    var guard = 0;
    while (sim.q.length && guard++ < 2000) { var ev = sim.q.shift(); sim.t = ev.at; handle(sim, ev); }
    sim.t = 0;
    Object.keys(sim.hist).forEach(function (k) { var h = sim.hist[k]; if (h.length) { var last = h[h.length - 1]; last.t = 0; sim.hist[k] = [last]; } });
    Object.keys(sim.stHist).forEach(function (k) { var h = sim.stHist[k]; if (h.length) { var last = h[h.length - 1]; last.t = 0; sim.stHist[k] = [last]; } });
    Object.keys(sim.txChange).forEach(function (k) { sim.txChange[k] = [0]; });
  }

  // =====================================================================
  // Bộ máy tuyến tính (sncp / linear)
  // =====================================================================
  function initLinear(sim) {
    var sc = sim.sc;
    // G.873.1 (APS/PCC có trường "requested signal"): 1+1 luôn báo bridged = 1, DNR trả lời bằng DNR, EXER giữ số của NR.
    sim.odu = !!(sc.aps && (sc.aps.bytes || []).some(function (b) { return (b.fields || []).some(function (f) { return f.field === 'reqsig'; }); }));
    sim.groups = buildGroups(sc, sim.topo);
    sim.groups.forEach(function (g) {
      g.end = {};
      [g.H, g.T].forEach(function (nid) {
        var e = { node: nid, far: nid === g.H ? g.T : g.H, g: g, cond: {}, cmd: null, wtr: null, dnr: 0, rx: null, lockCh: {},
          tx: null, bridge: 0, select: 0, lastWin: null, key: g.id + ':' + nid };
        g.end[nid] = e;
        for (var c = 0; c <= g.n; c++) {
          if (!g.chans[c]) continue;
          sim.mps.push({ kind: 'lin', g: g, e: e, c: c, raw: null, rawVer: 0, cond: null, trig: null });
        }
      });
    });
  }
  /** Tuỳ chọn riêng từng nút (setup.nodeOverride: { A: { revertive: … } }). */
  function nodeOpt(sim, nid, k) {
    var ov = sim.opts.nodeOverride && sim.opts.nodeOverride[nid];
    return ov && ov[k] != null ? ov[k] : sim.opts[k];
  }
  var BRIDGE_ROLES = ['fs', 'sf', 'sfh', 'sfl', 'sd', 'sdh', 'sdl', 'ms', 'wtr', 'dnr', 'exer'];
  /** Yêu cầu dùng P cho tín hiệu thường w.ch (1…n). */
  function bridging(w, g) { return !!w && w.ch > 0 && w.ch <= g.n && (BRIDGE_ROLES.indexOf(w.role) >= 0 || (w.role === 'nr' && w.dnrLike)); }
  function realBridge(w, g) { return bridging(w, g) && w.role !== 'exer'; }
  function sfRole(sim, g, c, sd) {
    var sc = sim.sc, base = sd ? 'sd' : 'sf';
    if (findReq(sc, base) && findReq(sc, base).role === base) return base;
    // bảng có mức cao/thấp (1:n): mặc định mức thấp như ví dụ G.841 Bảng 7-5; không có thì mức cao
    void g; void c;
    var lo = base + 'l', hi = base + 'h';
    if (findReq(sc, lo) && findReq(sc, lo).role === lo) return lo;
    if (findReq(sc, hi) && findReq(sc, hi).role === hi) return hi;
    return findReq(sc, base) ? findReq(sc, base).role : base;
  }
  /** Số kênh của NR: extra traffic (15 / 255) nếu cấu hình, không thì 0 (null). */
  function nrCh(g) { return g.extraCh || 0; }
  /** Yêu cầu cục bộ của một đầu: hạng nhỏ nhất (ưu tiên cao nhất) thắng; cùng hạng → kênh nhỏ hơn (kênh 0 = P trước). */
  function localReq(sim, e) {
    var sc = sim.sc, g = e.g, cand = [], sncp = sim.kind === 'sncp';
    function add(role, ch, origin) { if (ch > 0 && ch <= g.n && e.lockCh[ch]) return; cand.push({ role: role, ch: ch, origin: origin, rank: rankOf(sc, role) }); }
    var cmdCh = e.cmd ? e.cmd.ch : 0;
    if (e.cmd && e.cmd.role === 'lockout') add('lockout', 0, 'external');
    if (e.cond[0] === 'sf') add('sfp', 0, 'auto');
    if (e.cmd && e.cmd.role === 'fs') add('fs', cmdCh, 'external');
    for (var c = 1; c <= g.n; c++) if (e.cond[c] === 'sf') add(sfRole(sim, g, c, false), c, 'auto');
    if (e.cond[0] === 'sd') add('sdp', 0, 'auto');
    for (c = 1; c <= g.n; c++) if (e.cond[c] === 'sd') add(sfRole(sim, g, c, true), c, 'auto');
    // MS chỉ thực hiện khi không đoạn nào SF/SD
    if (e.cmd && e.cmd.role === 'ms') add('ms', cmdCh, 'external');
    if (e.wtr) add('wtr', e.wtr.ch, 'state');
    if (e.cmd && e.cmd.role === 'exer') add('exer', sim.odu ? (e.dnr || 0) : cmdCh, 'external');
    if (e.dnr) { var d = { role: findReq(sc, 'dnr') ? 'dnr' : 'nr', ch: e.dnr, origin: 'state', dnrLike: true }; d.rank = rankOf(sc, d.role); cand.push(d); }
    cand = cand.filter(function (x) { return isFinite(x.rank); });
    cand.sort(function (a, b) { return a.rank - b.rank || a.ch - b.ch; });
    void sncp;
    return cand[0] || { role: 'nr', ch: nrCh(g), origin: 'state', rank: rankOf(sc, 'nr') };
  }
  /** Tên ngắn của một yêu cầu: "SD W2", "SF W1", "WTR W1" (n = 1 thì bỏ số kênh). */
  function reqName(sim, r) {
    if (!r) return '';
    var ent = reqEntry(sim.sc, r.role), ab = ent ? ent.abbr : String(r.role || '').toUpperCase();
    var g0 = sim.groups && sim.groups[0], n = g0 ? g0.n : 1;
    return ab + (r.ch > 0 && (!g0 || r.ch <= n) ? ' W' + (n > 1 ? r.ch : '') : r.ch === 0 && /sfp|sdp|lockout/.test(r.role) ? ' P' : '');
  }
  /** GD14i: chiếm quyền ở đầu e. P đang phục vụ yêu cầu prev (kênh thật, = lastWin); lần tính này yêu cầu win KHÁC kênh thắng
   *  trong khi yêu cầu của kênh cũ vẫn còn (cục bộ L hoặc đầu xa R) → { win, lose, winRank, loseRank, ch, chWin, loseCond }.
   *  Không phải chiếm quyền: kênh cũ đã hết yêu cầu (lành/NR), hoặc cùng kênh (SF → WTR của chính kênh đó). */
  function preemptInfo(sim, e, win, L, R) {
    var g = e.g, prev = e.lastWin;
    if (!prev || !(prev.ch > 0 && prev.ch <= g.n) || !win || win.role === 'nr' || win.role === 'rr' || win.dnrLike) return null;
    if (win.ch === prev.ch) return null;
    var lose = null;
    [L, R].forEach(function (x) { if (!lose && x && x !== win && x.ch === prev.ch && x.role !== 'nr' && x.role !== 'rr' && isFinite(x.rank)) lose = x; });
    if (!lose) return null;
    var cond = e.cond[prev.ch] || null, far = g.end[e.far], farCond = far ? far.cond[prev.ch] || null : null;
    var reqs = sim.sc.requests || [];
    var pos = function (x) { var r = reqEntry(sim.sc, x.role); return r ? reqs.indexOf(r) + 1 : 0; };
    return { win: { role: win.role, ch: win.ch, origin: win.origin, name: reqName(sim, win), pos: pos(win) },
      lose: { role: lose.role, ch: lose.ch, origin: lose.origin, name: reqName(sim, lose), pos: pos(lose) },
      ch: prev.ch, chWin: win.ch, cond: cond || farCond || (lose.role === 'wtr' ? null : String(lose.role).replace(/[hl]$/, '')), wtrLose: lose.role === 'wtr', node: e.node, far: e.far };
  }
  /** Lời thường cho một lần chiếm quyền (dùng chung nhật ký, thẻ bước, ladder). */
  function preemptText(sim, p) {
    var g0 = sim.groups && sim.groups[0], chW = p.chWin > 0 && g0 && p.chWin <= g0.n;
    var cnd = p.cond ? String(p.cond).toUpperCase() : '';
    // "hạng #n" = thứ tự trong bảng ưu tiên của tab (1 = cao nhất), KHÔNG phải số dòng Bảng 7-1 (bảng chuẩn không đánh số, có dòng Unused) – U16
    var head = 'Chiếm quyền: ' + p.win.name + (p.win.pos ? ' (hạng #' + p.win.pos + ')' : '') + ' cao hơn ' + p.lose.name + (p.lose.pos ? ' (hạng #' + p.lose.pos + ')' : '');
    if (p.wtrLose) return head + (p.lose.origin === 'remote' ? ' → ' + p.node + ' không chờ WTR của ' + p.far + ' nữa' : ' → ' + p.node + ' huỷ chờ WTR') +
      ', P chuyển cho ' + (chW ? 'kênh ' + p.chWin : p.win.name) + '; kênh ' + p.ch + ' về đường W' + p.ch + ' (đã lành, không cần P).';
    return head + ' → kênh ' + p.ch + ' rời P, quay về đường W' + p.ch + (cnd ? ' (vẫn đang ' + (cnd === 'SF' ? 'đứt' : 'suy giảm') + ' ' + cnd + ', KHÔNG còn được bảo vệ)' : ' (không còn được bảo vệ)') +
      (chW ? '; P nhường cho kênh ' + p.chWin + '.' : '; P không dùng được cho kênh thường (' + p.win.name + ').');
  }
  function linEval(sim, e) {
    if (sim.down[e.node] || e.freeze) return;
    decBegin(sim, e.node);
    var sc = sim.sc, g = e.g, aps = !!sc.aps, bi = aps && nodeOpt(sim, e.node, 'direction') === 'bi', is11 = (sc.arch || '1+1') === '1+1';
    var L = localReq(sim, e);
    // DNR bị thay khi có yêu cầu cục bộ cao hơn
    if (e.dnr && !L.dnrLike) e.dnr = 0;
    // G.873.1: SF-P thắng FS → lệnh FS bị quên (§9.11)
    if (sim.odu && L.role === 'sfp' && e.cmd && (e.cmd.role === 'fs' || e.cmd.role === 'ms')) { mark(sim, 'cmd', e.node, 'lệnh ' + e.cmd.role.toUpperCase() + ' bị SF-P ghi đè và huỷ'); e.cmd = null; }
    var rx = aps ? e.rx : null, R = null;
    if (rx && rx.role && rx.role !== 'rr' && rx.role !== 'nr' && !(rx.ch > 0 && rx.ch <= g.n && e.lockCh[rx.ch])) R = { role: rx.role, ch: rx.ch, origin: 'remote', rank: rankOf(sc, rx.role) };
    // G.873.1: DNR của đầu xa được trả lời bằng DNR khi đầu gần không có yêu cầu
    if (sim.odu && bi && R && R.role === 'dnr' && L.role === 'nr') { e.dnr = R.ch; L = localReq(sim, e); }
    var win = L, txReq = L;
    if (bi && R && R.rank < L.rank) { win = R; txReq = { role: 'rr', ch: R.ch }; }
    // GD14i: chiếm quyền. Yêu cầu đang được P phục vụ (lastWin, kênh thật) bị một yêu cầu khác kênh thay → ghi lại ai thắng ai.
    var pre = preemptInfo(sim, e, win, L, R);
    // WTR bị yêu cầu cao hơn (cục bộ hoặc đầu xa) chiếm quyền → huỷ hẹn giờ; khi yêu cầu cao hơn hết, kênh cũ đi theo NR,
    // không hồi sinh WTR cũ (G.841 Bảng 7-5 dòng 11–19: A bỏ WTR W1, trả RR W2).
    // Ngoại lệ hẹp: yêu cầu đầu xa CÙNG kênh là SF/SD (SF W2 cũ của đầu kia khi hai chiều cùng lành) không huỷ WTR – suy diễn
    // từ G.841 §7.1.1.3 ("deactivates earlier … when any request of higher priority pre-empts this state") và cách vòng xử lý ở
    // Phụ lục I.3. FS/MS/EXER… của đầu xa cùng kênh vẫn huỷ WTR (U16 reviewer: nếu không, xoá FS xong WTR ma sống lại).
    var keepWtr = win.origin === 'remote' && win.ch === (e.wtr && e.wtr.ch) && /^s[fd]/.test(win.role || '');
    if (e.wtr && win.role !== 'wtr' && !keepWtr) {
      var wCh = e.wtr.ch; e.wtr = null;
      if (pre) pre.wtrCancel = wCh;
      mark(sim, 'wtr', e.node, 'huỷ WTR kênh ' + wCh + ': ' + reqName(sim, win) + ' ưu tiên cao hơn chiếm quyền', { preempt: true });
    }
    if (pre) {
      dinfo(sim, 'preempt', pre);
      mark(sim, 'info', e.node, preemptText(sim, pre), { preempt: copy(pre) });
    }
    dp(sim, 'L');
    if (aps) { var rrWin = txReq.role === 'rr'; dp(sim, 'dR', rrWin ? 'yes' : 'no'); dp(sim, rrWin ? 'aRR' : 'aOwn'); }
    // bridged: ODU 1+1 luôn 1; MSP 1+1 = số kênh K1 nhận; 1:n hai chiều = K1 nhận chỉ khi khớp kênh mình gửi; một chiều = K1 nhận
    var rxCh = rx ? rx.ch : 0, bridgeCh;
    if (!aps) bridgeCh = 0;
    else if (is11 && sim.odu) bridgeCh = 1;
    else if (is11 || !bi) bridgeCh = rx ? rxCh : 0;
    else bridgeCh = rx && rxCh === txReq.ch ? rxCh : 0;
    if (aps) { var rb = bridgeCh > 0 && bridgeCh <= g.n; dp(sim, 'dB', rb ? 'yes' : 'no'); dp(sim, rb ? 'aB' : 'aNB'); }
    // bộ chọn: 1+1 không cần APS (hoặc một chiều) chọn theo yêu cầu cục bộ; còn lại chỉ khi K2/APS3 nhận khớp số mình gửi
    var selCh = 0, own = bi ? (txReq.role === 'rr' ? win : txReq) : L;
    if (!aps || (is11 && !bi)) selCh = realBridge(L, g) ? L.ch : 0;
    else if (realBridge(own, g) && rx && rx.bridged === own.ch) selCh = own.ch;
    dp(sim, 'dS', selCh ? 'yes' : 'no'); dp(sim, selCh ? 'aP' : 'aW');
    dinfo(sim, 'lin', { L: copy(L), R: R ? copy(R) : null, txReq: copy(txReq), bridge: bridgeCh, select: selCh, selMode: !aps || (is11 && !bi) ? 'local' : 'k2', bi: bi, rx: rx ? copy(rx) : null });
    var selX = !!(g.extraCh && txReq.ch === g.extraCh && rx && rx.bridged === g.extraCh && txReq.role === 'nr');
    var prevSel = e.select, prevBr = e.bridge;
    e.lastWin = win; e.bridge = bridgeCh; e.select = selCh; e.selX = selX; e.txReq = txReq;
    var real = function (x) { return x > 0 && x <= g.n; };
    if (prevBr !== bridgeCh && !is11 && (real(prevBr) || real(bridgeCh))) mark(sim, 'bridge', e.node, real(bridgeCh) ? 'bắc cầu kênh ' + bridgeCh + ' lên P' : 'nhả cầu kênh ' + prevBr + (bridgeCh === g.extraCh && g.extraCh ? ', bắc cầu extra traffic' : ''));
    if (prevSel !== selCh) mark(sim, 'switch', e.node, sim.kind === 'sncp' ? sncpSwitchText(sim, g, e, selCh) : selCh ? 'bộ chọn → P (kênh ' + selCh + ')' : 'bộ chọn → W');
    if (aps) sendLinear(sim, e, { req: txReq.role, ch: txReq.ch, bridged: bridgeCh, status: e.cond[0] === 'sf' ? 'rdi' : 'idle', node: e.node });
    recordState(sim, e.node);
    decEnd(sim);
  }
  /** SNCP: câu nêu rõ chiều của bộ chọn vừa đổi và chiều ngược lại (bộ chọn riêng ở đầu kia) — lấy từ bộ máy, không hardcode. */
  function sncpSwitchText(sim, g, e, selCh) {
    var gs = g.svc[0], id = gs.s.id, lane = selCh ? 'P' : 'W', ch = pathChain(chanSegs(sim, g, selCh ? 0 : gs.ch, e.node));
    var o = g.end[e.far], l2 = o && o.select > 0 ? 'P' : 'W';
    return 'bộ chọn ' + id + ' chiều ' + e.far + '→' + e.node + ' → ' + lane + (ch.text ? ' (' + ch.text + ')' : '') + '. Chiều ' + e.node + '→' + e.far + ' ' + (l2 === 'P' ? 'cũng đang ở P (bộ chọn riêng ở ' + e.far + ')' : 'không đổi (vẫn W, bộ chọn ở ' + e.far + ')') + '.';
  }
  function chanSegs(sim, g, c, dst) { return (chanHops(sim, g, c, dst) || []).map(function (h) { return [h.from, h.to, c ? 'w' : 'p']; }); }
  function linState(sim, nid) {
    var best = 'idle', order = ['idle', 'bridged', 'switched', 'wtr'];
    (sim.groups || []).forEach(function (g) {
      var e = g.end && g.end[nid]; if (!e) return;
      var isReal = function (x) { return x > 0 && x <= g.n; };
      var s = isReal(e.select) ? (e.txReq && e.txReq.role === 'wtr' ? 'wtr' : 'switched') : (isReal(e.bridge) && (sim.sc.arch || '1+1') !== '1+1' ? 'bridged' : 'idle');
      if (order.indexOf(s) > order.indexOf(best)) best = s;
    });
    return best;
  }
  function sendLinear(sim, e, val) {
    var key = e.key, prev = e.tx;
    e.tx = val;
    var h = sim.hist[key] || (sim.hist[key] = []);
    var st = linState(sim, e.node);
    var last = h[h.length - 1];
    var changed = !prev || JSON.stringify(prev) !== JSON.stringify(val);
    if (changed) {
      var enc = encodeLinear(sim, val);
      (sim.txChange[key] = sim.txChange[key] || []).push(sim.t);
      h.push({ t: sim.t, node: e.node, key: key, bytes: enc.grouped, flat: enc.flat, state: st, tx: copy(val), dec: decodeLinear(sim, val) });
      mark(sim, 'tx', e.node, 'phát ' + decodeLinear(sim, val), { key: key, to: e.far, val: copy(val) });
      var tA = deliverLinear(sim, e, val);
      if (sim._dc) sim._dc.tx.push({ key: key, t: sim.t, from: e.node, to: e.far, val: copy(val), prev: copy(prev), bytes: enc.grouped, flat: enc.flat, tAcc: tA });
    } else if (last && last.state !== st) {
      h.push({ t: sim.t, node: e.node, key: key, bytes: last.bytes, flat: last.flat, state: st, tx: last.tx, dec: last.dec });
    }
  }
  /** Gửi byte APS của đầu e tới đầu xa theo đường P (kênh 0). */
  function deliverLinear(sim, e, val) {
    var hops = chanHops(sim, e.g, 0, e.far);
    if (!hops) return null;
    var km = hops.reduce(function (s, h) { return s + num(h.link.km, 0); }, 0);
    if (hopsCond(sim, hops).level === 'sf' || sim.down[e.far]) return null;
    var dt = apsDelayUs(sim, km), prop = dt - acceptUs(sim);
    sim.flights.push({ key: e.key, hops: hops.map(function (h) { return { link: h.link.id, from: h.from, to: h.to, fiber: h.fiber && h.fiber.id }; }),
      ts: sim.t, tArr: sim.t + prop, tAcc: sim.t + dt, label: shortLabelLinear(sim, val), from: e.node, to: e.far });
    push(sim, sim.t + dt, { type: 'rx', lin: true, g: e.g, to: e.far, from: e.node, key: e.key, ver: (sim.txChange[e.key] || [0]).length - 1, val: copy(val), sentAt: sim.t, hops: hops });
    return sim.t + dt;
  }
  function shortLabelLinear(sim, v) {
    var r = reqEntry(sim.sc, v.req);
    return (r ? r.abbr : v.req) + ' ' + v.ch + '/' + v.bridged;
  }

  // ---------- mã hoá / giải mã byte APS ----------
  function pickValue(field, res, fallback) {
    var vals = field.values || [];
    for (var i = 0; i < res.length; i++) {
      for (var j = 0; j < vals.length; j++) if (res[i].test(String(vals[j].m || '') + ' ' + String(vals[j].abbr || ''))) return flat(vals[j].v);
    }
    return fallback;
  }
  function fieldBits(sim, f, val, kind) {
    var sc = sim.sc, n = f.bits | 0, ring = kind === 'ring';
    switch (f.field) {
      case 'request': {
        var r = ring ? reqEntry(sc, val.req, val.scope) : reqEntry(sc, val.req);
        return r && r.code ? flat(r.code).slice(0, n) : bin(0, n);
      }
      case 'channel': return bin(f._k2 ? val.bridged : val.ch, n);
      case 'reqsig': return bin(val.ch, n);
      case 'bridged': return bin(val.bridged, n);
      case 'dest': return bin(val.dest, n);
      case 'src': return bin(val.src, n);
      case 'path': return pickValue(f, val.path === 'long' ? [/long|dài/i] : [/short|ngắn/i], val.path === 'long' ? '1' : '0');
      case 'status': {
        var s = statusEntry(sc, val.status);
        return s ? flat(s.code) : bin(0, n);
      }
      case 'arch': {
        var is11 = (sc.arch || '1+1') === '1+1';
        return pickValue(f, is11 ? [/1\s*\+\s*1/] : [/1\s*:\s*[nN1]/], is11 ? '0' : '1');
      }
      case 'mode': {
        if (val.rdi) { var rs = statusEntry(sc, 'rdi'); return pickValue(f, [/RDI/i], rs ? flat(rs.code) : '110'); }
        var bi = sim.opts.direction === 'bi';
        var st = (sc.status || []).filter(function (x) { return x && (x.role === (bi ? 'bi' : 'uni')); })[0];
        if (st) return flat(st.code);
        return pickValue(f, bi ? [/hai chiều|\bbi/i] : [/một chiều|\buni/i], bi ? '101' : '100');
      }
      case 'type': return typeBits(sim, f, n, val.node);
      default: return bin(0, n);
    }
  }
  /** Trường kiểu bảo vệ ODU (A B D R): theo abbr từng bit, hoặc gói 4 bit A·B·D·R. */
  function typeBits(sim, f, n, nid) {
    var sc = sim.sc, o = sim.opts;
    var map = { A: sc.aps ? '1' : '0', B: (sc.arch || '1+1') === '1+1' ? '0' : '1', D: nodeOpt(sim, nid, 'direction') === 'bi' ? '1' : '0', R: nodeOpt(sim, nid, 'revertive') === 'revertive' ? '1' : '0' };
    var ab = String(f.abbr || f.name || '').trim().toUpperCase();
    if (n === 1 && map[ab] != null) return map[ab];
    if (n === 4) return map.A + map.B + map.D + map.R;
    return pickValue(f, [], bin(0, n));
  }
  function encodeWith(sim, val, kind) {
    var bytes = (sim.sc.aps && sim.sc.aps.bytes) || [], grouped = {}, fl = {}, parts = {};
    bytes.forEach(function (b) {
      var hasReq = (b.fields || []).some(function (f) { return f.field === 'request'; });
      var segs = (b.fields || []).map(function (f) {
        var ff = f; if (f.field === 'channel' && !hasReq) { ff = Object.create(f); ff._k2 = true; }
        return fieldBits(sim, ff, val, kind);
      });
      parts[b.abbr] = segs; grouped[b.abbr] = segs.join(' '); fl[b.abbr] = segs.join('');
    });
    return { grouped: grouped, flat: fl, parts: parts };
  }
  function encodeLinear(sim, val) { return encodeWith(sim, val, 'lin'); }
  function encodeRing(sim, val) { return encodeWith(sim, val, 'ring'); }
  function decodeLinear(sim, v) {
    var r = reqEntry(sim.sc, v.req), x = sim.groups && sim.groups[0] && sim.groups[0].extraCh;
    var chT = function (c) { return c === x && x ? c + ' (extra traffic)' : c ? String(c) : '0 (null)'; };
    var t = (r ? r.abbr : v.req) + ' kênh ' + chT(v.ch);
    t += v.bridged ? ', đã bắc cầu kênh ' + chT(v.bridged) : ', chưa bắc cầu kênh nào (0)';
    if (v.rdi) t += ', RDI';
    return t;
  }
  function decodeRing(sim, v) {
    if (!v) return '';
    var r = reqEntry(sim.sc, v.req, v.scope), s = statusEntry(sim.sc, v.status);
    var dn = nodeByNum(sim.topo, v.dest), sn = nodeByNum(sim.topo, v.src);
    return (r ? r.abbr : v.req) + ' · ' + (sn || v.src) + ' viết cho ' + (dn || v.dest) + ' · ' + (v.path === 'long' ? 'đường dài' : 'đường ngắn') + (s ? ' · ' + s.abbr : '');
  }

  // =====================================================================
  // Bộ máy vòng (ring2f / ring4f)
  // =====================================================================
  function initRing(sim) {
    var R = sim.topo.ring; sim.rs = {};
    if (!R) return;
    R.order.forEach(function (nid) {
      var N = { id: nid, me: nodeNum(sim.topo, nid), cond: { cw: { w: null, p: null }, ccw: { w: null, p: null } }, rx: { cw: null, ccw: null },
        tx: { cw: null, ccw: null }, cmd: null, wtr: null, mode: 'idle', sw: { cw: null, ccw: null }, squelch: [], win: {}, prevSw: { cw: null, ccw: null } };
      sim.rs[nid] = N;
      SIDES.forEach(function (s) {
        if (!R.side[nid] || !R.side[nid][s]) return;
        ['w', 'p'].forEach(function (lane) {
          if (sim.kind === 'ring2f' && lane === 'p') return;
          sim.mps.push({ kind: 'ring', node: nid, side: s, lane: lane, raw: null, rawVer: 0, cond: null, trig: null });
        });
      });
    });
  }
  function rside(sim, nid, s) { var r = sim.topo.ring; return r && r.side[nid] ? r.side[nid][s] : null; }
  /** Sợi từ nút nid sang hàng xóm phía s theo làn (w | p). Vòng 2 sợi: một sợi wp mang cả hai nửa. */
  function ringFiber(sim, nid, s, lane) {
    var sd = rside(sim, nid, s); if (!sd) return null;
    var roles = sim.kind === 'ring2f' ? ['wp', 'w', 'p'] : [lane];
    var fs = fibersFrom(sd.link, nid, roles);
    if (!fs.length && sim.kind === 'ring4f') fs = fibersFrom(sd.link, nid, ['wp']);
    return fs[0] || null;
  }
  /** Sợi mang K1/K2 của nhịp: vòng 4 sợi đi trên sợi P, vòng 2 sợi trên sợi wp. */
  function kFiber(sim, nid, s) { return ringFiber(sim, nid, s, sim.kind === 'ring4f' ? 'p' : 'w') || ringFiber(sim, nid, s, 'w'); }
  function usable(sim, f) { return !!f && fiberState(sim, f) !== 'sf'; }
  /** Các nút nằm giữa nid (đi theo phía s) và z, không kể hai đầu. */
  function between(sim, nid, s, z) {
    var out = [], cur = nid, guard = 0;
    while (guard++ < 64) {
      var sd = rside(sim, cur, s); if (!sd) return [];
      cur = sd.nb;
      if (cur === z || cur === nid) break;
      out.push(cur);
    }
    return cur === z ? out : [];
  }
  function ringEval(sim, nid) {
    var N = sim.rs[nid], sc = sim.sc, four = sim.kind === 'ring4f';
    if (!N || sim.down[nid]) return;
    decBegin(sim, nid);
    // WTR chờ: lỗi vừa hết nhưng chưa biết đầu kia đang yêu cầu gì → đợi byte đường ngắn; RR/NR (không phải yêu cầu) → vào WTR
    SIDES.forEach(function (s) {
      var p = N.pendWtr && N.pendWtr[s], m = N.rx[s];
      if (!p || !m) return;
      var partnerReq = m.dest === N.me && m.path === 'short' && m.req !== 'rr' && m.req !== 'nr';
      if (!partnerReq) { delete N.pendWtr[s]; startWtr(sim, nid, { side: s, scope: p.scope, N: N }); }
    });
    var reqs = [], others = [];
    function add(o) { o.rank = rankOf(sc, o.role, o.scope); if (isFinite(o.rank) || o.role === 'rr') reqs.push(o); }
    SIDES.forEach(function (s) {
      if (!rside(sim, nid, s)) return;
      var c = N.cond[s];
      if (four) {
        if (c.w === 'sf' && c.p === 'sf') add({ role: 'sf', scope: 'ring', side: s, origin: 'local' });
        else if ((c.w === 'sf' && c.p === 'sd') || (c.w === 'sd' && c.p === 'sf')) add({ role: 'sf', scope: 'ring', side: s, origin: 'local' });
        else if (c.w === 'sd' && c.p === 'sd') add({ role: 'sd', scope: 'ring', side: s, origin: 'local' });
        else {
          if (c.w === 'sf') add({ role: 'sf', scope: 'span', side: s, origin: 'local' });
          else if (c.w === 'sd') add({ role: 'sd', scope: 'span', side: s, origin: 'local' });
          if (c.p === 'sf') add({ role: findReq(sc, 'sfp', 'span') ? 'sfp' : 'lockout', scope: 'span', side: s, origin: 'local', pfail: true });
          else if (c.p === 'sd') add({ role: 'sdp', scope: 'span', side: s, origin: 'local', pfail: true });
        }
      } else {
        if (c.w === 'sf') add({ role: 'sf', scope: 'ring', side: s, origin: 'local' });
        else if (c.w === 'sd') add({ role: 'sd', scope: 'ring', side: s, origin: 'local' });
      }
      if (N.cmd && N.cmd.side === s) add({ role: N.cmd.role, scope: N.cmd.scope || (four ? 'span' : 'ring'), side: s, origin: 'external' });
      if (N.wtr && N.wtr.side === s) add({ role: 'wtr', scope: N.wtr.scope, side: s, origin: 'state' });
      // chờ WTR mà chưa nhận được byte đầu kia: giữ yêu cầu cũ
      if (N.pendWtr && N.pendWtr[s] && !N.rx[s]) add({ role: N.pendWtr[s].role, scope: N.pendWtr[s].scope, side: s, origin: 'local', pend: true });
      var m = N.rx[s];
      if (m && m.req && m.src !== N.me) { // byte do chính mình phát đi vòng về: bỏ
        var o = { role: m.req, scope: m.scope, origin: 'rx', from: m.src, path: m.path, rxSide: s, dest: m.dest, status: m.status };
        if (m.dest === N.me) { o.side = m.path === 'long' ? opp(s) : s; if (m.req !== 'nr') add(o); }
        else if (m.req !== 'nr' && m.req !== 'rr') { o.rank = rankOf(sc, m.req, m.scope); if (isFinite(o.rank)) others.push(o); }
      }
    });
    // Yêu cầu nhận qua đường dài chỉ để dựng/xác nhận chuyển mạch, không thành yêu cầu thắng của nút
    // (nút không tự thấy lỗi luôn nhận được yêu cầu qua đường ngắn vì sợi chiều ngược còn sống) → tránh dao động vọng.
    var real = reqs.filter(function (r) { return r.role !== 'rr' && !(r.origin === 'rx' && r.path === 'long'); });
    var bestOwn = real.reduce(function (m, r) { return Math.min(m, r.rank); }, Infinity);
    var otherRing = others.filter(function (r) { return r.scope !== 'span'; }).reduce(function (m, r) { return Math.min(m, r.rank); }, Infinity);
    var otherSpan = others.filter(function (r) { return r.scope === 'span'; }).reduce(function (m, r) { return Math.min(m, r.rank); }, Infinity);
    dp(sim, 'L');
    var prevMode = N.mode, prevSw = { cw: N.sw.cw, ccw: N.sw.ccw }, prevBr = { cw: N.br && N.br.cw, ccw: N.br && N.br.ccw };
    var tx = { cw: null, ccw: null }, sw = { cw: null, ccw: null }, br = { cw: false, ccw: false }, win = {}, squelch = [];
    if (otherRing < bestOwn || (!isFinite(bestOwn) && isFinite(otherSpan) && !N.rel)) {
      // full pass-through (yêu cầu ring của nút khác cao hơn) hoặc chỉ K-byte pass-through (yêu cầu span đi qua)
      N.mode = otherRing < bestOwn ? 'pass' : 'kpass'; N.rel = null;
      dp(sim, 'dPass', 'yes'); dp(sim, 'aPass'); dinfo(sim, 'pass', N.mode);
      SIDES.forEach(function (s) { if (rside(sim, nid, s)) tx[s] = N.rx[opp(s)] && N.rx[opp(s)].src !== N.me ? copy(N.rx[opp(s)]) : idleMsg(sim, N, s); });
    } else if (isFinite(bestOwn)) {
      N.mode = 'switch'; N.rel = null;
      dp(sim, 'dPass', 'no'); dp(sim, 'dOwn', 'yes');
      real.filter(function (r) { return r.rank === bestOwn; }).forEach(function (r) {
        if (!win[r.side] || (win[r.side].origin === 'rx' && r.origin !== 'rx')) win[r.side] = r;
      });
      SIDES.forEach(function (s) {
        var w = win[s]; if (!w || !rside(sim, nid, s)) return;
        var nbNum = nodeNum(sim.topo, rside(sim, nid, s).nb), span = w.scope === 'span';
        var signalOnly = w.role === 'lockout' || w.role === 'exer' || w.role === 'sfp' || w.role === 'sdp' || w.pfail;
        var conf = false, partnerBr = false, sq = [];
        reqs.forEach(function (r) {
          if (r.origin !== 'rx' || r.side !== s) return;
          // ring switch chỉ dựng bằng yêu cầu đường dài; span switch chỉ bằng đường ngắn (G.841 Rule I-S #1c) – cả trạng thái Br của đầu kia
          if (span ? (r.path !== 'short' || r.scope !== 'span') : (r.path !== 'long' || r.scope === 'span')) return;
          if (r.status === 'br' || r.status === 'brsw') partnerBr = true;
          conf = true;
          if (!span && r.from !== nbNum) sq = sq.concat(between(sim, nid, s, nodeByNum(sim.topo, r.from)));
        });
        // nút hỏng: yêu cầu đường dài từ Z hướng tới nút nằm giữa (theo bản đồ vòng) → nút giữa bị cô lập, vẫn dựng ring switch + squelch
        if (!conf && !span) {
          var m = N.rx[opp(s)];
          if (m && m.path === 'long' && m.req !== 'nr' && m.req !== 'rr' && m.scope !== 'span' && m.src !== N.me && rankOf(sc, m.req, m.scope) <= w.rank + 1e-9) {
            var z = nodeByNum(sim.topo, m.src), mid = between(sim, nid, s, z);
            if (mid.indexOf(nodeByNum(sim.topo, m.dest)) >= 0) { conf = true; sq = sq.concat(mid); if (m.status === 'br' || m.status === 'brsw') partnerBr = true; }
          }
        }
        // SF-R / FS-R: bắc cầu + chuyển một bước; yêu cầu khác và span: bắc cầu trước, thấy đầu kia Br mới chuyển
        var oneStep = !span && (w.role === 'sf' || w.role === 'fs');
        var own0 = w.origin !== 'rx';
        dp(sim, 'dSrc', own0 ? 'yes' : 'no'); dp(sim, own0 ? 'aReq' : 'aRR');
        if (four) dp(sim, 'dScope', span ? 'span' : 'ring');
        dp(sim, 'dConf', conf ? 'yes' : 'no');
        if (!conf) dp(sim, 'aWait');
        else { dp(sim, 'dSig', signalOnly ? 'yes' : 'no'); if (signalOnly) dp(sim, 'aSig'); else { var one1 = oneStep || partnerBr; dp(sim, 'dOne', one1 ? 'yes' : 'no'); dp(sim, one1 ? 'aBrSw' : 'aBr'); } }
        (sim._dc && (sim._dc.info.win = sim._dc.info.win || [])) && sim._dc.info.win.push({ side: s, nb: rside(sim, nid, s).nb, role: w.role, scope: w.scope, origin: w.origin, from: w.from, path: w.path, span: span, conf: conf, partnerBr: partnerBr, oneStep: oneStep, signalOnly: signalOnly });
        br[s] = !signalOnly && conf;
        if (br[s] && (oneStep || partnerBr)) sw[s] = span ? 'span' : 'ring';
        squelch = squelch.concat(sq);
        var status = sw[s] ? 'brsw' : br[s] ? 'br' : 'idle';
        var hasOwn = w.origin !== 'rx';
        // GD14i: đang chờ byte đầu kia sau khi lỗi hết (pendWtr) → giữ nguyên byte cũ, không phát giá trị trung gian
        // (vd SF-R + Br&Sw) không có trong Hình I.2/I.3: nút đi thẳng từ SF-R/RDI sang WTR hoặc RR-R.
        var oldS = N.tx[s], holdS = w.pend && oldS && oldS.req === w.role && oldS.path === 'short' ? oldS.status : null;
        tx[s] = { req: hasOwn ? w.role : 'rr', scope: w.scope || 'ring', dest: nbNum, src: N.me, path: 'short', status: holdS || (kRdi(sim, N, s) ? 'rdi' : status) };
        if (!win[opp(s)] && rside(sim, nid, opp(s))) tx[opp(s)] = { req: w.role, scope: w.scope || 'ring', dest: nbNum, src: N.me, path: 'long', status: status };
      });
      SIDES.forEach(function (s) { if (!tx[s] && rside(sim, nid, s)) tx[s] = idleMsg(sim, N, s); });
      SIDES.forEach(function (s) { if (win[s]) N.lastOwn = N.lastOwn || {}, N.lastOwn[s] = win[s].origin !== 'rx' ? { scope: win[s].scope } : null; });
    } else {
      // hết yêu cầu (vd nhận RR-R cắt chéo sau WTR): bỏ switch, giữ cầu, phát NR + Br trên cả đường ngắn và dài tới khi đầu kia
      // báo NR (G.841 Rule I-S #2). Nút nhận được NR thì kết thúc ngay trong lần tính này → về idle (head-end Hình I.2).
      if (!N.rel) SIDES.forEach(function (s) { if (!N.rel && (N.sw[s] || (N.br && N.br[s]))) N.rel = { side: s, scope: (N.win[s] || {}).scope || 'ring' }; });
      if (N.rel) {
        var s0 = N.rel.side, mm = N.rx[s0];
        if (mm && mm.dest === N.me && mm.req === 'nr') N.rel = null;
      }
      N.mode = N.rel ? 'release' : 'idle';
      dp(sim, 'dPass', 'no'); dp(sim, 'dOwn', 'no'); dp(sim, 'dRel', N.rel ? 'yes' : 'no'); dp(sim, N.rel ? 'aRel' : 'aIdle');
      if (N.rel) {
        var rs0 = N.rel.side, nb0 = nodeNum(sim.topo, rside(sim, nid, rs0).nb);
        br[rs0] = true;
        tx[rs0] = { req: 'nr', scope: null, dest: nb0, src: N.me, path: 'short', status: kRdi(sim, N, rs0) ? 'rdi' : 'br' };
        if (rside(sim, nid, opp(rs0))) tx[opp(rs0)] = { req: 'nr', scope: null, dest: nb0, src: N.me, path: 'long', status: 'br' };
      }
      SIDES.forEach(function (s) { if (!tx[s] && rside(sim, nid, s)) tx[s] = idleMsg(sim, N, s); });
      if (!N.rel) N.lastOwn = null;
    }
    var prevWin = N.win || {};
    N.sw = sw; N.br = br; N.win = win; N.squelch = squelch.filter(function (x, i, a) { return x && a.indexOf(x) === i; });
    ringPreempt(sim, N, prevMode, prevWin, others, real);
    if (prevMode !== N.mode && (N.mode === 'pass' || N.mode === 'kpass' || prevMode === 'pass' || prevMode === 'kpass')) {
      mark(sim, N.mode === 'pass' || N.mode === 'kpass' ? 'bridge' : 'info', nid, N.mode === 'pass' ? 'full pass-through: chuyển thẳng K-byte và kênh bảo vệ, bỏ extra traffic' : N.mode === 'kpass' ? 'K-byte pass-through (chỉ chuyển tiếp K1/K2)' : 'thôi chuyển thẳng');
    }
    SIDES.forEach(function (s) {
      var nb = rside(sim, nid, s) ? rside(sim, nid, s).nb : '?';
      if (prevSw[s] !== sw[s]) mark(sim, 'switch', nid, sw[s] ? (sw[s] === 'ring' ? 'Br&Sw: bắc cầu + chuyển vòng (ring) phía ' + nb : 'Br&Sw: bắc cầu + chuyển nhịp (span) phía ' + nb) : 'bỏ chuyển mạch phía ' + nb);
      else if (!prevBr[s] && br[s] && !sw[s]) mark(sim, 'bridge', nid, 'bắc cầu (Br) phía ' + nb + (N.mode === 'release' ? ' – đang gỡ: NR + Br' : ', chờ đầu kia'));
      else if (prevBr[s] && !br[s] && !sw[s] && !prevSw[s]) mark(sim, 'bridge', nid, 'nhả cầu phía ' + nb);
    });
    SIDES.forEach(function (s) { if (tx[s]) sendRing(sim, N, s, tx[s]); });
    recordState(sim, nid);
    decEnd(sim);
  }
  /** GD14i (vòng): chiếm quyền. Nút đang chuyển mạch cho yêu cầu của mình (prevWin, mode switch) mà lần tính này
   *  (a) vào full pass-through vì yêu cầu ring của nút khác cao hơn, hoặc (b) yêu cầu của mình bị yêu cầu khác cao hơn thay
   *  → ghi preempt. WTR của nút bị chiếm quyền thì huỷ (G.841 Rule S-P #1: nút bỏ bắc cầu/chuyển mạch, vào pass-through;
   *  WTR là trạng thái của chuyển mạch đó nên không còn) – tránh WTR cũ hết giờ rồi dựng lại chuyển mạch "ma". */
  function ringPreempt(sim, N, prevMode, prevWin, others, real) {
    var sc = sim.sc, lose = null, side = null;
    SIDES.forEach(function (s) { var w = prevWin[s]; if (!lose && w && w.origin !== 'rx' && w.role !== 'rr') { lose = w; side = s; } });
    if (!lose || prevMode !== 'switch') return;
    // yêu cầu bị thua là yêu cầu RIÊNG hiện tại của nút (vd WTR sau khi lỗi hết), không phải yêu cầu cũ đã qua
    var cur = null;
    (real || []).forEach(function (r) { if (r.origin !== 'rx' && r.side === side && (!cur || r.rank < cur.rank)) cur = r; });
    if (cur) lose = cur;
    var winR = null;
    if (N.mode === 'pass') {
      others.filter(function (r) { return r.scope !== 'span'; }).forEach(function (r) { if (!winR || r.rank < winR.rank) winR = r; });
    } else if (N.mode === 'switch') {
      SIDES.forEach(function (s) { var w = N.win[s]; if (w && w.rank < lose.rank && (s !== side || w.role !== lose.role) && (!winR || w.rank < winR.rank)) winR = w; });
      if (winR && N.win[side] && N.win[side].role === lose.role) winR = null; // yêu cầu cũ vẫn được phục vụ ở phía của nó
    }
    if (!winR) return;
    var still = lose.role === 'wtr' ? true : SIDES.some(function (s) { var c = N.cond[s]; return s === side && (c.w || c.p); });
    var reqs = sc.requests || [], pos = function (x) { var r = reqEntry(sc, x.role, x.scope); return r ? reqs.indexOf(r) + 1 : 0; };
    var nm = function (x) { var r = reqEntry(sc, x.role, x.scope); return r ? r.abbr : String(x.role).toUpperCase(); };
    var nb = rside(sim, N.id, side) ? rside(sim, N.id, side).nb : '?', by = winR.origin === 'rx' ? nodeByNum(sim.topo, winR.from) : N.id;
    var cond = N.cond[side] || {}, lvl = cond.w || cond.p || null;
    var p = { ring: true, node: N.id, side: side, nb: nb, by: by, pass: N.mode === 'pass', wtrLose: lose.role === 'wtr', still: still && lose.role !== 'wtr',
      cond: lvl, win: { role: winR.role, scope: winR.scope, name: nm(winR), pos: pos(winR), origin: winR.origin }, lose: { role: lose.role, scope: lose.scope, name: nm(lose), pos: pos(lose), origin: lose.origin } };
    if (N.wtr) { p.wtrCancel = true; N.wtr = null; mark(sim, 'wtr', N.id, 'huỷ WTR: ' + p.win.name + ' ưu tiên cao hơn chiếm quyền', { preempt: true }); }
    dinfo(sim, 'preempt', p);
    mark(sim, 'info', N.id, ringPreemptText(p), { preempt: copy(p) });
  }
  function ringPreemptText(p) {
    var head = 'Chiếm quyền: ' + p.win.name + (p.win.pos ? ' (hạng #' + p.win.pos + ')' : '') + (p.by !== p.node ? ' của ' + p.by : '') + ' cao hơn ' + p.lose.name + (p.lose.pos ? ' (hạng #' + p.lose.pos + ')' : '') + ' của ' + p.node;
    var act = p.pass ? p.node + ' bỏ chuyển mạch phía ' + p.nb + ', vào full pass-through' : p.node + ' bỏ yêu cầu phía ' + p.nb;
    var tail = p.wtrLose ? '; huỷ chờ WTR – nhịp ' + p.node + '–' + p.nb + ' đã lành, lưu lượng về đường làm việc' :
      '; lưu lượng nhịp ' + p.node + '–' + p.nb + ' về đường làm việc' + (p.cond ? ' (vẫn đang ' + (p.cond === 'sf' ? 'đứt' : 'suy giảm') + ' ' + p.cond.toUpperCase() + ', KHÔNG còn được bảo vệ)' : ' (không còn được bảo vệ)');
    return head + ' → ' + act + tail + '.';
  }
  /** Nút đang nhận SF trên làn mang K byte của nhịp s → K2 báo MS-RDI về phía đó (nếu bảng status có rdi). */
  function kRdi(sim, N, s) {
    if (!statusEntry(sim.sc, 'rdi')) return false;
    var c = N.cond[s];
    return sim.kind === 'ring4f' ? c.p === 'sf' : c.w === 'sf';
  }
  /** Nhịp phía s đang mang extra traffic (để K2 báo ET khi rỗi). */
  function spanHasExtra(sim, nid, s) {
    var sd = rside(sim, nid, s); if (!sd || !sim.extraOn) return false;
    return (sim.sc.services || []).some(function (v) { return v && v.kind === 'extra' && (v.path || []).indexOf(sd.link.id) >= 0; });
  }
  function idleMsg(sim, N, s) {
    var sd = rside(sim, N.id, s);
    var st = kRdi(sim, N, s) ? 'rdi' : (statusEntry(sim.sc, 'et') && spanHasExtra(sim, N.id, s) ? 'et' : 'idle');
    return { req: 'nr', scope: null, dest: sd ? nodeNum(sim.topo, sd.nb) : 0, src: N.me, path: 'short', status: st };
  }
  /** Extra traffic còn chạy: không nút nào full pass-through hay bắc cầu/chuyển vòng. */
  function extraActive(sim) {
    if (!sim.rs) return true;
    return !Object.keys(sim.rs).some(function (k) {
      var N = sim.rs[k];
      return N.mode === 'pass' || N.sw.cw === 'ring' || N.sw.ccw === 'ring' || ((N.br && (N.br.cw || N.br.ccw)) && SIDES.some(function (s) { return N.win[s] && N.win[s].scope !== 'span'; }));
    });
  }
  function ringState(sim, nid) {
    var N = sim.rs[nid]; if (!N) return 'idle';
    if (sim.down[nid]) return 'down';
    if (N.mode === 'pass' || N.mode === 'kpass') return 'passthrough';
    if (N.sw.cw || N.sw.ccw) return N.wtr ? 'wtr' : 'switched';
    if (N.br && (N.br.cw || N.br.ccw)) return 'bridged';
    if (N.mode === 'switch' && (N.win.cw || N.win.ccw)) return 'request';
    return 'idle';
  }
  function sendRing(sim, N, s, val) {
    var key = N.id + '>' + s, prev = N.tx[s];
    N.tx[s] = val;
    var h = sim.hist[key] || (sim.hist[key] = []), st = ringState(sim, N.id), last = h[h.length - 1];
    var changed = !prev || JSON.stringify(prev) !== JSON.stringify(val);
    if (changed) {
      var enc = encodeRing(sim, val);
      (sim.txChange[key] = sim.txChange[key] || []).push(sim.t);
      h.push({ t: sim.t, node: N.id, side: s, key: key, bytes: enc.grouped, flat: enc.flat, state: st, tx: copy(val), dec: decodeRing(sim, val) });
      mark(sim, 'tx', N.id, (val.src !== N.me ? 'chuyển tiếp nguyên byte của ' + (nodeByNum(sim.topo, val.src) || val.src) + ' sang ' : 'phát về phía ') + rside(sim, N.id, s).nb + ': ' + decodeRing(sim, val), { key: key, fwd: val.src !== N.me, to: rside(sim, N.id, s).nb, val: copy(val), ring: true });
      var tA = deliverRing(sim, N, s, val);
      if (sim._dc) sim._dc.tx.push({ key: key, t: sim.t, from: N.id, to: rside(sim, N.id, s).nb, side: s, val: copy(val), prev: copy(prev), bytes: enc.grouped, flat: enc.flat, tAcc: tA });
    } else if (last && last.state !== st) {
      h.push({ t: sim.t, node: N.id, side: s, key: key, bytes: last.bytes, flat: last.flat, state: st, tx: last.tx, dec: last.dec });
    }
  }
  function deliverRing(sim, N, s, val) {
    var sd = rside(sim, N.id, s); if (!sd) return null;
    var f = kFiber(sim, N.id, s);
    if (!usable(sim, f) || sim.down[sd.nb] || sim.down[N.id]) return null;
    var dt = apsDelayUs(sim, num(sd.link.km, 0)), prop = dt - acceptUs(sim);
    var r = reqEntry(sim.sc, val.req, val.scope);
    sim.flights.push({ key: N.id + '>' + s, hops: [{ link: sd.link.id, from: N.id, to: sd.nb, fiber: f.id }], ts: sim.t, tArr: sim.t + prop, tAcc: sim.t + dt,
      label: (r ? r.abbr : val.req) + (val.req === 'nr' ? '' : '→' + (nodeByNum(sim.topo, val.dest) || val.dest)), from: N.id, to: sd.nb, long: val.path === 'long' });
    push(sim, sim.t + dt, { type: 'rx', ring: true, to: sd.nb, toSide: opp(s), from: N.id, key: N.id + '>' + s, ver: (sim.txChange[N.id + '>' + s] || [0]).length - 1, val: copy(val), sentAt: sim.t, fiber: f });
    return sim.t + dt;
  }

  // =====================================================================
  // Xử lý sự kiện chung
  // =====================================================================
  function evalAll(sim) {
    if (isRing(sim.kind)) (sim.topo.ring ? sim.topo.ring.order : []).forEach(function (nid) { ringEval(sim, nid); });
    else (sim.groups || []).forEach(function (g) { linEval(sim, g.end[g.H]); linEval(sim, g.end[g.T]); });
  }
  function evalNode(sim, nid) {
    if (isRing(sim.kind)) ringEval(sim, nid);
    else (sim.groups || []).forEach(function (g) { if (g.end[nid]) linEval(sim, g.end[nid]); });
  }
  function scheduleEval(sim, nid) {
    // dồn: mọi sự kiện cùng thời điểm xử lý xong mới tính lại nút (tránh byte chớp nhoáng khi làn W và P cùng hỏng)
    var at = sim.t + num((sim.sc.timers || {}).nodeMs, 0) * 1000;
    sim.pend = sim.pend || {};
    if (sim.pend[nid] === at) return;
    sim.pend[nid] = at;
    push(sim, at, { type: 'eval', node: nid });
  }
  function recordState(sim, nid) {
    var st = isRing(sim.kind) ? ringState(sim, nid) : linState(sim, nid);
    var h = sim.stHist[nid] || (sim.stHist[nid] = []);
    if (!h.length || h[h.length - 1].state !== st) h.push({ t: sim.t, state: st });
  }

  /** Điều kiện thô của một điểm giám sát theo trạng thái vật lý hiện tại. */
  function rawCond(sim, mp) {
    if (mp.kind === 'lin') return linCond(sim, mp);
    var sd = rside(sim, mp.node, mp.side); if (!sd) return { level: null };
    if (sim.down[sd.nb]) return { level: 'sf', lastHop: true };
    var f = ringFiber(sim, sd.nb, opp(mp.side), mp.lane); // sợi từ hàng xóm về nút này
    if (!f) return { level: null };
    var st = fiberState(sim, f);
    return { level: st === 'ok' ? null : st, lastHop: true };
  }
  function trigById(sim, id) { return (sim.sc.triggers || []).filter(function (t) { return t && t.id === id; })[0] || null; }
  /** Trigger có thấy được với kiểu giám sát hiện tại không (không ghi types = mọi kiểu thấy). */
  function trigSeen(sim, t) { var mon = sim.opts.monitoring; return !t.types || !mon || t.types.indexOf(mon) >= 0; }
  /** Điểm giám sát tuyến tính: lỗi vật lý (cắt/SD) + lỗi theo trigger (GD14c: TIM, UNEQ, AIS… gắn trên sợi).
   *  Lỗi mà kiểu giám sát hiện tại không thấy → miss (đầu dò "không thấy"), không thành điều kiện chuyển mạch. */
  function linCond(sim, mp) {
    var hops = chanHops(sim, mp.g, mp.c, mp.e.node), hc = hopsCond(sim, hops);
    hc.miss = null;
    if (hc.level !== 'sf' && hops) hops.forEach(function (h, i) {
      var t = defectOn(sim, h.fiber, mp.g); if (!t) return;
      var lvl = String(t.level || 'SF').toLowerCase();
      if (trigSeen(sim, t)) { if (lvl === 'sf' || !hc.level) { hc.level = lvl; hc.trig = t; hc.lastHop = i === hops.length - 1; } }
      else if (!hc.miss) hc.miss = { trig: t.id, label: t.label || t.id, level: lvl, types: t.types || null };
    });
    if (hc.level && !hc.trig && !triggersFor(sim, hc.level).length) {
      var t2 = (sim.sc.triggers || []).filter(function (x) { return x && x.level === hc.level.toUpperCase(); })[0];
      hc.miss = { trig: t2 ? t2.id : hc.level.toUpperCase(), label: t2 ? (t2.label || t2.id) : hc.level.toUpperCase(), level: hc.level, types: t2 ? t2.types || null : null };
    }
    return hc;
  }
  /** Lỗi theo trigger trên sợi f áp cho nhóm g: defect[f] = { t: triggerId, svc } (svc null = mọi luồng qua sợi). */
  function defectOn(sim, f, g) {
    var d = f && sim.defect && sim.defect[f.id]; if (!d) return null;
    if (d.svc && g && !g.svc.some(function (x) { return x.s.id === d.svc; })) return null;
    return trigById(sim, d.t);
  }
  /** Lỗi theo trigger mức SF trên đường đi của kênh (lưu lượng "chạy" nhưng hỏng). */
  function hopsDefect(sim, hops, g) {
    var out = null;
    (hops || []).forEach(function (h) { var t = defectOn(sim, h.fiber, g); if (t && !out && t.level === 'SF') out = t; });
    return out;
  }
  function mpName(sim, mp) {
    if (mp.kind === 'lin') return mp.c === 0 ? 'đường P' : (mp.g.n > 1 ? 'W' + mp.c : 'W');
    var nb = rside(sim, mp.node, mp.side).nb;
    return (sim.kind === 'ring4f' ? (mp.lane === 'p' ? 'sợi P' : 'sợi W') : 'nhịp') + ' từ ' + nb;
  }
  function mpNode(mp) { return mp.kind === 'lin' ? mp.e.node : mp.node; }

  function physChanged(sim) {
    sim.mps.forEach(function (mp) {
      if (sim.down[mpNode(mp)]) return;
      var rc = rawCond(sim, mp);
      var mk = rc.miss ? rc.miss.trig : null;
      if (mk !== (mp.miss ? mp.miss.trig : null)) {
        mp.miss = rc.miss || null;
        if (rc.miss) mark(sim, 'info', mpNode(mp), (sim.opts.monitoring || 'giám sát') + ' không thấy ' + rc.miss.label + ' trên ' + mpName(sim, mp) + ' → không chuyển mạch',
          { miss: copy(rc.miss), mon: sim.opts.monitoring, svc: mp.g && mp.g.svc[0] ? mp.g.svc[0].s.id : null });
      }
      if (rc.level === mp.raw) return;
      var prev = mp.raw;
      mp.raw = rc.level; mp.rawVer++;
      var trig = rc.level ? (rc.trig || pickTrigger(sim, rc.level, rc.lastHop)) : (prev ? mp.trig : null);
      if (rc.level && !trig) {
        if (!rc.miss) mark(sim, 'info', mpNode(mp), 'không phát hiện được ' + rc.level.toUpperCase() + ' trên ' + mpName(sim, mp) + ' với kiểu giám sát ' + (sim.opts.monitoring || '—'));
        return;
      }
      if (rc.level) mp.trig = trig;
      var dUs = num(trig && trig.detectMs, 0) * 1000;
      push(sim, sim.t + dUs, { type: 'detect', mp: mp, ver: mp.rawVer, level: rc.level, trig: trig });
    });
    // byte APS: sợi vừa sửa → đầu nhận lại byte hiện tại của đầu phát
    redeliver(sim);
  }
  function redeliver(sim) {
    if (isRing(sim.kind)) {
      Object.keys(sim.rs).forEach(function (nid) {
        var N = sim.rs[nid];
        SIDES.forEach(function (s) {
          var sd = rside(sim, nid, s); if (!sd || !N.tx[s]) return;
          var ok = usable(sim, kFiber(sim, nid, s)) && !sim.down[nid] && !sim.down[sd.nb];
          var k = nid + '>' + s;
          if (ok && sim._kOk && sim._kOk[k] === false) deliverRing(sim, N, s, N.tx[s]);
          (sim._kOk = sim._kOk || {})[k] = ok;
        });
      });
    } else {
      (sim.groups || []).forEach(function (g) {
        [g.H, g.T].forEach(function (nid) {
          var e = g.end[nid]; if (!e.tx) return;
          var ok = hopsCond(sim, chanHops(sim, g, 0, e.far)).level !== 'sf' && !sim.down[nid] && !sim.down[e.far];
          if (ok && sim._kOk && sim._kOk[e.key] === false) deliverLinear(sim, e, e.tx);
          (sim._kOk = sim._kOk || {})[e.key] = ok;
        });
      });
    }
  }

  function setCond(sim, mp, level) {
    var prev = mp.cond, nid = mpNode(mp);
    mp.cond = level;
    var tname = mp.trig ? (mp.trig.label || mp.trig.id) : '';
    if (level) mark(sim, 'detect', nid, 'phát hiện ' + level.toUpperCase() + (tname ? ' (' + tname + ')' : '') + ' trên ' + mpName(sim, mp));
    else mark(sim, 'clear', nid, 'hết lỗi trên ' + mpName(sim, mp));
    if (mp.kind === 'lin') {
      var e = mp.e;
      e.cond[mp.c] = level;
      if (mp.c === 0 && level === 'sf') e.rx = null;
      // W hết lỗi khi đang chọn P vì chính lỗi này → WTR (revertive) hoặc DNR (non-revertive)
      if (!level && prev && mp.c > 0 && e.lastWin && e.lastWin.origin === 'auto' && e.lastWin.ch === mp.c && e.select === mp.c) {
        if (nodeOpt(sim, nid, 'revertive') === 'revertive') startWtr(sim, nid, { ch: mp.c, key: e.key, e: e });
        else e.dnr = mp.c;
      }
    } else {
      var N = sim.rs[nid];
      N.cond[mp.side][mp.lane] = level;
      var kLane = sim.kind === 'ring4f' ? 'p' : 'w';
      if (level === 'sf' && mp.lane === kLane) N.rx[mp.side] = null;
      var w = N.win && N.win[mp.side];
      if (!level && prev && w && w.origin === 'local' && (N.sw[mp.side] || (N.br && N.br[mp.side])) && !(N.cond[mp.side].w || (sim.kind === 'ring4f' && N.cond[mp.side].p && mp.lane === 'w'))) {
        // chưa vào WTR ngay: đợi byte đường ngắn của đầu kia (nếu nó còn yêu cầu thì trả RR trước – G.841 Hình I.3)
        (N.pendWtr = N.pendWtr || {})[mp.side] = { scope: w.scope, role: w.role, id: ++sim.seq };
        push(sim, sim.t + 50000, { type: 'pendwtr', node: nid, side: mp.side, id: N.pendWtr[mp.side].id });
      }
    }
    scheduleEval(sim, nid);
  }
  function startWtr(sim, nid, w) {
    var us = num(sim.opts.wtrS, 300) * 1e6;
    w.until = sim.t + us; w.id = ++sim.seq;
    if (w.e) w.e.wtr = w; else w.N.wtr = w;
    mark(sim, 'wtr', nid, 'bắt đầu WTR ' + fmtS(us / 1e6) + ' s');
    push(sim, w.until, { type: 'wtr', node: nid, id: w.id });
  }
  function fmtS(x) { return String(Math.round(x * 10) / 10).replace('.', ','); }

  function handle(sim, ev) {
    sim.nEv++;
    switch (ev.type) {
      case 'detect': {
        var mp = ev.mp;
        if (mp.rawVer !== ev.ver || sim.down[mpNode(mp)]) return;
        var hold = num(sim.opts.holdOffMs, 0) * 1000;
        if (ev.level && hold > 0 && !mp.cond) {
          mark(sim, 'holdoff', mpNode(mp), 'thấy ' + ev.level.toUpperCase() + ' trên ' + mpName(sim, mp) + ', chờ hold-off ' + fmtS(hold / 1000) + ' ms', { wait: true });
          push(sim, sim.t + hold, { type: 'holdoff', mp: mp, ver: ev.ver });
          return;
        }
        if (mp.cond !== ev.level) setCond(sim, mp, ev.level);
        return;
      }
      case 'holdoff': {
        if (ev.mp.rawVer !== ev.ver || !ev.mp.raw) { mark(sim, 'info', mpNode(ev.mp), 'hết hold-off: lỗi đã tự hết, không chuyển mạch'); return; }
        mark(sim, 'holdoff', mpNode(ev.mp), 'hết hold-off, lỗi vẫn còn');
        setCond(sim, ev.mp, ev.mp.raw);
        return;
      }
      case 'rx': {
        if (sim.down[ev.to]) return;
        // chấp nhận khi byte giữ nguyên đủ acceptFrames khung
        var ch = sim.txChange[ev.key] || [], acc = acceptUs(sim);
        // giá trị bị thay (kể cả trong cùng thời điểm) trước khi đủ khung thì không được chấp nhận
        for (var i = ev.ver + 1; i < ch.length; i++) if (ch[i] < ev.sentAt + acc - 1e-9) return;
        if (ev.ring) {
          if (!usable(sim, ev.fiber)) return;
          var N = sim.rs[ev.to];
          if (JSON.stringify(N.rx[ev.toSide]) === JSON.stringify(ev.val)) return;
          N.rx[ev.toSide] = ev.val;
          mark(sim, 'rx', ev.to, 'nhận từ ' + ev.from + ': ' + decodeRing(sim, ev.val), { from: ev.from, val: copy(ev.val), ring: true });
        } else {
          if (hopsCond(sim, ev.hops).level === 'sf') return;
          var e = ev.g.end[ev.to];
          var v = { role: ev.val.req, ch: ev.val.ch, bridged: ev.val.bridged };
          if (JSON.stringify(e.rx) === JSON.stringify(v)) return;
          e.rx = v;
          mark(sim, 'rx', ev.to, 'nhận từ ' + ev.from + ': ' + decodeLinear(sim, ev.val), { from: ev.from, val: copy(ev.val) });
        }
        scheduleEval(sim, ev.to);
        return;
      }
      case 'pendwtr': {
        var PN = sim.rs && sim.rs[ev.node], pw = PN && PN.pendWtr && PN.pendWtr[ev.side];
        if (pw && pw.id === ev.id) { delete PN.pendWtr[ev.side]; startWtr(sim, ev.node, { side: ev.side, scope: pw.scope, N: PN }); scheduleEval(sim, ev.node); }
        return;
      }
      case 'eval': if (sim.pend && sim.pend[ev.node] === ev.at) delete sim.pend[ev.node]; evalNode(sim, ev.node); return;
      case 'wtr': {
        var nid = ev.node, done = false;
        if (isRing(sim.kind)) { var R = sim.rs[nid]; if (R && R.wtr && R.wtr.id === ev.id) { R.wtr = null; done = true; } }
        else (sim.groups || []).forEach(function (g) { var en = g.end[nid]; if (en && en.wtr && en.wtr.id === ev.id) { en.wtr = null; done = true; } });
        if (done) { mark(sim, 'wtr', nid, 'hết WTR → trở về W'); evalNode(sim, nid); }
        return;
      }
      case 'user': applyNow(sim, ev.ev); return;
    }
  }

  /** Lỗi/lệnh của người dùng hoặc ví dụ, áp tại thời điểm hiện tại. */
  function applyNow(sim, ev) {
    var topo = sim.topo, txt = '';
    function fibersOf(ev) {
      if (ev.fiber) return topo.fib[ev.fiber] ? [topo.fib[ev.fiber].f] : [];
      var l = topo.linkById[ev.link]; return l ? (l.fibers || []) : [];
    }
    switch (ev.type) {
      case 'cut': case 'sd': case 'repair': case 'clear-sd': {
        var fs = fibersOf(ev), st = ev.type === 'cut' ? 'sf' : ev.type === 'sd' ? 'sd' : 'ok';
        fs.forEach(function (f) {
          if (ev.type === 'clear-sd' && sim.fib[f.id] !== 'sd') return;
          if (st === 'ok') delete sim.fib[f.id]; else sim.fib[f.id] = st;
        });
        txt = { cut: 'cắt ', sd: 'gây suy giảm (SD) ', repair: 'sửa ', 'clear-sd': 'hết suy giảm ' }[ev.type] +
          (ev.fiber ? 'sợi ' + ev.fiber : 'nhịp ' + ev.link + ' (' + fs.length + ' sợi)');
        sim.episode++;
        mark(sim, ev.type === 'repair' || ev.type === 'clear-sd' ? 'repair' : 'fault', null, txt, { user: true, link: ev.link || (ev.fiber && topo.fib[ev.fiber] ? topo.fib[ev.fiber].link.id : null), fiber: ev.fiber || null, ev: ev.type });
        physChanged(sim);
        break;
      }
      case 'defect': case 'clear-defect': {
        // GD14c: lỗi theo trigger trên sợi (TIM, UNEQ, AU-AIS…); chỉ kiểu giám sát có trong trigger.types mới thấy
        var t = trigById(sim, ev.trigger); if (!t) return;
        var fs2 = fibersOf(ev);
        fs2.forEach(function (f) { if (ev.type === 'defect') sim.defect[f.id] = { t: t.id, svc: ev.svc || null }; else if (sim.defect[f.id] && sim.defect[f.id].t === t.id) delete sim.defect[f.id]; });
        sim.episode++;
        mark(sim, ev.type === 'defect' ? 'fault' : 'repair', null, (ev.type === 'defect' ? 'gây ' : 'hết ') + (t.label || t.id) + (ev.svc ? ' cho luồng ' + ev.svc : '') + ' trên ' + (ev.fiber ? 'sợi ' + ev.fiber : 'nhịp ' + ev.link),
          { user: true, link: ev.link || (ev.fiber && topo.fib[ev.fiber] ? topo.fib[ev.fiber].link.id : null), fiber: ev.fiber || null, ev: ev.type, trigger: t.id });
        physChanged(sim);
        break;
      }
      case 'node-fail': case 'node-repair': {
        var nid = ev.node;
        if (!topo.byId[nid]) return;
        if (ev.type === 'node-fail') {
          sim.down[nid] = true;
          if (sim.rs && sim.rs[nid]) { var N = sim.rs[nid]; N.rx = { cw: null, ccw: null }; N.tx = { cw: null, ccw: null }; N.sw = { cw: null, ccw: null }; N.mode = 'idle'; N.wtr = null; }
          recordState(sim, nid);
        } else {
          delete sim.down[nid];
          sim.mps.forEach(function (mp) { if (mpNode(mp) === nid) { mp.raw = null; mp.cond = null; mp.rawVer++; } });
          if (sim.rs && sim.rs[nid]) { sim.rs[nid].cond = { cw: { w: null, p: null }, ccw: { w: null, p: null } }; sim.rs[nid].cmd = null; }
          (sim.groups || []).forEach(function (g) { var e = g.end[nid]; if (e) { e.cond = {}; e.rx = null; e.tx = null; e.cmd = null; e.wtr = null; e.dnr = 0; } });
        }
        sim.episode++;
        mark(sim, ev.type === 'node-fail' ? 'fault' : 'repair', nid, ev.type === 'node-fail' ? 'nút ' + nid + ' hỏng' : 'nút ' + nid + ' hoạt động lại', { user: true, ev: ev.type });
        physChanged(sim);
        if (ev.type === 'node-repair') scheduleEval(sim, nid);
        break;
      }
      case 'cmd': applyCmd(sim, ev); break;
    }
    checkServices(sim);
  }
  function applyCmd(sim, ev) {
    var c = ev.cmd || {}, nid = ev.node, role = c.role;
    if (!nid || !sim.topo.byId[nid]) return;
    var label = role === 'clear' ? 'xoá lệnh' : (reqEntry(sim.sc, role, c.scope) || { abbr: role }).abbr;
    if (isRing(sim.kind)) {
      var N = sim.rs[nid]; if (!N) return;
      if (role === 'clear') { N.cmd = null; if (N.wtr) { N.wtr = null; label += ' (cả WTR)'; } }
      else {
        var side = ev.side || c.side;
        if (!side && ev.link) SIDES.forEach(function (s) { var sd = rside(sim, nid, s); if (sd && sd.link.id === ev.link) side = s; });
        if (!side) side = 'cw';
        N.cmd = { role: role, scope: c.scope || (sim.kind === 'ring4f' ? 'span' : 'ring'), side: side };
        label += ' về phía ' + rside(sim, nid, side).nb;
      }
    } else {
      var svcId = c.svc || ev.svc;
      (sim.groups || []).forEach(function (g) {
        var e = g.end[nid]; if (!e) return;
        // GD14c: lệnh ngoài tác động lên MỘT bộ chọn (cmd.svc); thiếu svc → mọi bộ chọn ở nút (thường chỉ có một)
        if (svcId && !g.svc.some(function (x) { return x.s.id === svcId; })) return;
        // Clear xoá lệnh ngoài, WTR và freeze tại nút (G.841 §7.1.2.1, G.873.1 §7.1)
        if (role === 'clear') { e.cmd = null; e.freeze = false; e.lockCh = {}; if (e.wtr) { e.wtr = null; label += ' (cả WTR)'; } return; }
        if (role === 'freeze') { e.freeze = true; return; }
        var ch;
        // SNCP (không APS): target = vị trí bộ chọn (p → chọn P, w → chọn W); tuyến tính: target = tín hiệu (w → kênh #, p → null)
        if (sim.kind === 'sncp') ch = c.target === 'p' ? 1 : 0;
        else ch = c.target === 'p' ? 0 : num(c.ch, num(ev.ch, 1));
        if (role === 'lockout' && c.target === 'w' && sim.kind !== 'sncp') { e.lockCh[ch] = true; label = 'Lockout W' + ch + ' khỏi bảo vệ'; return; }
        e.cmd = { role: role, ch: role === 'lockout' ? 0 : ch };
        if (role !== 'lockout') label += sim.kind === 'sncp' ? (ch ? ' → P' : ' → W') : ' kênh ' + ch;
      });
    }
    sim.episode++;
    var sv0 = c.svc || ev.svc, svl = sv0 && (sim.sc.services || []).filter(function (x) { return x.id === sv0; })[0];
    mark(sim, 'cmd', nid, 'lệnh ngoài tại ' + nid + (svl ? ' · bộ chọn ' + sv0 + ' (' + (svl.label || sv0) + ')' : '') + ': ' + label, { user: true, cmd: copy(c), svc: sv0 || null });
    scheduleEval(sim, nid);
  }

  // ---------- dịch vụ: đường đi thật + thời gian gián đoạn ----------
  function linRoute(sim, g, gs, dst) {
    var src = dst === g.T ? g.H : g.T, R = g.end[dst], Hd = g.end[src], is11 = (sim.sc.arch || '1+1') === '1+1';
    if (sim.down[src] || sim.down[dst]) return { ok: false, segs: [], why: 'down' };
    var c = gs.ch, viaP;
    if (gs.extra) {
      // extra traffic sống khi đầu phát bắc cầu extra (K2 = 15) và đầu thu chọn extra (K1 gửi = K2 nhận = 15)
      if (Hd.bridge !== c || !R.selX) return { ok: false, segs: [], why: 'preempt', hops: chanHops(sim, g, 0, dst) };
      viaP = true;
    } else viaP = R.select === c && (is11 || Hd.bridge === c);
    var hops = chanHops(sim, g, viaP ? 0 : c, dst);
    var cond = hopsCond(sim, hops);
    var segs = (hops || []).map(function (h) { return { fiber: h.fiber && h.fiber.id, from: h.from, to: h.to, lane: viaP ? 'p' : 'w' }; });
    if (cond.level === 'sf') {
      // tới chỗ đứt
      var cut = [];
      for (var i = 0; i < segs.length; i++) { var h = hops[i]; if (!h.fiber || fiberState(sim, h.fiber) === 'sf' || sim.down[h.from]) break; cut.push(segs[i]); }
      return { ok: false, segs: cut, why: 'cut', breakAt: hops[cut.length] ? hops[cut.length].from : dst, cutFiber: hops[cut.length] && hops[cut.length].fiber ? hops[cut.length].fiber.id : null };
    }
    var dft = hopsDefect(sim, hops, g);
    if (dft) return { ok: false, segs: segs, why: 'defect', trig: dft.id, breakAt: dst, viaP: viaP };
    return { ok: true, segs: segs, viaP: viaP, sd: cond.level === 'sd' };
  }
  function ringRoute(sim, svc, rev) {
    var seq = pathNodes(sim.topo, svc.from, svc.path);
    if (!seq) return { ok: false, segs: [], why: 'path' };
    if (rev) seq = seq.slice().reverse();
    var segs = [], cur = seq[0], i = 0, guard = 0, extra = svc.kind === 'extra';
    if (sim.down[cur]) return { ok: false, segs: [], why: 'down', breakAt: cur };
    if (extra) {
      var anyRing = Object.keys(sim.rs).some(function (k) { var N = sim.rs[k]; return N.mode === 'pass' || N.sw.cw === 'ring' || N.sw.ccw === 'ring'; });
      if (anyRing) return { ok: false, segs: [], why: 'preempt' };
    }
    while (i < seq.length - 1 && guard++ < 64) {
      var nx = seq[i + 1], side = null;
      SIDES.forEach(function (s) { var sd = rside(sim, cur, s); if (sd && sd.nb === nx) side = s; });
      if (!side) return { ok: false, segs: segs, why: 'path' };
      var N = sim.rs[cur], wf = ringFiber(sim, cur, side, extra ? 'p' : 'w'), pf = ringFiber(sim, cur, side, 'p');
      if (extra) {
        var Nx = sim.rs[nx];
        if ((N.sw[side] === 'span') || (Nx && Nx.sw[opp(side)] === 'span')) return { ok: false, segs: segs, why: 'preempt' };
        if (!usable(sim, sim.kind === 'ring4f' ? pf : wf) || sim.down[nx]) return { ok: false, segs: segs, why: 'cut', breakAt: cur };
        segs.push({ fiber: (sim.kind === 'ring4f' ? pf : wf).id, from: cur, to: nx, lane: 'x' }); cur = nx; i++; continue;
      }
      if (N.sw[side] === 'span') {
        if (!usable(sim, pf) || !sim.rs[nx] || sim.rs[nx].sw[opp(side)] !== 'span') return { ok: false, segs: segs, why: 'cut', breakAt: cur };
        segs.push({ fiber: pf.id, from: cur, to: nx, lane: 'p' }); cur = nx; i++; continue;
      }
      if (N.sw[side] === 'ring') {
        // vòng lại: đi chiều ngược trên nửa/sợi bảo vệ tới nút chuyển mạch bên kia
        var s2 = opp(side), k = cur, ok = false, g2 = 0;
        while (g2++ < 64) {
          var sd2 = rside(sim, k, s2); if (!sd2) break;
          var f2 = ringFiber(sim, k, s2, 'p');
          if (!usable(sim, f2) || sim.down[sd2.nb]) return { ok: false, segs: segs, why: 'cut', breakAt: k };
          segs.push({ fiber: f2.id, from: k, to: sd2.nb, lane: 'p' });
          k = sd2.nb;
          var Nk = sim.rs[k];
          if (Nk.sw[s2] === 'ring') { ok = true; break; }
          if (Nk.mode !== 'pass') return { ok: false, segs: segs, why: 'cut', breakAt: k };
          if (k === cur) break;
        }
        if (!ok) return { ok: false, segs: segs, why: 'cut', breakAt: k };
        var j = seq.indexOf(k, i + 1);
        if (j < 0) return { ok: false, segs: segs, why: 'squelch', breakAt: k };
        cur = k; i = j; continue;
      }
      if (!usable(sim, wf) || sim.down[nx]) return { ok: false, segs: segs, why: 'cut', breakAt: cur };
      if (sim.rs[nx] && sim.rs[nx].sw[opp(side)] === 'ring') return { ok: false, segs: segs.concat([{ fiber: wf.id, from: cur, to: nx, lane: 'w' }]), why: 'cut', breakAt: nx }; // đầu kia đã chọn vòng P
      segs.push({ fiber: wf.id, from: cur, to: nx, lane: 'w' }); cur = nx; i++;
    }
    return { ok: i >= seq.length - 1, segs: segs, viaP: segs.some(function (s) { return s.lane === 'p'; }) };
  }
  /** Trạng thái từng dịch vụ (hai chiều): up/down, lý do, đường đi. */
  function services(sim) {
    var out = [];
    if (isRing(sim.kind)) {
      var sq = {};
      Object.keys(sim.rs || {}).forEach(function (k) { sim.rs[k].squelch.forEach(function (x) { sq[x] = true; }); });
      (sim.sc.services || []).forEach(function (s) {
        var f = ringRoute(sim, s, false), r = ringRoute(sim, s, true);
        var squelch = (sq[s.from] || sq[s.to]) && !(f.ok && r.ok);
        out.push({ id: s.id, s: s, fwd: f, rev: r, up: f.ok && r.ok, squelch: squelch, extra: s.kind === 'extra' });
      });
    } else {
      (sim.groups || []).forEach(function (g) {
        g.svc.forEach(function (gs) {
          if (out.some(function (o) { return o.id === gs.s.id; })) return;
          var f = linRoute(sim, g, gs, g.T), r = linRoute(sim, g, gs, g.H);
          out.push({ id: gs.s.id, s: gs.s, fwd: f, rev: r, up: f.ok && r.ok, extra: !!gs.extra, g: g });
        });
      });
    }
    return out;
  }
  function checkServices(sim, initial) {
    services(sim).forEach(function (x) {
      var st = sim.svc[x.id] || (sim.svc[x.id] = { up: x.up, outages: [], downAt: null });
      if (initial) { st.up = x.up; return; }
      if (st.up && !x.up) {
        st.up = false; st.downAt = sim.t;
        mark(sim, 'lost', null, (x.s.label || x.id) + ': mất lưu lượng' + (x.squelch ? ' (squelch, chèn AIS)' : x.extra ? ' (extra traffic bị ngắt)' : ''), { svc: x.id });
      } else if (!st.up && x.up) {
        st.up = true;
        var o = { t0: st.downAt == null ? sim.t : st.downAt, t1: sim.t };
        st.outages.push(o); st.downAt = null;
        mark(sim, 'restore', null, (x.s.label || x.id) + ': lưu lượng chạy lại' + (x.extra ? '' : ' sau ' + fmtMs(o.t1 - o.t0) + ' ms gián đoạn'), { svc: x.id, outUs: o.t1 - o.t0 });
      }
    });
  }
  function fmtMs(us) { var v = us / 1000; return (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(3)).replace('.', ','); }

  // ---------- điều khiển thời gian ----------
  function processTo(sim, tEnd) {
    var guard = 0;
    while (sim.q.length && sim.q[0].at <= tEnd && guard++ < MAX_EVENTS) {
      var ev = sim.q.shift();
      if (sim._np && sim._np.evalT != null && ev.at > sim._np.evalT) noopFlush(sim);
      sim.t = Math.max(sim.t, ev.at);
      handle(sim, ev);
      if (isRing(sim.kind)) {
        var ea = extraActive(sim);
        // extra traffic bị cắt / chạy lại → mọi nút tính lại K2 (mã ET 011 ở nhịp mang extra traffic)
        if (ea !== sim.extraOn) { sim.extraOn = ea; sim.topo.ring.order.forEach(function (n) { scheduleEval(sim, n); }); }
      }
      checkServices(sim);
    }
    var np = sim._np;
    if (np && (sim.q.length ? np.evalT != null && sim.q[0].at > np.evalT : true)) noopFlush(sim);
    sim.t = Math.max(sim.t, tEnd);
    var keep = sim.t - 2000;
    sim.flights = sim.flights.filter(function (f) { return f.tAcc > keep; });
  }
  function advance(sim, dtUs) { processTo(sim, sim.t + Math.max(0, dtUs)); return sim; }
  /** Một bước = mọi sự kiện cùng thời điểm kế tiếp. Trả về false nếu hàng đợi rỗng. */
  function step(sim) {
    if (!sim.q.length) return false;
    processTo(sim, sim.q[0].at);
    return true;
  }
  function nextAt(sim) { return sim.q.length ? sim.q[0].at : null; }
  /** Áp sự kiện người dùng ngay (atMs bỏ qua) hoặc hẹn sau `delayMs`. */
  function apply(sim, ev, delayMs) {
    if (delayMs > 0) push(sim, sim.t + delayMs * 1000, { type: 'user', ev: ev });
    else { applyNow(sim, ev); }
    return sim;
  }
  function runAll(sim, maxUs) {
    var guard = 0;
    while (sim.q.length && guard++ < MAX_EVENTS && (maxUs == null || sim.q[0].at <= maxUs)) step(sim);
    return sim;
  }
  /** Hẹn giờ WTR còn hiệu lực (không bị huỷ/thay)? */
  function wtrLive(sim, ev) {
    if (ev.type !== 'wtr') return false;
    if (isRing(sim.kind)) { var R = sim.rs && sim.rs[ev.node]; return !!(R && R.wtr && R.wtr.id === ev.id); }
    return (sim.groups || []).some(function (g) { var en = g.end[ev.node]; return !!(en && en.wtr && en.wtr.id === ev.id); });
  }
  /** GD14h: chạy tới trạng thái ổn định (hàng đợi rỗng). stopAtWtr: dừng trước hẹn giờ WTR còn hiệu lực đầu tiên.
   *  Trả { done, wtr: { at, node, waitUs } | null }. */
  function settle(sim, stopAtWtr) {
    var guard = 0;
    while (sim.q.length && guard++ < MAX_EVENTS) {
      var q0 = sim.q[0];
      if (stopAtWtr && wtrLive(sim, q0)) return { done: false, wtr: { at: q0.at, node: q0.node, waitUs: q0.at - sim.t } };
      step(sim);
    }
    return { done: true, wtr: null };
  }

  // ---------- ví dụ chuẩn ----------
  function stateMatch(exp, act) {
    if (!exp) return true;
    if (exp === act) return true;
    if (exp === 'switched' && act === 'wtr') return true;
    if (exp === 'bridged' && (act === 'switched' || act === 'wtr')) return true;
    return false;
  }
  function sideOfTo(sim, nid, to) {
    var out = null;
    SIDES.forEach(function (s) { var sd = rside(sim, nid, s); if (sd && nodeNum(sim.topo, sd.nb) === to) out = s; });
    return out;
  }
  /** Chạy ví dụ: trả chuỗi byte APS từng nút + đối chiếu ex.expect (theo thứ tự xuất hiện từng nút). */
  function runExample(sc, ex, extraOpts) {
    var o = {}; var k;
    for (k in (ex.setup || {})) o[k] = ex.setup[k];
    for (k in (extraOpts || {})) o[k] = extraOpts[k];
    var sim = create(sc, o);
    (ex.events || []).slice().sort(function (a, b) { return num(a.atMs, 0) - num(b.atMs, 0); }).forEach(function (ev) {
      push(sim, num(ev.atMs, 0) * 1000, { type: 'user', ev: ev });
    });
    runAll(sim);
    var perNode = {}, ptr = {}, checks = [];
    Object.keys(sim.hist).forEach(function (key) {
      sim.hist[key].forEach(function (h) { (perNode[h.node] = perNode[h.node] || []).push(h); });
    });
    Object.keys(perNode).forEach(function (n) { perNode[n].sort(function (a, b) { return a.t - b.t; }); });
    // hết hiệu lực của mỗi mục lịch sử = lúc mục kế tiếp CÙNG khoá (cùng nút, cùng hướng) xuất hiện
    var endOf = new Map();
    Object.keys(sim.hist).forEach(function (key) { var hs = sim.hist[key]; hs.forEach(function (h, i) { endOf.set(h, i + 1 < hs.length ? hs[i + 1].t : Infinity); }); });
    // GD14i: dòng expect khớp theo thứ tự thời gian không giảm (dòng sau ≥ dòng trước, mọi nút). Bảng chuẩn lặp lại dòng
    // không đổi → một giá trị phát từ trước vẫn khớp nếu còn hiệu lực tại thời điểm tG của dòng trước (thời điểm hiệu dụng = tG).
    var tG = -Infinity;
    (ex.expect || []).forEach(function (e) {
      var from = ptr[e.node] == null ? -Infinity : ptr[e.node], got = null, ok = false, why = '', eff = null;
      if (e.bytes && sc.aps) {
        var list = (perNode[e.node] || []).filter(function (h) {
          if (h.t < from || endOf.get(h) <= tG) return false;
          if (e.path && h.tx.path && h.tx.path !== e.path) return false;
          if (e.to != null && isRing(sc.kind)) { if (h.tx.dest !== e.to && sideOfTo(sim, e.node, e.to) !== h.side) return false; }
          return true;
        });
        for (var i = 0; i < list.length && !ok; i++) {
          var h = list[i], allEq = Object.keys(e.bytes).every(function (b) { return flat(e.bytes[b]) === (h.flat[b] || ''); });
          if (allEq && stateMatch(e.state, h.state)) { ok = true; got = h; eff = Math.max(h.t, tG); }
        }
        if (!ok) { got = list[list.length - 1] || null; why = got ? 'byte/trạng thái không khớp (tìm từ ' + (isFinite(tG) ? (tG / 1000).toFixed(3) + ' ms' : 'đầu') + ')' : 'nút không phát byte hướng này'; }
      } else if (e.bytes && !sc.aps) {
        why = 'scheme không có aps nhưng expect ghi bytes';
      } else {
        var shAll = sim.stHist[e.node] || [];
        var sh = shAll.filter(function (x, k) { return x.t >= from && (k + 1 < shAll.length ? shAll[k + 1].t : Infinity) > tG; });
        for (var j = 0; j < sh.length && !ok; j++) if (stateMatch(e.state, sh[j].state)) { ok = true; got = { t: sh[j].t, state: sh[j].state }; eff = Math.max(sh[j].t, tG); }
        if (!ok) { got = sh[sh.length - 1] || null; why = 'trạng thái không khớp'; }
      }
      if (ok) { ptr[e.node] = got.t; tG = eff; }
      checks.push({ e: e, ok: ok, got: got, why: why, at: ok ? eff : null });
    });
    mapSteps(sim, checks);
    var seqs = {};
    Object.keys(sim.hist).forEach(function (key) { seqs[key] = sim.hist[key].map(function (h) { return { t: h.t, bytes: h.bytes, state: h.state, dec: h.dec, path: h.tx.path, dest: h.tx.dest }; }); });
    return { sim: sim, checks: checks, pass: checks.every(function (c) { return c.ok; }), seqs: seqs, problems: sim.problems };
  }

  // ---------- bảng mã (GD14b): mọi giá trị của từng nhóm bit trong aps.bytes ----------
  /** "0001–1110" → [1, 14]; "1011" → [11, 11]. */
  function rangeOf(v) {
    var p = String(v).split(/\s*[–-]\s*/).map(flat).filter(Boolean);
    var lo = parseInt(p[0], 2), hi = p.length > 1 ? parseInt(p[1], 2) : lo;
    return [lo, hi];
  }
  /** Bảng mã của scheme: [{ byte, fi, key, name, plain, bits, from, to, rows: [{ lo, hi, bits, abbr, text, rank, note, rest }] }].
   *  request: đủ 2^bits mã, xếp theo ưu tiên (mã không có trong requests = "không dùng"); dest/src: ID nút từ topology;
   *  các field khác: values / status; channel/reqsig/bridged không có values thì sinh 0 / 1…n / extra. Luôn có dòng "giá trị khác". */
  function codeTable(sc, sim) {
    var bytes = (sc.aps && sc.aps.bytes) || [], out = [], reqs = sc.requests || [];
    var g0 = sim && sim.groups && sim.groups[0], nW = Math.max(1, num(sc.nMax, 0), g0 ? g0.n : 1), xCh = g0 && g0.extraCh;
    bytes.forEach(function (b) {
      var hasReq = (b.fields || []).some(function (f) { return f.field === 'request'; }), pos = 0;
      (b.fields || []).forEach(function (f, fi) {
        var n = f.bits | 0, key = f.field === 'channel' && !hasReq ? 'bridged' : (f.field || 'reserved'), rows = [], max = Math.pow(2, n) - 1;
        var row = function (lo, hi, abbr, text, extra) { var r = { lo: lo, hi: hi, bits: lo === hi ? bin(lo, n) : bin(lo, n) + '–' + bin(hi, n), abbr: abbr || '', text: text || '' }; for (var k in (extra || {})) r[k] = extra[k]; rows.push(r); };
        if (key === 'request') {
          var used = [], unused = [];
          for (var c = 0; c <= max; c++) {
            var code = bin(c, n), ents = reqs.filter(function (r) { return r && r.code && flat(r.code) === code; });
            if (!ents.length) { unused.push(c); continue; }
            ents.sort(function (a, b2) { return reqs.indexOf(a) - reqs.indexOf(b2); });
            used.push({ c: c, ents: ents, rank: reqs.indexOf(ents[0]) });
          }
          used.sort(function (a, b2) { return a.rank - b2.rank; });
          used.forEach(function (u) {
            row(u.c, u.c, u.ents.map(function (r) { return r.abbr; }).join(' / '), u.ents.map(function (r) { return r.plain || r.name || r.abbr; }).join(' · '),
              { rank: u.rank + 1, note: u.ents.length > 1 ? 'dùng chung mã: ' + u.ents.map(function (r) { return r.abbr + (r.codeShared ? ' (kênh 0 = đường bảo vệ)' : ''); }).join(', ') : '' });
          });
          unused.forEach(function (c2) { row(c2, c2, '', 'không dùng', { unused: true }); });
        } else if (key === 'dest' || key === 'src') {
          (sc.topology.nodes || []).map(function (nd, i) { return { id: nd.id, k: num(nd.nodeId, i) }; }).sort(function (a, b2) { return a.k - b2.k; })
            .forEach(function (x) { row(x.k, x.k, 'ID ' + x.k, (key === 'dest' ? 'đích: byte viết cho nút ' : 'nguồn: byte do nút ') + x.id + (key === 'dest' ? '' : ' viết')); });
        } else if ((f.values || []).length) {
          f.values.forEach(function (v) { var r2 = rangeOf(v.v); row(r2[0], r2[1], v.abbr || '', v.plain || v.m || ''); });
        } else if (key === 'status' && (sc.status || []).length) {
          sc.status.forEach(function (s) { var r3 = rangeOf(s.code); row(r3[0], r3[1], s.abbr, s.plain || s.name || s.abbr); });
        } else if (key === 'channel' || key === 'reqsig' || key === 'bridged') {
          var w = key === 'bridged' ? ['chưa bắc cầu kênh nào', 'kênh đó đã được bắc cầu lên P', 'P đang mang extra traffic'] : ['không xin cho kênh nào (null)', 'xin bảo vệ cho kênh số này', 'extra traffic'];
          row(0, 0, '0', w[0]);
          row(1, Math.min(nW, max), nW > 1 ? '1–' + nW : '1', w[1]);
          var xc = xCh || (max === 15 || max === 255 ? max : 0);
          if (xc && xc > nW && xc <= max) row(xc, xc, String(xc), w[2]);
        } else if (key === 'reserved') {
          row(0, max, '', 'dự phòng: phát toàn 0, bên nhận bỏ qua');
        } else if (key === 'type' && n === 1) {
          row(0, 0, '0', f.name + ' = 0'); row(1, 1, '1', f.name + ' = 1');
        }
        // phần còn lại của dải giá trị
        var gap = false;
        for (var v3 = 0; v3 <= Math.min(max, 1023) && !gap; v3++) if (!rows.some(function (r) { return v3 >= r.lo && v3 <= r.hi; })) gap = true;
        if (gap) row(0, max, '', 'giá trị khác: không dùng', { rest: true });
        out.push({ byte: b.abbr, fi: fi, key: key, name: f.name, plain: f.plain || f.name, abbr: f.abbr, bits: n, from: pos + 1, to: pos + n, rows: rows });
        pos += n;
      });
    });
    return out;
  }
  /** Chỉ số dòng của bảng mã ứng với dãy bit (dòng cụ thể trước, dòng "giá trị khác" sau cùng). */
  function codeRow(sec, bits) {
    var v = parseInt(flat(bits), 2); if (!isFinite(v)) return -1;
    for (var i = 0; i < sec.rows.length; i++) if (!sec.rows[i].rest && v >= sec.rows[i].lo && v <= sec.rows[i].hi) return i;
    for (i = 0; i < sec.rows.length; i++) if (sec.rows[i].rest) return i;
    return -1;
  }

  // ---------- GD14e: lưu đồ quyết định (thuần, kiểm được bằng Node) ----------
  // Ký hiệu: oval = sự kiện bắt đầu, io = gửi/nhận K1/K2 (hình bình hành), box = hành động, dec = câu hỏi Có/Không.
  // Quy tắc bố cục: nhánh Có đi XUỐNG, nhánh Không sang PHẢI; mọi cạnh ra từ hình thoi có nhãn.
  function apsAbbr(sc, keys) {
    var bs = (sc.aps && sc.aps.bytes) || [];
    for (var i = 0; i < bs.length; i++) {
      var hasReq = (bs[i].fields || []).some(function (f) { return f.field === 'request'; });
      if ((bs[i].fields || []).some(function (f) { var k = f.field === 'channel' && !hasReq ? 'bridged' : f.field; return keys.indexOf(k) >= 0; })) return bs[i].abbr;
    }
    return '';
  }
  function chart(sc, info) {
    var kind = sc.kind, aps = !!sc.aps, nodes = [], edges = [], ring = isRing(kind);
    var K1 = apsAbbr(sc, ['request']) || 'K1', K2 = apsAbbr(sc, ['bridged']) || 'K2', acc = num(aps && sc.aps.acceptFrames, 3);
    var N = function (id, c, r, k, t) { nodes.push({ id: id, c: c, r: r, k: k, t: t }); };
    var E = function (a, b, out) { edges.push({ a: a, b: b, out: out || null }); };
    var Y = function (a, b) { E(a, b, 'yes'); }, NO = function (a, b) { E(a, b, 'no'); };
    N('ev', 0, 0, 'oval', 'Bắt đầu: sự cố, lệnh ngoài hoặc hết WTR');
    N('det', 0, 1, 'box', 'Phát hiện lỗi / nhận lệnh (sau hold-off nếu có)');
    if (aps) N('rx', 1, 0, 'io', 'Nhận ' + (ring ? 'K1/K2' : K1 + (K2 !== K1 ? '/' + K2 : '')) + ' mới (giống nhau ' + acc + ' khung)');
    E('ev', 'det'); if (kind !== 'sncp') E('det', 'in'); if (aps) E('rx', 'in');
    if (kind === 'sncp' || !aps) {
      // GD14f: ô "có việc cần xử lý?" tách bước noop (nút đứng yên) khỏi bước tính lại
      N('dF', 0, 2, 'dec', 'Có lỗi, lệnh hay WTR cần xử lý ở đầu thu?');
      N('aKeep', 1, 2, 'box', 'Không làm gì: giữ nguyên bộ chọn');
      N('in', 0, 3, 'box', 'Đầu thu so W và P, giữ yêu cầu cao nhất');
      N('dS', 0, 4, 'dec', 'Yêu cầu thắng cần dùng P?');
      N('aP', 0, 5, 'box', 'Bộ chọn lấy P');
      N('aW', 1, 4, 'box', 'Bộ chọn lấy (giữ) W');
      E('det', 'dF'); Y('dF', 'in'); NO('dF', 'aKeep');
      E('in', 'dS'); Y('dS', 'aP'); NO('dS', 'aW');
    } else if (kind === 'linear') {
      var is11 = (sc.arch || '1+1') === '1+1', local = info && info.lin && info.lin.selMode === 'local';
      N('in', 0, 2, 'box', 'Tính lại, giữ yêu cầu của mình cao nhất');
      N('dR', 0, 3, 'dec', 'Hai chiều và đầu xa xin cao hơn?');
      N('aRR', 0, 4, 'io', 'Phát RR: làm theo đầu xa');
      N('aOwn', 1, 3, 'io', 'Phát yêu cầu của chính mình');
      N('dB', 0, 5, 'dec', K1 + ' nhận xin P cho một kênh?');
      N('aB', 0, 6, 'box', is11 ? 'Cầu cố định; ' + K2 + ' báo lại kênh đó' : 'Bắc cầu kênh đó lên P, báo ở ' + K2);
      N('aNB', 1, 5, 'box', 'Không bắc cầu: ' + K2 + ' = 0');
      N('dS', 0, 7, 'dec', local ? '1+1 một chiều: mình cần P?' : K2 + ' nhận: đầu xa đã bắc cầu đúng kênh?');
      N('aP', 0, 8, 'box', 'Bộ chọn lấy P');
      N('aW', 1, 7, 'box', 'Bộ chọn lấy (giữ) W');
      E('in', 'dR'); Y('dR', 'aRR'); NO('dR', 'aOwn'); E('aRR', 'dB'); E('aOwn', 'dB');
      Y('dB', 'aB'); NO('dB', 'aNB'); E('aB', 'dS'); E('aNB', 'dS'); Y('dS', 'aP'); NO('dS', 'aW');
    } else {
      var four = kind === 'ring4f', o = four ? 1 : 0;
      var ab = function (role, scope) { var r = findReq(sc, role, scope); return r ? r.abbr : ''; };
      var one = [ab('sf', 'ring'), ab('fs', 'ring')].filter(Boolean).join('/');
      var sig = [ab('lockout', four ? 'span' : 'ring') || ab('lockout'), ab('exer', 'ring')].filter(Boolean).join(', ');
      N('in', 0, 2, 'box', 'Tính lại: gom lỗi, lệnh, WTR, K1 tới; giữ cao nhất');
      N('dPass', 0, 3, 'dec', 'Yêu cầu của nút khác đi qua cao hơn?');
      N('aPass', 0, 4, 'io', 'Chuyển thẳng: chuyển tiếp nguyên K1/K2');
      N('dOwn', 1, 3, 'dec', 'Có yêu cầu của mình / gửi cho mình?');
      N('dRel', 3, 3, 'dec', 'Đang bắc cầu / chuyển mạch?');
      N('aRel', 3, 4, 'io', 'Gỡ: phát NR + Br, chờ đầu kia NR');
      N('aIdle', 4, 3, 'io', 'Rỗi: phát NR, Idle');
      N('dSrc', 1, 4, 'dec', 'Chính mình thấy lỗi / có lệnh?');
      N('aReq', 1, 5, 'io', 'Gửi yêu cầu: đường ngắn + đường dài');
      N('aRR', 2, 4, 'io', 'Trả RR đường ngắn, báo đường dài');
      if (four) N('dScope', 1, 6, 'dec', 'Chỉ sợi W hỏng (span)? Không = cả nhịp (ring)');
      N('dConf', 1, 6 + o, 'dec', four ? 'Đầu kia đã xác nhận (span: ngắn, ring: dài)?' : 'Đã nhận yêu cầu đường dài của đầu kia?');
      N('aWait', 2, 6 + o, 'box', 'Chờ đầu kia, chưa bắc cầu');
      N('dSig', 1, 7 + o, 'dec', 'Chỉ báo hiệu' + (sig ? ' (' + sig + ')' : '') + '?');
      N('aSig', 1, 8 + o, 'box', 'Chỉ báo, không bắc cầu');
      N('dOne', 2, 7 + o, 'dec', (one || 'Yêu cầu một bước') + ' hoặc đầu kia đã Br?');
      N('aBrSw', 2, 8 + o, 'box', 'Br&Sw: bắc cầu + chuyển mạch');
      N('aBr', 3, 7 + o, 'box', 'Br: bắc cầu, chờ đầu kia');
      E('in', 'dPass'); Y('dPass', 'aPass'); NO('dPass', 'dOwn');
      Y('dOwn', 'dSrc'); NO('dOwn', 'dRel'); Y('dRel', 'aRel'); NO('dRel', 'aIdle');
      Y('dSrc', 'aReq'); NO('dSrc', 'aRR');
      var nx = four ? 'dScope' : 'dConf';
      E('aReq', nx); E('aRR', nx);
      if (four) { E('dScope', 'dConf', 'yes'); E('dScope', 'dConf', 'no'); }
      Y('dConf', 'dSig'); NO('dConf', 'aWait'); Y('dSig', 'aSig'); NO('dSig', 'dOne'); Y('dOne', 'aBrSw'); NO('dOne', 'aBr');
    }
    // ODU/ring4f: outcome 'span'/'ring' của dScope ghi trong path → quy về yes/no
    return { nodes: nodes, edges: edges, outMap: { span: 'yes', ring: 'no' } };
  }

  // ---------- GD14e: tra viết tắt (TPROT.abbrev) ----------
  /** "FS-R" → { abbr, full: "Forced Switch – Ring", vi: "Ép chuyển … · Vòng: …" }; khớp nguyên cụm (others) trước rồi mới tách đầu + hậu tố. */
  function abbrevOf(T, abbr) {
    var A = (T && T.abbrev) || {}, a = String(abbr || '').trim();
    if (!a) return null;
    var find = function (list, x) { return (list || []).filter(function (e) { return e && e.abbr === x; })[0] || null; };
    var o = find(A.others, a) || find(A.heads, a);
    if (o) return { abbr: a, full: o.full, vi: o.vi, parts: [o] };
    // cụm "S / L", "W / P" trong others: khớp một vế
    var oc = (A.others || []).filter(function (e) { return e && / \/ /.test(e.abbr) && e.abbr.split(' / ').indexOf(a) >= 0; })[0];
    if (oc) { var i = oc.abbr.split(' / ').indexOf(a); return { abbr: a, full: oc.full.split(' / ')[i] || oc.full, vi: oc.vi, parts: [oc] }; }
    var m = a.match(/^(.+?)((?:-[A-Z])+)$/);
    if (!m) return null;
    var h = find(A.heads, m[1]) || find(A.others, m[1]); if (!h) return null;
    var sfx = m[2].match(/-[A-Z]/g).map(function (x) { return find(A.suffixes, x); });
    if (sfx.some(function (x) { return !x; })) return null;
    return { abbr: a, full: [h.full].concat(sfx.map(function (x) { return x.full; })).join(' – '), vi: [h.vi].concat(sfx.map(function (x) { return x.vi; })).join(' · '), parts: [h].concat(sfx) };
  }

  // ---------- GD14e: chuỗi đường đi A→Z của một luồng ----------
  /** segs [[from,to,lane]…] → { nodes, text } ; "↩" đánh dấu nút vòng lại (đổi làn W↔P hoặc quay đầu). */
  function pathChain(segs) {
    if (!segs || !segs.length) return { nodes: [], text: '', ok: false };
    var nodes = [segs[0][0]], text = segs[0][0], ok = true;
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i], p = segs[i - 1];
      if (p && p[1] !== s[0]) ok = false;
      var loop = p && (p[2] !== s[2] || p[0] === s[1]);
      text += (loop ? ' ↩' : '') + ' → ' + s[1];
      nodes.push(s[1]);
    }
    return { nodes: nodes, text: text, ok: ok };
  }

  /** Gắn mỗi dòng expect với bước trong nhật ký (c.step; -1 nếu là trạng thái đầu hoặc không khớp). */
  function mapSteps(sim, checks) {
    var tr = sim.trace || [];
    checks.forEach(function (c) {
      c.step = -1;
      if (!c.ok || !c.got) return;
      var g = c.got, i;
      for (i = 0; i < tr.length && c.step < 0; i++) {
        var s = tr[i];
        if (s.node === c.e.node && s.t === g.t && g.key && s.tx.some(function (x) { return x.key === g.key; })) c.step = i;
      }
      for (i = 0; i < tr.length && c.step < 0; i++) if (tr[i].node === c.e.node && tr[i].t === g.t) c.step = i;
    });
    // GD14f: dòng expect "đứng yên" (idle) gắn vào bước noop của nút đó (ưu tiên khớp svc), mỗi bước noop dùng một lần
    var used = {};
    checks.forEach(function (c) { if (c.step >= 0) used[c.step] = true; });
    checks.forEach(function (c) {
      if (!c.ok || c.step >= 0 || c.e.state !== 'idle') return;
      var pick = -1;
      for (var i = 0; i < tr.length && pick < 0; i++) {
        var s = tr[i];
        if (s.type !== 'noop' || used[i] || s.node !== c.e.node) continue;
        if (!c.e.svc || s.info.noop.items.some(function (x) { return x.svc === c.e.svc; })) pick = i;
      }
      if (pick >= 0) { c.step = pick; used[pick] = true; }
    });
  }

  // =====================================================================
  // GD14g: hình học thuần của sơ đồ (kiểm bằng Node) — mỗi nhịp một dải, mỗi sợi một dải con,
  // trong sợi mỗi đoạn luồng×chiều một làn; mỗi chiều của mỗi luồng là MỘT đường liền.
  // =====================================================================
  /** Số làn tối đa mỗi sợi phải chứa: chạy trạng thái đầu, cắt từng nhịp, cắt từng sợi, hỏng từng nút (vòng) và mọi ví dụ,
   *  qua từng mốc sự kiện; đếm số đoạn luồng trên mỗi sợi. Trả { fiberId: n }. */
  function laneLoad(sc, opts) {
    var cap = {}, o = {}, k;
    for (k in (opts || {})) o[k] = opts[k];
    function rec(sim) {
      var c = {};
      services(sim).forEach(function (x) { svcDirs(x).forEach(function (d) { d.segs.forEach(function (s) { if (s[3]) c[s[3]] = (c[s[3]] || 0) + 1; }); }); });
      for (var f in c) if (!(cap[f] >= c[f])) cap[f] = c[f];
    }
    function run(evs, setup) {
      var oo = {}, j; for (j in o) oo[j] = o[j]; for (j in (setup || {})) oo[j] = setup[j];
      var sim; try { sim = create(sc, oo); } catch (e) { return; }
      rec(sim);
      evs.forEach(function (ev) { push(sim, num(ev.atMs, 0) * 1000, { type: 'user', ev: copy(ev) }); });
      var g = 0; while (sim.q.length && g++ < 600) { step(sim); rec(sim); }
    }
    var topo = sc.topology || { links: [], nodes: [] };
    run([]);
    topo.links.forEach(function (l) {
      run([{ type: 'cut', link: l.id }]);
      (l.fibers || []).forEach(function (f) { run([{ type: 'cut', link: l.id, fiber: f.id }]); });
    });
    if (isRing(sc.kind)) topo.nodes.forEach(function (n) { run([{ type: 'node-fail', node: n.id }]); });
    (sc.examples || []).forEach(function (ex) { run(ex.events || [], ex.setup); });
    return cap;
  }
  /** Bố cục: vị trí nút + dải từng nhịp. o = { W, maxH, r, sp (khoảng làn), fgap (khe giữa hai sợi), pgap (khe hai nhịp song song),
   *  pad, padX, trim (khoảng từ mép nút tới đầu sợi), lab (khoảng nhãn km ngoài dải), selRows, selH, minH }.
   *  Mỗi sợi: { x1,y1 (đầu phía link.a), x2,y2, off (tâm dải con, theo pháp tuyến n của a→b), w (bề rộng), cap, base (tâm dải nhịp), ux,uy,nx,ny, t0 }. */
  function netLayout(sc, o, cap) {
    cap = cap || {};
    var nodes = sc.topology.nodes, links = sc.topology.links, ring = isRing(sc.kind), linear = nodes.length === 2;
    var W = o.W, r = o.r, sp = o.sp, fg = num(o.fgap, sp * 0.6), pg = num(o.pgap, 30), fpad = sp * num(o.fpadK, 0.7), K = num(o.selRows, 0), sh = num(o.selH, 23);
    var band = {}, pairs = {}, pairTot = {}, maxHalf = 0;
    links.forEach(function (l) { var key = [l.a, l.b].sort().join('|'); (pairs[key] = pairs[key] || []).push(l.id); });
    links.forEach(function (l) {
      var ws = (l.fibers || []).map(function (f) { return Math.max(1, cap[f.id] || 1) * sp + fpad; });
      band[l.id] = { ws: ws, tot: ws.reduce(function (a, b) { return a + b; }, 0) + fg * Math.max(0, ws.length - 1) };
    });
    Object.keys(pairs).forEach(function (key) {
      var t = 0; pairs[key].forEach(function (id, i) { t += band[id].tot + (i ? pg : 0); });
      pairTot[key] = t; maxHalf = Math.max(maxHalf, t / 2);
    });
    // nút đủ to để mọi làn đi vào được vòng nút (chỗ rẽ nằm khuất dưới nút); tuyến 2 nút không có chỗ rẽ
    if (!linear && o.fitR !== false) r = Math.max(r, Math.ceil((maxHalf - fpad * 0.5) / 0.88));
    var xs = nodes.map(function (n) { return num(n.x, 0); }), ys = nodes.map(function (n) { return num(n.y, 0); });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs), minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    var dx = Math.max(1, maxX - minX), dy = maxY - minY;
    var pad = num(o.pad, 70) + sh * K + maxHalf * 0.5, padX = (ring || nodes.length > 2 ? num(o.padX, 135) : pad) + maxHalf * 0.5;
    var s = Math.min((W - 2 * padX) / dx, dy > 0 ? (o.maxH - 2 * pad) / dy : Infinity);
    var H = linear ? Math.max(num(o.minH, 150), maxHalf * 2 + 2 * (num(o.lab, 14) + 34 + sh * K)) : Math.max(dy * s + 2 * pad, num(o.minH, 260));
    var offX = (W - dx * s) / 2, offY = (H - dy * s) / 2, pos = {};
    nodes.forEach(function (n) { pos[n.id] = { x: offX + (num(n.x, 0) - minX) * s, y: offY + (num(n.y, 0) - minY) * s }; });
    var cx = 0, cy = 0; nodes.forEach(function (n) { cx += pos[n.id].x; cy += pos[n.id].y; }); cx /= nodes.length || 1; cy /= nodes.length || 1;
    var fib = {}, lk = {};
    links.forEach(function (l) {
      var A = pos[l.a], B = pos[l.b]; if (!A || !B) return;
      var ux = B.x - A.x, uy = B.y - A.y, len = Math.sqrt(ux * ux + uy * uy) || 1; ux /= len; uy /= len;
      var nx = -uy, ny = ux, key = [l.a, l.b].sort().join('|'), pk = pairs[key], pi = pk.indexOf(l.id), bd = band[l.id];
      var st = -pairTot[key] / 2; for (var i = 0; i < pi; i++) st += band[pk[i]].tot + pg;
      var base = st + bd.tot / 2;
      if ([l.a, l.b].sort()[0] !== l.a) base = -base;   // pháp tuyến đảo khi a/b ngược thứ tự → giữ đúng phía thật
      var t0 = r + num(o.trim, 10) + Math.max(0, bd.tot / 2 - r) * 0.5, cur = base - bd.tot / 2;
      (l.fibers || []).forEach(function (f, j) {
        var w = bd.ws[j], off = cur + w / 2; cur += w + fg;
        fib[f.id] = { x1: A.x + ux * t0 + nx * off, y1: A.y + uy * t0 + ny * off, x2: B.x - ux * t0 + nx * off, y2: B.y - uy * t0 + ny * off,
          link: l, f: f, off: off, w: w, cap: Math.max(1, cap[f.id] || 1), base: base, ux: ux, uy: uy, nx: nx, ny: ny, t0: t0 };
      });
      // nhãn nhịp phía ngoài dải (xa tâm sơ đồ)
      var mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2, sgn = ((mx - cx) * nx + (my - cy) * ny) >= 0 ? 1 : -1;
      if (linear) sgn = -1;
      if (pk.length > 1) sgn = base >= 0 ? 1 : -1;
      var lo = Math.abs(base) + bd.tot / 2 + num(o.lab, 14);
      var anc = Math.abs(nx) > 0.6 ? (nx * sgn > 0 ? 'start' : 'end') : 'middle';
      lk[l.id] = { mx: mx, my: my, lx: mx + nx * lo * sgn, ly: my + ny * lo * sgn + 4, ux: ux, uy: uy, nx: nx, ny: ny, anc: anc, base: base, tot: bd.tot, sgn: sgn };
    });
    return { W: W, H: Math.round(H), pos: pos, r: r, sp: sp, fib: fib, links: lk, cx: cx, cy: cy, linear: linear, ring: ring, maxHalf: maxHalf };
  }
  /** Gán làn cho mọi đoạn: list = [{ id, ord, dirs: [{ segs: [[from,to,lane,fiber]…] }] }] → { 'id|di|i': độ lệch }.
   *  Trong một sợi các làn xếp theo thứ tự luồng×chiều; làn 0 gần tâm dải nhịp nhất → hai sợi ngược chiều đối xứng,
   *  chữ U của nhiều luồng quay đầu cùng một nút lồng vào nhau, không cắt nhau. */
  function laneAssign(geo, list) {
    var by = {}, out = {};
    list.forEach(function (x, xi) {
      (x.dirs || []).forEach(function (d, di) {
        (d.segs || []).forEach(function (s, i) { var f = s[3]; if (!f || !geo.fib[f]) return; (by[f] = by[f] || []).push({ k: x.id + '|' + di + '|' + i, ord: (x.ord != null ? x.ord : xi) * 2 + di + i / 1000 }); });
      });
    });
    Object.keys(by).forEach(function (f) {
      var F = geo.fib[f], arr = by[f].sort(function (a, b) { return a.ord - b.ord; }), m = arr.length;
      var stp = m > 1 ? Math.min(geo.sp, Math.max(1, F.w - geo.sp * 0.4) / (m - 1)) : 0, sg = F.off >= F.base ? 1 : -1;
      arr.forEach(function (e, j) { out[e.k] = F.off + sg * (j - (m - 1) / 2) * stp; });
    });
    return out;
  }
  function gAdd(p, v, k) { return { x: p.x + v.x * k, y: p.y + v.y * k }; }
  function gDist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function bez(a, b, c, d, t) { var u = 1 - t; return { x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y }; }
  function fx(v) { return Math.round(v * 10) / 10; }
  function pt(p) { return fx(p.x) + ' ' + fx(p.y); }
  /** Một chiều của một luồng → hình học đường liền.
   *  Đoạn thẳng theo làn trên từng nhịp; qua nút: cung nhỏ nằm khuất dưới vòng nút, không bao giờ qua tâm (≥ 0,5 r);
   *  quay đầu (đoạn sau đi ngược lại nhịp vừa tới = vòng lại / bridge & switch ở vòng): chữ U đặt ngoài vòng nút.
   *  Trả { d, dP (phần đi trên P), segs: [{ a, b, u, lane, from, to, L }], hp: [nút quay đầu], len, samples? }. */
  function flowGeom(geo, d, lanes, key, wantSamples, endTrim) {
    var r = geo.r, segs = [];
    (d.segs || []).forEach(function (s, i) {
      var F = geo.fib[s[3]]; if (!F) return;
      var o = lanes && lanes[key + '|' + i]; if (o == null) o = F.off;
      var dd = o - F.off, p1 = { x: F.x1 + F.nx * dd, y: F.y1 + F.ny * dd }, p2 = { x: F.x2 + F.nx * dd, y: F.y2 + F.ny * dd };
      var fw = s[0] === F.link.a, a = fw ? p1 : p2, b = fw ? p2 : p1, L = gDist(a, b) || 1;
      segs.push({ a: a, b: b, u: { x: (b.x - a.x) / L, y: (b.y - a.y) / L }, lane: s[2], from: s[0], to: s[1], link: F.link.id, t0: F.t0, i: i });
    });
    var joins = [], hp = [];
    // chữ U: lùi hai đầu làn ra khỏi nút đủ để đỉnh U nằm ngoài vòng nút
    for (var j = 0; j < segs.length - 1; j++) {
      var A = segs[j], B = segs[j + 1];
      if (A.to === B.from && B.to === A.from && A.link === B.link) {
        var w = gDist(A.b, B.a), h = Math.max(5, Math.min(16, w * 0.55)), ret = Math.max(0, h - (A.t0 - r - 4));
        A.b = gAdd(A.b, A.u, -ret); B.a = gAdd(B.a, B.u, ret);
        joins[j] = { hp: true, h: h, node: A.to };
        hp.push(A.to);
      }
    }
    // qua nút (đi tiếp sang nhịp khác): làn chạy thẳng vào tới mép trong vòng nút (0,9 r), nối hai điểm đó bằng một cung
    // bậc hai khuất dưới nút; cung bị đẩy ra xa tâm để điểm giữa cách tâm ≥ 0,6 r (không bao giờ qua tâm)
    function enter(P, u, N, rho, back) {
      var dx = P.x - N.x, dy = P.y - N.y, bq = dx * u.x + dy * u.y, c = dx * dx + dy * dy - rho * rho, disc = bq * bq - c;
      var t = disc >= 0 ? (back ? bq - Math.sqrt(disc) : -bq - Math.sqrt(disc)) : (back ? bq : -bq);
      // back: đi ngược từ P (đầu làn ra) vào nút; P - u·t
      return back ? gAdd(P, u, -Math.max(0, t)) : gAdd(P, u, Math.max(0, t));
    }
    for (j = 0; j < segs.length - 1; j++) {
      if (joins[j]) continue;
      var N = geo.pos[segs[j].to] || { x: (segs[j].b.x + segs[j + 1].a.x) / 2, y: (segs[j].b.y + segs[j + 1].a.y) / 2 }, rho = r * 0.9;
      var E1 = enter(segs[j].b, segs[j].u, N, rho, false), S1 = enter(segs[j + 1].a, segs[j + 1].u, N, rho, true);
      var M = { x: (E1.x + S1.x) / 2, y: (E1.y + S1.y) / 2 }, dM = gDist(M, N), Q = null;
      if (dM < r * 0.6) {
        var ch = gDist(E1, S1) || 1, v = dM > 0.5 ? { x: (M.x - N.x) / dM, y: (M.y - N.y) / dM } : { x: -(S1.y - E1.y) / ch, y: (S1.x - E1.x) / ch };
        Q = gAdd(N, v, 1.2 * r - dM);
      }
      joins[j] = { E1: E1, S1: S1, Q: Q };
    }
    // đầu mũi tên lớn ở đích: nét dừng sớm một chút để không lòi ra hai bên mũi
    var tip = segs.length ? segs[segs.length - 1].b : null;
    if (tip && endTrim > 0) { var ls = segs[segs.length - 1]; ls.b = gAdd(ls.b, ls.u, -Math.min(endTrim, gDist(ls.a, ls.b) * 0.4)); }
    var dStr = '', dP = '', len = 0, samples = [];
    function lineS(a, b) { if (wantSamples) for (var q = 0; q <= 10; q++) samples.push({ x: a.x + (b.x - a.x) * q / 10, y: a.y + (b.y - a.y) * q / 10 }); }
    segs.forEach(function (sg, i) {
      var isP = sg.lane === 'p' || sg.lane === 'x', prevP = i > 0 && (segs[i - 1].lane === 'p' || segs[i - 1].lane === 'x');
      if (i === 0) dStr = 'M' + pt(sg.a);
      dStr += ' L' + pt(sg.b);
      if (isP) { dP += (prevP ? '' : (dP ? ' ' : '') + 'M' + pt(sg.a)) + ' L' + pt(sg.b); }
      sg.L = gDist(sg.a, sg.b); len += sg.L; lineS(sg.a, sg.b);
      var jn = joins[i]; if (!jn) return;
      var nx = segs[i + 1], nP = nx.lane === 'p' || nx.lane === 'x', cs;
      if (jn.hp) {
        var c1 = gAdd(sg.b, sg.u, jn.h * 4 / 3), c2 = gAdd(nx.a, sg.u, jn.h * 4 / 3);
        cs = ' C' + pt(c1) + ' ' + pt(c2) + ' ' + pt(nx.a);
        len += gDist(sg.b, nx.a) * 1.6;
        if (wantSamples) for (var q = 1; q < 12; q++) samples.push(bez(sg.b, c1, c2, nx.a, q / 12));
      } else {
        cs = ' L' + pt(jn.E1) + (jn.Q ? ' Q' + pt(jn.Q) + ' ' + pt(jn.S1) : ' L' + pt(jn.S1)) + ' L' + pt(nx.a);
        len += gDist(sg.b, jn.E1) + gDist(jn.E1, jn.S1) * (jn.Q ? 1.3 : 1) + gDist(jn.S1, nx.a);
        lineS(sg.b, jn.E1); lineS(jn.S1, nx.a);
        if (wantSamples) {
          if (jn.Q) for (q = 1; q < 12; q++) { var t = q / 12, u = 1 - t; samples.push({ x: u * u * jn.E1.x + 2 * u * t * jn.Q.x + t * t * jn.S1.x, y: u * u * jn.E1.y + 2 * u * t * jn.Q.y + t * t * jn.S1.y }); }
          else lineS(jn.E1, jn.S1);
        }
      }
      dStr += cs;
      if (isP && nP) dP += cs;
    });
    return { d: dStr, dP: dP, segs: segs, joins: joins, hp: hp, len: len, tip: tip, samples: wantSamples ? samples : null };
  }

  var ProtModel = {
    KINDS: KINDS, create: create, apply: apply, advance: advance, step: step, nextAt: nextAt, runAll: runAll, settle: settle, runExample: runExample,
    services: services, defaults: defaults, findReq: findReq, reqEntry: reqEntry, rankOf: rankOf, statusEntry: statusEntry,
    encodeRing: encodeRing, encodeLinear: encodeLinear, decodeRing: decodeRing, decodeLinear: decodeLinear,
    ringState: ringState, linState: linState, nodeNum: nodeNum, nodeByNum: nodeByNum, chanHops: chanHops, rside: rside, ringFiber: ringFiber,
    selectors: selectors, svcDirs: svcDirs, flat: flat, fmtMs: fmtMs, isRing: isRing, stateOf: stateOf, snapshot: snapshot, codeTable: codeTable, codeRow: codeRow, probes: probes, trigById: trigById, chart: chart, abbrevOf: abbrevOf, pathChain: pathChain,
    laneLoad: laneLoad, netLayout: netLayout, laneAssign: laneAssign, flowGeom: flowGeom, stateMatch: stateMatch, preemptText: preemptText
  };
  root.ProtModel = ProtModel;
  if (typeof module !== 'undefined' && module.exports) module.exports = ProtModel;
  if (typeof document === 'undefined') return;

  // =====================================================================
  // Giao diện ProtView
  // =====================================================================
  var STORE = 'fs.prot.v1';
  var SPEEDS = [1, 10, 100, 1000, 10000];
  var W = 760;
  var pv = { active: false, id: null, sc: null, sim: null, playing: false, speed: 1000, raf: 0, last: 0, ver: -1, opts: {}, st: { speed: 1000, opts: {} },
    geo: null, menu: null, ff: '', exRes: {}, levers: {}, pendingFresh: false, lastRefresh: 0, mode: 'step', userLog: [], sm: null, smTimer: 0, beat: null, vt: null, routeSel: null, miniSel: null, help: false };

  function $(s, el) { return (el || document).querySelector(s); }
  function $$(s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); }
  /** Icon Lucide (js/icons.js); không có FSIcon → chuỗi rỗng (chữ của nút vẫn đủ nghĩa). */
  function ic(name, size, label) { return root.FSIcon ? root.FSIcon(name, { size: size || 16, label: label }) : ''; }
  /** Nhãn nút có icon: icon + <span> chữ (đổi chữ bằng .pv-bl, giữ icon). */
  function icl(name, text, size) { return ic(name, size) + '<span class="pv-bl">' + text + '</span>'; }
  var OK_IC = function () { return ic('check', 12); }, BAD_IC = function () { return ic('x', 12); };
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  /** Số kiểu Việt: dấu cách nhóm nghìn, dấu phẩy thập phân. */
  function fnum(x, d) {
    if (!isFinite(x)) return '—';
    var s = (+x).toFixed(d == null ? 0 : d);
    if (d) s = s.replace(/\.?0+$/, '');
    var p = s.split('.');
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return p.join(',');
  }
  function ms(us, d) { return fnum(us / 1000, d == null ? 3 : d); }
  function msAuto(us) { var v = Math.abs(us) / 1000; return v >= 10000 ? fnum(us / 1e6, 1) + ' s' : fnum(us / 1000, v >= 100 ? 0 : v >= 10 ? 1 : 3) + ' ms'; }
  function load() {
    try { var s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && typeof s === 'object') { if (SPEEDS.indexOf(s.speed) >= 0) pv.st.speed = s.speed; if (s.opts && typeof s.opts === 'object') pv.st.opts = s.opts; if (s.mode === 'free' || s.mode === 'step') pv.st.mode = s.mode; if (s.smSrc && typeof s.smSrc === 'object') pv.st.smSrc = s.smSrc; if (s.vz && typeof s.vz === 'object') pv.st.vz = s.vz; pv.st.smAll = !!s.smAll; pv.st.full = !!s.full; pv.st.pace = s.pace === 'real' ? 'real' : 'event'; pv.st.paceF = [0.5, 1, 2, 3].indexOf(s.paceF) >= 0 ? s.paceF : 1; } } catch (e) { /* bỏ qua */ }
    pv.speed = pv.st.speed; pv.mode = pv.st.mode || 'step';
  }
  function save() { pv.st.speed = pv.speed; pv.st.mode = pv.mode; try { localStorage.setItem(STORE, JSON.stringify(pv.st)); } catch (e) { /* bỏ qua */ } }
  function TP() { return root.TPROT || null; }
  function schemes() {
    var T = TP(); if (!T || !Array.isArray(T.schemes)) return [];
    return T.schemes.filter(function (s) { return s && s.id; }).slice().sort(function (a, b) { return num(a.order, 99) - num(b.order, 99); });
  }
  function schemeById(id) { return schemes().filter(function (s) { return s.id === id; })[0] || null; }
  function glossMap() { var m = {}; ((TP() || {}).glossary || []).forEach(function (g) { if (g && g.abbr) m[g.abbr.toLowerCase()] = g; }); return m; }
  /** Thuật ngữ có tooltip theo glossary (nếu có). */
  function term(abbr, text) {
    var g = glossMap()[String(abbr).toLowerCase()];
    var t = esc(text || abbr);
    return g ? '<abbr class="pv-term" title="' + esc((g.name ? g.name + ': ' : '') + (g.desc || '')) + '">' + t + '</abbr>' : t;
  }
  function nodeLabel(id) { var b = pv.sim && pv.sim.topo.byId[id]; return b ? (b.n.label || id) : id; }
  var STATE_VI = { idle: 'Rỗi', request: 'Đang gửi yêu cầu', switched: 'Đã chuyển', bridged: 'Đã bắc cầu', passthrough: 'Chuyển thẳng', wtr: 'WTR', down: 'Hỏng' };
  var ORIGIN_VI = { external: 'lệnh ngoài', auto: 'tự động (lỗi)', state: 'trạng thái', remote: 'từ đầu xa', local: 'cục bộ' };

  // ---------- vào/ra ----------
  function items() {
    var list = schemes().map(function (s) { return { id: s.id, name: s.name || s.id, short: s.short || '', hint: s.summary || '', search: [s.id, s.name, s.short, s.layer, s.kind, s.arch, s.standard, s.summary, s.family].join(' ') }; });
    var T = TP();
    if (list.length && T && T.compare && T.compare.cols) list.push({ id: 'compare', name: 'So sánh các cơ chế', short: '', hint: 'Bảng so sánh SNCP, MSP, MS-SPRing, ODUk SNC', search: 'so sánh compare bảng' });
    return list;
  }
  function init() {
    var v = document.getElementById('view-prot');
    if (!v) throw new Error('Thiếu #view-prot trong index.html');
    load();
    v.addEventListener('click', onClick);
    v.addEventListener('change', onChange);
    v.addEventListener('input', onInput);
    v.addEventListener('keydown', onKey);
    document.addEventListener('click', function (e) {
      if (!pv.active || !pv.menu) return;
      if (e.target.closest && (e.target.closest('.pv-menu') || e.target.closest('[data-pfib],[data-pnode],[data-plink]'))) return;
      closeMenu();
    });
    document.addEventListener('visibilitychange', function () { if (document.hidden && pv.playing) setPlaying(false); });
    vzInit();
    // GD14g: đổi cỡ cửa sổ → khớp lại khoảng làn (sơ đồ tự do, mạng ở bước này) và bố cục màn phóng to
    var rsz = 0;
    window.addEventListener('resize', function () {
      clearTimeout(rsz);
      rsz = setTimeout(function () {
        if (!pv.active || !pv.sc) return;
        if (pv.z) { zoomGeo(); zoomRefresh(true); }
        if (pv.mode === 'free') fitFree(); else if (pv.sm) smRender();
      }, 180);
    });
    // phím ← → chuyển bước khi đang ở chế độ Từng bước (trừ khi đang gõ/chọn trong ô nhập)
    // Mở rộng/thu lại toàn cục (nav.js) đổi bề rộng vùng chính → khớp lại sơ đồ tự do
    document.addEventListener('fs-full', function () { if (pv.active && pv.sc && pv.mode === 'free') setTimeout(fitFree, 120); });
    document.addEventListener('keydown', function (e) {
      if (!pv.active || e.altKey || e.ctrlKey || e.metaKey) return;
      var tg = e.target, tn = tg && tg.tagName;
      if (tn === 'INPUT' || tn === 'SELECT' || tn === 'TEXTAREA' || (tg && tg.isContentEditable)) return;
      if (pv.z) {
        if (e.key === 'Escape') { e.preventDefault(); zoomClose(); return; }
        if (e.key === ' ' && !(tg && tg.closest && tg.closest('button'))) { e.preventDefault(); zoomPlay(!pv.z.playing); return; }
        return;
      }
      if (e.key === 'Escape') { var dl = $('#pv-abdlg'); if (dl && !dl.hidden) { dl.hidden = true; return; } if (pv.help) { pv.help = false; applyWide(); return; } }
      // Shift+F (Mở rộng) do js/nav.js xử lý chung cho mọi trang
      if (pv.mode !== 'step' || !pv.sm) return;
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); smSetAuto(false); smGo(e.key === 'ArrowRight' ? 1 : -1); }
    });
  }
  function show(id, sub) {
    pv.active = true;
    if (pv.z) zoomClose(true);
    if (!sub && /\/zoom$/.test(String(id || ''))) { sub = 'zoom'; id = String(id).replace(/\/zoom$/, ''); }
    var v = document.getElementById('view-prot');
    document.getElementById('alerts').innerHTML = root.AppNav ? root.AppNav.loadAlertsHtml() : '';
    if (!schemes().length) {
      v.innerHTML = '<div class="empty"><h1>Chưa có dữ liệu chuyển mạch bảo vệ</h1><p class="muted">Cần <code>data/transport-protect.js</code> (window.TPROT).</p></div>';
      document.getElementById('detail').innerHTML = '';
      return;
    }
    stopLoop();
    if (id === 'compare') { pv.id = 'compare'; pv.sc = null; renderCompare(); applyWide(); return; }
    var sc = schemeById(id) || schemes()[0];
    pv.id = sc.id; pv.sc = sc;
    pv.cmpOpen = false; pv.cmp = null; pv.routeSel = null; pv.miniSel = null; pv.beat = null;
    pv.opts = optsFor(sc);
    newSim();
    // GD14g: số làn tối đa mỗi sợi (bề rộng dải) – chạy các trạng thái tiêu biểu một lần cho cơ chế này
    try { pv.cap = ProtModel.laneLoad(sc, pv.opts); } catch (e) { pv.cap = {}; }
    pv.exRes = {};
    (sc.examples || []).forEach(function (ex) { try { pv.exRes[ex.id] = ProtModel.runExample(sc, ex); } catch (e) { pv.exRes[ex.id] = { error: e.message, checks: [] }; } });
    render();
    if (sub === 'zoom') setTimeout(function () { if (pv.active && pv.sc === sc) zoomOpen(pv.mode); }, 0);
  }
  function hide() { if (pv.z) zoomClose(true); pv.active = false; stopLoop(); closeMenu(); smSetAuto(false); var app = document.getElementById('app'); if (app) { app.classList.remove('pv-wide'); app.classList.remove('pv-help'); } }

  function optsFor(sc) {
    var d = ProtModel.defaults(sc), s = pv.st.opts[sc.id] || {};
    var o = {};
    for (var k in d) o[k] = has(s, k) ? s[k] : d[k];
    if ((sc.direction || []).indexOf(o.direction) < 0) o.direction = d.direction;
    var ra = (sc.revertive && sc.revertive.allowed) || [];
    if (ra.length && ra.indexOf(o.revertive) < 0) o.revertive = d.revertive;
    return o;
  }
  function newSim(extra) {
    var o = {}; for (var k in pv.opts) o[k] = pv.opts[k];
    for (k in (extra || {})) o[k] = extra[k];
    pv.sim = ProtModel.create(pv.sc, o);
    pv.ver = -1; pv.ff = ''; pv.levers = {}; pv.exRunning = null; pv.done = false; pv.userLog = []; pv.mineOpts = null;
  }

  // =====================================================================
  // Vẽ trang
  // =====================================================================
  function render() {
    var sc = pv.sc, v = document.getElementById('view-prot'), sim = pv.sim;
    var warn = sim.problems.length ? '<div class="alert alert--warn"><strong>Dữ liệu chưa đủ cho bộ máy:</strong> ' + esc(sim.problems.join('; ')) + '</div>' : '';
    pv.geo = layout(sc);
    v.innerHTML =
      headHtml(sc) + warn + '<div id="pv-modes-anchor"></div>' + modeRowHtml() +
      '<div id="pv-stepw"' + (pv.mode === 'step' ? '' : ' hidden') + '>' + smShellHtml() + '</div>' +
      '<div id="pv-free" class="pv-free"' + (pv.mode === 'free' ? '' : ' hidden') + '>' +
      '<section class="card pv-dia pv-s-dia" id="pv-sec-dia" aria-labelledby="pv-dia-t">' +
        '<div class="section-title"><h2 id="pv-dia-t">Sơ đồ mạng</h2><span class="muted">bấm vào một sợi để cắt / gây ' + term('SD') + ' / sửa' + (ProtModel.isRing(sc.kind) ? '; bấm nút để làm hỏng nút' : '') + '; bấm một luồng ở dưới để làm nổi đường đi</span></div>' +
        toolbarHtml() +
        monChipHtml(sc) + '<div class="pv-diag2"><div class="pv-diagl"><div class="pv-stage" id="pv-stage">' + svgHtml(sc) + '<div class="pv-menu" id="pv-menu" role="menu" hidden></div></div></div>' +
        '<aside class="pv-seqbox" aria-label="Nhật ký tuần tự"><div class="pv-seqh"><b>Nhật ký tuần tự</b> <span class="muted pv-small">bản tin X → Y · bấm để xem từng bước</span></div><ol class="pv-seq" id="pv-seq"></ol></aside></div>' +
        '<div class="pv-probes" id="pv-probes" aria-live="polite"></div>' + '<div id="pv-cmpmon"></div>' +
        legendHtml(sc) + (sc.topology.note ? '<p class="pv-note pv-small">' + esc(sc.topology.note) + '</p>' : '') + quickHtml(sc) +
        slotNoteHtml(sc) +         '<div class="pv-svcs" id="pv-svcs" aria-live="polite"></div>' +
      '</section>' +
      '<section class="card pv-s-steps" id="pv-sec-steps" aria-labelledby="pv-steps-t"><div class="section-title"><h2 id="pv-steps-t">Diễn biến từng bước</h2><span class="muted">bước đang diễn ra được tô</span></div><ol class="pv-steps" id="pv-steps">' +
        (sc.steps || []).map(function (s, i) { return '<li data-pstep="' + i + '">' + esc(s) + '</li>'; }).join('') + '</ol></section>' +
      '<section class="card pv-s-aps" id="pv-sec-aps" aria-labelledby="pv-aps-t"><div class="section-title"><h2 id="pv-aps-t">' + (sc.aps ? 'Byte ' + term('APS') + ' từng nút phát' : 'Không có byte APS') + '</h2><span class="muted">' + esc(sc.aps ? (sc.aps.channel || '') + (sc.aps.where ? ' · ' + sc.aps.where : '') : '') + '</span></div>' +
        (sc.aps ? apsNoteHtml(sc) : '') + '<div class="pv-apsw"><div class="pv-aps" id="pv-aps"></div>' + (sc.aps ? '<div class="pv-codes pv-codes--free" id="pv-ctfree"><p class="muted pv-small">Bấm một nhóm bit ở thẻ byte để mở bảng mã: mọi giá trị của nhóm đó và nghĩa của chúng.</p></div>' : '') + '</div></section>' +
      '<section class="card" id="pv-sec-tl" aria-labelledby="pv-tl-t"><div class="section-title"><h2 id="pv-tl-t">Dòng thời gian</h2><span class="muted">mốc ms kể từ lỗi gần nhất · vạch đỏ = ' + (noCommit() ? esc(fnum(num((sc.timers || {}).switchMs, 50))) + ' ms chỉ để tham khảo (có extra traffic, không cam kết)' : 'giới hạn ' + esc(fnum(num((sc.timers || {}).switchMs, 50))) + ' ms sau phát hiện') + '</span></div>' +
        '<div class="pv-tl" id="pv-tl"></div><details class="pv-logbox" open><summary>Nhật ký sự kiện</summary><ol class="pv-log" id="pv-log"></ol></details></section>' +
      ctlHtml(sc) + examplesHtml(sc) + reqTableHtml(sc) + introHtml(sc) +
      ((sc.pitfalls || []).length ? '<section class="card" id="pv-sec-pit" aria-labelledby="pv-pit-t"><div class="section-title"><h2 id="pv-pit-t">Hiểu lầm hay gặp</h2></div><ul class="pv-pit">' +
        sc.pitfalls.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>' : '') + '</div>';
    renderDetail(sc);
    pv.svg = $('#pv-svg');
    refresh(true);
    startLoop();
    setMode(pv.mode);
  }

  /** Đầu trang: H1 + tóm tắt (tối đa 2 dòng, đủ chữ ở title và ở "Giới thiệu") + dải Lớp / Kiến trúc / Chuẩn. Chọn cơ chế nằm ở thanh trái. */
  function headHtml(sc) {
    var stat = function (l, v) { return v ? '<div class="stat"><div class="stat-label">' + esc(l) + '</div><div class="stat-value pv-statv" title="' + esc(v) + '">' + esc(v) + '</div></div>' : ''; };
    return '<section class="stack-head pv-head" id="pv-sec-head"><div><span class="eyebrow">Thực hành · Chuyển mạch bảo vệ · ' + esc(sc.family || '') + '</span>' +
      '<h1 class="stack-title">' + esc(sc.name || sc.id) + '</h1>' +
      (sc.summary ? '<p class="stack-summary pv-sum" title="' + esc(sc.summary) + '">' + esc(sc.summary) + '</p>' : '') + '</div>' +
      '<div class="stats pv-stats">' + stat('Lớp', sc.layer) + stat('Kiến trúc', sc.arch) + stat('Chuẩn', sc.standard) + '</div></section>';
  }
  /** Ô chọn cơ chế gọn: chỉ hiện khi thanh trái ẩn (Mở rộng, màn hẹp) – thay 7 tab trùng nav. */
  function pickSelHtml(cur) {
    var T = TP();
    return '<label class="pv-pickl"><span class="sr-only">Cơ chế</span><select class="pv-sel pv-picksel" aria-label="Chọn cơ chế">' + schemes().map(function (s) {
      return '<option value="' + esc(s.id) + '"' + (s.id === cur ? ' selected' : '') + '>' + esc(s.short || s.name) + '</option>';
    }).join('') + (T && T.compare ? '<option value="compare"' + (cur === 'compare' ? ' selected' : '') + '>So sánh các cơ chế</option>' : '') + '</select></label>';
  }
  /** Phần đọc thêm cuối trang: tóm tắt đầy đủ + vì sao cần bảo vệ. */
  function introHtml(sc) {
    var T = TP() || {};
    if (!T.intro && !(sc && sc.summary)) return '';
    return '<section class="card pv-intro" id="pv-sec-intro" aria-labelledby="pv-intro-t"><div class="section-title"><h2 id="pv-intro-t">Giới thiệu</h2></div>' +
      (sc && sc.summary ? '<p>' + esc(sc.summary) + '</p>' : '') +
      (T.intro ? '<details class="stack-detail"' + (sc ? '' : ' open') + '><summary>Vì sao cần chuyển mạch bảo vệ</summary><p>' + esc(T.intro) + '</p>' + (T.standard ? '<p class="muted">Nguồn: ' + esc(T.standard) + '</p>' : '') + '</details>' : '') + '</section>';
  }
  function apsNoteHtml(sc) {
    var a = sc.aps, f = a.frame && root.TFRAMES && root.TFRAMES[a.frame] && root.AppNav && root.AppNav.has('#t/' + a.frame);
    return '<p class="pv-note">Byte mới chỉ được chấp nhận khi giống nhau ' + esc(fnum(num(a.acceptFrames, 3))) + ' khung liên tiếp (' +
      esc(fnum(num(a.acceptFrames, 3) * num(a.framePeriodUs, 125), 2)) + ' µs). ' + (a.note ? esc(a.note) + ' ' : '') +
      (f ? '<a class="btn-link" href="#t/' + esc(a.frame) + '">Xem vị trí byte trong khung ' + esc(root.TFRAMES[a.frame].name || a.frame) + ' →</a>' : '') + '</p>';
  }

  function toolbarHtml() {
    return '<div class="pv-tools">' +
      '<div class="pv-clock" aria-live="off"><span class="pv-clock-t" id="pv-clock">0,000 ms</span><span class="pv-clock-s" id="pv-clock2"></span></div>' +
      '<span class="pv-playg" role="group" aria-label="Điều khiển phát"><button type="button" class="btn btn--primary pv-play" data-pact="play" id="pv-play" aria-pressed="false" title="Chạy / dừng đồng hồ mô phỏng">' + icl('play', 'Chạy') + '</button>' +
      '<button type="button" class="btn-ghost" data-pact="step" title="Xử lý sự kiện kế tiếp rồi dừng">' + icl('step-forward', 'Từng sự kiện') + '</button>' +
      '<button type="button" class="btn-ghost" data-pact="reset" title="Sửa hết lỗi, xoá lệnh, về trạng thái đầu">' + icl('rotate-ccw', 'Đặt lại') + '</button></span>' +
      '<button type="button" class="btn-ghost pv-tostep" data-pact="tostep" title="Diễn lại các thao tác vừa làm theo từng bước: sơ đồ tuần tự, byte giải nghĩa, lưu đồ">' + icl('list-ordered', 'Xem từng bước') + '</button>' +
      '<span class="toolbar-label">Nhịp</span><span class="seg-group pv-pace" role="group" aria-label="Cách phát">' +
        '<button type="button" class="seg-btn' + (pv.st.pace !== 'real' ? ' is-on' : '') + '" data-ppace="event" title="Mỗi sự kiện (phát hiện, gửi, nhận, bắc cầu, chuyển…) một nhịp ~1,3 s; đồng hồ vẫn ghi ms thật">Theo sự kiện</button>' +
        '<button type="button" class="seg-btn' + (pv.st.pace === 'real' ? ' is-on' : '') + '" data-ppace="real" title="Chạy theo tỉ lệ thời gian thật (chậm lại ×1 … ×10 000)">Tỉ lệ thời gian thật</button></span>' +
      '<span class="seg-group pv-pacef"' + (pv.st.pace === 'real' ? ' hidden' : '') + ' role="group" aria-label="Tốc độ nhịp">' + [0.5, 1, 2, 3].map(function (x) {
        return '<button type="button" class="seg-btn' + (x === (pv.st.paceF || 1) ? ' is-on' : '') + '" data-ppf="' + x + '">×' + String(x).replace('.', ',') + '</button>'; }).join('') + '</span>' +
      '<span class="toolbar-label pv-realonly"' + (pv.st.pace === 'real' ? '' : ' hidden') + '>Chậm</span><span class="seg-group pv-speed pv-realonly"' + (pv.st.pace === 'real' ? '' : ' hidden') + ' role="group" aria-label="Tốc độ chậm lại">' + SPEEDS.map(function (s) {
        return '<button type="button" class="seg-btn' + (s === pv.speed ? ' is-on' : '') + '" data-pspeed="' + s + '" aria-pressed="' + (s === pv.speed) + '" title="' +
          (s === 1 ? 'thời gian thật' : '1 ms mô phỏng = ' + fnum(s) + ' ms thật') + '">×' + fnum(s) + '</button>';
      }).join('') + '</span>' +
      '<span class="pv-ff muted" id="pv-ff"></span><span class="pv-toolsr">' + vzBarHtml('free') + zoomBtnHtml('free') + '</span></div>';
  }
  function legendHtml(sc) {
    var roles = {};
    sc.topology.links.forEach(function (l) { (l.fibers || []).forEach(function (f) { roles[f.role] = true; }); });
    var R = { w: 'sợi làm việc (W)', p: 'sợi bảo vệ (P)', wp: 'sợi W+P (nửa làm việc, nửa bảo vệ)' };
    return '<div class="pv-legend">' + Object.keys(R).filter(function (r) { return roles[r]; }).map(function (r) {
      return '<span class="pv-lg"><svg width="34" height="10" aria-hidden="true"><line x1="1" y1="5" x2="33" y2="5" class="pv-fib pv-r-' + r + '"/></svg>' + esc(R[r]) + '</span>';
    }).join('') +
      '<span class="pv-lg"><svg width="34" height="10" aria-hidden="true"><line x1="1" y1="5" x2="33" y2="5" class="pv-fib is-sf"/></svg>đứt (SF)</span>' +
      '<span class="pv-lg pv-sv0"><svg width="40" height="12" aria-hidden="true"><circle cx="5" cy="6" r="3.5" class="pv-fl-src"/><path class="pv-flp" d="M5 6 L30 6" stroke-width="3"/><polygon class="pv-fl-end" points="38,6 29,1.5 29,10.5"/></svg>một chiều của luồng: ● nguồn → ▶ đích, nét liền = đang trên W</span>' +
      '<span class="pv-lg pv-sv0"><svg width="34" height="12" aria-hidden="true"><path class="pv-flp" d="M2 6 L32 6" stroke-width="3.4"/><path class="pv-flp2" d="M2 6 L32 6" stroke-width="1.3"/></svg>viền đôi = đang trên P</span>' +
      '<span class="pv-lg pv-sv0"><svg width="26" height="16" aria-hidden="true"><path class="pv-flp" d="M2 3 L14 3 C24 3 24 13 14 13 L2 13" stroke-width="2.6"/></svg>chữ U = quay đầu tại nút (vòng lại)</span>' +
      (sc.aps ? '<span class="pv-lg"><svg width="26" height="14" aria-hidden="true"><rect x="1" y="2" width="24" height="10" rx="3" class="pv-pkt-r"/></svg>byte APS đang bay</span>' : '') +
      (sc.services || []).filter(function (v) { return v && v.kind !== 'extra'; }).map(function (v) { return '<span class="pv-lg pv-lgsv pv-sv' + svcIdx(v.id) + '" title="Mũi tên cùng màu = một luồng; chữ W/P giữa đoạn = đường đang dùng"><i class="pv-swatch"></i>' + esc(v.id + ' ' + svcShort(v)) + '</span>'; }).join('') + '</div>';
  }
  function quickHtml(sc) {
    var ring = ProtModel.isRing(sc.kind);
    var pairN = {}; sc.topology.links.forEach(function (l) { var k = [l.a, l.b].sort().join('|'); pairN[k] = (pairN[k] || 0) + 1; });
    return '<div class="pv-quick"><span class="toolbar-label">Cắt nhanh</span>' + sc.topology.links.map(function (l) {
      var fs = l.fibers || [], hasW = fs.some(function (f) { return f.role === 'w'; }), hasP = fs.some(function (f) { return f.role === 'p'; });
      var nm = l.a + '–' + l.b + (pairN[[l.a, l.b].sort().join('|')] > 1 ? ' (' + l.id + ')' : '');
      if (!(hasW && hasP)) return '<button type="button" class="var-chip" data-pq="cut" data-plink="' + esc(l.id) + '" title="Cắt mọi sợi của nhịp ' + esc(nm) + ' (cả hai chiều)">' + ic('scissors', 13) + esc(nm) + '</button>';
      // W và P cùng một tuyến cáp: tách nút cắt sợi W (bảo vệ hoạt động) và cắt cả cáp
      var out = '', chs = [];
      fs.forEach(function (f) { if (f.role === 'w') { var k = f.ch == null ? '' : String(f.ch); if (chs.indexOf(k) < 0) chs.push(k); } });
      chs.forEach(function (k) {
        var ids = fs.filter(function (f) { return f.role === 'w' && String(f.ch == null ? '' : f.ch) === k; }).map(function (f) { return f.id; });
        var lab = ring ? 'W ' + nm : (chs.length > 1 ? 'W' + k : 'W');
        out += '<button type="button" class="var-chip pv-qmain" data-pq="fibers" data-pfibs="' + esc(ids.join(',')) + '" title="' + esc('Cắt sợi làm việc ' + lab + ' (hai chiều), sợi bảo vệ còn nguyên → thấy ' + (ring ? 'span switch' : 'chuyển mạch sang P')) + '">' + ic('scissors', 13) + esc(lab) + '</button>';
      });
      out += '<button type="button" class="var-chip pv-qcable" data-pq="cut" data-plink="' + esc(l.id) + '" title="' + esc(ring ? 'Cắt cả cáp ' + nm + ': sợi W và P cùng đứt → span switch không dùng được, vòng chuyển sang ring switch.' : 'Cắt cả cáp: W và P đi chung một tuyến cáp nên cùng đứt → lưu lượng MẤT, bảo vệ vô ích. Bài học: W và P phải đi hai tuyến cáp khác nhau (tách tuyến).') + '">' + ic('scissors', 13) + 'cả cáp ' + esc(ring ? nm : '(W+P)') + '</button>';
      return out;
    }).join('') + (ring ? sc.topology.nodes.map(function (n) {
      return '<button type="button" class="var-chip" data-pq="node" data-pnode="' + esc(n.id) + '" title="Làm hỏng / sửa nút">' + ic('server-off', 13) + 'nút ' + esc(n.id) + '</button>';
    }).join('') : '') + '<button type="button" class="var-chip" data-pact="repair-all">' + ic('wrench', 13) + 'Sửa hết</button></div>';
  }

  // ---------- hình học sơ đồ (GD14g: ProtModel.netLayout — dải theo nhịp, làn theo sợi × luồng) ----------
  /** Khoảng làn (đơn vị viewBox) để trên màn hình làn cách nhau ≥ minPx; scale = px màn hình / đơn vị viewBox. */
  function spFor(scale, minPx) { return Math.max(minPx, Math.ceil(minPx / Math.max(0.2, scale || 1) * 10) / 10); }
  function layout(sc, sp) {
    var ring = ProtModel.isRing(sc.kind);
    return ProtModel.netLayout(sc, { W: W, maxH: 600, r: 30, sp: sp || pv.freeSp || 9, pgap: 30, pad: 70, padX: 135, trim: ring || sc.topology.nodes.length > 2 ? 10 : 26, lab: 14, selRows: selPerNode(sc), selH: 23, minH: sc.topology.nodes.length === 2 ? 170 : 260 }, pv.cap);
  }
  /** Đầu sợi phía nút nid. */
  function fibEnd(fid, nid) {
    var g = pv.geo.fib[fid]; if (!g) return null;
    return g.link.a === nid ? { x: g.x1, y: g.y1 } : { x: g.x2, y: g.y2 };
  }
  function fibFromTo(fid, from) {
    var g = pv.geo.fib[fid]; if (!g) return null;
    return g.link.a === from ? [{ x: g.x1, y: g.y1 }, { x: g.x2, y: g.y2 }] : [{ x: g.x2, y: g.y2 }, { x: g.x1, y: g.y1 }];
  }
  // ---------- GD14g: mỗi chiều của mỗi luồng là MỘT đường liền (ProtModel.flowGeom), màu theo luồng, W nét liền / P viền đôi ----------
  /** Chỉ số màu ổn định của luồng (theo thứ tự trong sc.services), 0..4 → lớp pv-sv0..4. */
  function svcIdx(id) { var l = (pv.sc && pv.sc.services) || []; for (var i = 0; i < l.length; i++) if (l[i] && l[i].id === id) return i % 5; return 0; }
  function svcOrd(id) { var l = (pv.sc && pv.sc.services) || []; for (var i = 0; i < l.length; i++) if (l[i] && l[i].id === id) return i; return 99; }
  function laneCh(l) { return l === 'p' || l === 'x' ? 'P' : 'W'; }
  /** Rút gọn nhãn luồng: bỏ phần ngoặc → "VC-12 #1 A↔C". */
  function svcShort(v) { return String(v.label || v.id).replace(/\s*\([^)]*\)/g, '').trim(); }
  function cssId(s) { return String(s).replace(/[^A-Za-z0-9_-]/g, '_'); }
  /** Danh sách luồng cho bộ vẽ: từ bộ máy đang chạy hoặc từ ảnh chụp một bước. */
  function liveFlows(sim) { return ProtModel.services(sim).map(function (x) { return { id: x.id, ord: svcOrd(x.id), label: x.s.label, extra: !!x.extra, squelch: !!x.squelch, dirs: ProtModel.svcDirs(x) }; }); }
  function snapFlows(snap) { return (snap.svc || []).map(function (v) { return { id: v.id, ord: svcOrd(v.id), label: v.label, extra: !!v.extra, squelch: !!v.squelch, dirs: v.dirs || [] }; }); }
  function flowTitle(x, d, lane) { return svcShort(x) + ': ' + d.from + '→' + d.to + ' đang trên ' + laneCh(lane) + (d.ok ? '' : ' (đứt' + (d.at ? ' ở ' + d.at : '') + ')') + ' · ' + (ProtModel.pathChain(d.segs).text || ''); }
  /** Chiều này khác bước trước (đường hoặc trạng thái)? Dùng để nhấp nháy ở mạng thu nhỏ. */
  function dirChanged(prevS, id, di, d) {
    var p0 = (prevS.svc || []).filter(function (q) { return q.id === id; })[0], pd = p0 && p0.dirs && p0.dirs[di];
    return !pd || JSON.stringify(pd.segs) !== JSON.stringify(d.segs) || pd.ok !== d.ok;
  }
  function lerpP(a, b, t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }
  /** Tam giác mũi tên đỉnh `tip`, hướng u, dài h, nửa bề rộng h·wf. */
  function arrowPts(tip, u, h, wf) {
    var bx = tip.x - u.x * h, by = tip.y - u.y * h, px = -u.y * h * wf, py = u.x * h * wf;
    return r1(tip.x) + ',' + r1(tip.y) + ' ' + r1(bx + px) + ',' + r1(by + py) + ' ' + r1(bx - px) + ',' + r1(by - py);
  }
  /** Cỡ nét/nhãn theo khoảng làn sp (đơn vị viewBox). */
  function flowSizes(sp, big) {
    var k = big ? 1.15 : 1;
    return { w: r1(Math.max(2.6, sp * 0.4) * k), lr: r1(Math.max(5.2, Math.min(9.5, sp * 0.72)) * k), head: r1(Math.max(8, sp * 1.35) * k), ah: r1(Math.max(5, sp * 0.7) * k) };
  }
  /**
   * SVG mọi đường đi. o = { pre (tiền tố id), sz (flowSizes), hl ({id:true} → luồng khác mờ), hide ({id:true} → không vẽ),
   * run (true: chấm chạy dọc đường; 'hl': chỉ luồng nổi), flash (fn(x, d, di) → nhấp nháy) }.
   * Mỗi chiều: <g class="pv-flr" data-fkey data-hp data-nodes> gồm path.pv-flp (một đường liền, nguồn → đích), path.pv-flp2 (phần trên P: viền đôi),
   * từng đoạn g.pv-fl (mũi nhỏ + nhãn W/P; đoạn cuối có mũi lớn), chấm nguồn; đứt: ✕ ở chỗ dừng, squelch: nét đứt đỏ + chữ "squelch".
   */
  function flowsSvg(geo, list, o) {
    var vis = list.filter(function (x) { return !(o.hide && o.hide[x.id]); }), sz = o.sz;
    var lanes = ProtModel.laneAssign(geo, vis), html = [], dots = [], geoms = {};
    vis.forEach(function (x) {
      var ci = svcIdx(x.id), hl = !!(o.hl && o.hl[x.id]), dim = !!o.hl && !hl;
      x.dirs.forEach(function (d, di) {
        var key = x.id + '|' + di, pid = o.pre + '-fp-' + cssId(key);
        var g = ProtModel.flowGeom(geo, d, lanes, key, false, d.ok ? sz.head * 0.75 : 0);
        geoms[key] = g;
        var sq = d.why === 'squelch' || (x.squelch && !d.ok), lost = !d.ok && d.why !== 'preempt';
        if (!g.segs.length && !lost) return;
        // GD14i: chiều đang chạy trên W mà W suy giảm (SD) → "mất bảo vệ (SD)" (vd bị chiếm quyền, hoặc giám sát không thấy SD)
        var sdI = -1;
        if (d.ok && d.lane === 'w' && !x.extra && o.fib) d.segs.forEach(function (q, qi) { if (sdI < 0 && q[2] !== 'p' && o.fib[q[3]] === 'sd') sdI = qi; });
        var unp = sdI >= 0, fx = (o.flash && o.flash(x, d, di)) || (unp && o.flashSvc && o.flashSvc[x.id]);
        var cls = 'pv-flr pv-sv' + ci + (lost ? ' is-lost' : '') + (sq ? ' is-sq' : '') + (dim ? ' is-dim' : '') + (hl ? ' is-hl' : '') + (x.extra ? ' is-extra' : '') + (unp ? ' is-unprot' : '') + (fx ? ' is-flash' : '');
        var nodes = ProtModel.pathChain(d.segs).nodes;
        var title = flowTitle(x, d, d.lane) + (g.hp.length ? ' · quay đầu (vòng lại) tại ' + g.hp.join(', ') : '');
        var inner = [];
        if (g.segs.length) {
          inner.push('<path class="pv-flp" id="' + pid + '" d="' + g.d + '" stroke-width="' + sz.w + '"/>');
          if (g.dP) inner.push('<path class="pv-flp2" d="' + g.dP + '" stroke-width="' + r1(sz.w * 0.38) + '"/>');
          g.segs.forEach(function (sg, i) {
            var F = geo.fib[d.segs[sg.i][3]], lo = lanes[key + '|' + sg.i], q = F && lo != null ? (lo - F.off) / (geo.sp || 1) : 0;
            var tl = Math.max(0.22, Math.min(0.78, 0.5 + 0.16 * q)), ta = tl + (tl > 0.6 ? -0.17 : 0.17), last = i === g.segs.length - 1;
            var L = sg.L || 0, lp = lerpP(sg.a, sg.b, tl), ap = lerpP(sg.a, sg.b, ta), ch = laneCh(sg.lane);
            inner.push('<g class="pv-fl pv-sv' + ci + (dim ? ' is-dim' : '') + (lost ? ' is-lost' : '') + '">' +
              (L > sz.ah * 4 ? '<polygon class="pv-fl-ah" points="' + arrowPts(gAddV(ap, sg.u, sz.ah * 0.5), sg.u, sz.ah, 0.55) + '"/>' : '') +
              (last && d.ok && g.tip ? '<polygon class="pv-fl-end" points="' + arrowPts(g.tip, sg.u, sz.head, 0.5) + '"/>' : '') +
              (L > sz.lr * 3.4 ? '<g class="pv-fl-lb is-' + ch.toLowerCase() + '"><circle cx="' + r1(lp.x) + '" cy="' + r1(lp.y) + '" r="' + sz.lr + '"/><text x="' + r1(lp.x) + '" y="' + r1(lp.y + sz.lr * 0.45) + '" font-size="' + r1(sz.lr * 1.25) + '">' + ch + '</text></g>' : '') + '</g>');
          });
          var s0 = g.segs[0];
          inner.push('<circle class="pv-fl-src" cx="' + r1(s0.a.x) + '" cy="' + r1(s0.a.y) + '" r="' + r1(sz.w * 1.25) + '"/>');
        }
        if (lost) {
          // ✕ ở chỗ đường dừng; chưa có đoạn nào: ở đầu sợi hỏng phía nút đứt
          var xp = null, ls = g.segs[g.segs.length - 1];
          if (ls) xp = gAddV(ls.b, ls.u, sz.lr * 1.1);
          else if (d.cf && geo.fib[d.cf]) { var F0 = geo.fib[d.cf], fw = (d.at || d.from) === F0.link.a; xp = fw ? { x: F0.x1 + F0.ux * 12, y: F0.y1 + F0.uy * 12 } : { x: F0.x2 - F0.ux * 12, y: F0.y2 - F0.uy * 12 }; }
          if (xp) inner.push('<text class="pv-fl-x" x="' + r1(xp.x) + '" y="' + r1(xp.y + 6) + '">✕</text>' + (sq ? '<text class="pv-fl-sqt" x="' + r1(xp.x) + '" y="' + r1(xp.y - 10) + '">squelch</text>' : ''));
        }
        if (unp) {
          var us = null; g.segs.forEach(function (q) { if (!us && q.i === sdI) us = q; }); us = us || g.segs[0];
          if (us) { var um = lerpP(us.a, us.b, 0.5), un = { x: -us.u.y, y: us.u.x }, uo = gAddV(um, un, -(sz.lr * 1.9 + 4));
            // sơ đồ thu nhỏ (o.unpIcon): chỉ dấu ⚠ trên làn, lời đầy đủ nằm ở chip luồng bên dưới
            if (o.unpIcon) inner.push('<text class="pv-fl-unp is-icon" x="' + r1(um.x) + '" y="' + r1(um.y + 4) + '">⚠</text>');
            else inner.push('<text class="pv-fl-unp" x="' + r1(uo.x) + '" y="' + r1(uo.y + 4) + '">⚠ mất bảo vệ (SD)</text>'); }
          title += ' · đang chạy trên W suy giảm (SD), KHÔNG được bảo vệ';
        }
        html.push('<g class="' + cls + '" data-fsvc="' + esc(x.id) + '" data-fdir="' + di + '" data-fkey="' + esc(key) + '" data-hp="' + esc(g.hp.join(',')) + '" data-nodes="' + esc(nodes.join(',')) + '"><title>' + esc(title) + '</title>' + inner.join('') + '</g>');
        if (g.segs.length && d.ok && (o.run === true || (o.run === 'hl' && hl))) dots.push('<circle class="pv-fl-run pv-sv' + ci + (hl ? ' is-hl' : '') + '" data-fp="' + pid + '" r="' + r1(sz.w * (hl ? 1.7 : 1.15)) + '" cx="-99" cy="-99"/>');
      });
    });
    return { html: html.join('') + '<g class="pv-fl-runs">' + dots.join('') + '</g>', geoms: geoms, lanes: lanes };
  }
  function gAddV(p, v, k) { return { x: p.x + v.x * k, y: p.y + v.y * k }; }
  /** Gắn chấm chạy của một khung (key) để vòng rAF di chuyển dọc path. */
  function bindRun(key, box) {
    pv.runSets = pv.runSets || {};
    pv.runSets[key] = $$('.pv-fl-run', box).map(function (el, i) {
      var p = document.getElementById(el.getAttribute('data-fp')), L = 0;
      try { L = p ? p.getTotalLength() : 0; } catch (e) { L = 0; }
      return { el: el, p: p, L: L, ph: i * 97 };
    });
  }
  function animRun(now) {
    var sets = pv.runSets || {};
    Object.keys(sets).forEach(function (k) {
      sets[k].forEach(function (r) {
        if (!r.p || !r.L || !r.el.isConnected) return;
        var v = k === 'zoom' ? 150 : 105, d = ((now / 1000) * v + r.ph) % r.L, q = r.p.getPointAtLength(d);
        r.el.setAttribute('cx', r1(q.x)); r.el.setAttribute('cy', r1(q.y));
      });
    });
  }
  /** Sơ đồ chính (Mô phỏng tự do): một đường liền mỗi chiều mỗi luồng. */
  function drawFlows() {
    var box = $('#pv-flows'); if (!box) return;
    var sel = pv.routeSel, hl = null; if (sel) { hl = {}; hl[sel] = true; }
    var r = flowsSvg(pv.geo, liveFlows(pv.sim), { pre: 'pf', sz: flowSizes(pv.geo.sp), hl: hl, run: sel ? 'hl' : true, fib: pv.sim.fib });
    box.innerHTML = r.html; pv.flowGeo = r.geoms;
    bindRun('free', box);
  }

  // ---------- GD14f: bộ chọn SNCP vẽ thành thẻ nhỏ cạnh nút đầu thu ----------
  /** Số bộ chọn lớn nhất ở một nút (mỗi luồng thường có 2 đầu thu: from và to). */
  function selPerNode(sc) {
    if (sc.kind !== 'sncp') return 0;
    var c = {}, m = 0;
    (sc.services || []).forEach(function (v) { if (!v || v.kind === 'extra') return; [v.from, v.to].forEach(function (n) { c[n] = (c[n] || 0) + 1; m = Math.max(m, c[n]); }); });
    return m;
  }
  function selKey(v) { return v.node + '|' + v.svc; }
  /** Thẻ bộ chọn: công tắc W/P + nhãn "s1 A→C" + chữ cái làn đang chọn; khoá khi bị ép lệnh; viền đỏ khi luồng mất. */
  function selPill(v, cx, cy, h, flash) {
    var fs = h * 0.58, label = v.svc + ' ' + v.far + '→' + v.node, lane = v.lane === 'p' ? 'P' : 'W';
    var lw = Math.round(label.length * fs * 0.6), kw = v.forced ? Math.round(h * 0.7) : 0, w = Math.round(h + 2 + lw + kw + h * 0.95 + 3);
    var u = h / 16, ic = '<g transform="translate(' + r1(2 * u) + ',' + r1(2 * u) + ') scale(' + r1(u) + ')"><circle class="pv-ms-pv" cx="2" cy="6" r="1.8"/><circle class="pv-ms-ct" cx="11" cy="2" r="1.5"/><circle class="pv-ms-ct" cx="11" cy="10" r="1.5"/>' +
      '<line class="pv-ms-lv" x1="2" y1="6" x2="11" y2="' + (v.lane === 'p' ? 10 : 2) + '"/></g>';
    var lock = v.forced ? '<g class="pv-ms-lock" transform="translate(' + r1(h + 2 + lw + 1) + ',' + r1(h * 0.2) + ') scale(' + r1(h / 20) + ')"><rect x="1" y="7" width="9" height="7" rx="1.5"/><path d="M3 7 V5 a2.5 2.5 0 0 1 5 0 V7" fill="none"/></g>' : '';
    var tip = 'Bộ chọn ' + v.svc + ' chiều ' + v.far + '→' + v.node + ' tại ' + v.node + ': đang chọn ' + lane + ' · ' + v.why + (v.up ? '' : ' · luồng đang MẤT');
    return '<g class="pv-msel is-' + (v.lane === 'p' ? 'p' : 'w') + (v.forced ? ' is-forced' : '') + (v.up ? '' : ' is-lost') + (flash ? ' is-flash' : '') + '" data-psel="' + esc(selKey(v)) + '" transform="translate(' + r1(cx - w / 2) + ',' + r1(cy - h / 2) + ')" font-size="' + r1(fs) + '">' +
      '<title>' + esc(tip) + '</title><rect class="pv-ms-bg" width="' + w + '" height="' + h + '" rx="' + r1(h / 2.6) + '"/>' + ic +
      '<text class="pv-ms-t" x="' + r1(h + 2) + '" y="' + r1(h / 2 + fs * 0.36) + '">' + esc(label) + '</text>' + lock +
      '<circle class="pv-ms-ln" cx="' + r1(w - h * 0.5 - 1) + '" cy="' + r1(h / 2) + '" r="' + r1(h * 0.4) + '"/><text class="pv-ms-l" x="' + r1(w - h * 0.5 - 1) + '" y="' + r1(h / 2 + fs * 0.36) + '">' + lane + '</text></g>';
  }
  /** Thẻ bộ chọn của một nút xếp dọc ra phía ngoài (top = true: lên trên). base = khoảng cách từ tâm nút tới cạnh gần nhất của thẻ đầu tiên. */
  function selStack(list, x, y, top, base, h, gap, prev) {
    return list.map(function (v, i) {
      var off = base + h / 2 + i * (h + gap), k = selKey(v), ch = prev && prev[k] != null && prev[k] !== v.lane + (v.forced ? '!' : '');
      return selPill(v, x, y + (top ? -off : off), h, ch);
    }).join('');
  }
  function svgHtml(sc) {
    var G = pv.geo, out = [], K = selPerNode(sc);
    out.push('<svg id="pv-svg" class="pv-svg' + (sc.topology.nodes.length > 2 ? ' pv-svg--net' : '') + '" viewBox="0 0 ' + G.W + ' ' + G.H + '" role="group" aria-label="Sơ đồ mạng: nút và sợi quang">');
    out.push('<defs>' + ['w', 'p', 'wp', 'sf', 'sd'].map(function (k) {
      return '<marker id="pv-ar-' + k + '" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-ah pv-ah-' + k + '"/></marker>';
    }).join('') + '<marker id="pv-ar-rt" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="9" markerHeight="9" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-ah-rt"/></marker></defs>');
    // sợi
    out.push('<g class="pv-fibers">');
    sc.topology.links.forEach(function (l) {
      (l.fibers || []).forEach(function (f) {
        var g = G.fib[f.id]; if (!g) return;
        var from = f.dir === 'b2a' ? [g.x2, g.y2, g.x1, g.y1] : [g.x1, g.y1, g.x2, g.y2];
        // GD14g: mỗi sợi một dải con (rộng theo số làn tối đa), sợi là vạch mảnh giữa dải
        out.push('<line class="pv-band pv-r-' + esc(f.role) + '" id="pv-fb-' + esc(f.id) + '" x1="' + r1(g.x1) + '" y1="' + r1(g.y1) + '" x2="' + r1(g.x2) + '" y2="' + r1(g.y2) + '" stroke-width="' + r1(g.w) + '"/>');
        out.push('<line class="pv-fib pv-r-' + esc(f.role) + '" id="pv-f-' + esc(f.id) + '" x1="' + r1(from[0]) + '" y1="' + r1(from[1]) + '" x2="' + r1(from[2]) + '" y2="' + r1(from[3]) + '"' +
          ' marker-end="url(#pv-ar-' + esc(f.role) + ')"' + (f.dir === 'both' ? ' marker-start="url(#pv-ar-' + esc(f.role) + ')"' : '') + '/>');
        out.push('<line class="pv-hit" data-pfib="' + esc(f.id) + '" x1="' + r1(g.x1) + '" y1="' + r1(g.y1) + '" x2="' + r1(g.x2) + '" y2="' + r1(g.y2) + '" stroke-width="' + r1(Math.max(12, g.w)) + '" tabindex="0" role="button" aria-label="Sợi ' + esc(f.id) + ' (' + esc(fiberDesc(f, l)) + ')"><title>' + esc(f.id + ' · ' + fiberDesc(f, l)) + '</title></line>');
        out.push('<text class="pv-fx" id="pv-fx-' + esc(f.id) + '" x="' + r1((g.x1 + g.x2) / 2) + '" y="' + r1((g.y1 + g.y2) / 2 + 5) + '"></text>');
      });
      var lg = G.links[l.id];
      if (lg) out.push('<text class="pv-ll" text-anchor="' + lg.anc + '" data-plink="' + esc(l.id) + '" x="' + r1(lg.lx) + '" y="' + r1(lg.ly) + '">' + esc(l.a + '–' + l.b + (l.km != null ? ' · ' + fnum(l.km) + ' km' : '')) + '</text>');
    });
    out.push('</g><g class="pv-loops" id="pv-loops"></g><g class="pv-flows" id="pv-flows"></g><g class="pv-routes" id="pv-dots"></g><g class="pv-routesel" id="pv-route"></g><g id="pv-pkts"></g><g id="pv-levers"></g><g id="pv-sels"></g>');
    // nút
    out.push('<g class="pv-nodes">');
    sc.topology.nodes.forEach(function (n) {
      var p = G.pos[n.id];
      var by = p.y > G.cy + 1 || G.linear ? p.y + G.r + 22 : p.y - G.r - 12;
      if (G.linear) by = p.y + G.r + 22 + Math.max(0, maxFibOff()) ;
      if (K) by += (p.y > G.cy + 1 || G.linear ? 1 : -1) * 23 * K;   // nhãn nút lùi ra ngoài các thẻ bộ chọn
      out.push('<g class="pv-node" data-pnode="' + esc(n.id) + '" id="pv-n-' + esc(n.id) + '" tabindex="0" role="button" aria-label="' + esc(n.label || n.id) + '">' +
        '<circle cx="' + r1(p.x) + '" cy="' + r1(p.y) + '" r="' + G.r + '" class="pv-nc"/>' +
        '<text class="pv-nt" x="' + r1(p.x) + '" y="' + r1(p.y + (n.nodeId != null ? 2 : 6)) + '">' + esc(n.id) + '</text>' +
        (n.nodeId != null ? '<text class="pv-nid" x="' + r1(p.x) + '" y="' + r1(p.y + 17) + '">ID ' + esc(n.nodeId) + '</text>' : '') +
        '<text class="pv-nx" x="' + r1(p.x) + '" y="' + r1(p.y + 12) + '">✕</text>' +
        '<text class="pv-nb" id="pv-nb-' + esc(n.id) + '" x="' + r1(p.x) + '" y="' + r1(by) + '"></text></g>');
    });
    out.push('</g></svg>');
    return out.join('');
  }
  function maxFibOff() { var m = 0; Object.keys(pv.geo.fib).forEach(function (k) { m = Math.max(m, Math.abs(pv.geo.fib[k].off)); }); return m; }
  function r1(x) { return Math.round(x * 10) / 10; }
  function fiberDesc(f, l) {
    var R = { w: 'làm việc', p: 'bảo vệ', wp: 'W+P' }[f.role] || f.role;
    var d = f.dir === 'a2b' ? l.a + '→' + l.b : f.dir === 'b2a' ? l.b + '→' + l.a : l.a + '↔' + l.b;
    return R + (f.ch ? ' kênh ' + f.ch : '') + ', ' + d;
  }

  // ---------- cập nhật theo trạng thái mô phỏng ----------
  function refresh(force) {
    var sim = pv.sim; if (!sim || !pv.svg) return;
    if (!force && sim.ver === pv.ver) return;
    pv.ver = sim.ver;
    var sc = pv.sc;
    // sợi
    sc.topology.links.forEach(function (l) {
      (l.fibers || []).forEach(function (f) {
        var el = document.getElementById('pv-f-' + f.id), tx = document.getElementById('pv-fx-' + f.id); if (!el) return;
        var st = sim.fib[f.id] || 'ok';
        var dead = st === 'sf' || sim.down[l.a] && f.dir !== 'b2a' || sim.down[l.b] && f.dir !== 'a2b';
        el.classList.toggle('is-sf', st === 'sf'); el.classList.toggle('is-sd', st === 'sd'); el.classList.toggle('is-dead', !!dead && st !== 'sf');
        var bd = document.getElementById('pv-fb-' + f.id); if (bd) { bd.classList.toggle('is-sf', st === 'sf'); bd.classList.toggle('is-sd', st === 'sd'); }
        var mk = st === 'sf' ? 'sf' : st === 'sd' ? 'sd' : f.role;
        el.setAttribute('marker-end', 'url(#pv-ar-' + mk + ')');
        if (f.dir === 'both') el.setAttribute('marker-start', 'url(#pv-ar-' + mk + ')');
        var dfx = sim.defect && sim.defect[f.id];
        if (tx) { tx.textContent = st === 'sf' ? '✕' : st === 'sd' ? 'SD' : dfx ? '⚡' + dfx.t + (dfx.svc ? ' (' + dfx.svc + ')' : '') : ''; tx.setAttribute('class', 'pv-fx' + (st === 'sd' ? ' is-sd' : '') + (dfx && st === 'ok' ? ' is-dft' : '')); }
      });
    });
    // nút
    sc.topology.nodes.forEach(function (n) {
      var g = document.getElementById('pv-n-' + n.id), b = document.getElementById('pv-nb-' + n.id); if (!g) return;
      var st = ProtModel.isRing(sc.kind) ? ProtModel.ringState(sim, n.id) : (sim.down[n.id] ? 'down' : ProtModel.linState(sim, n.id));
      g.setAttribute('class', 'pv-node is-' + st);
      if (b) b.textContent = nodeBadge(n.id, st);
    });
    drawLoops();
    var pb = $('#pv-probes'); if (pb) pb.innerHTML = probeNotesHtml(sim, null);
    var msx = $('.pv-monsees'); if (msx) msx.textContent = monSees(sim.opts.monitoring);
    drawFlows();
    renderSvcs();
    renderAps();
    renderTimeline();
    renderLog();
    renderSeq();
    drawRoute();
    nodeFlash();
    markReqs();
    ['#pv-aps', '#pv-log', '.pv-rq', '.pv-st', '.pv-cmds', '#pv-svcs', '#pv-probes'].forEach(function (q) { abbrDecorate($(q)); });
    markSteps();
  }
  /** Câu "thấy gì / không thấy gì" của kiểu giám sát (monitoring.types[].sees, không có thì desc). */
  function monSees(mon) { var t = ((pv.sc.monitoring || {}).types || []).filter(function (x) { return x.id === mon; })[0]; return t ? (t.sees || t.desc || '') : ''; }
  /** Ghi chú đầu dò đặt ngay dưới sơ đồ: lỗi bị bỏ qua phải thấy rõ, không chỉ trong nhật ký. */
  function probeNotesHtml(sim, list) {
    var mon = sim.opts.monitoring; if (!mon) return '';
    var ps = list || ProtModel.probes(sim), out = [];
    ps.forEach(function (p) {
      if (!p.cond && !p.miss) return;
      var where = 'tại ' + p.node + ' · ' + p.svc + ' (chiều ' + p.far + '→' + p.node + ', đường ' + (p.c === 0 ? 'P' : 'W') + ')';
      if (p.miss) out.push('<li class="is-miss"><b>Đầu dò ' + esc(mon) + ' ' + esc(where) + ': không thấy ' + esc(p.miss.label) + '.</b> ' + esc(monSees(mon)) +
        (p.miss.types ? ' Chỉ ' + esc(p.miss.types.join(', ')) + ' thấy lỗi này.' : '') + ' → ' + (p.c === 0 ? 'đường P hỏng mà không ai biết.' : 'bộ chọn không chuyển; luồng vẫn ở W ' + (p.miss.level === 'sd' ? 'với lỗi bit.' : 'nhưng hỏng (' + esc(p.miss.trig) + ').')) + '</li>');
      else out.push('<li class="is-seen"><b>Đầu dò ' + esc(mon) + ' ' + esc(where) + ': thấy ' + esc(p.cond.toUpperCase()) + (p.trig ? ' (' + esc(p.trig) + ')' : '') + '</b> → ' + (p.c === 0 ? 'P không dùng được.' : 'bộ chọn chuyển sang P (nếu P tốt).') + '</li>');
    });
    return out.length ? '<ul class="pv-prb">' + out.join('') + '</ul>' : '';
  }
  /** Chip "Giám sát: …" nổi bật cạnh sơ đồ, đổi nhanh + nút So sánh. */
  function monChipHtml(sc) {
    var mon = sc.monitoring; if (!mon || (mon.types || []).length < 2) return '';
    return '<div class="pv-monchip"><span class="pv-monlab">Giám sát:</span><span class="seg-group" role="group" aria-label="Kiểu giám sát">' + mon.types.map(function (t) {
      var on = t.id === pv.opts.monitoring;
      return '<button type="button" class="seg-btn' + (on ? ' is-on' : '') + '" data-popt="monitoring" data-pval="' + esc(t.id) + '" aria-pressed="' + on + '" title="' + esc((t.name || '') + ': ' + (t.sees || t.desc || '')) + '">' + esc(t.id) + '</button>';
    }).join('') + '</span><button type="button" class="btn btn--sm pv-cmpbtn" data-pact="cmpmon" title="Hai bản mạng cạnh nhau, cùng lỗi, cùng đồng hồ">So sánh ' + esc(mon.types.map(function (t) { return t.id; }).join(' ↔ ')) + '</button>' +
      '<span class="muted pv-small pv-monsees">' + esc(monSees(pv.opts.monitoring)) + '</span></div>';
  }
  /** Nút vừa đổi trạng thái: viền sáng ~1,2 s. */
  function nodeFlash() {
    var sim = pv.sim, prev = pv.nst || {}; pv.nst = {};
    pv.sc.topology.nodes.forEach(function (n) {
      var st = ProtModel.stateOf(sim, n.id); pv.nst[n.id] = st;
      if (prev[n.id] && prev[n.id] !== st) { var g = document.getElementById('pv-n-' + n.id); if (g) { g.classList.remove('is-flash'); void g.getBoundingClientRect(); g.classList.add('is-flash'); } }
    });
  }
  function nodeBadge(nid, st, simArg) {
    var sim = simArg || pv.sim;
    if (st === 'down') return 'HỎNG';
    if (ProtModel.isRing(pv.sc.kind)) {
      var N = sim.rs[nid];
      if (!N) return '';
      if (st === 'passthrough') return N.mode === 'kpass' ? '⇉ K-byte pass-through' : '⇉ full pass-through';
      var parts = [];
      SIDES.forEach(function (s) {
        if (!N.sw[s]) return;
        var sd = ProtModel.rside(sim, nid, s);
        parts.push((N.sw[s] === 'span' ? 'span → ' : '↺ ring ') + (sd ? sd.nb : ''));
      });
      if (parts.length) return (N.wtr ? 'WTR · ' : 'Br&Sw ') + parts.join(', ') + (N.squelch.length ? ' · squelch ' + N.squelch.join(',') : '');
      if (N.mode === 'release') return 'gỡ: NR + Br → ' + (ProtModel.rside(sim, nid, N.rel.side) || {}).nb;
      var brs = SIDES.filter(function (s) { return N.br && N.br[s]; }).map(function (s) { return (ProtModel.rside(sim, nid, s) || {}).nb; });
      if (brs.length) return 'Br (đã bắc cầu, chờ đầu kia) → ' + brs.join(', ');
      if (st === 'request') return '… gửi yêu cầu, chờ đường dài';
      return N.cmd ? 'lệnh ' + ((ProtModel.reqEntry(pv.sc, N.cmd.role, N.cmd.scope) || {}).abbr || N.cmd.role) : '';
    }
    var t = [];
    (sim.groups || []).forEach(function (g) {
      var e = g.end[nid]; if (!e) return;
      var nm = g.svc.length > 1 && pv.sc.kind === 'sncp' ? g.id + ': ' : '';
      var brTxt = e.bridge > 0 && e.bridge <= g.n && (pv.sc.arch || '1+1') !== '1+1' ? ' · cầu W' + e.bridge + '→P' : '';
      t.push(nm + (e.select ? 'chọn P' + (g.n > 1 ? ' cho W' + e.select : '') : e.selX ? 'chọn W · P mang extra' : 'chọn W') + brTxt + (e.wtr ? ' · WTR' : '') + (e.freeze ? ' · đóng băng' : '') + (e.cmd ? ' · lệnh ' + ((ProtModel.reqEntry(pv.sc, e.cmd.role) || {}).abbr || e.cmd.role) : ''));
    });
    return t.join(' · ');
  }
  /** Vòng lại (ring), chuyển nhịp (span) và công tắc bridge/selector (tuyến tính). */
  function drawLoops() {
    var sim = pv.sim, out = [], G = pv.geo, sc = pv.sc;
    if (ProtModel.isRing(sc.kind)) {
      Object.keys(sim.rs).forEach(function (nid) {
        var N = sim.rs[nid];
        SIDES.forEach(function (s) {
          var brOnly = !N.sw[s] && N.br && N.br[s];
          if (!N.sw[s] && !brOnly) return;
          var sd = ProtModel.rside(sim, nid, s); if (!sd) return;
          var lg = G.links[sd.link.id], dir = sd.link.a === nid ? 1 : -1, p = G.pos[nid];
          var fs = (sd.link.fibers || []).map(function (f) { return f.id; });
          var outs = fs.filter(function (id) { var f = G.fib[id].f; return f.dir === 'both' || (f.dir === 'a2b') === (sd.link.a === nid); });
          var ins = fs.filter(function (id) { return outs.indexOf(id) < 0; });
          if (N.sw[s] === 'ring' || (brOnly && !(N.win[s] && N.win[s].scope === 'span') && !(N.rel && N.rel.scope === 'span'))) {
            // nối đầu sợi đi vào nhịp hỏng với đầu sợi chiều ngược: lưu lượng quay đầu tại nút
            var a = fibEnd(outs[0], nid), b = fibEnd(ins[ins.length - 1] || ins[0], nid);
            if (a && b) {
              var c = { x: (a.x + b.x) / 2 + lg.ux * dir * 26, y: (a.y + b.y) / 2 + lg.uy * dir * 26 };
              out.push('<path class="pv-loop' + (brOnly ? ' is-br' : '') + '" d="M' + r1(a.x) + ' ' + r1(a.y) + ' Q' + r1(c.x) + ' ' + r1(c.y) + ' ' + r1(b.x) + ' ' + r1(b.y) + '"/>');
              out.push('<text class="pv-loopt" x="' + r1(c.x + lg.ux * dir * 12) + '" y="' + r1(c.y + lg.uy * dir * 12 + 5) + '">↺</text>');
            }
          } else {
            var wo = outs.filter(function (id) { return G.fib[id].f.role === 'w'; })[0], po = outs.filter(function (id) { return G.fib[id].f.role === 'p'; })[0];
            var wi = ins.filter(function (id) { return G.fib[id].f.role === 'w'; })[0], pi = ins.filter(function (id) { return G.fib[id].f.role === 'p'; })[0];
            [[wo, po], [wi, pi]].forEach(function (pr) {
              var a2 = pr[0] && fibEnd(pr[0], nid), b2 = pr[1] && fibEnd(pr[1], nid);
              if (a2 && b2) out.push('<path class="pv-loop pv-loop--span' + (brOnly ? ' is-br' : '') + '" d="M' + r1(a2.x) + ' ' + r1(a2.y) + ' L' + r1(b2.x) + ' ' + r1(b2.y) + '"/>');
            });
          }
          void p;
        });
      });
      $('#pv-loops').innerHTML = out.join('');
      $('#pv-levers').innerHTML = '';
      var rs = $('#pv-sels'); if (rs) rs.innerHTML = '';
      return;
    }
    $('#pv-loops').innerHTML = '';
    // tuyến tính: selector ở mỗi đầu (đầu sợi đi vào), cầu ở đầu phát (đầu sợi đi ra)
    var lv = [];
    (sim.groups || []).forEach(function (g) {
      [g.H, g.T].forEach(function (nid) {
        var e = g.end[nid]; if (!e) return;
        var inW = ProtModel.chanHops(sim, g, e.select && g.chans[e.select] ? e.select : (g.chans[1] ? 1 : +Object.keys(g.chans).filter(function (k) { return +k > 0; })[0]), nid), inP = ProtModel.chanHops(sim, g, 0, nid);
        var lastW = inW && inW[inW.length - 1], lastP = inP && inP[inP.length - 1];
        if (!lastW || !lastP || !lastW.fiber || !lastP.fiber) return;
        var cw = fibEnd(lastW.fiber.id, nid), cp = fibEnd(lastP.fiber.id, nid), p = G.pos[nid];
        var mx = (cw.x + cp.x) / 2 - p.x, my = (cw.y + cp.y) / 2 - p.y, ml = Math.sqrt(mx * mx + my * my) || 1;
        var piv = { x: p.x + mx / ml * (G.r + 3), y: p.y + my / ml * (G.r + 3) };
        var key = g.id + ':' + nid, target = e.select ? cp : cw;
        var L = pv.levers[key] || (pv.levers[key] = { x: target.x, y: target.y });
        L.tx = target.x; L.ty = target.y; L.px = piv.x; L.py = piv.y; L.on = !!e.select;
        // đầu dò ở hai đầu vào bộ chọn (SNC/I, SNC/N, SNC/S…): đỏ = thấy lỗi, xám gạch = có lỗi nhưng kiểu giám sát này không thấy
        var chW = e.select && g.chans[e.select] ? e.select : (g.chans[1] ? 1 : 0);
        [[chW, cw, 'W'], [0, cp, 'P']].forEach(function (pr) {
          var mp = (sim.mps || []).filter(function (m) { return m.kind === 'lin' && m.g === g && m.e === e && m.c === pr[0]; })[0];
          if (!mp || !sim.opts.monitoring) return;
          var st = mp.cond ? 'is-seen' : mp.miss ? 'is-miss' : '', tag = String(sim.opts.monitoring).replace(/^SNC\//, '');
          var px = pr[1].x + (pr[1].x - p.x) * 0.0, py = pr[1].y;
          var dx = (pr[1].x - p.x), dy = (pr[1].y - p.y), dl = Math.sqrt(dx * dx + dy * dy) || 1;
          px = pr[1].x + dx / dl * 17; py = pr[1].y + dy / dl * 17;
          lv.push('<g class="pv-probe ' + st + '"><rect x="' + r1(px - 12) + '" y="' + r1(py - 9) + '" width="24" height="18" rx="4"/><text x="' + r1(px) + '" y="' + r1(py + 4) + '">' + esc(tag) + '</text>' +
            (mp.miss ? '<text class="pv-probe-x" x="' + r1(px + 15) + '" y="' + r1(py - 7) + '">?</text>' : mp.cond ? '<text class="pv-probe-x" x="' + r1(px + 15) + '" y="' + r1(py - 7) + '">!</text>' : '') +
            '<title>' + esc('Đầu dò ' + sim.opts.monitoring + ' tại ' + nid + ' (' + g.svc[0].s.id + ', đường ' + pr[2] + '): ' + (mp.cond ? 'thấy ' + mp.cond.toUpperCase() + (mp.trig ? ' (' + mp.trig.id + ')' : '') : mp.miss ? 'không thấy ' + mp.miss.label : 'bình thường')) + '</title></g>');
        });
        if (e.cmd) {
          var ce = ProtModel.reqEntry(sc, e.cmd.role), cl = (ce ? ce.abbr : e.cmd.role.toUpperCase()) + (sc.kind === 'sncp' ? (e.cmd.ch ? '-P' : '-W') : '');
          lv.push('<g class="pv-cmdtag"><rect x="' + r1(piv.x - 22) + '" y="' + r1(piv.y - 24) + '" width="44" height="15" rx="4"/><text x="' + r1(piv.x) + '" y="' + r1(piv.y - 13) + '">' + esc(cl) + '</text><title>' + esc('Lệnh ' + cl + ' chỉ ép bộ chọn ' + g.svc[0].s.id + ' (chiều ' + e.far + '→' + nid + ')') + '</title></g>');
        }
        lv.push('<circle class="pv-ct pv-ct--w" cx="' + r1(cw.x) + '" cy="' + r1(cw.y) + '" r="3.5"/><circle class="pv-ct pv-ct--p" cx="' + r1(cp.x) + '" cy="' + r1(cp.y) + '" r="3.5"/>' +
          '<line class="pv-lever' + (e.select ? ' is-p' : '') + '" data-lever="' + esc(key) + '" x1="' + r1(piv.x) + '" y1="' + r1(piv.y) + '" x2="' + r1(L.x) + '" y2="' + r1(L.y) + '"/>' +
          '<circle class="pv-piv" cx="' + r1(piv.x) + '" cy="' + r1(piv.y) + '" r="4"><title>Bộ chọn (selector) tại ' + esc(nid) + ': ' + (e.select ? 'đang lấy P' : 'đang lấy W') + '</title></circle>');
        // cầu: đầu phát nối W và P (1+1: cố định; 1:n: khi bridge ≠ 0)
        var realBr = e.bridge > 0 && e.bridge <= g.n ? e.bridge : 0;
        var oW = ProtModel.chanHops(sim, g, realBr || 1, e.far), oP = ProtModel.chanHops(sim, g, 0, e.far);
        var fw = oW && oW[0] && oW[0].fiber, fp = oP && oP[0] && oP[0].fiber;
        var perm = (sc.arch || '1+1') === '1+1';
        if (fw && fp && (perm || realBr)) {
          var bw = fibEnd(fw.id, nid), bp = fibEnd(fp.id, nid);
          lv.push('<path class="pv-bridge' + (perm ? ' is-perm' : '') + '" d="M' + r1(bw.x) + ' ' + r1(bw.y) + ' L' + r1(bp.x) + ' ' + r1(bp.y) + '"><title>' + (perm ? 'Cầu cố định (1+1): tín hiệu gửi cả W và P' : 'Bắc cầu kênh ' + realBr + ' lên P') + '</title></path>');
        }
      });
    });
    $('#pv-levers').innerHTML = lv.join('');
    drawSels();
  }
  /** Bộ chọn SNCP: thẻ ở mỗi nút đầu thu, nhấp nháy khi vừa đổi làn hoặc bị ép lệnh. */
  function drawSels() {
    var box = $('#pv-sels'); if (!box) return;
    var sels = ProtModel.selectors(pv.sim), G = pv.geo, by = {}, cur = {}, h = 20, out = [];
    sels.forEach(function (v) { (by[v.node] = by[v.node] || []).push(v); cur[selKey(v)] = v.lane + (v.forced ? '!' : ''); });
    Object.keys(by).forEach(function (nid) {
      var p = G.pos[nid]; if (!p) return;
      out.push(selStack(by[nid], p.x, p.y, !(p.y > G.cy + 1 || G.linear), G.r + 5, h, 3, pv.selPrev));
    });
    box.innerHTML = out.join('');
    pv.selPrev = cur;
  }

  // ---------- lưu lượng (GD14g: chấm chạy dọc path ở animRun; dùng pointAt cho gói APS) ----------
  function pointAt(rp, d) {
    var L = rp.len, i = 1;
    while (i < L.length - 1 && L[i] < d) i++;
    var a = rp.pts[i - 1], b = rp.pts[i], seg = (L[i] - L[i - 1]) || 1, f = Math.max(0, Math.min(1, (d - L[i - 1]) / seg));
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, lane: rp.lanes[i] };
  }
  /** Trạng thái luồng theo từng chiều, gọn: "A→C P · C→A W" (+ "chuyển một chiều" khi lệch). */
  function dirSummary(dirs) {
    var t = dirs.map(function (d) { return d.from + '→' + d.to + ' ' + laneCh(d.lane) + (d.ok ? '' : ' ✕'); }).join(' · ');
    return t + (dirs.length > 1 && dirs[0].lane !== dirs[1].lane ? ' (chuyển một chiều)' : '');
  }
  function renderSvcs() {
    var sim = pv.sim, list = ProtModel.services(sim), sw = num((pv.sc.timers || {}).switchMs, 50) * 1000;
    $('#pv-svcs').innerHTML = list.map(function (x) {
      var st = sim.svc[x.id] || { outages: [] }, last = st.outages[st.outages.length - 1];
      var dw = [x.fwd, x.rev].filter(function (d) { return d.why === 'defect'; })[0];
      var state = x.up ? dirSummary(ProtModel.svcDirs(x)) : x.squelch ? 'squelch (AIS)' : x.extra && (x.fwd.why === 'preempt' || x.rev.why === 'preempt') ? 'bị ngắt (P đang bảo vệ)' : dw ? 'MẤT – vẫn ' + (dw.viaP ? 'trên P' : 'trên W') + ' nhưng hỏng (' + dw.trig + ', không được bảo vệ)' : 'MẤT';
      if (x.g) [x.g.H, x.g.T].forEach(function (nid) { var e = x.g.end[nid]; if (e && e.cmd && pv.sc.kind === 'sncp') { var ce = ProtModel.reqEntry(pv.sc, e.cmd.role); state += ' · bộ chọn tại ' + nid + ' bị ép ' + (ce ? ce.abbr : e.cmd.role) + (e.cmd.ch ? '-P' : '-W'); } });
      var downFor = !x.up && st.downAt != null ? sim.t - st.downAt : null;
      var outTxt = downFor != null ? 'đang mất ' + msAuto(downFor) : last ? 'gián đoạn lần trước ' + msAuto(last.t1 - last.t0) : 'chưa gián đoạn';
      var detect = lastDetect(), afterDet = last && detect != null && last.t1 >= detect ? last.t1 - detect : null;
      var badge = afterDet != null && !x.extra && noCommit() ? '<span class="chip pv-nocm" title="' + esc(noCommit()) + '">' + msAuto(afterDet) + ' sau phát hiện · không có cam kết 50 ms</span>'
        : afterDet != null && !x.extra ? (afterDet <= sw ? '<span class="pv-okb">' + OK_IC() + msAuto(afterDet) + ' sau phát hiện ≤ ' + fnum(sw / 1000) + ' ms</span>' : '<span class="pv-badb">' + BAD_IC() + msAuto(afterDet) + ' sau phát hiện &gt; ' + fnum(sw / 1000) + ' ms</span>') : '';
      return '<div class="pv-svc ' + (x.up ? 'is-up' : 'is-down') + (x.extra ? ' is-extra' : '') + (pv.routeSel === x.id ? ' is-sel' : '') + '" data-psvc="' + esc(x.id) + '" role="button" tabindex="0" title="' + esc(ProtModel.svcDirs(x).map(function (d) { return d.from + '→' + d.to + ': ' + (ProtModel.pathChain(d.segs).text || '—') + ' (' + laneCh(d.lane) + ')'; }).join(' · ') + ' · Bấm để làm nổi luồng này và đánh số chặng') + '"><span class="pv-svc-n"><i class="pv-swatch pv-sv' + svcIdx(x.id) + '"></i>' + esc(x.s.label || x.id) + (x.extra ? ' <small>(extra)</small>' : '') + '</span>' +
        '<span class="pv-svc-s">' + esc(state) + '</span><span class="pv-svc-o">' + esc(outTxt) + '</span>' + badge + pathHtml(x) + '</div>';
    }).join('');
  }
  /** Có extra traffic → cam kết 50 ms không áp dụng (G.841 §7.2.2 mục 1 cho vòng); trả câu giải thích hoặc ''. */
  function noCommit() {
    var sc = pv.sc; if (!sc || !(sc.services || []).some(function (s) { return s && s.kind === 'extra'; })) return '';
    return 'Cam kết 50 ms không áp dụng khi có extra traffic' + (ProtModel.isRing(sc.kind) ? ' (G.841 §7.2.2 mục 1)' : ' (phải gỡ extra traffic trước nên có thể lâu hơn)');
  }
  function lastDetect() {
    var m = pv.sim.marks, ep = -1;
    for (var i = m.length - 1; i >= 0; i--) { if (m[i].user && (m[i].type === 'fault' || m[i].type === 'cmd')) { ep = i; break; } }
    if (ep < 0) return null;
    for (var j = ep; j < m.length; j++) if (m[j].type === 'detect' || m[j].type === 'cmd') return m[j].t;
    return null;
  }

  // ---------- gói APS bay trên sợi ----------
  function animPkts() {
    var sim = pv.sim, g = $('#pv-pkts'); if (!g) return;
    if (!pv.sc.aps) { g.innerHTML = ''; return; }
    var t = curT(), per = num(pv.sc.aps.framePeriodUs, 125), acc = num(pv.sc.aps.acceptFrames, 3), out = [];
    sim.flights.forEach(function (f) {
      if (t < f.ts || t > f.tAcc + 40) return;
      var pts = []; f.hops.forEach(function (h) { var pp = h.fiber && fibFromTo(h.fiber, h.from); if (pp) pts.push(pp[0], pp[1]); });
      if (!pts.length) return;
      var rp = { pts: pts, lanes: pts.map(function () { return 'p'; }), len: [0] };
      for (var i = 1; i < pts.length; i++) rp.len.push(rp.len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      rp.total = rp.len[rp.len.length - 1];
      var frac = f.tArr > f.ts ? Math.min(1, (t - f.ts) / (f.tArr - f.ts)) : 1;
      var p = pointAt(rp, rp.total * frac), sub = '';
      if (t >= f.tArr) sub = t >= f.tAcc ? '✓' : Math.min(acc, Math.floor((t - f.tArr) / per) + 1) + '/' + acc;
      var w = Math.max(38, f.label.length * 7 + 10) + (sub ? 22 : 0);
      out.push('<g class="pv-pkt' + (f.long ? ' is-long' : '') + (t >= f.tAcc ? ' is-acc' : '') + '" transform="translate(' + r1(p.x) + ' ' + r1(p.y - 14) + ')"><rect class="pv-pkt-r" x="' + r1(-w / 2) + '" y="-9" width="' + r1(w) + '" height="17" rx="4"/>' +
        '<text class="pv-pkt-t" x="' + r1(sub ? -11 : 0) + '" y="4">' + esc(f.label) + '</text>' + (sub ? '<text class="pv-pkt-s" x="' + r1(w / 2 - 12) + '" y="4">' + esc(sub) + '</text>' : '') + '</g>');
    });
    g.innerHTML = out.join('');
  }
  function animLevers() {
    Object.keys(pv.levers).forEach(function (k) {
      var L = pv.levers[k], el = document.querySelector('#pv-levers [data-lever="' + (window.CSS && CSS.escape ? CSS.escape(k) : k) + '"]');
      if (!el || L.tx == null) return;
      L.x += (L.tx - L.x) * 0.18; L.y += (L.ty - L.y) * 0.18;
      el.setAttribute('x2', r1(L.x)); el.setAttribute('y2', r1(L.y));
    });
  }

  // ---------- thẻ byte APS ----------
  function apsChannels() {
    var sim = pv.sim, out = [];
    if (ProtModel.isRing(pv.sc.kind)) {
      sim.topo.ring.order.forEach(function (nid) {
        SIDES.forEach(function (s) {
          var sd = ProtModel.rside(sim, nid, s); if (!sd) return;
          out.push({ key: nid + '>' + s, node: nid, to: sd.nb, tx: sim.rs[nid].tx[s], rx: sim.rs[nid].rx[s], ring: true });
        });
      });
    } else (sim.groups || []).forEach(function (g) {
      [g.H, g.T].forEach(function (nid) { var e = g.end[nid]; out.push({ key: e.key, node: nid, to: e.far, tx: e.tx, rx: e.rx, ring: false, e: e }); });
    });
    return out;
  }
  function renderAps() {
    var box = $('#pv-aps'), sim = pv.sim, sc = pv.sc; if (!box) return;
    if (!sc.aps) {
      box.innerHTML = '<p class="pv-note">' + esc(sc.short || sc.name) + ' không dùng kênh APS: mỗi đầu thu tự so sánh hai đường và bộ chọn tự chuyển. Trạng thái bộ chọn: ' +
        (sim.groups || []).map(function (g) { return [g.H, g.T].map(function (n) { return '<b>' + esc(n) + '</b> ' + (g.end[n].select ? 'lấy P' : 'lấy W'); }).join(', '); }).join('; ') + '.</p>';
      return;
    }
    var prevBits = pv.prevBits || {}, nowBits = {};
    box.innerHTML = apsChannels().map(function (c) {
      var h = sim.hist[c.key], last = h && h[h.length - 1];
      if (sim.down[c.node]) return '<div class="pv-apc is-down"><div class="pv-apc-h"><b>' + esc(c.node) + '</b> → ' + esc(c.to) + '</div><p class="muted">Nút hỏng: không phát.</p></div>';
      if (!last) return '';
      var bytesHtml = (sc.aps.bytes || []).map(function (b) {
        var flat = last.flat[b.abbr] || '', pos = 0;
        var cells = (b.fields || []).map(function (f, fi) {
          var bits = flat.substr(pos, f.bits), k = c.key + ':' + b.abbr + ':' + pos; pos += f.bits;
          nowBits[k] = bits;
          var changed = prevBits[k] != null && prevBits[k] !== bits;
          return '<span class="pv-fld pv-fk-' + esc(fieldKey(f, b)) + (changed ? ' is-chg' : '') + '" data-ctfree="' + esc(c.key) + '" data-ctgo="' + esc(b.abbr) + ':' + fi + '" role="button" tabindex="0" title="Bấm để mở bảng mã · ' + esc(fieldPlain(f) + ' · ' + f.name + (f.desc ? ': ' + f.desc : '')) + '"><span class="pv-bits">' + esc(bits) + '</span><span class="pv-fa">' + esc(f.abbr || f.name) + '</span></span>';
        }).join('');
        return '<div class="pv-byte"><span class="pv-bn">' + esc(b.abbr) + '</span>' + cells + '</div>';
      }).join('');
      var dir = c.ring ? (c.tx && c.tx.path === 'long' ? 'đường dài' : 'đường ngắn') : 'qua đường P';
      var rxTxt = c.rx ? (c.ring ? ProtModel.decodeRing(sim, c.rx) : ProtModel.decodeLinear(sim, { req: c.rx.role, ch: c.rx.ch, bridged: c.rx.bridged })) : (c.ring || sc.aps ? 'không nhận được (lỗi hoặc chưa đủ khung)' : '');
      var fwc = c.ring && last.tx && last.tx.src != null && last.tx.src !== ProtModel.nodeNum(sim.topo, c.node) ? { writer: ProtModel.nodeByNum(sim.topo, last.tx.src) || last.tx.src, dest: ProtModel.nodeByNum(sim.topo, last.tx.dest) || last.tx.dest } : null;
      return '<div class="pv-apc' + (last.t === sim.t && sim.t > 0 ? ' is-new' : '') + (fwc ? ' is-fwd' : '') + '"><div class="pv-apc-h">' + (fwc ? '<b>' + esc(c.node) + '</b> ↪ chuyển tiếp → ' + esc(c.to) + ' <span class="muted">· byte do ' + esc(fwc.writer) + ' viết cho ' + esc(fwc.dest) + '</span>' : '<b>' + esc(c.node) + '</b> phát → ' + esc(c.to)) + ' <span class="muted">· ' + esc(dir) + '</span></div>' +
        bytesHtml + '<div class="pv-dec">' + esc(last.dec) + '</div>' +
        '<div class="pv-rx muted">nhận từ ' + esc(c.to) + ': ' + esc(rxTxt) + '</div></div>';
    }).join('');
    pv.prevBits = nowBits;
  }

  // ---------- dòng thời gian + nhật ký ----------
  function episodeStart() {
    var m = pv.sim.marks;
    for (var i = m.length - 1; i >= 0; i--) if (m[i].user) return { i: i, t: m[i].t };
    return null;
  }
  function renderTimeline() {
    var box = $('#pv-tl'), sim = pv.sim; if (!box) return;
    var ep = episodeStart();
    if (!ep) { box.innerHTML = '<p class="muted pv-note">Chưa có lỗi. Bấm một sợi trên sơ đồ (hoặc “Cắt nhanh”) để bắt đầu; đồng hồ chạy chậm để thấy từng mốc.</p>'; return; }
    var marks = sim.marks.slice(ep.i).filter(function (m) { return ['fault', 'repair', 'cmd', 'detect', 'holdoff', 'tx', 'rx', 'bridge', 'switch', 'restore', 'lost', 'wtr', 'clear'].indexOf(m.type) >= 0; });
    var t0 = ep.t, det = null;
    marks.forEach(function (m) { if (det == null && (m.type === 'detect' || m.type === 'cmd')) det = m.t; });
    var sw = num((pv.sc.timers || {}).switchMs, 50) * 1000;
    var lastT = marks.reduce(function (a, m) { return Math.max(a, m.t < t0 + 3e6 ? m.t : a); }, t0);
    var span = Math.max(sw + (det != null ? det - t0 : 0) + 6000, Math.min(Math.max(sim.t, lastT) - t0, 2e6) + 3000);
    var rows = ['Sự kiện'], nodes = pv.sc.topology.nodes.map(function (n) { return n.id; }).filter(function (n) { return marks.some(function (m) { return m.node === n; }); });
    rows = rows.concat(nodes).concat(['Dịch vụ']);
    var L = 118, R = 16, Wt = 1000, rowH = 24, top = 26, H = top + rows.length * rowH + 10;
    function X(t) { return L + Math.max(0, Math.min(1, (t - t0) / span)) * (Wt - L - R); }
    var o = ['<svg class="pv-tlsvg" viewBox="0 0 ' + Wt + ' ' + H + '" role="img" aria-label="Dòng thời gian chuyển mạch">'];
    var stepMs = niceStep(span / 1000 / 8);
    for (var v = 0; v <= span / 1000 + 1e-9; v += stepMs) {
      var x = X(t0 + v * 1000);
      o.push('<line class="pv-tg" x1="' + r1(x) + '" y1="' + (top - 6) + '" x2="' + r1(x) + '" y2="' + (H - 8) + '"/><text class="pv-tgl" x="' + r1(x) + '" y="' + (top - 10) + '">' + fnum(v, 3) + '</text>');
    }
    rows.forEach(function (r, i) { o.push('<text class="pv-trl" x="' + (L - 8) + '" y="' + (top + i * rowH + 16) + '">' + esc(r === 'Sự kiện' || r === 'Dịch vụ' ? r : 'Nút ' + r) + '</text>'); });
    if (det != null) {
      var xl = X(det + sw);
      o.push('<line class="pv-tlim" x1="' + r1(xl) + '" y1="' + (top - 4) + '" x2="' + r1(xl) + '" y2="' + (H - 8) + '"/><text class="pv-tliml" x="' + r1(Math.min(xl, Wt - 60)) + '" y="' + (H - 1) + '">' + fnum(sw / 1000) + ' ms sau phát hiện' + (noCommit() ? ' (tham khảo)' : '') + '</text>');
    }
    // thanh gián đoạn dịch vụ
    var ry = top + (rows.length - 1) * rowH;
    Object.keys(sim.svc).forEach(function (id) {
      var s = sim.svc[id];
      s.outages.concat(s.downAt != null ? [{ t0: s.downAt, t1: sim.t, open: true }] : []).forEach(function (oo) {
        if (oo.t1 < t0) return;
        o.push('<rect class="pv-tout" x="' + r1(X(Math.max(t0, oo.t0))) + '" y="' + (ry + 5) + '" width="' + r1(Math.max(2, X(oo.t1) - X(Math.max(t0, oo.t0)))) + '" height="' + (rowH - 10) + '"><title>' + esc(id + ': mất ' + msAuto(oo.t1 - oo.t0)) + '</title></rect>');
      });
    });
    var TY = { fault: 'f', repair: 'r', cmd: 'c', detect: 'd', holdoff: 'h', tx: 't', rx: 'x', bridge: 'b', switch: 's', restore: 'o', lost: 'l', wtr: 'w', clear: 'r' };
    marks.forEach(function (m) {
      var ri = m.node ? rows.indexOf(m.node) : (m.type === 'restore' || m.type === 'lost' ? rows.length - 1 : 0);
      if (ri < 0) ri = 0;
      var y = top + ri * rowH + 12, x2 = X(m.t);
      o.push('<g class="pv-tm pv-tm-' + TY[m.type] + '"><circle cx="' + r1(x2) + '" cy="' + y + '" r="' + (m.type === 'tx' || m.type === 'rx' ? 3 : 5) + '"/><title>' + esc(ms(m.t - t0) + ' ms · ' + (m.node ? m.node + ': ' : '') + m.text) + '</title></g>');
    });
    if (sim.t >= t0 && sim.t <= t0 + span) o.push('<line class="pv-tnow" x1="' + r1(X(sim.t)) + '" y1="' + (top - 6) + '" x2="' + r1(X(sim.t)) + '" y2="' + (H - 8) + '"/>');
    o.push('</svg>');
    box.innerHTML = (noCommit() ? '<p class="pv-note pv-small">' + ic('triangle-alert', 13) + ' ' + esc(noCommit()) + '. Vạch ' + fnum(sw / 1000) + ' ms chỉ để tham khảo.</p>' : '') + '<div class="pv-tlwrap">' + o.join('') + '</div><div class="pv-tlkey">' +
      [['f', 'lỗi'], ['d', 'phát hiện'], ['h', 'hold-off'], ['t', 'phát APS'], ['x', 'nhận APS'], ['b', 'bắc cầu / chuyển thẳng'], ['s', 'chuyển mạch'], ['o', 'lưu lượng chạy lại'], ['l', 'mất lưu lượng'], ['w', 'WTR']]
        .filter(function (k) { return k[0] !== 't' && k[0] !== 'x' || pv.sc.aps; })
        .map(function (k) { return '<span class="pv-tm pv-tm-' + k[0] + '"><svg width="12" height="12" aria-hidden="true"><circle cx="6" cy="6" r="5"/></svg>' + esc(k[1]) + '</span>'; }).join('') + '</div>';
  }
  function niceStep(x) { var p = Math.pow(10, Math.floor(Math.log10(Math.max(x, 1e-6)))), m = x / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }
  function renderLog() {
    var ol = $('#pv-log'), sim = pv.sim; if (!ol) return;
    var ep = episodeStart(), t0 = ep ? ep.t : 0;
    var list = sim.marks.slice(-160);
    ol.innerHTML = list.length ? list.map(function (m) {
      return '<li class="pv-lg-' + m.type + (m.preempt ? ' pv-lg-preempt' : '') + '"><span class="pv-lt">' + (m.t >= t0 ? '+' : '') + esc(ms(m.t - t0)) + ' ms</span>' + (m.node ? '<b>' + esc(m.node) + '</b> ' : '') + (m.preempt && m.type === 'info' ? '<span class="pv-preb">⚔</span> ' : '') + esc(m.text) + '</li>';
    }).join('') : '<li class="muted">Chưa có sự kiện.</li>';
    ol.scrollTop = ol.scrollHeight;
  }

  // ---------- bảng ưu tiên ----------
  function reqTableHtml(sc) {
    var rq = sc.requests || [], st = sc.status || [];
    return '<section class="card" id="pv-sec-rq" aria-labelledby="pv-rq-t"><div class="section-title"><h2 id="pv-rq-t">Bảng yêu cầu theo ưu tiên</h2><span class="muted">trên cao = ưu tiên cao; dòng tô = yêu cầu đang thắng trong mạng</span></div>' +
      '<div class="tbl-wrap"><table class="values pv-rq"><thead><tr><th>#</th>' + (sc.aps ? '<th>Mã</th>' : '') + '<th>Viết tắt</th><th>Tên</th><th>Nguồn</th><th>Đang có tại</th></tr></thead><tbody>' +
      rq.map(function (r, i) {
        return '<tr data-preq="' + i + '"><td>' + (i + 1) + '</td>' + (sc.aps ? '<td class="mono">' + esc(r.code || '') + '</td>' : '') + '<td><b>' + esc(r.abbr) + '</b>' + (r.scope ? ' <span class="chip">' + esc(r.scope) + '</span>' : '') + '</td><td>' + esc(r.name || '') +
          (r.desc ? '<div class="muted pv-small">' + esc(r.desc) + '</div>' : '') + '</td><td>' + esc(ORIGIN_VI[r.origin] || r.origin || '') + '</td><td class="pv-at" data-pat="' + i + '"></td></tr>';
      }).join('') + '</tbody></table></div>' +
      (st.length ? '<h3 class="pv-h3">Trạng thái (K2 bit 6–8 / chế độ)</h3><div class="tbl-wrap"><table class="values pv-st"><thead><tr><th>Mã</th><th>Viết tắt</th><th>Tên</th><th>Đang phát tại</th></tr></thead><tbody>' +
        st.map(function (s, i) { return '<tr data-pstat="' + i + '"><td class="mono">' + esc(s.code) + '</td><td><b>' + esc(s.abbr) + '</b></td><td>' + esc(s.name || '') + (s.desc ? '<div class="muted pv-small">' + esc(s.desc) + '</div>' : '') + '</td><td class="pv-at" data-psat="' + i + '"></td></tr>'; }).join('') +
        '</tbody></table></div>' : '') + '</section>';
  }
  function markReqs() {
    var sim = pv.sim, sc = pv.sc, rq = sc.requests || [], at = {}, sat = {}, best = Infinity;
    function addAt(entry, nid) { if (!entry) return; var i = rq.indexOf(entry); if (i < 0) return; (at[i] = at[i] || []).indexOf(nid) < 0 && at[i].push(nid); }
    if (ProtModel.isRing(sc.kind)) {
      Object.keys(sim.rs).forEach(function (nid) {
        var N = sim.rs[nid]; if (sim.down[nid]) return;
        SIDES.forEach(function (s) {
          var t = N.tx[s]; if (!t) return;
          if (N.mode !== 'pass' && N.mode !== 'kpass') addAt(ProtModel.reqEntry(sc, t.req, t.scope), nid);
          var se = ProtModel.statusEntry(sc, t.status); if (se) { var k = (sc.status || []).indexOf(se); (sat[k] = sat[k] || []).indexOf(nid) < 0 && sat[k].push(nid); }
        });
      });
    } else (sim.groups || []).forEach(function (g) {
      [g.H, g.T].forEach(function (nid) {
        var e = g.end[nid]; if (!e || sim.down[nid]) return;
        var w = e.txReq || e.lastWin; if (w) addAt(ProtModel.reqEntry(sc, w.role), nid);
      });
    });
    Object.keys(at).forEach(function (i) { var r = rq[i]; if (r.role !== 'nr' && r.role !== 'rr') best = Math.min(best, +i); });
    // GD14i: lần chiếm quyền gần nhất trong đợt sự cố hiện tại → tô dòng thắng / thua
    var ep = episodeStart(), lp = null;
    for (var mi = sim.marks.length - 1; mi >= (ep ? ep.i : 0) && !lp; mi--) { var mk = sim.marks[mi]; if (mk.preempt && mk.type === 'info') lp = mk; }
    var iW = lp ? rq.indexOf(ProtModel.reqEntry(sc, lp.preempt.win.role, lp.preempt.win.scope)) : -1, iL = lp ? rq.indexOf(ProtModel.reqEntry(sc, lp.preempt.lose.role, lp.preempt.lose.scope)) : -1;
    $$('#view-prot [data-preq]').forEach(function (tr) {
      var i = +tr.getAttribute('data-preq');
      tr.classList.toggle('is-hit', i === best); tr.classList.toggle('is-act', !!at[i] && i !== best);
      tr.classList.toggle('is-pwin', i === iW && iW >= 0); tr.classList.toggle('is-plose', i === iL && iL >= 0);
      if (i === iW || i === iL) tr.title = (i === iW ? '⚔ thắng' : 'thua') + ' trong lần chiếm quyền gần nhất: ' + lp.text; else tr.removeAttribute('title');
      var td = tr.querySelector('[data-pat]'); if (td) td.textContent = at[i] ? at[i].join(', ') : '';
    });
    $$('#view-prot [data-pstat]').forEach(function (tr) {
      var i = +tr.getAttribute('data-pstat'), on = sat[i] && (sc.status[i].role !== 'idle');
      tr.classList.toggle('is-act', !!on);
      var td = tr.querySelector('[data-psat]'); if (td) td.textContent = sat[i] ? sat[i].join(', ') : '';
    });
  }

  // ---------- bước đang diễn ra ----------
  var PHASE_RE = {
    normal: /bình thường|luôn gửi|NR|rỗi|cầu cố định/i,
    detect: /phát hiện|LOS|AIS|đứt|hỏng|SF|SD/i,
    aps: /gửi|K1|K2|APS|yêu cầu|trao/i,
    bridge: /bắc cầu|bridge|chuyển thẳng|pass|Br\b/i,
    switch: /chuyển|chọn|selector|Br&Sw|switch|vòng lại/i,
    restore: /khôi phục|chạy lại|sống|đi vòng|kênh bảo vệ|đi C|sang P|qua P|xong/i,
    wtr: /WTR|sửa|trở về|revert|DNR/i
  };
  function phase() {
    var sim = pv.sim, ep = episodeStart();
    if (!ep) return 'normal';
    var ms2 = sim.marks.slice(ep.i), last = 'detect';
    var order = ['detect', 'aps', 'bridge', 'switch', 'restore', 'wtr'];
    var map = { fault: 'detect', holdoff: 'detect', detect: 'detect', tx: 'aps', rx: 'aps', bridge: 'bridge', switch: 'switch', restore: 'restore', wtr: 'wtr', repair: 'wtr', clear: 'wtr', cmd: 'aps' };
    ms2.forEach(function (m) { var p = map[m.type]; if (p && order.indexOf(p) >= order.indexOf(last)) last = p; });
    if (ms2[0].type === 'repair' && last === 'detect') last = 'wtr';
    return last;
  }
  function markSteps() {
    var lis = $$('#pv-steps li'); if (!lis.length) return;
    var ph = phase(), re = PHASE_RE[ph], hit = -1;
    var prefer = { normal: 0, detect: 0.2, aps: 0.35, bridge: 0.5, switch: 0.6, restore: 0.75, wtr: 0.95 }[ph] * (lis.length - 1);
    var bestD = Infinity;
    var wtrRe = /WTR|sửa xong|sửa W|lành|hết giờ/i;
    lis.forEach(function (li, i) {
      var tx = li.textContent;
      if (ph !== 'wtr' && wtrRe.test(tx)) return; // chưa sửa thì không tô bước khôi phục/WTR
      if (re.test(tx)) { var d = Math.abs(i - prefer); if (d < bestD) { bestD = d; hit = i; } }
    });
    if (hit < 0) hit = Math.round(prefer);
    lis.forEach(function (li, i) { li.classList.toggle('is-on', i === hit && !!episodeStart()); li.classList.toggle('is-past', i < hit && !!episodeStart()); });
  }

  // ---------- điều khiển ----------
  function ctlHtml(sc) {
    var o = pv.opts, t = sc.timers || {}, mon = sc.monitoring;
    var seg = function (name, list, cur, label) {
      return '<div class="pv-ctl-row"><span class="toolbar-label">' + label + '</span><span class="seg-group" role="group" aria-label="' + esc(label.replace(/<[^>]+>/g, '')) + '">' + list.map(function (x) {
        return '<button type="button" class="seg-btn' + (x.v === cur ? ' is-on' : '') + '" data-popt="' + name + '" data-pval="' + esc(x.v) + '" aria-pressed="' + (x.v === cur) + '"' + (x.title ? ' title="' + esc(x.title) + '"' : '') + '>' + esc(x.l) + '</button>';
      }).join('') + '</span></div>';
    };
    var html = '<section class="card pv-s-ctl" id="pv-sec-ctl" aria-labelledby="pv-ctl-t"><div class="section-title"><h2 id="pv-ctl-t">Điều khiển</h2><span class="muted">đổi chế độ sẽ đặt lại mô phỏng</span></div><div class="pv-ctl">';
    if ((sc.direction || []).length) html += seg('direction', sc.direction.map(function (d) { return { v: d, l: d === 'bi' ? 'Hai chiều (bi)' : 'Một chiều (uni)', title: d === 'bi' ? 'Hai đầu cùng chuyển, phối hợp bằng APS' : 'Mỗi đầu thu tự chuyển' }; }), o.direction, 'Chiều');
    var ra = (sc.revertive && sc.revertive.allowed) || [];
    if (ra.length) html += seg('revertive', ra.map(function (r) { return { v: r, l: r === 'revertive' ? 'Quay về W (revertive)' : 'Giữ trên P (non-revertive)' }; }), o.revertive, 'Sau khi sửa');
    if (mon && (mon.types || []).length) html += seg('monitoring', mon.types.map(function (m) { return { v: m.id, l: m.id, title: (m.name || '') + (m.desc ? ': ' + m.desc : '') }; }), o.monitoring, 'Giám sát');
    var ho = t.holdOffMs || { min: 0, max: 10000, step: 100 }, wt = t.wtrS || { min: 300, max: 720 };
    if (num(ho.max, 0) > num(ho.min, 0)) html += '<div class="pv-ctl-row"><label class="toolbar-label" for="pv-ho">' + term('hold-off', 'Hold-off') + '</label><input type="range" id="pv-ho" data-prange="holdOffMs" min="' + num(ho.min, 0) + '" max="' + num(ho.max, 10000) + '" step="' + num(ho.step, 100) + '" value="' + o.holdOffMs + '"><output id="pv-ho-v">' + fnum(o.holdOffMs) + ' ms</output></div>';
    if (sc.revertive && ra.indexOf('revertive') >= 0) html += '<div class="pv-ctl-row"><label class="toolbar-label" for="pv-wtr">' + term('WTR') + '</label><input type="range" id="pv-wtr" data-prange="wtrS" min="' + num(wt.min, 300) + '" max="' + num(wt.max, 720) + '" step="' + num(wt.step, 30) + '" value="' + o.wtrS + '"><output id="pv-wtr-v">' + fnum(o.wtrS) + ' s</output><span class="muted pv-small">thời gian chờ dài được tua nhanh</span></div>';
    if (t.note) html += '<p class="muted pv-small">' + esc(t.note) + '</p>';
    html += '</div>' + cmdHtml(sc) + '</section>';
    return html;
  }
  function cmdHtml(sc) {
    var cmds = (sc.commands || []).filter(Boolean); if (!cmds.length) return '';
    var ring = ProtModel.isRing(sc.kind), sim = pv.sim;
    var nodes = ring ? sc.topology.nodes.map(function (n) { return n.id; }) : (sim.groups || []).reduce(function (a, g) { [g.H, g.T].forEach(function (x) { if (a.indexOf(x) < 0) a.push(x); }); return a; }, []);
    var sel = pv.cmdNode && nodes.indexOf(pv.cmdNode) >= 0 ? pv.cmdNode : nodes[0];
    pv.cmdNode = sel;
    var tgt = '';
    if (ring) {
      tgt = '<label class="toolbar-label" for="pv-cside">về phía</label><select id="pv-cside" class="pv-sel">' + SIDES.map(function (s) { var sd = ProtModel.rside(sim, sel, s); return sd ? '<option value="' + s + '">' + esc(sd.nb + ' (nhịp ' + sd.link.id + ')') + '</option>' : ''; }).join('') + '</select>';
    } else {
      var gs = (sim.groups || []).filter(function (g) { return g.end[sel]; });
      if (sc.kind === 'sncp' || gs.length > 1) {
        tgt = '<label class="toolbar-label" for="pv-csvc">bộ chọn</label><select id="pv-csvc" class="pv-sel">' + gs.map(function (g) {
          var e = g.end[sel], sv = g.svc[0].s;
          return '<option value="' + esc(sv.id) + '">' + esc(sv.id + ' · ' + (sv.label || sv.id) + ' (chiều ' + e.far + '→' + sel + ')') + '</option>';
        }).join('') + '</select><span class="muted pv-small">lệnh chỉ ép bộ chọn này; luồng chỉ đi xuyên nút không có bộ chọn ở đây</span>';
      }
      var n = (sim.groups[0] || { n: 1 }).n;
      if (n > 1) { var opts = ''; for (var c = 1; c <= n; c++) opts += '<option value="' + c + '">W' + c + '</option>'; tgt = '<label class="toolbar-label" for="pv-cch">kênh</label><select id="pv-cch" class="pv-sel">' + opts + '</select>'; }
    }
    return '<div class="pv-cmds"><h3 class="pv-h3">Lệnh ngoài</h3><div class="pv-ctl-row"><label class="toolbar-label" for="pv-cnode">tại nút</label><select id="pv-cnode" class="pv-sel">' +
      nodes.map(function (x) { return '<option value="' + esc(x) + '"' + (x === sel ? ' selected' : '') + '>' + esc(nodeLabel(x)) + '</option>'; }).join('') + '</select>' + tgt + '</div><div class="pv-ctl-row">' +
      cmds.map(function (c, i) { return '<button type="button" class="btn-ghost btn-sm" data-pcmd="' + i + '" title="' + esc(c.desc || '') + '">' + esc(c.label || c.role) + '</button>'; }).join('') + '</div></div>';
  }

  // ---------- ví dụ chuẩn ----------
  function examplesHtml(sc) {
    var exs = sc.examples || []; if (!exs.length) return '';
    return '<section class="card" id="pv-sec-ex" aria-labelledby="pv-ex-t"><div class="section-title"><h2 id="pv-ex-t">Ví dụ chuẩn</h2><span class="muted">bộ máy chạy trước và đối chiếu chuỗi byte mong đợi theo chuẩn</span></div><div class="pv-exs">' +
      exs.map(function (ex) {
        var r = pv.exRes[ex.id] || { checks: [] }, all = r.checks.length && r.checks.every(function (c) { return c.ok; });
        return '<article class="pv-ex"><div class="pv-ex-h"><h3>' + esc(ex.title || ex.id) + '</h3><span class="' + (r.error ? 'pv-badb' : all ? 'pv-okb' : 'pv-badb') + '">' + (r.error ? BAD_IC() + 'lỗi bộ máy' : all ? OK_IC() + 'khớp ' + r.checks.length + '/' + r.checks.length : BAD_IC() + 'khớp ' + r.checks.filter(function (c) { return c.ok; }).length + '/' + r.checks.length) + '</span>' +
          '<button type="button" class="btn-ghost btn-sm pv-exstep" data-pexstep="' + esc(ex.id) + '">' + icl('list-ordered', 'Xem từng bước', 14) + '</button><button type="button" class="btn-ghost btn-sm" data-pex="' + esc(ex.id) + '">' + icl('play', 'Chạy trên sơ đồ', 14) + '</button></div>' +
          (ex.desc ? '<p class="pv-small">' + esc(ex.desc) + '</p>' : '') +
          '<p class="pv-small muted">Sự kiện: ' + (ex.events || []).map(function (e) { return fnum(num(e.atMs, 0)) + ' ms ' + evText(e); }).join('; ') + (ex.setup ? ' · cấu hình: ' + Object.keys(ex.setup).map(function (k) { return k + '=' + ex.setup[k]; }).join(', ') : '') + '</p>' +
          '<div class="tbl-wrap"><table class="values pv-ext"><thead><tr><th></th><th>Nút</th><th>Hướng</th><th>Mong đợi</th><th>Bộ máy</th></tr></thead><tbody>' +
          r.checks.map(function (c) {
            var e = c.e, g = c.got || {};
            var want = e.bytes ? Object.keys(e.bytes).map(function (b) { return b + ' ' + e.bytes[b]; }).join(' · ') : '';
            var got = g.bytes && e.bytes ? Object.keys(e.bytes).map(function (b) { return b + ' ' + (g.bytes[b] || '—'); }).join(' · ') : '';
            return '<tr class="' + (c.ok ? 'is-ok' : 'is-bad') + '"><td>' + (c.ok ? ic('check', 14, 'khớp') : ic('x', 14, 'không khớp')) + '</td><td>' + esc(e.node) + '</td><td>' + esc([e.path === 'long' ? 'đường dài' : e.path === 'short' ? 'đường ngắn' : '', e.to != null ? '→ ID ' + e.to : ''].filter(Boolean).join(' ')) + '</td>' +
              '<td><span class="mono">' + esc(want) + '</span>' + (e.state ? ' <span class="chip">' + esc(STATE_VI[e.state] || e.state) + '</span>' : '') + (e.note ? '<div class="muted pv-small">' + esc(e.note) + '</div>' : '') + '</td>' +
              '<td><span class="mono">' + esc(got) + '</span>' + (g.state ? ' <span class="chip">' + esc(STATE_VI[g.state] || g.state) + '</span>' : '') + (g.t != null ? ' <span class="muted pv-small">t = ' + esc(ms(g.t)) + ' ms</span>' : '') + (c.why ? '<div class="pv-small pv-why">' + esc(c.why) + '</div>' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>' +
          (ex.result ? '<p class="pv-small"><b>Kết quả:</b> ' + esc(ex.result) + '</p>' : '') + (ex.source ? '<p class="muted pv-small">Nguồn: ' + esc(ex.source) + '</p>' : '') + '</article>';
      }).join('') + '</div></section>';
  }
  function evText(e) {
    var T = { cut: 'cắt', repair: 'sửa', sd: 'SD', 'clear-sd': 'hết SD', 'node-fail': 'hỏng nút', 'node-repair': 'sửa nút', cmd: 'lệnh' }[e.type] || e.type;
    var tgt = e.fiber ? 'sợi ' + e.fiber : e.link ? 'nhịp ' + e.link : '';
    if (e.type === 'cmd' && e.cmd) tgt = ((ProtModel.reqEntry(pv.sc, e.cmd.role, e.cmd.scope) || {}).abbr || e.cmd.role) + (e.link ? ' nhịp ' + e.link : '');
    return T + ' ' + [tgt, e.node ? 'tại ' + e.node : ''].filter(Boolean).join(' ');
  }

  // =====================================================================
  // Chế độ "Từng bước" (GD14b): sơ đồ tuần tự + thẻ bước + lưu đồ quyết định + sơ đồ mạng thu nhỏ
  // Nguồn bước = sim.trace của ProtModel (bộ máy tự ghi nhánh lưu đồ đã đi; UI không đoán).
  // =====================================================================
  var ROW = 30, ROW_MINOR = 9, TIME_W = 52;
  var YES_VI = { yes: 'Có', no: 'Không', span: 'span', ring: 'ring' };

  /** Khoá màu của nhóm bit: K2 "channel" (byte không có request) là số kênh đã bắc cầu → cùng màu bridged. */
  function fieldKey(f, b) {
    var hasReq = ((b && b.fields) || []).some(function (x) { return x.field === 'request'; });
    return f.field === 'channel' && !hasReq ? 'bridged' : (f.field || 'reserved');
  }
  function fieldPlain(f) { return f.plain || f.name || f.abbr || f.field; }
  function reqInfo(val, ring) {
    var r = ring ? ProtModel.reqEntry(pv.sc, val.req, val.scope) : ProtModel.reqEntry(pv.sc, val.req);
    return { abbr: r ? r.abbr : String(val.req || '').toUpperCase(), text: r ? (r.plain || r.name || r.abbr) : String(val.req || '') };
  }
  function statInfo(role) { var s = ProtModel.statusEntry(pv.sc, role); return s ? { abbr: s.abbr, text: s.plain || s.name || s.abbr, role: s.role } : null; }
  function nodeName(sim, k) { return ProtModel.nodeByNum(sim.topo, k) || ('ID ' + k); }
  function extraCh(sim) { return sim.groups && sim.groups[0] && sim.groups[0].extraCh; }
  function valuesHit(f, bits) { return (f.values || []).filter(function (v) { return ProtModel.flat(v.v) === bits; })[0] || null; }
  /** Nghĩa đời thường của một nhóm bit (giá trị cụ thể ở bước này). */
  function fieldMeaning(sim, f, b, val, ring, bits) {
    var key = fieldKey(f, b), x = extraCh(sim), vh = valuesHit(f, bits);
    switch (key) {
      case 'request': return reqInfo(val, ring).text;
      case 'channel': return val.ch === 0 ? 'kênh 0: không xin kênh nào' : x && val.ch === x ? 'kênh ' + val.ch + ': extra traffic' : 'xin cho kênh làm việc ' + val.ch;
      case 'reqsig': return val.ch === 0 ? 'tín hiệu 0 (không có)' : x && val.ch === x ? 'extra traffic' : 'xin cho tín hiệu ' + val.ch;
      case 'bridged': return !val.bridged ? 'chưa bắc cầu kênh nào' : x && val.bridged === x ? 'P đang mang extra traffic' : 'kênh ' + val.bridged + ' đã có trên P';
      case 'dest': return nodeName(sim, val.src) + ' gửi cho: ' + nodeName(sim, val.dest);
      case 'src': return 'người viết: ' + nodeName(sim, val.src);
      case 'path': return vh && vh.plain ? vh.plain : val.path === 'long' ? 'đường dài (vòng kia)' : 'đường ngắn (thẳng)';
      case 'status': { var s = statInfo(val.status); return s ? s.text : vh ? (vh.plain || vh.m) : bits; }
      case 'reserved': return '';
      default: return vh ? (vh.plain || vh.m) : bits;
    }
  }
  function encodeFor(sim, val, ring) { return ring ? ProtModel.encodeRing(sim, val) : ProtModel.encodeLinear(sim, val); }
  /** Byte vòng do nút khác viết, nút này chỉ chuyển tiếp (pass-through): { writer, dest } hoặc null. */
  function fwdOf(sim, x) {
    if (!x || !x.val || !ProtModel.isRing(pv.sc.kind) || x.val.src == null) return null;
    if (x.val.src === ProtModel.nodeNum(sim.topo, x.from)) return null;
    return { writer: nodeName(sim, x.val.src), dest: nodeName(sim, x.val.dest) };
  }
  /** Hàng xóm phía bên kia mà nút chuyển tiếp nhận byte này về. */
  function fwdFrom(sim, x) { var sd = ProtModel.rside(sim, x.from, x.side === 'cw' ? 'ccw' : 'cw'); return sd ? sd.nb : '?'; }
  /** Phía nhận làm gì với byte này (vòng): dest = mình → xử lý; khác → chỉ xét để chuyển tiếp hoặc bỏ qua. */
  function rxFate(sim, x) {
    if (!x || !x.val || !ProtModel.isRing(pv.sc.kind) || x.tAcc == null) return '';
    var me = ProtModel.nodeNum(sim.topo, x.to), dn = nodeName(sim, x.val.dest);
    if (x.val.dest === me) return x.to + ' nhận: đích = ' + dn + ' là chính ' + x.to + ' → ' + x.to + ' đọc và xử lý.';
    var idle = x.val.req === 'nr' || x.val.req === 'rr';
    return x.to + ' nhận: đích = ' + dn + ' ≠ ' + x.to + ' → ' + (idle ? 'bỏ qua (không phải yêu cầu cho ' + x.to + ').' : x.to + ' không xử lý cho mình, chỉ so ưu tiên để quyết định có chuyển tiếp tiếp hay không.');
  }
  /** Tóm tắt một bản tin APS bằng lời: "Sợi đứt – xin chuyển vòng · gửi D · đường ngắn". */
  function msgPlain(sim, val, ring) {
    if (!val) return '';
    var r = reqInfo(val, ring), out = [r.text];
    if (ring) {
      out.push(nodeName(sim, val.src) + ' viết cho ' + nodeName(sim, val.dest), val.path === 'long' ? 'đường dài' : 'đường ngắn');
      var s = statInfo(val.status); if (s && s.role !== 'idle') out.push(s.text);
    } else {
      if (val.ch) out.push('kênh ' + val.ch);
      out.push(val.bridged ? 'đã bắc cầu kênh ' + val.bridged : 'chưa bắc cầu');
    }
    return out.join(' · ');
  }
  function isMinor(s) {
    if (!s || s.type !== 'eval') return false;
    if (s.path.indexOf('aPass') >= 0) return true;
    return s.path.indexOf('aIdle') >= 0 && s.st0 === 'idle' && s.st === 'idle' && !s.see.some(function (m) { return m.type !== 'rx'; });
  }

  // ---------- nguồn bước ----------
  function smSources() {
    var out = (pv.sc.examples || []).map(function (ex) { return { id: ex.id, label: 'Ví dụ chuẩn: ' + (ex.title || ex.id) }; });
    out.push({ id: 'mine', label: 'Lần cắt của tôi (từ Mô phỏng tự do)' });
    return out;
  }
  function mineSim() {
    var o = {}, k; for (k in pv.opts) o[k] = pv.opts[k];
    if (pv.mineOpts) for (k in pv.mineOpts) o[k] = pv.mineOpts[k];
    var sim = ProtModel.create(pv.sc, o);
    (pv.userLog || []).forEach(function (u) { ProtModel.apply(sim, copy(u.ev), u.at / 1000); });
    ProtModel.runAll(sim);
    return sim;
  }
  function smLoad(src) {
    var sc = pv.sc, ex = (sc.examples || []).filter(function (e) { return e.id === src; })[0], sm;
    if (!ex && src !== 'mine') { ex = (sc.examples || [])[0]; src = ex ? ex.id : 'mine'; }
    if (ex) {
      var r = pv.exRes[ex.id] || {};
      sm = { src: src, ex: ex, sim: r.sim || null, checks: r.checks || [], err: r.error || '' };
    } else sm = { src: 'mine', ex: null, sim: (pv.userLog || []).length ? mineSim() : null, checks: [] };
    sm.steps = sm.sim ? sm.sim.trace || [] : [];
    sm.say = {};
    sm.checks.forEach(function (c, i) { if (c.step >= 0) (sm.say[c.step] = sm.say[c.step] || []).push({ i: i, e: c.e }); });
    sm.major = sm.steps.map(function (s, i) { return !isMinor(s) || !!sm.say[i]; });
    sm.all = !!pv.st.smAll;
    sm.k = navList(sm)[0] || 0;
    sm.t0 = sm.steps.length ? sm.steps[0].t : 0;
    sm.cols = ladCols(sm);
    pv.sm = sm;
    pv.st.smSrc = pv.st.smSrc || {}; pv.st.smSrc[sc.id] = src; save();
  }
  function navList(sm) { var out = []; sm.steps.forEach(function (s, i) { if (sm.all || sm.major[i]) out.push(i); }); return out; }
  function smGo(dir) {
    var sm = pv.sm; if (!sm || !sm.steps.length) return false;
    var nav = navList(sm), k = sm.k, nx = null;
    if (dir > 0) { for (var i = 0; i < nav.length; i++) if (nav[i] > k) { nx = nav[i]; break; } }
    else for (var j = nav.length - 1; j >= 0; j--) if (nav[j] < k) { nx = nav[j]; break; }
    if (nx == null) return false;
    sm.k = nx; smRender(); return true;
  }
  function smSetAuto(on) {
    if (pv.smTimer) { clearInterval(pv.smTimer); pv.smTimer = 0; }
    if (on) pv.smTimer = setInterval(function () { if (!pv.active || pv.mode !== 'step' || !smGo(1)) smSetAuto(false); }, 1800);
    var b = $('[data-psm="auto"]'); if (b) { b.innerHTML = on ? icl('pause', 'Dừng') : icl('play', 'Tự chạy'); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
  }

  // ---------- khung chế độ ----------
  function modeTabsHtml() {
    var m = pv.mode;
    return '<div class="seg-group pv-modes" role="tablist" aria-label="Cách xem">' +
      '<button type="button" role="tab" class="seg-btn' + (m === 'step' ? ' is-on' : '') + '" aria-selected="' + (m === 'step') + '" data-pmode="step" title="Sơ đồ tuần tự, byte giải nghĩa tại chỗ, lưu đồ quyết định">' + icl('list-ordered', 'Từng bước') + '</button>' +
      '<button type="button" role="tab" class="seg-btn' + (m === 'free' ? ' is-on' : '') + '" aria-selected="' + (m === 'free') + '" data-pmode="free" title="Tự cắt sợi, gây lỗi, ra lệnh ngoài trên sơ đồ mạng">' + icl('sliders-horizontal', 'Mô phỏng tự do') + '</button></div>';
  }
  /** Một thanh đầu trang: chế độ xem · (chọn cơ chế khi thanh trái ẩn) · Thuật ngữ. */
  function modeRowHtml() {
    return '<div class="toolbar pv-moderow" id="pv-modes">' + modeTabsHtml() + pickSelHtml(pv.id) + wideBtnsHtml() + '</div>' + abDlgShell();
  }
  function abDlgShell() { return '<div class="pv-abdlg" id="pv-abdlg" role="dialog" aria-label="Thuật ngữ và cách đọc viết tắt" hidden></div>'; }
  function smShellHtml() {
    var cur = (pv.st.smSrc || {})[pv.sc.id] || ((pv.sc.examples || [])[0] || {}).id || 'mine';
    return '<section class="card pv-sw" id="pv-sw" aria-label="Xem từng bước">' +
      '<div class="toolbar pv-smbar"><label class="toolbar-label" for="pv-smsrc">Kịch bản</label><select id="pv-smsrc" class="pv-sel">' +
      smSources().map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === cur ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('') + '</select>' +
      '<span class="pv-smnav pv-playg" role="group" aria-label="Chuyển bước"><button type="button" class="btn-icon" data-psm="prev" aria-label="Bước trước" title="Bước trước (phím ←)">' + ic('chevron-left') + '</button>' +
      '<span class="pv-smpos" id="pv-smpos" aria-live="polite"></span>' +
      '<button type="button" class="btn-icon" data-psm="next" aria-label="Bước sau" title="Bước sau (phím →)">' + ic('chevron-right') + '</button>' +
      '<button type="button" class="btn" data-psm="auto" aria-pressed="false" title="Tự chuyển bước mỗi 1,8 s">' + icl('play', 'Tự chạy') + '</button></span>' +
      '<label class="pv-smchk" title="Vòng: hiện cả các bước nút chỉ chuyển tiếp byte (pass-through)"><input type="checkbox" id="pv-small"' + (pv.st.smAll ? ' checked' : '') + '> cả bước chỉ chuyển tiếp</label></div>' +
      '<div class="pv-smline"><p class="pv-smdesc" id="pv-smdesc"></p></div>' +
      '<div class="pv-swg">' +
        '<div class="pv-swt"><div class="pv-mini" id="pv-mini"></div><div class="pv-scard" id="pv-scard" aria-live="polite"></div>' +
          '<div class="pv-codes" id="pv-codes"><button type="button" class="pv-ctog" data-pctog aria-expanded="true" title="Thu / bung bảng mã"><span class="pv-bl">Bảng mã</span>' + ic('chevron-down', 14) + '</button><div id="pv-codesb"></div></div></div>' +
        '<div class="pv-swd"><div class="pv-lad" id="pv-ladsc" tabindex="0" aria-label="Sơ đồ tuần tự: mỗi dòng một bước, bấm để chọn"><div id="pv-lad"></div></div>' +
          '<div class="pv-flow" id="pv-flow"></div></div>' +
      '</div></section>' + smAfterHtml();
  }
  /** Dưới khung Từng bước: tóm tắt cơ chế + hiểu lầm hay gặp (đọc thêm, không cần để hiểu một bước). */
  function smAfterHtml() {
    var sc = pv.sc;
    return ((sc.steps || []).length ? '<section class="card" id="pv-sec-sum"><div class="section-title"><h2>Cơ chế tóm tắt</h2><span class="muted">chuỗi việc khi có lỗi</span></div><ol class="pv-steps">' +
        sc.steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol></section>' : '') +
      ((sc.pitfalls || []).length ? '<section class="card" id="pv-sec-pit2"><div class="section-title"><h2>Hiểu lầm hay gặp</h2></div><ul class="pv-pit">' +
        sc.pitfalls.map(function (p) { return '<li>' + esc(p) + '</li>'; }).join('') + '</ul></section>' : '') + introHtml(sc).replace('id="pv-sec-intro"', 'id="pv-sec-intro2"');
  }
  function setMode(m) {
    pv.mode = m === 'free' ? 'free' : 'step'; pv.st.mode = pv.mode; save();
    $$('[data-pmode]').forEach(function (b) { var on = b.getAttribute('data-pmode') === pv.mode; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); });
    var w = $('#pv-stepw'), f = $('#pv-free'); if (w) w.hidden = pv.mode !== 'step'; if (f) f.hidden = pv.mode !== 'free';
    applyWide();
    if (pv.mode === 'step') { if (!$('#pv-sw')) { w.innerHTML = smShellHtml(); } smLoad(($('#pv-smsrc') || {}).value); smRender(); }
    else { smSetAuto(false); refresh(true); fitFree(); }
    tocSet();
  }
  function openStepFor(src) {
    if (src === 'mine') pv.mineOpts = null;
    pv.st.smSrc = pv.st.smSrc || {}; pv.st.smSrc[pv.sc.id] = src;
    var w = $('#pv-stepw'); if (w) w.innerHTML = smShellHtml();
    setMode('step');
    var t = $('#pv-sw'); if (t && t.scrollIntoView) t.scrollIntoView({ block: 'start' });
  }

  // ---------- bảng mã luôn mở bên cạnh thẻ bước ----------
  function ctId(byte, fi) { return 'pv-ct-' + String(byte).replace(/[^A-Za-z0-9]/g, '') + '-' + fi; }
  /** Byte đang xem: byte phát ở bước này; bước không phát thì byte gần nhất trước đó của cùng nút. */
  function ctSource(sm, s) {
    if (s.tx && s.tx[0]) return { x: s.tx[0], own: true };
    for (var i = sm.k - 1; i >= 0; i--) { var q = sm.steps[i]; if (q.node && q.node === s.node && q.tx[0]) return { x: q.tx[0], own: false, k: i }; }
    return null;
  }
  /** HTML bảng mã. x = { from, to, val, prev, flat }; sim để mã hoá giá trị cũ. */
  /** Dòng mã của một yêu cầu trong mục request của bảng mã (-1 nếu không có). */
  function reqCodeRow(sc, sec, q) {
    var r = q ? reqEntry(sc, q.role, q.scope) : null;
    return r && r.code ? ProtModel.codeRow(sec, flat(r.code).slice(0, sec.bits)) : -1;
  }
  function codesBodyHtml(sim, x, ring, pe) {
    var sc = pv.sc, tab = ProtModel.codeTable(sc, sim);
    var cur = x ? encodeFor(sim, x.val, ring).flat : {}, prev = x && x.prev ? encodeFor(sim, x.prev, ring).flat : null;
    return tab.map(function (sec) {
      var bits = (cur[sec.byte] || '').substr(sec.from - 1, sec.bits), pb = prev ? (prev[sec.byte] || '').substr(sec.from - 1, sec.bits) : null;
      var on = x ? ProtModel.codeRow(sec, bits) : -1, old = pb != null && pb !== bits ? ProtModel.codeRow(sec, pb) : -1;
      // GD14i: bước chiếm quyền → tô hai dòng so sánh (thắng / thua) trong mục mã yêu cầu
      var pW = pe && sec.key === 'request' ? reqCodeRow(sc, sec, pe.p.win) : -1, pL = pe && sec.key === 'request' ? reqCodeRow(sc, sec, pe.p.lose) : -1;
      var unusedRows = [], html = [];
      sec.rows.forEach(function (r, i) {
        if (r.unused && i !== on) { unusedRows.push(r.bits); return; }
        if (r.rest && i !== on) { html.push('<div class="pv-ctr is-rest"><span class="pv-ctb">…</span><span class="pv-ctt">' + esc(r.text) + '</span></div>'); return; }
        var range = r.lo !== r.hi;
        html.push('<div class="pv-ctr' + (i === on ? ' is-on' : '') + (i === old && old !== on ? ' is-old' : '') + (i === pW ? ' is-pwin' : '') + (i === pL ? ' is-plose' : '') + '"' + (i === on ? ' data-cton="1"' : '') + '>' +
          '<span class="pv-ctb">' + esc(r.bits) + '</span>' +
          '<span class="pv-cta"' + (abbrFull(r.abbr) ? ' title="' + esc(String(r.abbr).split(' / ').map(function (q) { return abbrTitle(q.trim()); }).filter(Boolean).join('\n')) + '"' : '') + '>' + (r.rank ? '<small>#' + r.rank + '</small> ' : '') + esc(r.abbr) + '</span>' +
          '<span class="pv-ctt">' + (abbrFull(r.abbr) ? '<i class="pv-ctf">' + esc(abbrFull(r.abbr)) + '</i> · ' : '') + esc(r.text) + (r.note ? ' <small class="muted">(' + esc(r.note) + ')</small>' : '') +
          (i === on && range ? ' <b class="pv-ctnow">đang: ' + esc(bits) + ' = ' + parseInt(bits, 2) + '</b>' : '') +
          (i === on && old >= 0 && old !== on ? ' <b class="pv-ctup">▲ vừa đổi</b>' : '') +
          (i === old && old !== on ? ' <span class="pv-ctwas">trước: ' + esc(pb) + '</span>' : '') +
          (i === pW ? ' <b class="pv-ctpw">⚔ thắng (' + esc(pe.p.win.name) + ')</b>' : '') + (i === pL ? ' <b class="pv-ctpl">thua (' + esc(pe.p.lose.name) + ')</b>' : '') + '</span></div>');
      });
      if (unusedRows.length) html.push('<div class="pv-ctr is-rest"><span class="pv-ctb">' + esc(unusedRows.join(', ')) + '</span><span class="pv-ctt">không dùng</span></div>');
      return '<div class="pv-cts pv-fk-' + esc(sec.key) + (old >= 0 && old !== on ? ' is-chg' : '') + '" id="' + ctId(sec.byte, sec.fi) + '">' +
        '<div class="pv-cth"><b>' + esc(sec.byte) + '</b> <span class="muted">bit ' + sec.from + (sec.to !== sec.from ? '–' + sec.to : '') + '</span> · ' + esc(sec.plain) +
        (x ? ' <span class="pv-gm pv-fk-' + esc(sec.key) + '">' + esc(bits) + '</span>' : '') + '</div>' + html.join('') + '</div>';
    }).join('');
  }
  function codesHtml(sm, s) {
    var sc = pv.sc, sim = sm.sim, ring = ProtModel.isRing(sc.kind);
    if (!sc.aps) {
      // SNCP không có byte APS: bảng yêu cầu của bộ chọn, tô yêu cầu đang thắng
      var L = null;
      for (var i = sm.k; i >= 0 && !L; i--) { var q = sm.steps[i]; if (q.node === s.node && q.info && q.info.lin) L = q.info.lin.L; }
      var win = L ? ProtModel.reqEntry(sc, L.role) : null, pe0 = stepPreempt(s);
      var pw0 = pe0 ? reqEntry(sc, pe0.p.win.role) : null, pl0 = pe0 ? reqEntry(sc, pe0.p.lose.role) : null;
      return '<div class="pv-cthd"><b>Bảng yêu cầu của bộ chọn</b> <span class="muted pv-small">· không có byte APS; trên cao = ưu tiên cao</span></div><div class="pv-ctsc" id="pv-ctsc"><div class="pv-cts pv-fk-request">' +
        (sc.requests || []).map(function (r, k) { var on = r === win; return '<div class="pv-ctr' + (on ? ' is-on' : '') + (r === pw0 ? ' is-pwin' : '') + (r === pl0 ? ' is-plose' : '') + '"' + (on ? ' data-cton="1"' : '') + '><span class="pv-ctb">#' + (k + 1) + '</span><span class="pv-cta">' + esc(r.abbr) + '</span><span class="pv-ctt">' + esc(r.plain || r.name || '') + '</span></div>'; }).join('') +
        '</div><p class="muted pv-small">' + esc(s.node ? 'Nút ' + s.node + ': ' + (win ? 'đang thắng ' + win.abbr : 'chưa có yêu cầu') : '') + '</p></div>';
    }
    var src = ctSource(sm, s), x = src && src.x;
    var fw = fwdOf(sim, x);
    var hd = x ? (fw ? 'Byte ' + esc(fw.writer) + ' viết cho ' + esc(fw.dest) + ', ' + esc(x.from) + ' chỉ chuyển tiếp sang ' + esc(x.to) : 'Byte ' + esc(x.from) + ' phát → ' + esc(x.to)) + (ring ? ' · ' + (x.val.path === 'long' ? 'đường dài' : 'đường ngắn') : '') + (src.own ? '' : ' <span class="muted">(phát từ trước, bước này không đổi)</span>') : '<span class="muted">Bước này chưa có byte phát</span>';
    return '<div class="pv-cthd"><b>Bảng mã</b> · ' + hd + ' <span class="muted pv-small">· dòng sáng = giá trị đang dùng, ▲ = vừa đổi</span></div>' +
      (stepPreempt(s) ? '<div class="pv-ctpre">⚔ Bước chiếm quyền: dòng viền xanh = yêu cầu thắng, viền đỏ = yêu cầu thua (đều trong mục mã yêu cầu)</div>' : '') +
      '<div class="pv-ctsc" id="pv-ctsc">' + codesBodyHtml(sim, x, ring, stepPreempt(s)) + '</div>';
  }
  /** Cuộn bảng mã tới dòng sáng của mục `go` (byte:fi); không có thì tới mục vừa đổi đầu tiên, rồi mục đầu tiên. */
  function ctScroll(box, go, flash) {
    if (!box) return;
    var sec = go ? box.querySelector('#' + ctId(go.split(':')[0], go.split(':')[1])) : null;
    if (!sec) sec = box.querySelector('.pv-cts.is-chg') || box.querySelector('.pv-cts');
    if (!sec) return;
    var row = sec.querySelector('[data-cton]') || sec;
    var bt = box.getBoundingClientRect().top - box.scrollTop;
    var top = row.getBoundingClientRect().top - bt - 34, secTop = sec.getBoundingClientRect().top - bt;
    // mục ngắn: hiện cả mục; mục dài (vd 16 mã request): đưa dòng sáng lên gần đầu khung
    box.scrollTop = Math.max(0, row === sec || top - secTop < box.clientHeight * 0.6 ? secTop : top);
    if (flash) { sec.classList.remove('is-flash'); void sec.offsetWidth; sec.classList.add('is-flash'); }
  }

  // ---------- vẽ một bước ----------
  function smRender() {
    var sm = pv.sm; if (!sm) return;
    var nav = navList(sm), pos = nav.indexOf(sm.k), s = sm.steps[sm.k];
    var p = $('#pv-smpos');
    if (p) p.textContent = sm.steps.length ? (pos >= 0 ? 'Bước ' + (pos + 1) : 'Bước chuyển tiếp sau bước ' + (nav.filter(function (q) { return q < sm.k; }).length)) + '/' + nav.length + (sm.all ? '' : ' (bỏ qua ' + (sm.steps.length - nav.length) + ' bước chuyển tiếp)') : 'Chưa có bước';
    var d = $('#pv-smdesc');
    if (d) d.innerHTML = sm.ex ? esc(sm.ex.desc || sm.ex.title || '') + (sm.checks.length ? ' <span class="' + (sm.checks.every(function (c) { return c.ok; }) ? 'pv-okb' : 'pv-badb') + '">' + (sm.checks.every(function (c) { return c.ok; }) ? OK_IC() + 'bộ máy khớp chuẩn ' + sm.checks.length + '/' + sm.checks.length + ' dòng' : BAD_IC() + 'khớp ' + sm.checks.filter(function (c) { return c.ok; }).length + '/' + sm.checks.length) + '</span>' : '') + (sm.ex.source ? ' <span class="muted">· ' + esc(sm.ex.source) + '</span>' : '')
      : (sm.sim ? 'Diễn lại các thao tác bạn đã làm ở Mô phỏng tự do (chạy tới khi mạng ổn định).' : '');
    $$('[data-psm="prev"]').forEach(function (b) { b.disabled = pos <= 0; });
    $$('[data-psm="next"]').forEach(function (b) { b.disabled = pos < 0 || pos >= nav.length - 1; });
    if (!s) {
      $('#pv-lad').innerHTML = ''; $('#pv-flow').innerHTML = ''; $('#pv-mini').innerHTML = ''; $('#pv-codesb').innerHTML = '';
      $('#pv-scard').innerHTML = '<div class="pv-empty"><p><b>Chưa có thao tác nào để xem từng bước.</b></p><p class="muted">Sang tab “Mô phỏng tự do”, bấm một sợi để cắt (hoặc ra lệnh), rồi bấm “Xem từng bước”. Hoặc chọn một ví dụ chuẩn ở ô Kịch bản.</p>' +
        '<button type="button" class="btn-ghost" data-pmode="free">Mở Mô phỏng tự do</button></div>';
      return;
    }
    $('#pv-lad').innerHTML = ladderHtml(sm);
    $('#pv-scard').innerHTML = cardHtml(sm, s);
    $('#pv-flow').innerHTML = flowHtml(s);
    flowScroll();
    renderMini(sm, s);
    $('#pv-codesb').innerHTML = codesHtml(sm, s);
    ctScroll($('#pv-ctsc'), pv.ctFocus, false);
    ['#pv-scard', '#pv-codesb', '#pv-mini', '.pv-ladl'].forEach(function (q) { abbrDecorate($(q)); });
    // giữ dòng đang chọn trong khung nhìn của sơ đồ tuần tự
    var sc = $('#pv-ladsc'), row = sc && sc.querySelector('[data-pk="' + sm.k + '"].pv-lrow');
    if (sc && row) {
      var top = +row.getAttribute('data-y') + 34, h = sc.clientHeight;
      if (top < sc.scrollTop + 30 || top > sc.scrollTop + h - 40) sc.scrollTop = Math.max(0, top - h * 0.35);
    }
  }

  // ---------- sơ đồ tuần tự (ladder) ----------
  function firstFaultLink(sm) { for (var i = 0; i < sm.steps.length; i++) { var m = sm.steps[i].see[0]; if (m && m.user && m.link) return m.link; } return null; }
  function ladCols(sm) {
    var sim = sm.sim, sc = pv.sc, ids;
    if (!sim) return [];
    if (ProtModel.isRing(sc.kind) && sim.topo.ring) {
      // mở vòng ở phía đối diện chỗ đứt: hai nút của nhịp hỏng nằm giữa
      var ord = sim.topo.ring.order.slice(), n = ord.length, lk = sim.topo.linkById[firstFaultLink(sm)], st = 0;
      if (lk) { var ia = ord.indexOf(lk.a), ib = ord.indexOf(lk.b), first = (ib - ia + n) % n === 1 ? ia : ib; st = (first - Math.floor((n - 1) / 2) + n) % n; }
      else { var fn = sm.steps.filter(function (s) { return s.node; })[0]; if (fn) st = (ord.indexOf(fn.node) - Math.floor((n - 1) / 2) + n) % n; }
      ids = ord.slice(st).concat(ord.slice(0, st));
    } else {
      var g = (sim.groups || [])[0];
      ids = sc.topology.nodes.map(function (x) { return x.id; });
      if (g && ids.length === 2) ids = [g.H, g.T];
    }
    var imp = {};
    sm.steps.forEach(function (s) { if (s.node && (s.type !== 'eval' || ['switched', 'bridged', 'request', 'wtr', 'down'].indexOf(s.st) >= 0 || s.see.some(function (m) { return m.type === 'detect'; }))) imp[s.node] = true; });
    var many = ids.length > 2, x = TIME_W, cols = [];
    ids.forEach(function (id) { var w = !many ? 96 : imp[id] ? 42 : 24; cols.push({ id: id, x: x + w / 2, w: w, imp: !!imp[id] }); x += w; });
    cols.W = x + 8;
    return cols;
  }
  function colOf(sm, id) { for (var i = 0; i < sm.cols.length; i++) if (sm.cols[i].id === id) return i; return -1; }
  function relT(sm, t) {
    var v = (t - sm.t0) / 1000;
    if (Math.abs(v) >= 10000) return fnum(v / 1000, 1) + ' s';
    return fnum(v, Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 3);
  }
  function rowText(sm, s) {
    var sim = sm.sim, ring = ProtModel.isRing(pv.sc.kind);
    if (s.type === 'fault' || s.type === 'repair') return (s.type === 'fault' ? '✂ ' : '✔ ') + s.see[0].text;
    if (s.type === 'cmd') return 'Lệnh: ' + s.see[0].text.replace(/^lệnh ngoài tại \S+: /, '');
    if (s.type === 'noop') return 'không làm gì: ' + s.info.noop.items.map(function (x) { return x.svc + ' giữ ' + x.lane; }).join(', ');
    if (s.type !== 'eval') return s.see[0] ? s.see[0].text : '';
    var pe = stepPreempt(s), pt = pe ? '⚔ chiếm quyền ' + pe.p.win.name + ' > ' + pe.p.lose.name + (pe.p.ring ? '' : ' (kênh ' + pe.p.ch + ' rời P' + (pe.p.wtrLose ? ', huỷ WTR' : '') + ')') + ' · ' : '';
    return pt + rowText0(sm, s, ring, sim);
  }
  function rowText0(sm, s, ring, sim) {
    var x = s.tx[0];
    if (x) {
      var r = reqInfo(x.val, ring), t = r.text + (ring ? ' → ' + nodeName(sim, x.val.dest) + (x.val.path === 'long' ? ' (dài)' : ' (ngắn)') : '');
      var fw = fwdOf(sim, x);
      if (fw) t = '↪ chuyển tiếp hộ ' + fw.writer + ': ' + r.abbr + ' (' + fw.writer + '→' + fw.dest + ') sang ' + x.to;
      else if (s.path.indexOf('aPass') >= 0) t = 'phát ' + r.abbr + ' của chính mình → ' + x.to;
      return t;
    }
    if (s.acts[0]) return s.acts[0].text;
    return STATE_VI[s.st] || s.st;
  }
  function ladderHtml(sm) {
    var steps = sm.steps, cols = sm.cols, ring = ProtModel.isRing(pv.sc.kind), sim = sm.sim, n = cols.length;
    var ys = [], hs = [], y = 4;
    steps.forEach(function (s, i) { var h = sm.all || sm.major[i] ? ROW : ROW_MINOR; ys.push(y); hs.push(h); y += h; });
    var H = y + 6, W = cols.W, o = [];
    var cy = function (i) { return ys[i] + hs[i] / 2; };
    o.push('<svg class="pv-ladsvg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Sơ đồ tuần tự các bước">');
    o.push('<defs><marker id="pv-la-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-la-ah"/></marker>' +
      '<marker id="pv-la-ars" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-la-ahs"/></marker></defs>');
    // nền dòng (bấm được)
    steps.forEach(function (s, i) {
      o.push('<rect class="pv-lrow' + (i === sm.k ? ' is-sel' : '') + (sm.major[i] ? '' : ' is-minor') + '" data-pk="' + i + '" data-y="' + ys[i] + '" x="0" y="' + ys[i] + '" width="' + W + '" height="' + hs[i] + '"/>');
      if (sm.all || sm.major[i]) o.push('<text class="pv-lt2" x="' + (TIME_W - 6) + '" y="' + (cy(i) + 4) + '">' + esc(relT(sm, s.t)) + '</text>');
    });
    // đường đời mỗi nút, tô theo trạng thái ở từng bước
    cols.forEach(function (c) {
      o.push('<line class="pv-life" x1="' + c.x + '" y1="0" x2="' + c.x + '" y2="' + H + '"/>');
      steps.forEach(function (s, i) {
        var st = s.snap && s.snap.st[c.id]; if (!st || st === 'idle') return;
        o.push('<line class="pv-lifes is-' + st + '" x1="' + c.x + '" y1="' + cy(i) + '" x2="' + c.x + '" y2="' + (i + 1 < steps.length ? cy(i + 1) : H) + '"/>');
      });
    });
    // mũi tên bản tin APS
    var yAt = function (i, t, to) {
      for (var j = i + 1; j < steps.length; j++) {
        if (steps[j].t < t) continue;
        for (var q = j; q < steps.length && steps[q].t === t; q++) if (steps[q].node === to) return cy(q);
        return steps[j].t === t ? cy(j) : ys[j];
      }
      return H - 3;
    };
    var arrows = [];
    steps.forEach(function (s, i) {
      (s.tx || []).forEach(function (x) {
        var a = colOf(sm, x.from), b = colOf(sm, x.to); if (a < 0 || b < 0) return;
        var x1 = cols[a].x, y1 = cy(i), sel = i === sm.k, longP = x.val && x.val.path === 'long';
        var fwd = fwdOf(sim, x);
        var cls = 'pv-la' + (longP ? ' is-long' : '') + (fwd ? ' is-fwd' : '') + (sel ? ' is-sel' : '') + (sm.major[i] ? '' : ' is-minor');
        var wrap = ring && Math.abs(a - b) === n - 1 && n > 2;
        var y2 = x.tAcc != null ? yAt(i, x.tAcc, x.to) : y1 + Math.min(14, ROW / 2);
        if (x.tAcc == null) {
          var xm = wrap ? (a === 0 ? cols[0].x - 18 : cols[n - 1].x + 18) : (x1 + cols[b].x) / 2;
          arrows.push('<line class="' + cls + ' is-lost" x1="' + x1 + '" y1="' + y1 + '" x2="' + xm + '" y2="' + y2 + '"/><text class="pv-la-x" x="' + xm + '" y="' + (y2 + 4) + '">✕</text>');
        } else if (wrap) {
          // vòng khép kín: nút đầu và cuối là hàng xóm → mũi tên đi ra mép này, vào lại ở mép kia
          var out = a === n - 1 ? W - 4 : TIME_W + 2, inn = a === n - 1 ? TIME_W + 2 : W - 4, ym = (y1 + y2) / 2;
          arrows.push('<polyline class="' + cls + '" points="' + x1 + ',' + y1 + ' ' + out + ',' + ym + '"/><line class="' + cls + '" x1="' + inn + '" y1="' + ym + '" x2="' + cols[b].x + '" y2="' + y2 + '" marker-end="url(#' + (sel ? 'pv-la-ars' : 'pv-la-ar') + ')"/>');
        } else arrows.push('<line class="' + cls + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + cols[b].x + '" y2="' + y2 + '" marker-end="url(#' + (sel ? 'pv-la-ars' : 'pv-la-ar') + ')"/>');
        if (sel) {
          var r0 = reqInfo(x.val, ring), r = { abbr: fwd ? '↪' + fwd.writer + ': ' + r0.abbr : r0.abbr }, lx = wrap ? x1 + (a === n - 1 ? 14 : -14) : x1 + (cols[b].x - x1) * 0.5, ly = wrap ? y1 + 6 : y1 + (y2 - y1) * 0.5, w = Math.max(30, r.abbr.length * 7 + 10);
          arrows.push('<g class="pv-la-chip pv-fk-request" data-ctgo="' + esc(byteAbbr(['request'])) + ':0"><title>' + esc(abbrTitle(r0.abbr)) + '</title><rect x="' + r1(lx - w / 2) + '" y="' + r1(ly - 9) + '" width="' + w + '" height="16" rx="4"/><text x="' + r1(lx) + '" y="' + r1(ly + 3) + '">' + esc(r.abbr) + '</text></g>');
        }
      });
    });
    // mốc sự kiện trên cột nút
    var marks = [];
    steps.forEach(function (s, i) {
      if (!(sm.all || sm.major[i])) return;
      var m = s.see[0], Y = cy(i);
      if ((s.type === 'fault' || s.type === 'repair') && m && m.link) {
        var L = sim.topo.linkById[m.link], ca = L ? colOf(sm, L.a) : -1, cb = L ? colOf(sm, L.b) : -1;
        if (ca >= 0 && cb >= 0) {
          var xa = cols[Math.min(ca, cb)].x, xb = cols[Math.max(ca, cb)].x, wrapL = Math.abs(ca - cb) === n - 1 && n > 2;
          var xm = wrapL ? W - 10 : (xa + xb) / 2;
          if (!wrapL) marks.push('<line class="pv-lf' + (s.type === 'repair' ? ' is-ok' : '') + '" x1="' + xa + '" y1="' + Y + '" x2="' + xb + '" y2="' + Y + '"/>');
          marks.push('<text class="pv-lfx' + (s.type === 'repair' ? ' is-ok' : '') + '" x="' + xm + '" y="' + (Y + 5) + '">' + (s.type === 'repair' ? '✔' : '✂') + '</text>');
          return;
        }
      }
      var c = colOf(sm, s.node); if (c < 0) return;
      var X = cols[c].x;
      if (s.type === 'fault' || s.type === 'repair') marks.push('<text class="pv-lfx' + (s.type === 'repair' ? ' is-ok' : '') + '" x="' + X + '" y="' + (Y + 5) + '">' + (s.type === 'repair' ? '✔' : '⚠') + '</text>');
      else if (s.type === 'cmd') marks.push('<rect class="pv-lcmd" x="' + (X - 6) + '" y="' + (Y - 6) + '" width="12" height="12" rx="2"/>');
      else {
        var det = s.see.some(function (q) { return q.type === 'detect' || q.type === 'holdoff'; });
        marks.push('<circle class="pv-ldot is-' + (s.type === 'noop' ? 'noop' : s.st || 'idle') + (det ? ' is-det' : '') + (i === sm.k ? ' is-sel' : '') + '" cx="' + X + '" cy="' + Y + '" r="' + (i === sm.k ? 7 : 5) + '"/>');
        if (stepPreempt(s)) marks.push('<text class="pv-lpre" x="' + (X + 9) + '" y="' + (Y - 3) + '"><title>' + esc(stepPreempt(s).text) + '</title>⚔</text>');
      }
    });
    o.push(arrows.join('') + marks.join('') + '</svg>');
    // nhãn lời thường từng dòng
    var lab = steps.map(function (s, i) {
      var show = sm.all || sm.major[i];
      return '<div class="pv-ll2' + (i === sm.k ? ' is-sel' : '') + (show ? '' : ' is-minor') + (s.type === 'fault' ? ' is-fault' : '') + (s.type === 'noop' ? ' is-noop' : '') + (stepPreempt(s) ? ' is-preempt' : '') + '" data-pk="' + i + '" style="height:' + hs[i] + 'px"' + (stepPreempt(s) ? ' title="' + esc(stepPreempt(s).text) + '"' : '') + '>' +
        (show ? (s.node ? '<b>' + esc(s.node) + '</b> ' : '') + esc(rowText(sm, s)) + (sm.say[i] ? ' <span class="pv-ll-std" title="Có trong ví dụ chuẩn">chuẩn</span>' : '') : '') + '</div>';
    }).join('');
    var head = '<div class="pv-ladh"><svg width="' + W + '" height="26" aria-hidden="true"><text class="pv-lhd" x="' + (TIME_W - 6) + '" y="17" text-anchor="end">ms</text>' + cols.map(function (c) {
      return '<text class="pv-lhn' + (c.imp ? '' : ' is-narrow') + '" x="' + c.x + '" y="17">' + esc(c.id) + '</text>';
    }).join('') + '</svg><div class="pv-ladhl">Diễn biến (lời thường)</div></div>';
    return head + '<div class="pv-ladb">' + o.join('') + '<div class="pv-ladl" style="padding-top:4px">' + lab + '</div></div>';
  }

  // ---------- thẻ bước ----------
  function bytesHtml(sim, x, ring) {
    var sc = pv.sc, cur = encodeFor(sim, x.val, ring), prev = x.prev ? encodeFor(sim, x.prev, ring) : null;
    return (sc.aps.bytes || []).map(function (b) {
      var fl = cur.flat[b.abbr] || '', pf = prev ? prev.flat[b.abbr] || '' : null, same = pf != null && pf === fl, pos = 0;
      var allRes = (b.fields || []).every(function (f) { return f.field === 'reserved'; });
      if (same || allRes) {
        // byte không đổi: một dòng gọn (vẫn tô màu theo nhóm bit), không giải nghĩa lại
        var p2 = 0, mini = (b.fields || []).map(function (f, fi) { var bt = fl.substr(p2, f.bits); p2 += f.bits; return '<span class="pv-gm pv-fk-' + esc(fieldKey(f, b)) + '" data-ctgo="' + esc(b.abbr) + ':' + fi + '" role="button" tabindex="0" title="Bấm để xem bảng mã · ' + esc(fieldPlain(f) + ': ' + fieldMeaning(sim, f, b, x.val, ring, bt)) + '">' + esc(bt) + '</span>'; }).join('');
        return '<div class="pv-tb is-same"><span class="pv-bn">' + esc(b.abbr) + '</span><span class="pv-tbc">' + mini + '<small class="muted">' + (allRes ? 'dự phòng' : 'không đổi') + '</small></span></div>';
      }
      var cells = (b.fields || []).map(function (f, fi) {
        var bits = fl.substr(pos, f.bits), pb = pf != null ? pf.substr(pos, f.bits) : null; pos += f.bits;
        var chg = pb != null && pb !== bits, mean = fieldMeaning(sim, f, b, x.val, ring, bits);
        return '<span class="pv-g pv-fk-' + esc(fieldKey(f, b)) + (chg ? ' is-chg' : '') + '" data-ctgo="' + esc(b.abbr) + ':' + fi + '" role="button" tabindex="0" title="Bấm để xem mọi giá trị trong bảng mã · ' + esc(f.name + (f.desc ? ': ' + f.desc : '')) + '">' +
          '<span class="pv-g-q">' + esc(fieldPlain(f)) + '</span><span class="pv-bits">' + esc(bits) + '</span>' +
          (mean ? '<span class="pv-g-v">' + esc(mean) + '</span>' : '') + (chg ? '<span class="pv-g-was">trước: ' + esc(pb) + '</span>' : '') + '</span>';
      }).join('');
      return '<div class="pv-tb"><span class="pv-bn">' + esc(b.abbr) + '</span><span class="pv-tbc">' + cells + '</span></div>';
    }).join('');
  }
  function seeText(sim, m, ring) {
    if (m.type === 'rx' && m.val) {
      var wr = ring && m.val.src != null ? nodeName(sim, m.val.src) : null;
      return 'Nhận từ ' + m.from + (wr && wr !== m.from ? ' (' + m.from + ' chỉ chuyển tiếp, người viết là ' + wr + ')' : '') + ': ' + msgPlain(sim, ring ? m.val : { req: m.val.req, ch: m.val.ch, bridged: m.val.bridged }, ring);
    }
    if (m.type === 'detect') return 'Tự phát hiện lỗi: ' + m.text.replace(/^phát hiện /, '');
    if (m.type === 'clear') return 'Hết lỗi: ' + m.text.replace(/^hết lỗi /, '');
    if (m.type === 'fault') return 'Sự cố: ' + m.text;
    if (m.type === 'repair') return 'Sửa xong: ' + m.text;
    return m.text;
  }
  function decisionsHtml(s) {
    var C = chartDef(s), byId = {};
    C.nodes.forEach(function (n) { byId[n.id] = n; });
    var items = [];
    s.path.forEach(function (p) {
      var k = p.split(':'), n = byId[k[0]];
      if (!n || n.k !== 'dec' || !k[1]) return;
      items.push('<li><span class="pv-dq">' + esc(n.t) + '</span> <b class="pv-da is-' + esc(k[1]) + '">' + esc(YES_VI[k[1]] || k[1]) + '</b></li>');
    });
    return items.length ? '<ul class="pv-decs">' + items.join('') + '</ul>' : '';
  }
  /** Câu kết luận của lưu đồ: ô hành động cuối cùng trên nhánh đã đi. */
  function lastDecision(s) {
    var C = chartDef(s), byId = {}, last = null, q = null;
    C.nodes.forEach(function (n) { byId[n.id] = n; });
    s.path.forEach(function (p) { var k = p.split(':'), n = byId[k[0]]; if (!n) return; if ((n.k === 'box' || n.k === 'io') && ['ev', 'det', 'rx', 'in'].indexOf(n.id) < 0) last = n; if (n.k === 'dec' && k[1]) q = { n: n, a: k[1] }; });
    if (!last && !q) return '';
    return '<p class="pv-concl">' + (q ? '<span class="pv-dq">' + esc(q.n.t) + '</span> <b class="pv-da is-' + esc(q.a) + '">' + esc(YES_VI[q.a] || q.a) + '</b>' : '') + (last ? ' ⇒ <b>' + esc(last.t) + '</b>' : '') + '</p>';
  }
  function winnerText(sm, s) {
    var sim = sm.sim, ring = ProtModel.isRing(pv.sc.kind), inf = s.info || {}, out = [];
    if (ring) {
      if (inf.pass) return 'Yêu cầu của nút khác (đi ngang qua đây) cao hơn → nút này chỉ chuyển tiếp' + (inf.pass === 'pass' ? ' K1/K2 và nối thẳng kênh bảo vệ.' : ' K1/K2.');
      (inf.win || []).forEach(function (w) {
        var r = reqInfo({ req: w.role, scope: w.scope }, true);
        out.push('Phía ' + w.nb + ': thắng là ' + r.abbr + ' (' + r.text + ')' + (w.origin === 'rx' ? ', nhận từ nút ' + nodeName(sim, w.from) + ' qua ' + (w.path === 'long' ? 'đường dài' : 'đường ngắn') : w.origin === 'external' ? ', lệnh ngoài' : w.origin === 'state' ? ', trạng thái chờ' : ', do chính nút thấy'));
      });
      if (!out.length && s.path.indexOf('aRel') >= 0) out.push('Không còn yêu cầu nào, nhưng nút vẫn đang bắc cầu → phải gỡ có trao đổi.');
      if (!out.length && s.path.indexOf('aIdle') >= 0) out.push('Không có yêu cầu nào → rỗi.');
    } else if (inf.lin) {
      var L = inf.lin.L || {}, r2 = reqInfo({ req: L.role }, false);
      out.push('Yêu cầu của chính nút: ' + r2.abbr + ' (' + r2.text + ')' + (L.ch ? ', kênh ' + L.ch : ''));
      if (inf.lin.R) { var rr = reqInfo({ req: inf.lin.R.role }, false); out.push('Đầu xa đang xin: ' + rr.abbr + ' (' + rr.text + ')' + (inf.lin.R.ch ? ', kênh ' + inf.lin.R.ch : '')); }
      if (!pv.sc.aps) out.push('Không có byte APS: đầu thu tự quyết.');
      else if (!inf.lin.bi) out.push('Một chiều: mỗi đầu tự chuyển, không đợi đầu kia.');
    }
    return out.map(esc).join('<br>');
  }
  function cardHtml(sm, s) {
    var sim = sm.sim, ring = ProtModel.isRing(pv.sc.kind), nav = navList(sm), pos = nav.indexOf(sm.k), pe = stepPreempt(s);
    var head = '<div class="pv-sc-h"><span class="pv-sc-k">Bước ' + (pos >= 0 ? pos + 1 : '·') + '/' + nav.length + '</span>' +
      (pe ? '<span class="pv-preb" title="' + esc(pe.text) + '">⚔ chiếm quyền</span>' : '') +
      '<span class="pv-sc-t">t = ' + esc(relT(sm, s.t)) + (/s$/.test(relT(sm, s.t)) ? '' : ' ms') + ' sau sự cố đầu</span>' +
      (s.node ? '<span class="chip">Nút ' + esc(s.node) + '</span>' : '') +
      (s.type === 'noop' ? '<span class="pv-stc is-noop">không làm gì</span>' : '') +
      (s.type === 'eval' && s.st ? '<span class="pv-stc is-' + esc(s.st) + '">' + esc(s.st0 && s.st0 !== s.st ? (STATE_VI[s.st0] || s.st0) + ' → ' : '') + esc(STATE_VI[s.st] || s.st) + '</span>' : '') + '</div>';
    var say = (sm.say[sm.k] || []).filter(function (x) { return x.e.say || x.e.note; }).map(function (x) {
      return '<p class="pv-say">' + esc(x.e.say || x.e.note) + ' <span class="pv-okb" title="Dòng ' + (x.i + 1) + ' của ví dụ chuẩn">' + OK_IC() + 'chuẩn #' + (x.i + 1) + '</span></p>';
    }).join('');
    var seeItems = s.see.map(function (m) { return '<li>' + esc(seeText(sim, m, ring)) + '</li>'; }).join('');
    if (s.part && s.part.k > 1) seeItems = '<li class="muted">Cùng lần tính với bước trước (nút phát byte về hai phía).</li>' + seeItems;
    if (s.type === 'noop') seeItems = s.info.noop.items.map(function (it) { return '<li>Phía thu của bộ chọn ' + esc(it.svc) + ' (chiều ' + esc(it.far) + '→' + esc(s.node) + '): không có lỗi hay lệnh mới nào ảnh hưởng.</li>'; }).join('');
    var see = seeItems ? '<ul class="pv-see">' + seeItems + '</ul>' : '<p class="muted">—</p>';
    var dec, act = [];
    if (s.type === 'eval') {
      dec = preemptBoxHtml(pe) + '<p class="pv-win">' + winnerText(sm, s) + '</p>' + lastDecision(s);
      s.acts.forEach(function (m) { if (!m.preempt) act.push('<li>' + esc(m.text) + '</li>'); });
      s.tx.forEach(function (x) {
        var fw = fwdOf(sim, x), bn = pv.sc.aps ? (pv.sc.aps.bytes || []).map(function (b) { return b.abbr; }).filter(function (a) { return !/APS4/.test(a); }).join('/') : '';
        var fate = rxFate(sim, x);
        act.push('<li class="pv-txli"><div class="pv-tx-h">' + (fw ? '<span class="pv-fwd">↪ <b>' + esc(x.from) + '</b> chuyển tiếp nguyên ' + esc(bn) + ' nhận từ ' + esc(fwdFrom(sim, x)) + ' sang <b>' + esc(x.to) + '</b> (không đọc, không sửa). Byte này do <b>' + esc(fw.writer) + '</b> viết cho <b>' + esc(fw.dest) + '</b>.</span>' : 'Phát ' + esc(bn) + ' <b>' + esc(x.from) + ' → ' + esc(x.to) + '</b>') +
          (ring ? ' <span class="muted">· ' + (x.val.path === 'long' ? 'đường dài' : 'đường ngắn') + '</span>' : '') +
          (x.tAcc == null ? ' <span class="pv-badb">' + BAD_IC() + 'không tới được (sợi đứt)</span>' : ' <span class="muted">· tới sau ' + esc(fnum((x.tAcc - x.t) / 1000, 3)) + ' ms</span>') + '</div>' + bytesHtml(sim, x, ring) +
          (fate ? '<div class="pv-fate">' + esc(fate) + '</div>' : '') + '</li>');
      });
      if (!act.length) act.push('<li class="muted">' + (pv.sc.aps ? 'Không đổi byte phát.' : 'Không đổi gì.') + '</li>');
    } else if (s.type === 'noop') {
      dec = '<p class="pv-win">' + esc(s.info.noop.say) + '</p>' + lastDecision(s);
      act.push('<li class="muted">Không làm gì: bộ chọn ' + esc(s.info.noop.items.map(function (x) { return x.svc + ' giữ ' + x.lane; }).join(', ')) + ', không phát gì.</li>');
    } else {
      var mz = s.see[0] && s.see[0].miss;
      if (s.type === 'info' && mz) dec = '<p class="pv-missdec"><b>Đầu dò ' + esc(s.see[0].mon || '') + ' không thấy ' + esc(mz.label) + '.</b> ' + esc(monSees(s.see[0].mon)) + (mz.types ? ' Chỉ ' + esc(mz.types.join(', ')) + ' thấy lỗi này.' : '') + ' → không có yêu cầu nào, bộ chọn giữ nguyên' + (mz.level === 'sd' ? '; luồng chạy tiếp với lỗi bit.' : '; luồng vẫn ở W nhưng hỏng.') + '</p>';
      else dec = '<p class="muted">' + esc(s.type === 'holdoff' ? 'Chưa báo ngay: đợi hết hold-off xem lỗi có tự hết không.' : s.type === 'cmd' ? 'Lệnh ngoài được đưa vào bảng yêu cầu của nút; bước sau nút tính lại.' : s.type === 'info' ? 'Không có hành động.' : 'Sự cố vật lý — chưa nút nào biết. Đầu thu sẽ phát hiện sau thời gian phát hiện.') + '</p>';
    }
    s.res.forEach(function (m) { act.push('<li class="' + (m.type === 'lost' ? 'pv-res-bad' : 'pv-res-ok') + '">' + esc(m.text) + '</li>'); });
    return head + say + '<ol class="pv-sc-rows">' +
      '<li><span class="pv-sc-n">1</span><div><b>Thấy gì</b>' + see + '</div></li>' +
      '<li><span class="pv-sc-n">2</span><div><b>Quyết định</b> <span class="muted pv-small">(nhánh tô trên lưu đồ)</span>' + dec + '</div></li>' +
      '<li><span class="pv-sc-n">3</span><div><b>Làm gì</b>' + (act.length ? '<ul class="pv-act">' + act.join('') + '</ul>' : '<p class="muted">—</p>') + '</div></li></ol>';
  }

  // ---------- lưu đồ quyết định (mỗi kind một lưu đồ) ----------
  function byteAbbr(fieldNames) {
    var bs = (pv.sc.aps && pv.sc.aps.bytes) || [];
    for (var i = 0; i < bs.length; i++) if ((bs[i].fields || []).some(function (f) { return fieldNames.indexOf(fieldKey(f, bs[i])) >= 0; })) return bs[i].abbr;
    return '';
  }
  /** Lưu đồ của kind hiện tại (định nghĩa thuần ở ProtModel.chart). */
  function chartDef(s) { return ProtModel.chart(pv.sc, s && s.info); }
  function wrapText(t, n, maxL) {
    var words = String(t).split(' '), lines = [], cur = '';
    words.forEach(function (w) { if ((cur + ' ' + w).trim().length > n && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); });
    if (cur) lines.push(cur);
    return lines.slice(0, maxL || 3);
  }
  var FL_LEGEND = '<div class="pv-flleg" aria-label="Chú giải hình">' +
    '<span><svg width="30" height="16" aria-hidden="true"><rect x="1" y="2" width="28" height="12" rx="6" class="pv-fln pv-fln--oval"/></svg>sự kiện bắt đầu</span>' +
    '<span><svg width="30" height="16" aria-hidden="true"><rect x="1" y="2" width="28" height="12" rx="2" class="pv-fln pv-fln--box"/></svg>hành động</span>' +
    '<span><svg width="30" height="18" aria-hidden="true"><polygon points="15,1 29,9 15,17 1,9" class="pv-fln pv-fln--dec"/></svg>câu hỏi: mũi tên ra luôn ghi <b>Có</b> (xuống) / <b>Không</b> (sang phải)</span>' +
    '<span><svg width="30" height="16" aria-hidden="true"><polygon points="6,2 29,2 24,14 1,14" class="pv-fln pv-fln--io"/></svg>gửi / nhận K1/K2</span>' +
    '<span><svg width="30" height="16" aria-hidden="true"><line x1="1" y1="8" x2="26" y2="8" class="pv-fle"/><path d="M24 4 L29 8 L24 12 z" class="pv-fl-ah"/></svg>mũi tên không chữ = đi tiếp</span>' +
    '<span><b class="pv-fl-nolg">1</b> thứ tự bộ máy vừa đi (tô đậm)</span></div>';
  function flowHtml(s) {
    var C = chartDef(s), CW = 176, BH = 48, DH = 70, GX = 46, GY = 26, P = 16, RH = DH;
    var cols = C.nodes.reduce(function (m, n) { return Math.max(m, n.c); }, 0) + 1, rows = C.nodes.reduce(function (m, n) { return Math.max(m, n.r); }, 0) + 1;
    var X = function (c) { return P + c * (CW + GX); }, T = function (r) { return P + r * (RH + GY); };
    var W = P * 2 + cols * CW + (cols - 1) * GX, H = P * 2 + rows * RH + (rows - 1) * GY;
    var box = {}; C.nodes.forEach(function (n) { var h = n.k === 'dec' ? DH : BH; box[n.id] = { n: n, x: X(n.c), y: T(n.r) + (RH - h) / 2, w: CW, h: h }; });
    var on = {}, outs = {}, order = [];
    s.path.forEach(function (p) {
      var k = p.split(':'), id = k[0]; if (!box[id]) return;
      on[id] = true; if (order.indexOf(id) < 0) order.push(id);
      if (k[1]) (outs[id] = outs[id] || []).push(C.outMap[k[1]] || k[1]);
    });
    var lastId = order[order.length - 1];
    var o = ['<svg class="pv-flsvg2" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Lưu đồ quyết định, nhánh vừa đi được tô và đánh số">',
      '<defs><marker id="pv-fl-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-fl-ah"/></marker>' +
      '<marker id="pv-fl-aron" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-fl-ahon"/></marker></defs>'];
    // gộp cạnh trùng (vd dScope Có/Không cùng tới dConf)
    var seen = {}, edges = [];
    C.edges.forEach(function (e) { var k = e.a + '>' + e.b; if (seen[k]) { if (e.out) seen[k].outs.push(e.out); return; } seen[k] = { a: e.a, b: e.b, outs: e.out ? [e.out] : [] }; edges.push(seen[k]); });
    var LBL = { yes: 'Có', no: 'Không' };
    edges.forEach(function (e) {
      var A = box[e.a], B = box[e.b]; if (!A || !B) return;
      var hit = on[e.a] && on[e.b] && (!e.outs.length || e.outs.some(function (x) { return (outs[e.a] || []).indexOf(x) >= 0; }));
      var pts, lab = null, acx = A.x + A.w / 2, bcx = B.x + B.w / 2;
      if (A.n.r === B.n.r) { pts = [[A.x + A.w, A.y + A.h / 2], [B.x, B.y + B.h / 2]]; lab = [A.x + A.w + 6, A.y + A.h / 2 - 6, 'start']; }
      else if (A.n.c === B.n.c) { pts = [[acx, A.y + A.h], [bcx, B.y]]; lab = [acx + 7, A.y + A.h + 13, 'start']; }
      else {
        var gy = B.y - (RH - B.h) / 2 - GY / 2, off = A.n.c > B.n.c ? 14 : -14;
        pts = [[acx, A.y + A.h], [acx, gy], [bcx + off, gy], [bcx + off, B.y]]; lab = [acx + 7, A.y + A.h + 13, 'start'];
      }
      o.push('<polyline class="pv-fle' + (hit ? ' is-on' : '') + '" points="' + pts.map(function (p) { return r1(p[0]) + ',' + r1(p[1]); }).join(' ') + '" marker-end="url(#' + (hit ? 'pv-fl-aron' : 'pv-fl-ar') + ')"/>');
      if (e.outs.length) o.push('<text class="pv-flel' + (hit ? ' is-on' : '') + '" x="' + r1(lab[0]) + '" y="' + r1(lab[1]) + '" text-anchor="' + lab[2] + '">' + esc(e.outs.map(function (x) { return LBL[x] || x; }).join(' / ')) + '</text>');
    });
    C.nodes.forEach(function (n) {
      var b = box[n.id], x = b.x, y = b.y, w = b.w, h = b.h, cls = 'pv-fln pv-fln--' + n.k + (on[n.id] ? ' is-on' : ''), shape;
      if (n.k === 'dec') shape = '<polygon class="' + cls + '" points="' + [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]].map(function (p) { return r1(p[0]) + ',' + r1(p[1]); }).join(' ') + '"/>';
      else if (n.k === 'io') shape = '<polygon class="' + cls + '" points="' + [[x + 14, y], [x + w, y], [x + w - 14, y + h], [x, y + h]].map(function (p) { return r1(p[0]) + ',' + r1(p[1]); }).join(' ') + '"/>';
      else shape = '<rect class="' + cls + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="' + (n.k === 'oval' ? h / 2 : 3) + '"/>';
      var ls = wrapText(n.t, n.k === 'dec' ? 19 : 26, n.k === 'dec' ? 3 : 3), lh = 13, ty = y + h / 2 - (ls.length - 1) * lh / 2 + 4;
      var no = order.indexOf(n.id);
      o.push('<g class="pv-flg' + (on[n.id] ? ' is-on' : '') + (n.id === lastId ? ' is-last' : '') + '" data-flid="' + esc(n.id) + '">' + shape + '<text class="pv-flt" x="' + r1(x + w / 2) + '" y="' + r1(ty) + '">' +
        ls.map(function (l, i) { return '<tspan x="' + r1(x + w / 2) + '" dy="' + (i ? lh : 0) + '">' + esc(l) + '</tspan>'; }).join('') + '</text>' +
        (no >= 0 ? '<g class="pv-fl-no"><circle cx="' + r1(x + (n.k === 'dec' ? w / 2 - 30 : 2)) + '" cy="' + r1(y + (n.k === 'dec' ? 12 : 2)) + '" r="10"/><text x="' + r1(x + (n.k === 'dec' ? w / 2 - 30 : 2)) + '" y="' + r1(y + (n.k === 'dec' ? 16 : 6)) + '">' + (no + 1) + '</text></g>' : '') + '</g>');
    });
    o.push('</svg>');
    var kindName = { sncp: 'SNCP (đầu thu tự chọn)', linear: 'tuyến tính (APS hai đầu)', ring2f: 'vòng 2 sợi', ring4f: 'vòng 4 sợi' }[pv.sc.kind] || pv.sc.kind;
    return '<div class="pv-flh"><b>Lưu đồ quyết định</b> <span class="muted pv-small">· ' + esc(kindName) + (s.node ? ' · nút ' + esc(s.node) : '') + '</span></div>' + FL_LEGEND +
      '<div class="pv-flwrap" id="pv-flwrap">' + o.join('') + '</div>';
  }
  /** Cuộn khung lưu đồ tới ô cuối của nhánh vừa đi. */
  function flowScroll() {
    var wrap = $('#pv-flwrap'), g = wrap && wrap.querySelector('.pv-flg.is-last'); if (!g) return;
    var bb = g.getBBox(), cw = wrap.clientWidth, ch = wrap.clientHeight;
    if (bb.x + bb.width > wrap.scrollLeft + cw - 10 || bb.x < wrap.scrollLeft) wrap.scrollLeft = Math.max(0, bb.x + bb.width / 2 - cw / 2);
    if (bb.y + bb.height > wrap.scrollTop + ch - 10 || bb.y < wrap.scrollTop) wrap.scrollTop = Math.max(0, bb.y + bb.height / 2 - ch * 0.55);
  }

  // ---------- sơ đồ mạng thu nhỏ đồng bộ bước ----------
  /** GD14g: bố cục mạng thu nhỏ — cùng bộ dải/làn với sơ đồ chính, bề rộng viewBox = bề rộng khung (1 đơn vị ≈ 1 px). */
  function miniGeo(sc, Wm) {
    var KS = selPerNode(sc), n2 = sc.topology.nodes.length === 2, ring = ProtModel.isRing(sc.kind);
    Wm = Math.max(240, Math.min(720, Math.round(Wm || 300)));
    return ProtModel.netLayout(sc, { W: Wm, maxH: Math.round(Wm * (ring ? 1.12 : 0.9)) + 34 * KS, r: n2 ? 15 : 16, sp: pv.miniSp || 7, fgap: 3, fpadK: 0.45, pgap: 14, fitR: false, pad: 30 + (KS ? 6 : 0), padX: KS ? 44 : 34,
      trim: n2 ? 18 : 6, lab: 8, selRows: KS, selH: 17, minH: n2 ? 120 : 200 }, pv.cap);
  }
  /** GD14i: bước có chiếm quyền? → { p (dinfo preempt), text (lời thường), wtr (câu huỷ WTR nếu có) } | null. */
  function stepPreempt(s) {
    var p = s && s.info && s.info.preempt; if (!p || (s.part && s.part.k > 1)) return null;
    var m = (s.acts || []).filter(function (q) { return q.preempt && q.type === 'info'; })[0], w = (s.acts || []).filter(function (q) { return q.preempt && q.type === 'wtr'; })[0];
    return { p: p, text: m ? m.text : '', wtr: w ? w.text : '' };
  }
  /** Luồng bị đẩy khỏi P ở bước chiếm quyền (tuyến tính: luồng mang số kênh bị thua) → nhấp nháy trên sơ đồ. */
  function preemptSvcs(sc, s) {
    var pe = stepPreempt(s), out = {}; if (!pe || pe.p.ring) return out;
    (sc.services || []).forEach(function (v) { if (v && v.ch === pe.p.ch && v.kind !== 'extra') out[v.id] = true; });
    return out;
  }
  function preemptBoxHtml(pe) {
    if (!pe) return '';
    return '<div class="pv-preempt" role="note"><span class="pv-preb">⚔ chiếm quyền</span> ' + esc(pe.text.replace(/^Chiếm quyền:\s*/, '')) +
      '<div class="pv-prvs"><span class="pv-prw">thắng: ' + esc(pe.p.win.name) + (pe.p.win.pos ? ' #' + pe.p.win.pos : '') + '</span> <span class="muted">so với</span> <span class="pv-prl">thua: ' + esc(pe.p.lose.name) + (pe.p.lose.pos ? ' #' + pe.p.lose.pos : '') + '</span> <span class="muted pv-small">(# = hạng trong bảng ưu tiên bên cạnh, 1 = cao nhất; không phải số dòng của bảng chuẩn)</span></div>' +
'</div>';
  }
  function miniHtml(sm, s, Wm) {
    var prevS = sm.k > 0 ? sm.steps[sm.k - 1].snap || {} : {}, fl = function (c) { return c ? ' is-flash' : ''; };
    var sc = pv.sc, snap = s.snap || {}, nodes = sc.topology.nodes, sf = snap.fib || {};
    var G = miniGeo(sc, Wm || pv.miniW), P = G.pos, Hm = G.H, selBy = {};
    (snap.sel || []).forEach(function (v) { (selBy[v.node] = selBy[v.node] || []).push(v); });
    pv.miniSeq = (pv.miniSeq || 0) + 1;
    var o = ['<svg class="pv-minisvg" viewBox="0 0 ' + G.W + ' ' + Hm + '" data-sp="' + G.sp + '" role="img" aria-label="Sơ đồ mạng ở bước này"><defs><marker id="pv-mk-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-la-ahs"/></marker></defs>'];
    var seg = function (a, b, d) {
      var A = P[a], B = P[b]; if (!A || !B) return null;
      var ux = B.x - A.x, uy = B.y - A.y, L = Math.hypot(ux, uy) || 1, nx = -uy / L, ny = ux / L;
      return { x1: A.x + nx * d, y1: A.y + ny * d, x2: B.x + nx * d, y2: B.y + ny * d };
    };
    // nhịp: mỗi sợi một dải con + vạch sợi; ✕ / SD ở giữa sợi hỏng (cả nhịp hỏng: một ✕ giữa nhịp)
    sc.topology.links.forEach(function (l) {
      var fs = l.fibers || [], all = fs.length && fs.every(function (f) { return sf[f.id] === 'sf'; });
      var chg = sm.k > 0 && fs.some(function (f) { return sf[f.id] !== (prevS.fib || {})[f.id]; });
      fs.forEach(function (f) {
        var g = G.fib[f.id]; if (!g) return;
        var st = sf[f.id] || 'ok';
        o.push('<line class="pv-mband pv-r-' + esc(f.role) + (st === 'sf' ? ' is-sf' : st === 'sd' ? ' is-sd' : '') + '" x1="' + r1(g.x1) + '" y1="' + r1(g.y1) + '" x2="' + r1(g.x2) + '" y2="' + r1(g.y2) + '" stroke-width="' + r1(g.w) + '"/>' +
          '<line class="pv-mlk' + (st === 'sf' ? ' is-sf' : st === 'sd' ? ' is-sd' : '') + fl(chg) + '" x1="' + r1(g.x1) + '" y1="' + r1(g.y1) + '" x2="' + r1(g.x2) + '" y2="' + r1(g.y2) + '"/>');
        if (!all && (st === 'sf' || st === 'sd')) o.push('<text class="pv-mx' + (st === 'sd' ? ' is-sd' : '') + '" x="' + r1((g.x1 + g.x2) / 2) + '" y="' + r1((g.y1 + g.y2) / 2 + 4) + '">' + (st === 'sf' ? '✕' : 'SD') + '</text>');
      });
      var lg = G.links[l.id];
      if (all && lg) o.push('<text class="pv-mx" x="' + r1(lg.mx + lg.nx * lg.base) + '" y="' + r1(lg.my + lg.ny * lg.base + 5) + '">✕</text>');
      var dfs = fs.map(function (f) { return (snap.defect || {})[f.id]; }).filter(Boolean);
      if (dfs.length && lg && !fs.some(function (f) { return sf[f.id]; })) o.push('<text class="pv-mx is-dft' + fl(chg) + '" x="' + r1(lg.lx) + '" y="' + r1(lg.ly) + '">⚡' + esc(dfs[0].t) + '</text>');
    });
    // GD14g: mỗi chiều mỗi luồng một đường liền; bấm luồng → luồng khác mờ, chấm sáng chạy dọc đường
    var hl = null; if (pv.miniSel) { hl = {}; hl[pv.miniSel] = true; }
    o.push('<g class="pv-mflows">' + flowsSvg(G, snapFlows(snap), { pre: 'pm' + pv.miniSeq, sz: flowSizes(G.sp), hl: hl, run: hl ? 'hl' : false, fib: sf, flashSvc: preemptSvcs(sc, s), unpIcon: true,
      flash: sm.k > 0 ? function (x, d, di) { return dirChanged(prevS, x.id, di, d); } : null }).html + '</g>');
    nodes.forEach(function (n) {
      var p = P[n.id], st = (snap.st || {})[n.id] || 'idle', bd = (snap.bd || {})[n.id] || '';
      var nchg = sm.k > 0 && (st !== (prevS.st || {})[n.id] || bd !== (prevS.bd || {})[n.id]);
      if (selBy[n.id]) bd = '';   // thẻ bộ chọn đã nói "đang chọn W/P"
      var below = p.y > G.cy + 0.5 || nodes.length <= 2;
      o.push('<g class="pv-mn is-' + esc(st) + (s.node === n.id ? ' is-cur' : '') + fl(nchg) + '"><circle cx="' + r1(p.x) + '" cy="' + r1(p.y) + '" r="' + G.r + '"/><text class="pv-mnt" x="' + r1(p.x) + '" y="' + r1(p.y + 4) + '">' + esc(n.id) + '</text>' +
        (bd ? '<text class="pv-mnb" x="' + r1(p.x) + '" y="' + r1(p.y + (below ? G.r + 13 + (nodes.length <= 2 ? G.maxHalf * 0.0 : 0) : -G.r - 6)) + '">' + esc(bd) + '</text>' : '') + '</g>');
    });
    // bộ chọn SNCP: thẻ ở nút đầu thu, nhấp nháy khi khác bước trước
    var prevSel = {}; (prevS.sel || []).forEach(function (v) { prevSel[selKey(v)] = v.lane + (v.forced ? '!' : ''); });
    if (sm.k === 0) prevSel = null;
    Object.keys(selBy).forEach(function (nid) {
      var p = P[nid], top = p.y <= G.cy + 0.5;
      o.push(selStack(selBy[nid], p.x, p.y, top, G.r + 4, 15, 2, prevSel));
    });
    // gói APS của bước này: mũi tên từ nút phát tới hàng xóm, nhấp nháy
    (s.tx || []).forEach(function (x) {
      var g = seg(x.from, x.to, 0); if (!g) return;
      var fw = fwdOf(sm.sim || pv.sim, x), r0 = reqInfo(x.val, ProtModel.isRing(sc.kind)), r = { abbr: fw ? '↪' + fw.writer + ': ' + r0.abbr : r0.abbr };
      var mx = g.x1 + (g.x2 - g.x1) * 0.55, my = g.y1 + (g.y2 - g.y1) * 0.55, w = Math.max(28, r.abbr.length * 6.5 + 8);
      o.push('<g class="pv-mpkt is-flash' + (x.tAcc == null ? ' is-lost' : '') + '"><line x1="' + r1(g.x1 + (g.x2 - g.x1) * 0.2) + '" y1="' + r1(g.y1 + (g.y2 - g.y1) * 0.2) + '" x2="' + r1(g.x1 + (g.x2 - g.x1) * 0.78) + '" y2="' + r1(g.y1 + (g.y2 - g.y1) * 0.78) + '" marker-end="url(#pv-mk-ar)"/>' +
        '<g class="pv-fk-request"><animateTransform attributeName="transform" type="translate" from="' + r1(g.x1 - mx) + ' ' + r1(g.y1 - my) + '" to="0 0" dur="0.9s" fill="freeze"/><rect x="' + r1(mx - w / 2) + '" y="' + r1(my - 8) + '" width="' + r1(w) + '" height="15" rx="4"/><text x="' + r1(mx) + '" y="' + r1(my + 3) + '">' + esc(r.abbr) + (x.tAcc == null ? ' ✕' : '') + '</text><title>' + esc(abbrTitle(r0.abbr)) + '</title></g></g>');
    });
    o.push('</svg>');
    var svc = (snap.svc || []).map(function (v) {
      var dirs = v.dirs || [], tip = dirs.map(function (d) { return d.from + '→' + d.to + ': ' + (ProtModel.pathChain(d.segs).text || '—') + ' (' + laneCh(d.lane) + (d.ok ? '' : ', đứt' + (d.at ? ' ở ' + d.at : '')) + ')'; }).join(' · ');
      var head = (v.up ? (v.extra ? 'chạy' : dirs.length ? dirSummary(dirs) : 'đang chạy') : v.squelch ? 'squelch (AIS)' : v.extra ? 'bị ngắt' : 'MẤT' + (dirs.length ? ' · ' + dirSummary(dirs) : ''));
      // GD14i: chiều chạy trên W đang SD → nói rõ "mất bảo vệ"
      if (!v.extra && dirs.some(function (d) { return d.ok && d.lane === 'w' && d.segs.some(function (q) { return q[2] !== 'p' && sf[q[3]] === 'sd'; }); })) head += ' · ⚠ mất bảo vệ (SD)';
      return '<span class="pv-msvc ' + (v.up ? 'is-up' : 'is-down') + (pv.miniSel === v.id ? ' is-sel' : '') + '" data-pmsvc="' + esc(v.id) + '" role="button" tabindex="0" title="' + esc(tip + ' · Bấm để làm nổi luồng này') + '"><i class="pv-swatch pv-sv' + svcIdx(v.id) + '"></i><b>' + esc(svcShort(v)) + '</b>: ' + esc(head) + '</span>';
    }).join('');
    var peM = stepPreempt(s);
    return '<div class="pv-flh pv-minih"><span class="pv-minit"><b>Mạng ở bước này</b> <span class="muted pv-small">· mỗi chiều một đường; màu = luồng; liền = W, viền đôi = P, chữ U = quay đầu</span></span>' + (sm.src ? '<span class="pv-minitools">' + vzBarHtml('mini') + zoomBtnHtml('step') + '</span>' : '') + '</div>' +
      (peM ? '<div class="pv-mpre is-flash"><span class="pv-preb">⚔ chiếm quyền</span> ' + esc(peM.text.replace(/^Chiếm quyền:\s*/, '')) + '</div>' : '') + o.join('') + (sm.src ? slotNoteHtml(pv.sc) : '') + '<div class="pv-msvcs">' + svc + '</div>';
  }

  // ---------- So sánh kiểu giám sát (SNC/I ↔ SNC/N ↔ SNC/S): cùng lỗi, cùng đồng hồ, mỗi bản một mạng ----------
  function cmpDefaults() {
    var sc = pv.sc, sim = pv.sim, trs = sc.triggers || [];
    var t = trs.filter(function (x) { return x.types && x.types.length < ((sc.monitoring || {}).types || []).length; })[0] || trs[0];
    var g = (sim.groups || [])[0], hops = g ? ProtModel.chanHops(sim, g, 1, g.T) : null;
    return { trig: t ? t.id : 'LOS', fiber: hops && hops[0] && hops[0].fiber ? hops[0].fiber.id : Object.keys(sim.topo.fib)[0], svc: g ? g.svc[0].s.id : '' };
  }
  function cmpEvent(c) {
    var sim = pv.sim, F = sim.topo.fib[c.fiber]; if (!F) return null;
    var base = { link: F.link.id, fiber: c.fiber };
    if (c.trig === 'LOS') base.type = 'cut'; else if (/^DEG$/.test(c.trig)) base.type = 'sd';
    else { base.type = 'defect'; base.trigger = c.trig; if (c.svc) base.svc = c.svc; }
    return base;
  }
  function cmpHtml() {
    var sc = pv.sc, c = pv.cmp || (pv.cmp = cmpDefaults()), types = (sc.monitoring || {}).types || [];
    var fibs = Object.keys(pv.sim.topo.fib), svcs = (pv.sim.groups || []).map(function (g) { return g.svc[0].s; });
    var ctl = '<div class="pv-cmpctl"><label class="toolbar-label">Lỗi <select class="pv-sel" data-pcmp="trig">' + (sc.triggers || []).map(function (t) { return '<option value="' + esc(t.id) + '"' + (t.id === c.trig ? ' selected' : '') + '>' + esc(t.id + ' – ' + (t.label || '')) + '</option>'; }).join('') + '</select></label>' +
      '<label class="toolbar-label">trên sợi <select class="pv-sel" data-pcmp="fiber">' + fibs.map(function (id) { var F = pv.sim.topo.fib[id]; return '<option value="' + esc(id) + '"' + (id === c.fiber ? ' selected' : '') + '>' + esc(id + ' (' + fiberDesc(F.f, F.link) + ')') + '</option>'; }).join('') + '</select></label>' +
      (svcs.length > 1 ? '<label class="toolbar-label">luồng <select class="pv-sel" data-pcmp="svc">' + svcs.map(function (v) { return '<option value="' + esc(v.id) + '"' + (v.id === c.svc ? ' selected' : '') + '>' + esc(v.id) + '</option>'; }).join('') + '<option value=""' + (!c.svc ? ' selected' : '') + '>mọi luồng</option></select></label>' : '') +
      '<button type="button" class="btn btn--sm btn--primary" data-pact="cmprun">' + icl('play', 'Gây lỗi trên ' + types.length + ' bản', 14) + '</button><button type="button" class="btn btn--sm" data-pact="cmpmon">' + icl('x', 'Đóng', 14) + '</button></div>';
    var ev = cmpEvent(c), panes = types.map(function (t) {
      var o = {}; for (var k in pv.opts) o[k] = pv.opts[k]; o.monitoring = t.id;
      var sim = ProtModel.create(sc, o), res = '';
      if (c.ran && ev) {
        ProtModel.apply(sim, copy(ev)); ProtModel.runAll(sim, 2e7);
        var sw = sim.marks.filter(function (m) { return m.type === 'switch' && /→ P/.test(m.text); })[0];
        res = sw ? '<span class="pv-okb">chuyển sang P sau ' + esc(msAuto(sw.t)) + '</span>' : '<span class="pv-badb">không chuyển</span>';
        var lost = ProtModel.services(sim).filter(function (x) { return !x.up && !x.extra; });
        res += lost.length ? ' <span class="pv-badb">mất: ' + esc(lost.map(function (x) { return x.id; }).join(', ')) + '</span>' : ' <span class="pv-okb">mọi luồng chạy</span>';
      }
      var snap = ProtModel.snapshot(sim);
      return '<div class="pv-cmpp"><h3>' + esc(t.id) + ' <small class="muted">' + esc(t.name || '') + '</small></h3><p class="pv-small">' + esc(t.sees || t.desc || '') + '</p>' +
        '<div class="pv-cmpres">' + (res || '<span class="muted pv-small">bấm “Gây lỗi” để chạy cả hai bản cùng lúc</span>') + '</div>' +
        miniHtml({ k: 0, steps: [] }, { snap: snap, tx: [], node: null }, 300) + probeNotesHtml(sim, snap.probes) + '</div>';
    }).join('');
    return '<section class="card pv-cmpmon" aria-label="So sánh kiểu giám sát"><div class="section-title"><h2>So sánh kiểu giám sát</h2><span class="muted">cùng lỗi, cùng thời điểm; mỗi bản một kiểu giám sát</span></div>' + ctl + '<div class="pv-cmpg" style="--n:' + types.length + '">' + panes + '</div></section>';
  }
  function cmpRender() { var b = $('#pv-cmpmon'); if (b) b.innerHTML = pv.cmpOpen ? cmpHtml() : ''; }

  // =====================================================================
  // GD14e: đường đi A→Z, tra viết tắt, nhật ký tuần tự trực tiếp, nhịp theo sự kiện, bố cục rộng
  // =====================================================================
  var CIRC = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫', '⑬', '⑭', '⑮', '⑯', '⑰', '⑱', '⑲', '⑳'];
  var BEAT_MS = 1300;
  function segs3(segs) { return (segs || []).map(function (s) { return Array.isArray(s) ? s : [s.from, s.to, s.lane]; }); }
  /** Đường W và P cố định của luồng tuyến tính (SNCP/MSP/ODU), theo chiều from → to của dịch vụ. */
  function staticPaths(x) {
    var g = x.g; if (!g || x.extra) return null;
    var gs = g.svc.filter(function (q) { return q.s.id === x.id; })[0]; if (!gs) return null;
    var w = g.chans[gs.ch], p = g.chans[0]; if (!w || !p) return null;
    var rv = x.s.from !== g.H, f = function (a) { a = a.slice(); if (rv) a.reverse(); return a.join(' → '); };
    return { w: f(w.nodes), p: f(p.nodes) };
  }
  /** HTML "Đường đi" của một luồng: W/P cố định (tuyến tính) + đường hiện tại hai chiều, ↩ = vòng lại tại nút. */
  function pathHtml(x) {
    var sp = staticPaths(x), out = '';
    if (sp) out += '<div class="pv-path"><span class="pv-pw" title="Đường làm việc">W: ' + esc(sp.w) + '</span><span class="pv-pp" title="Đường bảo vệ">P: ' + esc(sp.p) + '</span></div>';
    var dirs = [['fwd', x.s.from, x.s.to], ['rev', x.s.to, x.s.from]].map(function (d) {
      var r = x[d[0]], c = ProtModel.pathChain(segs3(r.segs));
      var lane = r.segs && r.segs.some(function (s) { return s.lane === 'p'; }) ? 'P' : r.segs && r.segs.length ? (r.segs[0].lane === 'x' ? 'P (extra)' : 'W') : '';
      return '<span class="pv-pdir"><b>' + esc(d[1] + '→' + d[2]) + ':</b> ' + (c.text ? esc(c.text) + (r.ok ? ' <small>(' + lane + ')</small>' : ' <small class="pv-badt">✕ đứt ở ' + esc(r.breakAt || '?') + '</small>') : '<small class="muted">không có đường</small>') + '</span>';
    });
    return out + '<div class="pv-path2">' + dirs.join('') + '</div>';
  }
  /** Tô đường đi hiện tại của luồng đang chọn trên sơ đồ: mũi tên theo chiều + số chặng ①②③; tuyến tính thêm đường còn lại mờ nét đứt. */
  function drawRoute() {
    var g0 = $('#pv-route'); if (!g0) return;
    var id = pv.routeSel, sim = pv.sim; if (!id) { g0.innerHTML = ''; return; }
    var x = ProtModel.services(sim).filter(function (q) { return q.id === id; })[0]; if (!x) { g0.innerHTML = ''; return; }
    var out = [];
    if (x.g && !x.extra) {
      var gs = x.g.svc.filter(function (q) { return q.s.id === x.id; })[0], viaP = x.fwd.viaP;
      var other = ProtModel.chanHops(sim, x.g, viaP ? gs.ch : 0, x.s.from === x.g.H ? x.g.T : x.g.H) || [];
      other.forEach(function (h) {
        var pp = h.fiber && fibFromTo(h.fiber.id, h.from); if (!pp) return;
        out.push('<line class="pv-rt-alt" x1="' + r1(pp[0].x) + '" y1="' + r1(pp[0].y) + '" x2="' + r1(pp[1].x) + '" y2="' + r1(pp[1].y) + '"/>');
      });
    }
    // số chặng đặt trên đúng làn của chiều from → to (GD14g), gần đầu đoạn để không đè nhãn W/P ở giữa
    var fg = (pv.flowGeo || {})[x.id + '|0'];
    (x.fwd.segs || []).forEach(function (s, i) {
      var sg = fg && fg.segs.filter(function (q) { return q.i === i; })[0], m;
      if (sg) m = lerpP(sg.a, sg.b, 0.12 + Math.min(0.1, 30 / Math.max(1, sg.L)));
      else { var pp = fibFromTo(s.fiber, s.from); if (!pp) return; m = lerpP(pp[0], pp[1], 0.5); }
      out.push('<g class="pv-rtn"><circle cx="' + r1(m.x) + '" cy="' + r1(m.y) + '" r="9"/><text x="' + r1(m.x) + '" y="' + r1(m.y + 4) + '">' + (i + 1) + '</text></g>');
    });
    g0.innerHTML = out.join('');
  }

  // =====================================================================
  // GD14g: khớp khoảng làn theo cỡ hiển thị + màn phóng to sơ đồ (lớp toàn màn hình, bộ máy riêng)
  // =====================================================================
  /** Sơ đồ tự do: làn phải cách nhau ≥ 7 px trên màn hình → đo tỉ lệ hiển thị, đổi khoảng làn và vẽ lại sơ đồ nếu lệch. */
  function fitFree() { fitFree0(); vzApply('free'); }
  function fitFree0() {
    for (var i = 0; i < 2; i++) {
      var svg = $('#pv-svg'), m = svg && svg.getScreenCTM && svg.getBoundingClientRect().width ? svg.getScreenCTM() : null;
      if (!m || !m.a || !pv.geo) return;
      var want = spFor(m.a / (+svg.getAttribute('data-vz') || 1), 7); if (Math.abs(want - pv.geo.sp) < 0.4) return;
      pv.freeSp = want; pv.geo = layout(pv.sc);
      svg.insertAdjacentHTML('beforebegin', svgHtml(pv.sc)); svg.parentNode.removeChild(svg);
      pv.svg = $('#pv-svg'); pv.levers = {}; pv.nst = null; refresh(true);
    }
  }
  /** Mạng ở bước này: viewBox rộng bằng khung; khung bị giới hạn chiều cao thì tăng khoảng làn (≥ 7 px) và vẽ lại. */
  function renderMini(sm, s) {
    var box = $('#pv-mini'); if (!box) return;
    pv.miniW = Math.max(240, (box.clientWidth || 316) - 16);
    var draw = function () { box.innerHTML = miniHtml(sm, s) + (s.snap && s.snap.probes ? probeNotesHtml(sm.sim, s.snap.probes) : ''); };
    draw();
    for (var i = 0; i < 2; i++) {
      var svg = box.querySelector('.pv-minisvg'), m = svg && svg.getBoundingClientRect().width && svg.getScreenCTM ? svg.getScreenCTM() : null;
      if (!m || !m.a) break;
      var want = Math.min(10, spFor(m.a, 7)); if (Math.abs(want - +svg.getAttribute('data-sp')) < 0.4) break;
      pv.miniSp = want; draw();
    }
    bindRun('mini', box);
    vzApply('mini');
  }
  function zoomBtnHtml(where) {
    return '<button type="button" class="btn-ghost btn-sm pv-zbtn" data-pzoom="' + where + '" title="Mở sơ đồ ra màn riêng: to hơn, chạy demo theo từng sự kiện, bật/tắt từng luồng (Esc để đóng)">' + icl('zoom-in', 'Phóng to sơ đồ', 15) + '</button>';
  }
  /** Nhật ký: một dòng "X → Y · mã · nghĩa" hoặc "X <việc>". */
  function seqText(sim, m, ring) {
    if (m.type === 'tx' && m.val) {
      var r = reqInfo(m.val, ring), wr = ring && m.fwd ? ' <span class="pv-sqfw">↪ hộ ' + esc(ProtModel.nodeByNum(sim.topo, m.val.src) || '') + '</span>' : '';
      return '<b>' + esc(m.node) + ' → ' + esc(m.to || '?') + '</b> <span class="pv-sqc pv-fk-request">' + esc(r.abbr) + '</span>' + wr + ' <span class="pv-sqt">' + esc(msgPlain(sim, m.val, ring)) + '</span>';
    }
    return (m.node ? '<b>' + esc(m.node) + '</b> ' : '') + (m.preempt && m.type === 'info' ? '<span class="pv-preb">⚔ chiếm quyền</span> ' + esc(m.text.replace(/^Chiếm quyền:\s*/, '')) : esc(m.text));
  }
  function seqWanted(m) { return m.type === 'tx' || m.user || m.type === 'switch' || m.type === 'detect' || m.type === 'noop' || (m.type === 'info' && (m.miss || m.preempt)); }

  /** Dựng bộ máy riêng của màn phóng to cho kịch bản src ('free' = các thao tác ở Mô phỏng tự do, hoặc id ví dụ), chạy tới tUntil (µs; null = chưa chạy). */
  function zoomBuild(src, tUntil) {
    var z = pv.z, sc = pv.sc, ex = (sc.examples || []).filter(function (e) { return e.id === src; })[0], o = {}, k, evs = [];
    for (k in pv.opts) o[k] = pv.opts[k];
    if (ex) { for (k in (ex.setup || {})) o[k] = ex.setup[k]; evs = (ex.events || []).map(function (e) { return { at: num(e.atMs, 0) * 1000 + 1, ev: e }; }); }
    else { src = 'free'; evs = (pv.userLog || []).map(function (u) { return { at: u.at, ev: u.ev }; }); }
    z.src = src; z.ex = ex || null; z.opts = o; z.custom = false;
    var sim = ProtModel.create(sc, o);
    // tuyến ban đầu của mọi chiều (để biết luồng nào bị ảnh hưởng khi chạy demo)
    z.base = {}; liveFlows(sim).forEach(function (x) { x.dirs.forEach(function (d, di) { z.base[x.id + '|' + di] = JSON.stringify(d.segs); }); });
    evs.sort(function (a, b) { return a.at - b.at; }).forEach(function (e) { ProtModel.apply(sim, copy(e.ev), Math.max(0.001, e.at / 1000)); });
    if (tUntil != null && tUntil > 0) ProtModel.advance(sim, tUntil);
    z.sim = sim; z.ver = -1; z.beat = null; z.vt = null; z.done = false; z.cap = '';
    z.evlog = evs.map(function (e) { return { at: e.at, ev: copy(e.ev) }; }); z.simB = null; z.view = 'after'; z.wtrWait = null; z.sumOn = false;
  }
  function zoomOpen(where) {
    var sc = pv.sc, v = document.getElementById('view-prot'); if (!sc || !v) return;
    if (pv.z) zoomClose(true);
    if (pv.playing) setPlaying(false);
    smSetAuto(false);
    pv.z = { where: where, hide: {}, sel: null, playing: false, paceF: pv.st.paceF || 1, zf: 1, logOpen: !(window.innerWidth < 820), opener: document.activeElement };
    var st = where === 'step' && pv.sm && pv.sm.steps[pv.sm.k];
    if (st) zoomBuild(pv.sm.src === 'mine' ? 'free' : pv.sm.src, st.t);
    else zoomBuild('free', pv.sim.t);
    var box = document.createElement('div');
    box.className = 'pv-zoom'; box.id = 'pv-zoom'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Sơ đồ phóng to: ' + (sc.name || sc.id));
    v.appendChild(box);
    document.documentElement.classList.add('pv-zoom-open');
    zoomShell();
    try { history.replaceState(null, '', location.href.split('#')[0] + '#prot/' + sc.id + '/zoom'); } catch (e) { /* bỏ qua */ }
    var c = $('#pv-zoom [data-pzact="close"]'); if (c) c.focus();
    startLoop();
  }
  function zoomClose(silent) {
    var z = pv.z; pv.z = null;
    var box = $('#pv-zoom'); if (box) box.parentNode.removeChild(box);
    document.documentElement.classList.remove('pv-zoom-open');
    if (pv.runSets) delete pv.runSets.zoom;
    if (silent) return;
    if (pv.sc) { try { history.replaceState(null, '', location.href.split('#')[0] + '#prot/' + pv.sc.id); } catch (e) { /* bỏ qua */ } }
    if (z && z.opener && z.opener.focus && document.contains(z.opener)) z.opener.focus();
    if (pv.mode === 'free') { fitFree(); refresh(true); }
  }
  /** Khung màn phóng to: thanh điều khiển, sân khấu SVG, cột phải (dòng chú thích, luồng, cắt nhanh, nhật ký). */
  function zoomShell() {
    var z = pv.z, sc = pv.sc, box = $('#pv-zoom'); if (!z || !box) return;
    var ring = ProtModel.isRing(sc.kind);
    var srcs = [{ id: 'free', label: 'Tự do: thao tác ở Mô phỏng tự do' + ((pv.userLog || []).length ? '' : ' (chưa có)') }].concat((sc.examples || []).map(function (ex) { return { id: ex.id, label: 'Ví dụ: ' + (ex.title || ex.id) }; }));
    var pfs = [0.5, 1, 2, 3];
    box.innerHTML = '<div class="pv-zbar">' +
        '<b class="pv-ztitle">' + esc(sc.short || sc.name || sc.id) + '</b>' +
        '<label class="toolbar-label pv-zsrcl">Kịch bản <select class="pv-sel" id="pv-zsrc">' + srcs.map(function (s) { return '<option value="' + esc(s.id) + '"' + (s.id === z.src ? ' selected' : '') + '>' + esc(s.label) + '</option>'; }).join('') + '</select></label>' +
        '<span class="pv-playg" role="group" aria-label="Điều khiển phát"><button type="button" class="btn btn--primary pv-zdemo" data-pzact="demo" title="Phát kịch bản đã chọn từ đầu, mỗi sự kiện một nhịp">' + icl('play', 'Chạy demo') + '</button>' +
        '<button type="button" class="btn" data-pzact="play" id="pv-zplay" aria-pressed="false" title="Dừng / tiếp tục phát (phím Space)">' + icl('play', 'Tiếp') + '</button>' +
        '<button type="button" class="btn" data-pzact="step" title="Xử lý sự kiện kế tiếp rồi dừng">' + icl('step-forward', 'Từng sự kiện') + '</button>' +
        '<button type="button" class="btn pv-zfinal" data-pzact="final" title="Chạy ngay tới khi mạng ổn định, không hoạt hình (chọn kịch bản khác = chạy kịch bản đó từ đầu). Gặp hẹn giờ WTR thì dừng trước; bấm lần nữa để chạy qua WTR">' + icl('skip-forward', 'Tới kết quả') + '</button>' +
        '<button type="button" class="btn" data-pzact="reset" title="Về đầu kịch bản (t = 0), chưa chạy">' + icl('rotate-ccw', 'Đặt lại') + '</button></span>' +
        '<span class="seg-group pv-zview" role="group" aria-label="So sánh trước và sau"><button type="button" class="seg-btn" data-pzview="before" title="Trạng thái ngay trước sự cố / lệnh gần nhất">Trước</button><button type="button" class="seg-btn is-on" data-pzview="after" title="Trạng thái hiện tại / kết quả cuối">Sau</button></span>' +
        '<span class="seg-group" role="group" aria-label="Tốc độ nhịp">' + pfs.map(function (x) { return '<button type="button" class="seg-btn' + (x === z.paceF ? ' is-on' : '') + '" data-pzpf="' + x + '">×' + String(x).replace('.', ',') + '</button>'; }).join('') + '</span>' +
        '<span class="seg-group pv-zzoom" role="group" aria-label="Thu phóng"><button type="button" class="seg-btn" data-pzz="out" aria-label="Thu nhỏ" title="Thu nhỏ">' + ic('zoom-out') + '</button><button type="button" class="seg-btn" data-pzz="fit" aria-label="Vừa màn hình" title="Vừa màn hình">' + ic('scan') + '</button><button type="button" class="seg-btn" data-pzz="in" aria-label="Phóng to" title="Phóng to">' + ic('zoom-in') + '</button></span>' +
        '<span class="pv-zclock" id="pv-zclock"></span>' +
        '<button type="button" class="btn pv-zclose" data-pzact="close" title="Đóng (Esc)" aria-label="Đóng màn phóng to">' + icl('x', 'Đóng') + '</button></div>' +
      '<div class="pv-zcap" id="pv-zcap" aria-live="polite"></div><div class="pv-zsum" id="pv-zsum" aria-live="polite" hidden></div>' +
      '<div class="pv-zmain"><div class="pv-zstage" id="pv-zstage"></div>' +
        '<aside class="pv-zside" aria-label="Điều khiển luồng và nhật ký">' +
          '<div class="pv-zsec"><div class="pv-zh">Luồng <span class="muted pv-small">bấm tên để làm nổi + chấm chạy A → Z</span></div>' + slotNoteHtml(sc) + '<div class="pv-zchips" id="pv-zchips"></div></div>' +
          '<div class="pv-zsec"><div class="pv-zh">Cắt nhanh <span class="muted pv-small">hoặc bấm thẳng vào sợi' + (ring ? ' / nút' : '') + '</span></div><div class="pv-zquick">' +
            sc.topology.links.map(function (l) { return '<button type="button" class="var-chip" data-pzcut="' + esc(l.id) + '" title="Cắt / sửa cả nhịp ' + esc(l.a + '–' + l.b) + '">' + ic('scissors', 13) + esc(l.a + '–' + l.b) + (sc.topology.links.filter(function (q) { return [q.a, q.b].sort().join() === [l.a, l.b].sort().join(); }).length > 1 ? ' (' + esc(l.id) + ')' : '') + '</button>'; }).join('') +
            (ring ? sc.topology.nodes.map(function (n) { return '<button type="button" class="var-chip" data-pznode="' + esc(n.id) + '" title="Làm hỏng / sửa nút ' + esc(n.id) + '">' + ic('server-off', 13) + 'nút ' + esc(n.id) + '</button>'; }).join('') : '') +
            '<button type="button" class="var-chip" data-pzact="repair">' + ic('wrench', 13) + 'Sửa hết</button></div></div>' +
          '<details class="pv-zsec pv-zlogbox"' + (z.logOpen ? ' open' : '') + '><summary class="pv-zh">Nhật ký tuần tự</summary><ol class="pv-seq pv-zseq" id="pv-zseq"></ol></details>' +
          '<div class="pv-zlegend muted pv-small">● nguồn · ▶ đích · nét liền = đang trên W · viền đôi = đang trên P · chữ U = quay đầu (vòng lại) · ✕ = đứt · chấm chạy = đi theo luồng từ nguồn tới đích</div>' +
        '</aside></div>';
    zoomGeo(); zoomRefresh(true);
  }
  /** Bố cục cho màn phóng to: viewBox theo cỡ sân khấu (tối thiểu 760 × 560), làn 12 đơn vị (≥ 12 px khi vừa màn). */
  function zoomGeo() {
    var z = pv.z, st = $('#pv-zstage'); if (!z || !st) return;
    var ring = ProtModel.isRing(pv.sc.kind), n2 = pv.sc.topology.nodes.length === 2, narrow = st.clientWidth < 700;
    // màn hẹp (điện thoại): vẽ ở cỡ cố định lớn rồi cuộn / thu phóng trong khung; màn rộng: vừa khít khung (chừa chỗ để không hiện thanh cuộn)
    var w = narrow ? (n2 ? 900 : 1000) : Math.max(760, st.clientWidth - 28), h = narrow ? (n2 ? 560 : 900) : Math.max(560, st.clientHeight - 28);
    z.geo = ProtModel.netLayout(pv.sc, { W: w, maxH: h, r: 40, sp: 12, pgap: 40, pad: 90, padX: Math.max(150, w * 0.16), trim: ring || !n2 ? 12 : 34, lab: 18, selRows: selPerNode(pv.sc), selH: 28, minH: Math.min(h, n2 ? 320 : 420) }, pv.cap);
  }
  function zoomHl() {
    var z = pv.z, hl = null;
    if (z.sel) { hl = {}; hl[z.sel] = true; return hl; }
    // đang chạy demo / đã có lỗi: luồng có đường khác lúc đầu hoặc đang đứt được làm nổi
    liveFlows(zSim()).forEach(function (x) { x.dirs.forEach(function (d, di) { if (!d.ok || z.base[x.id + '|' + di] !== JSON.stringify(d.segs)) { hl = hl || {}; hl[x.id] = true; } }); });
    return hl;
  }
  /** Vẽ lại SVG + chip luồng + chú thích + nhật ký theo trạng thái bộ máy của màn phóng to. */
  function zoomRefresh(force) {
    var z = pv.z; if (!z) return;
    var sim = zSim(), sc = pv.sc, G = z.geo, st = $('#pv-zstage'); if (!st || !G) return;
    if (!force && z.sim.ver === z.ver) return;
    z.ver = z.sim.ver;
    var ring = ProtModel.isRing(sc.kind), sf = sim.fib, o = [], hl = zoomHl(), sz = flowSizes(G.sp, true), K = selPerNode(sc);
    o.push('<svg class="pv-zsvg" id="pv-zsvg" viewBox="0 0 ' + G.W + ' ' + G.H + '" width="' + Math.round(G.W * z.zf) + '" height="' + Math.round(G.H * z.zf) + '" role="group" aria-label="Sơ đồ mạng phóng to">');
    o.push('<defs><marker id="pz-ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto" markerUnits="userSpaceOnUse"><path d="M0 0 L10 5 L0 10 z" class="pv-ah pv-ah-wp"/></marker></defs>');
    sc.topology.links.forEach(function (l) {
      (l.fibers || []).forEach(function (f) {
        var g = G.fib[f.id]; if (!g) return;
        var s = sf[f.id] || 'ok', from = f.dir === 'b2a' ? [g.x2, g.y2, g.x1, g.y1] : [g.x1, g.y1, g.x2, g.y2], cl = s === 'sf' ? ' is-sf' : s === 'sd' ? ' is-sd' : '';
        o.push('<line class="pv-band pv-r-' + esc(f.role) + cl + '" x1="' + r1(g.x1) + '" y1="' + r1(g.y1) + '" x2="' + r1(g.x2) + '" y2="' + r1(g.y2) + '" stroke-width="' + r1(g.w) + '"/>' +
          '<line class="pv-fib pv-r-' + esc(f.role) + cl + '" x1="' + r1(from[0]) + '" y1="' + r1(from[1]) + '" x2="' + r1(from[2]) + '" y2="' + r1(from[3]) + '" marker-end="url(#pz-ar)"/>' +
          '<line class="pv-hit" data-pzfib="' + esc(f.id) + '" x1="' + r1(g.x1) + '" y1="' + r1(g.y1) + '" x2="' + r1(g.x2) + '" y2="' + r1(g.y2) + '" stroke-width="' + r1(Math.max(14, g.w)) + '"><title>' + esc(f.id + ' · ' + fiberDesc(f, l) + ' · bấm để cắt / sửa') + '</title></line>' +
          (s !== 'ok' ? '<text class="pv-fx' + (s === 'sd' ? ' is-sd' : '') + '" x="' + r1((g.x1 + g.x2) / 2) + '" y="' + r1((g.y1 + g.y2) / 2 + 6) + '">' + (s === 'sf' ? '✕' : 'SD') + '</text>' : ''));
      });
      var lg = G.links[l.id];
      if (lg) o.push('<text class="pv-ll pv-zll" text-anchor="' + lg.anc + '" x="' + r1(lg.lx) + '" y="' + r1(lg.ly) + '">' + esc(l.a + '–' + l.b + (l.km != null ? ' · ' + fnum(l.km) + ' km' : '')) + '</text>');
    });
    var fr = flowsSvg(G, liveFlows(sim), { pre: 'pz', sz: sz, hl: hl, hide: z.hide, run: hl ? 'hl' : true, fib: sim.fib });
    z.geoms = fr.geoms;
    o.push('<g class="pv-zflows">' + fr.html + '</g><g id="pz-pkts"></g>');
    sc.topology.nodes.forEach(function (n) {
      var p = G.pos[n.id], s = ProtModel.stateOf(sim, n.id), bd = nodeBadge(n.id, s, sim), below = p.y > G.cy + 1 || G.linear;
      var by = below ? p.y + G.r + 24 + (G.linear ? G.maxHalf : 0) : p.y - G.r - 14;
      if (K) by += (below ? 1 : -1) * 28 * K;
      o.push('<g class="pv-node pv-znode is-' + s + '" data-pzn="' + esc(n.id) + '"' + (ring ? ' data-pznode="' + esc(n.id) + '"' : '') + '><circle class="pv-nc" cx="' + r1(p.x) + '" cy="' + r1(p.y) + '" r="' + G.r + '"/>' +
        '<text class="pv-nt pv-znt" x="' + r1(p.x) + '" y="' + r1(p.y + (n.nodeId != null ? 3 : 8)) + '">' + esc(n.id) + '</text>' +
        (n.nodeId != null ? '<text class="pv-nid" x="' + r1(p.x) + '" y="' + r1(p.y + 21) + '">ID ' + esc(n.nodeId) + '</text>' : '') +
        (s === 'down' ? '<text class="pv-nx pv-znx" x="' + r1(p.x) + '" y="' + r1(p.y + 14) + '">✕</text>' : '') +
        (bd ? '<text class="pv-nb pv-znb" x="' + r1(p.x) + '" y="' + r1(by) + '">' + esc(bd) + '</text>' : '') + '</g>');
    });
    if (sc.kind === 'sncp') {
      var by2 = {}; ProtModel.selectors(sim).forEach(function (v) { (by2[v.node] = by2[v.node] || []).push(v); });
      Object.keys(by2).forEach(function (nid) { var p = G.pos[nid]; if (p) o.push(selStack(by2[nid], p.x, p.y, !(p.y > G.cy + 1 || G.linear), G.r + 6, 24, 4, null)); });
    }
    o.push('</svg>');
    var keepL = st.scrollLeft, keepT = st.scrollTop;
    st.innerHTML = o.join('');
    st.scrollLeft = keepL; st.scrollTop = keepT;
    bindRun('zoom', st);
    // chip luồng
    var ch = $('#pv-zchips');
    if (ch) ch.innerHTML = liveFlows(sim).map(function (x) {
      var off = !!z.hide[x.id], on = z.sel === x.id, dirs = x.dirs;
      var txt = dirs.map(function (d) { return d.from + '→' + d.to + ' ' + (d.why === 'preempt' ? 'bị ngắt (P đang bảo vệ)' : laneCh(d.segs.length && d.segs[0][2] === 'x' ? 'x' : d.lane) + (d.ok ? '' : ' ✕')); }).join(' · ');
      return '<div class="pv-zchip pv-sv' + svcIdx(x.id) + (off ? ' is-off' : '') + (on ? ' is-sel' : '') + (hl && hl[x.id] && !on ? ' is-hl' : '') + '">' +
        '<button type="button" class="pv-zcn" data-pzsel="' + esc(x.id) + '" aria-pressed="' + on + '" title="' + esc(dirs.map(function (d) { return d.from + '→' + d.to + ': ' + (ProtModel.pathChain(d.segs).text || '—'); }).join(' · ')) + '"><i class="pv-swatch"></i><b>' + esc(svcShort(x)) + '</b>' + (x.extra ? ' <small>(extra)</small>' : '') + '<span class="pv-zct">' + esc(txt) + '</span></button>' +
        '<button type="button" class="pv-zcb" data-pzhide="' + esc(x.id) + '" aria-pressed="' + !off + '" title="' + (off ? 'Hiện luồng này' : 'Ẩn luồng này') + '">' + (off ? 'hiện' : 'ẩn') + '</button>' +
        '<button type="button" class="pv-zcb" data-pzsolo="' + esc(x.id) + '" title="Chỉ hiện luồng này">chỉ luồng này</button></div>';
    }).join('') + (Object.keys(z.hide).length ? '<button type="button" class="var-chip" data-pzact="showall">Hiện mọi luồng</button>' : '');
    // dòng chú thích: các việc ở mốc vừa xử lý (lời thường)
    var cap = $('#pv-zcap'), marks = sim.marks, last = null;
    for (var i = marks.length - 1; i >= 0; i--) if (seqWanted(marks[i])) { last = marks[i]; break; }
    if (cap) {
      var same = last ? marks.filter(function (m) { return seqWanted(m) && Math.abs(m.t - last.t) < 1e-6; }) : [];
      var more = same.length > 3 ? ' <span class="muted">(+' + (same.length - 3) + ' việc cùng lúc, xem nhật ký)</span>' : '';
      cap.innerHTML = last ? '<span class="pv-zcapt">t = ' + esc(msAuto(last.t)) + '</span> ' + same.slice(0, 3).map(function (m) { return '<span class="pv-zcapi">' + seqText(sim, m, ring) + '</span>'; }).join('') + more
        : '<span class="muted">Chưa có sự kiện. Chọn kịch bản rồi bấm “Chạy demo”, hoặc bấm một nhịp ở “Cắt nhanh” để cắt.</span>';
      abbrDecorate(cap);
    }
    var ol = $('#pv-zseq');
    if (ol) {
      var list = []; marks.forEach(function (m) { if (seqWanted(m)) list.push(m); }); list = list.slice(-150);
      ol.innerHTML = list.length ? list.map(function (m, k) { return '<li class="pv-sq-' + m.type + (m.preempt ? ' pv-sq-preempt' : '') + (k === list.length - 1 ? ' is-new' : '') + '"><span class="pv-sqtm">' + esc(msAuto(m.t)) + '</span>' + seqText(sim, m, ring) + '</li>'; }).join('') : '<li class="muted">Chưa có bản tin.</li>';
      abbrDecorate(ol); ol.scrollTop = ol.scrollHeight;
    }
    zoomPlayBtn(); zoomSumRender();
  }
  /** Bộ máy đang hiển thị: "Sau" = bộ máy chạy; "Trước" = bản dựng lại tới ngay trước sự cố / lệnh gần nhất. */
  function zSim() { var z = pv.z; return z.view === 'before' && z.simB ? z.simB : z.sim; }
  function zoomPlayBtn() {
    var z = pv.z, b = $('#pv-zplay'); if (!z || !b) return;
    b.innerHTML = z.playing ? icl('pause', 'Dừng') : icl('play', 'Tiếp'); b.classList.toggle('is-on', z.playing); b.setAttribute('aria-pressed', String(z.playing));
    var d = $('#pv-zoom .pv-zdemo'); if (d) d.classList.toggle('is-on', !!z.demo && z.playing);
  }
  function zoomPlay(on) {
    var z = pv.z; if (!z) return;
    if (z.beat) { var nw = performance.now(); if (!on) z.beat.frac = Math.min(1, (nw - z.beat.t0) / z.beat.dur); else if (z.beat.frac != null) { z.beat.t0 = nw - z.beat.frac * z.beat.dur; z.beat.frac = null; } }
    z.playing = on; if (on) z.done = false;
    zoomPlayBtn();
  }
  /** Mỗi khung hình: nhịp theo sự kiện (như Mô phỏng tự do), gói APS bay, vẽ lại khi bộ máy đổi. */
  function zoomFrame(now) {
    var z = pv.z; if (!z || !z.sim) return;
    var sim = z.sim;
    if (z.playing && z.view === 'before') zoomPlay(false);
    if (z.playing) {
      if (!z.beat) {
        var nx = ProtModel.nextAt(sim);
        if (nx == null) { z.idle = (z.idle || 0) + 16; if (z.idle > 700) { z.idle = 0; z.done = true; zoomPlay(false); } }
        else { z.idle = 0; z.beat = { t0: now, from: sim.t, to: nx, dur: BEAT_MS / (z.paceF || 1) }; }
      }
      if (z.beat && z.beat.frac == null) {
        var fr = Math.min(1, (now - z.beat.t0) / z.beat.dur);
        z.vt = z.beat.from + (z.beat.to - z.beat.from) * fr;
        if (fr >= 1) { ProtModel.step(sim); z.beat = null; z.vt = null; }
      }
    }
    if (sim.ver !== z.ver) zoomRefresh();
    var t = z.beat && z.vt != null ? z.vt : sim.t, c = $('#pv-zclock');
    if (c) { var tx = msAuto(t) + (z.done ? ' · mạng đã ổn định' : ''); if (c.textContent !== tx) c.textContent = tx; }
    zoomPkts(t);
  }
  function zoomPkts(t) {
    var z = pv.z, g = $('#pz-pkts'); if (!g || !pv.sc.aps) return;
    var per = num(pv.sc.aps.framePeriodUs, 125), acc = num(pv.sc.aps.acceptFrames, 3), out = [], G = z.geo;
    if (z.view === 'before') { if (g.innerHTML) g.innerHTML = ''; return; }
    z.sim.flights.forEach(function (f) {
      if (t < f.ts || t > f.tAcc + 40) return;
      var pts = []; f.hops.forEach(function (h) { var F = h.fiber && G.fib[h.fiber]; if (F) { var a = { x: F.x1, y: F.y1 }, b = { x: F.x2, y: F.y2 }; if (F.link.a === h.from) pts.push(a, b); else pts.push(b, a); } });
      if (!pts.length) return;
      var rp = { pts: pts, lanes: pts.map(function () { return 'p'; }), len: [0] };
      for (var i = 1; i < pts.length; i++) rp.len.push(rp.len[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
      rp.total = rp.len[rp.len.length - 1];
      var frac = f.tArr > f.ts ? Math.min(1, (t - f.ts) / (f.tArr - f.ts)) : 1, p = pointAt(rp, rp.total * frac), sub = '';
      if (t >= f.tArr) sub = t >= f.tAcc ? '✓' : Math.min(acc, Math.floor((t - f.tArr) / per) + 1) + '/' + acc;
      var w = Math.max(46, f.label.length * 8.5 + 12) + (sub ? 26 : 0);
      out.push('<g class="pv-pkt pv-zpkt' + (f.long ? ' is-long' : '') + (t >= f.tAcc ? ' is-acc' : '') + '" transform="translate(' + r1(p.x) + ' ' + r1(p.y - 18) + ')"><rect class="pv-pkt-r" x="' + r1(-w / 2) + '" y="-11" width="' + r1(w) + '" height="21" rx="5"/>' +
        '<text class="pv-pkt-t" x="' + r1(sub ? -13 : 0) + '" y="5">' + esc(f.label) + '</text>' + (sub ? '<text class="pv-pkt-s" x="' + r1(w / 2 - 14) + '" y="5">' + esc(sub) + '</text>' : '') + '</g>');
    });
    var h = out.join(''); if (g.innerHTML !== h) g.innerHTML = h;
  }
  function zoomUser(ev) {
    var z = pv.z; if (!z) return;
    z.beat = null; z.vt = null; z.custom = true; z.view = 'after'; z.wtrWait = null;
    zApply(ev);
    zoomRefresh(true); zoomPlay(true);
  }
  /** Áp một thao tác ngay lúc này và ghi vào nhật ký thao tác (để dựng lại trạng thái "Trước"). */
  function zApply(ev) { var z = pv.z; z.simB = null; z.sumOn = false; z.evlog.push({ at: z.sim.t, ev: copy(ev) }); ProtModel.apply(z.sim, ev); }
  /** Bấm trong màn phóng to (gọi từ onClick). Trả true nếu đã xử lý. */
  function zoomClick(t) {
    var z = pv.z, b; if (!z) return false;
    if ((b = t.closest('[data-pzact]'))) {
      var a = b.getAttribute('data-pzact');
      if (a === 'close') zoomClose();
      else if (a === 'demo') { zoomBuild(($('#pv-zsrc') || {}).value || z.src, null); z.demo = true; zoomRefresh(true); zoomPlay(true); }
      else if (a === 'play') { z.view = 'after'; z.wtrWait = null; if (!z.playing && z.done) { z.done = false; } zoomPlay(!z.playing); zoomRefresh(true); }
      else if (a === 'step') { zoomPlay(false); z.view = 'after'; z.wtrWait = null; z.beat = null; z.vt = null; if (ProtModel.nextAt(z.sim) != null) ProtModel.step(z.sim); zoomRefresh(true); }
      else if (a === 'reset') { zoomPlay(false); zoomBuild(($('#pv-zsrc') || {}).value || z.src, null); z.demo = false; zoomRefresh(true); }
      else if (a === 'final') zoomFinal(false);
      else if (a === 'peek') zoomFinal(true); // nút cũ (đã gộp vào "Tới kết quả"); giữ cho liên kết/test cũ
      else if (a === 'repair') { var sim = z.sim; z.view = 'after'; z.wtrWait = null; Object.keys(sim.fib).forEach(function (fid) { zApply({ type: 'repair', fiber: fid, link: sim.topo.fib[fid].link.id }); }); Object.keys(sim.down).forEach(function (nid) { zApply({ type: 'node-repair', node: nid }); }); zoomRefresh(true); zoomPlay(true); }
      else if (a === 'showall') { z.hide = {}; zoomRefresh(true); }
      return true;
    }
    if ((b = t.closest('[data-pzview]'))) { zoomView(b.getAttribute('data-pzview')); return true; }
    if ((b = t.closest('[data-pzpf]'))) { z.paceF = +b.getAttribute('data-pzpf'); if (z.beat) z.beat.dur = BEAT_MS / z.paceF; $$('#pv-zoom [data-pzpf]').forEach(function (x) { x.classList.toggle('is-on', +x.getAttribute('data-pzpf') === z.paceF); }); return true; }
    if ((b = t.closest('[data-pzz]'))) { var k = b.getAttribute('data-pzz'); z.zf = k === 'fit' ? 1 : Math.max(0.6, Math.min(3, z.zf * (k === 'in' ? 1.25 : 0.8))); zoomRefresh(true); return true; }
    if ((b = t.closest('[data-pzsel]'))) { var id = b.getAttribute('data-pzsel'); z.sel = z.sel === id ? null : id; if (z.sel) delete z.hide[z.sel]; zoomRefresh(true); return true; }
    if ((b = t.closest('[data-pzhide]'))) { var h = b.getAttribute('data-pzhide'); if (z.hide[h]) delete z.hide[h]; else { z.hide[h] = true; if (z.sel === h) z.sel = null; } zoomRefresh(true); return true; }
    if ((b = t.closest('[data-pzsolo]'))) { var so = b.getAttribute('data-pzsolo'); z.hide = {}; liveFlows(z.sim).forEach(function (x) { if (x.id !== so) z.hide[x.id] = true; }); z.sel = so; zoomRefresh(true); return true; }
    if ((b = t.closest('.pv-flr[data-fsvc]')) && t.closest('#pv-zoom')) { var fs = b.getAttribute('data-fsvc'); z.sel = z.sel === fs ? null : fs; zoomRefresh(true); return true; }
    if ((b = t.closest('[data-pzcut]'))) { var L = z.sim.topo.linkById[b.getAttribute('data-pzcut')]; if (L) zoomUser({ type: (L.fibers || []).some(function (f) { return z.sim.fib[f.id] === 'sf'; }) ? 'repair' : 'cut', link: L.id }); return true; }
    if ((b = t.closest('[data-pzfib]'))) { var fid = b.getAttribute('data-pzfib'), F = z.sim.topo.fib[fid]; if (F) zoomUser({ type: z.sim.fib[fid] === 'sf' ? 'repair' : 'cut', fiber: fid, link: F.link.id }); return true; }
    if ((b = t.closest('[data-pznode]'))) { var nd = b.getAttribute('data-pznode'); zoomUser({ type: z.sim.down[nd] ? 'node-repair' : 'node-fail', node: nd }); return true; }
    return !!t.closest('#pv-zoom');
  }

  // =====================================================================
  // GD14h: thu phóng / di chuyển ngay trong ô sơ đồ, "Tới kết quả cuối", chú thích số khe
  // =====================================================================
  var VZ_MAX = 6;
  /** Trạng thái thu phóng của một ô (key 'mini' | 'free'), nhớ theo cơ chế trong localStorage: z = bội số (1 = vừa khung), fx/fy = tâm (0–1 theo khung vẽ gốc). */
  function vzState(key) {
    var all = (pv.st.vz = pv.st.vz || {}), a = (all[pv.sc.id] = all[pv.sc.id] || {}), o = a[key];
    if (!o || !(o.z >= 1)) o = a[key] = { z: 1, fx: 0.5, fy: 0.5 };
    return o;
  }
  function vzSvg(key) { return key === 'mini' ? $('#pv-mini .pv-minisvg') : $('#pv-svg'); }
  function vzBarHtml(key) {
    var tip = 'Thu phóng ngay trong ô: Thu nhỏ / Phóng to / Vừa khung; Ctrl + lăn chuột (hoặc bấm vào sơ đồ rồi lăn chuột); hai ngón chụm trên điện thoại; kéo để di chuyển khi đã phóng; nhấp đúp vào chỗ trống = vừa khung';
    return '<span class="pv-vzbar" role="group" aria-label="Thu phóng sơ đồ" title="' + esc(tip) + '">' +
      '<button type="button" class="pv-vzb" data-vzact="out" data-vzk="' + key + '" aria-label="Thu nhỏ" title="Thu nhỏ (Ctrl + lăn chuột)">' + ic('zoom-out', 15) + '</button>' +
      '<span class="pv-vzl" data-vzl="' + key + '" aria-live="polite">100%</span>' +
      '<button type="button" class="pv-vzb" data-vzact="in" data-vzk="' + key + '" aria-label="Phóng to" title="Phóng to (Ctrl + lăn chuột)">' + ic('zoom-in', 15) + '</button>' +
      '<button type="button" class="pv-vzb pv-vzfit" data-vzact="fit" data-vzk="' + key + '" aria-label="Vừa khung" title="Vừa khung (nhấp đúp chỗ trống)">' + ic('scan', 15) + '</button></span>';
  }
  /** Đặt viewBox theo trạng thái đã nhớ (gọi sau mỗi lần SVG được vẽ lại). */
  function vzApply(key) {
    var svg = vzSvg(key); if (!svg || !pv.sc) return;
    if (!svg.getAttribute('data-vb')) svg.setAttribute('data-vb', svg.getAttribute('viewBox'));
    var vb = svg.getAttribute('data-vb').split(' ').map(Number), W = vb[2], H = vb[3], s = vzState(key);
    s.z = Math.max(1, Math.min(VZ_MAX, s.z));
    var w = W / s.z, h = H / s.z, x = Math.max(0, Math.min(W - w, s.fx * W - w / 2)), y = Math.max(0, Math.min(H - h, s.fy * H - h / 2));
    s.fx = (x + w / 2) / W; s.fy = (y + h / 2) / H;
    svg.setAttribute('viewBox', [x, y, w, h].map(function (q) { return Math.round(q * 100) / 100; }).join(' '));
    svg.setAttribute('data-vz', String(Math.round(s.z * 1000) / 1000));
    svg.classList.toggle('is-vz', s.z > 1.001);
    $$('[data-vzl="' + key + '"]').forEach(function (l) { l.textContent = Math.round(s.z * 100) + '%'; });
    $$('[data-vzk="' + key + '"]').forEach(function (b) { var k = b.getAttribute('data-vzact'); b.disabled = (k === 'out' || k === 'fit') && s.z <= 1.001 || k === 'in' && s.z >= VZ_MAX - 0.001; });
  }
  /** Đổi bội số quanh một điểm màn hình (cx, cy); không có điểm thì quanh tâm đang xem. */
  function vzZoom(key, z2, cx, cy) {
    var svg = vzSvg(key); if (!svg) return;
    var s = vzState(key), vb = (svg.getAttribute('data-vb') || svg.getAttribute('viewBox')).split(' ').map(Number), W = vb[2], H = vb[3];
    z2 = Math.max(1, Math.min(VZ_MAX, z2));
    var cur = svg.getAttribute('viewBox').split(' ').map(Number), m = svg.getScreenCTM && svg.getScreenCTM(), px = cur[0] + cur[2] / 2, py = cur[1] + cur[3] / 2;
    if (cx != null && m && m.a) { var pt = svg.createSVGPoint(); pt.x = cx; pt.y = cy; var q = pt.matrixTransform(m.inverse()); px = q.x; py = q.y; }
    var w2 = W / z2, h2 = H / z2, x2 = px - (px - cur[0]) * (w2 / cur[2]), y2 = py - (py - cur[1]) * (h2 / cur[3]);
    s.z = z2; s.fx = (x2 + w2 / 2) / W; s.fy = (y2 + h2 / 2) / H;
    if (z2 <= 1.001) { s.z = 1; s.fx = 0.5; s.fy = 0.5; }
    vzApply(key); save();
  }
  function vzKeyOf(t) { return t && t.closest ? (t.closest('.pv-minisvg') ? 'mini' : t.closest('#pv-svg') ? 'free' : null) : null; }
  var vzP = { ptr: {}, drag: null, pinch: null, act: null, noClick: false };
  /** Kéo (pan) / chụm hai ngón / lăn chuột / nhấp đúp — ủy quyền ở document vì SVG được vẽ lại liên tục. */
  function vzInit() {
    document.addEventListener('pointerdown', function (e) {
      if (!pv.active || pv.z) return;
      var key = vzKeyOf(e.target);
      vzP.act = key;
      if (!key) return;
      vzP.ptr[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(vzP.ptr);
      var svg = vzSvg(key), s = vzState(key);
      if (ids.length === 2) {
        var a = vzP.ptr[ids[0]], b = vzP.ptr[ids[1]];
        vzP.pinch = { key: key, d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: s.z }; vzP.drag = null; return;
      }
      var m = svg && svg.getScreenCTM && svg.getScreenCTM();
      vzP.drag = { key: key, id: e.pointerId, x0: e.clientX, y0: e.clientY, fx: s.fx, fy: s.fy, a: m ? m.a : 1, started: false, svg: svg };
    }, true);
    document.addEventListener('pointermove', function (e) {
      var p = vzP.ptr[e.pointerId]; if (!p) return;
      p.x = e.clientX; p.y = e.clientY;
      if (vzP.pinch) {
        var ids = Object.keys(vzP.ptr); if (ids.length < 2) return;
        var a = vzP.ptr[ids[0]], b = vzP.ptr[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        vzZoom(vzP.pinch.key, vzP.pinch.z0 * d / vzP.pinch.d0, (a.x + b.x) / 2, (a.y + b.y) / 2); vzP.noClick = true; return;
      }
      var g = vzP.drag; if (!g || g.id !== e.pointerId || (e.buttons === 0 && e.pointerType === 'mouse')) return;
      var dx = e.clientX - g.x0, dy = e.clientY - g.y0, s = vzState(g.key);
      if (!g.started) {
        if (s.z <= 1.001 || Math.hypot(dx, dy) < 6) return;
        g.started = true; try { g.svg.setPointerCapture(e.pointerId); } catch (x) { /* bỏ qua */ }
      }
      var vb = (g.svg.getAttribute('data-vb') || '0 0 1 1').split(' ').map(Number);
      s.fx = g.fx - dx / g.a / vb[2]; s.fy = g.fy - dy / g.a / vb[3];
      vzApply(g.key);
      e.preventDefault();
    }, { passive: false });
    var up = function (e) {
      delete vzP.ptr[e.pointerId];
      if (vzP.pinch && Object.keys(vzP.ptr).length < 2) { vzP.pinch = null; save(); setTimeout(function () { vzP.noClick = false; }, 60); }
      if (vzP.drag && vzP.drag.id === e.pointerId) {
        if (vzP.drag.started) { vzP.noClick = true; save(); setTimeout(function () { vzP.noClick = false; }, 60); }
        vzP.drag = null;
      }
    };
    document.addEventListener('pointerup', up, true); document.addEventListener('pointercancel', up, true);
    // sau khi kéo hoặc chụm: nuốt cú click để không cắt nhầm sợi
    document.addEventListener('click', function (e) { if (vzP.noClick) { e.stopPropagation(); e.preventDefault(); } }, true);
    document.addEventListener('wheel', function (e) {
      if (!pv.active || pv.z) return;
      var key = vzKeyOf(e.target); if (!key || !(e.ctrlKey || vzP.act === key)) return;
      e.preventDefault();
      vzZoom(key, vzState(key).z * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    }, { passive: false });
    document.addEventListener('dblclick', function (e) {
      if (!pv.active || pv.z) return;
      var key = vzKeyOf(e.target); if (!key || e.target.closest('.pv-hit, .pv-node, .pv-flr, .pv-msvc, .pv-mn, .pv-sel, [data-pfib], [data-pnode], [data-plink]')) return;
      vzZoom(key, 1);
    });
  }
  function vzClick(b) {
    var key = b.getAttribute('data-vzk'), k = b.getAttribute('data-vzact'), s = vzState(key);
    vzZoom(key, k === 'fit' ? 1 : s.z * (k === 'in' ? 1.25 : 0.8));
  }

  // ---------- chú thích số khe / số thứ tự luồng ----------
  /** Đọc từ dữ liệu: đơn vị (AU-4, VC-12…), các khe đang dùng, khe dùng lại trên nhịp không chồng nhau, khoảng làm việc/bảo vệ trong topology.note. */
  function slotInfo(sc) {
    var svs = (sc.services || []).filter(Boolean), ring = ProtModel.isRing(sc.kind), units = [], by = {}, chs = [];
    svs.forEach(function (s) {
      var m = /([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)*)\s+#\d+/.exec(s.label || '');
      if (m && s.kind !== 'extra' && units.indexOf(m[1]) < 0) units.push(m[1]);
      if (s.ch != null) { if (!by[s.ch]) { by[s.ch] = []; chs.push(s.ch); } by[s.ch].push(s); }
    });
    chs.sort(function (a, b) { return a - b; });
    var note = (sc.topology && sc.topology.note) || '', mm = /#(\d+)\s*[–-]\s*(\d+)\s+làm việc,\s*#(\d+)\s*[–-]\s*(\d+)\s+bảo vệ/.exec(note);
    var reuse = chs.filter(function (c) {
      var l = by[c].filter(function (s) { return s.kind !== 'extra'; }); if (l.length < 2) return false;
      var seen = {}; return l.every(function (s) { return (s.path || []).every(function (id) { if (seen[id]) return false; seen[id] = 1; return true; }); });
    });
    return { ring: ring, unit: units.join(' / '), by: by, chs: chs, range: mm ? { w: [+mm[1], +mm[2]], p: [+mm[3], +mm[4]] } : null, reuse: reuse, n: svs.length, hasExtra: svs.some(function (s) { return s.kind === 'extra'; }), prot: svs.some(function (s) { return s.protPath; }) };
  }
  function svcPair(s) { return s.from + '–' + s.to; }
  function slotNoteText(sc) {
    var I = slotInfo(sc); if (!I.n) return '';
    var u = I.unit || 'khe', sm = [], list = I.chs.map(function (c) { return '#' + c + ' (' + I.by[c].map(function (s) { return s.id + ' ' + svcPair(s) + (s.kind === 'extra' ? ', extra' : ''); }).join('; ') + ')'; }).join(', ');
    if (I.ring) {
      sm.push('#n là số khe ' + u + ' trong khung STM-N, không phải số thứ tự luồng.');
      if (I.range) sm.push('Khe #' + I.range.w[0] + '–' + I.range.w[1] + ' làm việc, #' + I.range.p[0] + '–' + I.range.p[1] + ' bảo vệ' + (I.hasExtra ? ' (mang extra traffic)' : '') + '.');
      if (I.reuse.length) sm.push('Cùng một khe ' + I.reuse.map(function (c) { return '#' + c; }).join(', ') + ' được dùng lại cho các luồng ' + I.by[I.reuse[0]].map(function (s) { return s.id + ' (' + svcPair(s) + ')'; }).join(', ') + ' trên các nhịp không chồng nhau – lợi thế của MS-SPRing.');
      sm.push('Mô phỏng chỉ đặt ' + I.n + ' luồng (' + list + ') cho dễ nhìn.');
    } else if (I.prot) {
      sm.push('Số # trong tên luồng (' + (I.unit || 'VC') + ' #n) là số thứ tự luồng ch trong nhóm bảo vệ, không phải số bit hay số khe.');
      sm.push('Mô phỏng chỉ đặt ' + I.n + ' luồng (' + list + ') cho dễ nhìn.');
    } else {
      sm.push('Số trong tên luồng (W1, W2, … hay #n) là số thứ tự kênh làm việc ch trong nhóm bảo vệ; kênh bảo vệ P mang một trong các kênh đó khi có sự cố.');
      sm.push('Mô phỏng chỉ đặt ' + I.n + ' luồng (' + list + ') cho dễ nhìn.');
    }
    return sm.join(' ');
  }
  function slotNoteHtml(sc) {
    var t = slotNoteText(sc); if (!t) return '';
    return '<details class="pv-slotnote"><summary title="' + esc(t) + '">' + ic('info', 14) + ' Số # trong tên luồng là gì?</summary><p class="pv-small">' + esc(t) + '</p></details>';
  }

  // ---------- màn phóng to: tới kết quả cuối, Trước | Sau, tóm tắt ----------
  /** Dựng lại bộ máy "Trước": áp các thao tác trước sự cố / lệnh gần nhất, chạy tới ngay trước mốc đó. */
  function zoomBefore() {
    var z = pv.z, log = z.evlog.slice().sort(function (a, b) { return a.at - b.at; });
    // mốc "Trước" = ngay trước sự cố / lệnh gần nhất (sửa chữa không tính là sự cố); chỉ có sửa chữa thì lấy mốc cuối
    var faults = log.filter(function (e) { return !/^(repair|node-repair|clear-defect)$/.test(e.ev.type); }), ref = faults.length ? faults : log, tB = ref.length ? ref[ref.length - 1].at : 0;
    var sim = ProtModel.create(pv.sc, z.opts);
    log.forEach(function (e) { if (e.at < tB) ProtModel.apply(sim, copy(e.ev), Math.max(0.001, e.at / 1000)); });
    if (tB > 0) ProtModel.advance(sim, tB - 1);
    z.simB = sim; z.tB = tB;
  }
  /** ⏭⏭: chạy ngay tới trạng thái ổn định, không hoạt hình. fresh = dựng lại kịch bản từ đầu rồi chạy. Gặp WTR thì dừng trước; bấm lần nữa chạy qua. */
  function zoomFinal(fresh) {
    var z = pv.z; if (!z) return;
    zoomPlay(false); z.beat = null; z.vt = null; z.view = 'after';
    if (fresh) zoomBuild(($('#pv-zsrc') || {}).value || z.src, null);
    var cont = !!z.wtrWait && !fresh;
    zoomBefore();
    var r = ProtModel.settle(z.sim, !cont);
    z.wtrWait = r.wtr; z.done = r.done; z.demo = false; z.sumOn = true;
    zoomRefresh(true);
  }
  function zoomView(v) {
    var z = pv.z; if (!z) return;
    if (v === 'before') { if (!z.simB) zoomBefore(); z.view = 'before'; z.sumOn = true; zoomPlay(false); } else z.view = 'after';
    zoomRefresh(true);
  }
  var EVT_VI = { cut: 'cắt', repair: 'sửa', sd: 'suy giảm (SD)', 'node-fail': 'hỏng nút', 'node-repair': 'sửa nút', defect: 'lỗi', cmd: 'lệnh ngoài', command: 'lệnh ngoài', 'clear-defect': 'hết lỗi' };
  function evShort(e) { return (EVT_VI[e.type] || e.type) + (e.node ? ' ' + e.node : e.fiber ? ' ' + e.fiber : e.link ? ' ' + e.link : ''); }
  function onPath(x) { return [x.fwd, x.rev].some(function (d) { return (d.segs || []).some(function (s) { return s.lane === 'p'; }); }); }
  function pathSig(x) { return JSON.stringify([x.fwd, x.rev].map(function (d) { return (d.segs || []).map(function (s) { return [s.from, s.to, s.lane]; }); })); }
  /** Phân loại từng luồng giữa hai bộ máy. Trả { moved, back, kept, restored, lost, squelch, extraCut, outage[] }. */
  function zoomDiff(A, B, tB) {
    var sa = ProtModel.services(A), sb = {}, o = { moved: [], back: [], kept: [], restored: [], lost: [], squelch: [], extraCut: [], outage: [] };
    ProtModel.services(B).forEach(function (x) { sb[x.id] = x; });
    sa.forEach(function (a) {
      var b = sb[a.id] || a, nm = svcShort(a.s), dir = dirSummary(ProtModel.svcDirs(a));
      if (a.extra && !a.up) { o.extraCut.push(nm); return; }
      if (!a.up) { (a.squelch ? o.squelch : o.lost).push(nm); }
      else if (!b.up) o.restored.push(nm);
      else if (onPath(a) && !onPath(b)) o.moved.push({ n: nm, d: dir });
      else if (!onPath(a) && onPath(b)) o.back.push(nm);
      else if (pathSig(a) !== pathSig(b)) o.moved.push({ n: nm, d: dir + ' (đổi đường)' });
      else o.kept.push(nm);
      if (!a.extra) {
        var st = A.svc[a.id] || { outages: [] }, us = 0;
        st.outages.forEach(function (q) { if (q.t1 >= tB) us += q.t1 - q.t0; });
        if (st.downAt != null) us += A.t - st.downAt;
        if (us > 0) o.outage.push({ n: nm, us: us, open: st.downAt != null });
      }
    });
    return o;
  }
  function zoomSumHtml() {
    var z = pv.z, A = z.sim;
    if (!z.evlog.length) return '<b>Kết quả:</b> chưa có sự cố hay lệnh nào nên mạng giữ trạng thái bình thường (mọi luồng trên W). Bấm một nhịp ở “Cắt nhanh”, hoặc chọn kịch bản rồi bấm “Tới kết quả”.';
    var last = z.evlog.slice().sort(function (a, b) { return a.at - b.at; }).filter(function (e) { return e.at >= z.tB; }).map(function (e) { return evShort(e.ev); }).join(' + ');
    if (z.view === 'before') return '<b>Trước:</b> trạng thái ngay trước “' + esc(last) + '” (t = ' + esc(msAuto(z.tB)) + '). Bấm “Sau” để xem kết quả.';
    var d = zoomDiff(A, z.simB || A, z.tB || 0), p = [];
    var li = function (cls, lab, arr) { if (arr.length) p.push('<span class="pv-zsi pv-zsi--' + cls + '"><b>' + lab + ':</b> ' + arr.join(', ') + '</span>'); };
    li('mv', 'Chuyển W→P', d.moved.map(function (x) { return esc(x.n) + ' <small>(' + esc(x.d) + ')</small>'; }));
    li('mv', 'Về W', d.back.map(esc)); li('ok', 'Chạy lại', d.restored.map(esc));
    li('ok', 'Không đổi', d.kept.map(esc));
    li('bad', 'MẤT', d.lost.map(esc)); li('bad', 'Squelch (chèn AIS)', d.squelch.map(esc)); li('warn', 'Extra bị ngắt', d.extraCut.map(esc));
    var tot = d.outage.reduce(function (s, q) { return s + q.us; }, 0), mx = d.outage.slice().sort(function (a, b) { return b.us - a.us; })[0];
    p.push('<span class="pv-zsi"><b>Gián đoạn:</b> ' + (d.outage.length ? 'dài nhất ' + esc(msAuto(mx.us)) + ' (' + esc(mx.n) + (mx.open ? ', vẫn đang mất' : '') + '); cộng dồn ' + esc(msAuto(tot)) + ' trên ' + d.outage.length + ' luồng' : 'không có') + '</span>');
    var head = '<b>Kết quả cuối</b> sau ' + esc(last) + ' · t = ' + esc(msAuto(A.t));
    if (z.wtrWait) head += ' · <span class="pv-zwtr">đang chờ WTR ' + esc(msAuto(z.wtrWait.waitUs)) + ' tại ' + esc(z.wtrWait.node) + '; bấm “Tới kết quả” lần nữa để tới sau WTR</span>';
    else if (!z.done) head += ' · <span class="muted">chưa ổn định</span>';
    return head + '<div class="pv-zsl">' + p.join('') + '</div>';
  }
  function zoomSumRender() {
    var z = pv.z, el = $('#pv-zsum'); if (!z || !el) return;
    $$('#pv-zoom [data-pzview]').forEach(function (b) { var on = b.getAttribute('data-pzview') === z.view; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
    if (!z.sumOn) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false; el.innerHTML = zoomSumHtml();
  }

  // ---------- tra viết tắt ----------
  var abbrRe = null, abbrFor = null;
  function abbrInfo(a) { return ProtModel.abbrevOf(TP(), a); }
  function abbrTitle(a) { var r = abbrInfo(a); return r ? a + ' = ' + r.full + ': ' + r.vi : ''; }
  /** Bọc mọi chữ viết tắt (mã request/status của cơ chế + TPROT.abbrev) trong khối bằng <abbr title="…">. Khớp cụm dài trước (MS-RDI trước MS). */
  function abbrDecorate(root) {
    if (!root || !TP() || !TP().abbrev) return;
    if (abbrFor !== pv.sc) {
      var A = TP().abbrev, set = {};
      ((pv.sc && pv.sc.requests) || []).concat((pv.sc && pv.sc.status) || []).forEach(function (r) { if (r && r.abbr && abbrInfo(r.abbr)) set[r.abbr] = 1; });
      (A.heads || []).concat(A.others || []).forEach(function (e) { if (e && e.abbr && !/ \/ /.test(e.abbr)) set[e.abbr] = 1; });
      var list = Object.keys(set).sort(function (a, b) { return b.length - a.length; }).map(function (s) { return s.replace(/[.*+?^${}()|[\]\\&]/g, '\\$&'); });
      abbrRe = list.length ? new RegExp('(^|[^A-Za-z0-9&/-])(' + list.join('|') + ')(?![A-Za-z0-9&-])', 'g') : null;
      abbrFor = pv.sc;
    }
    if (!abbrRe) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null), nodes = [], n;
    while ((n = walker.nextNode())) {
      var p = n.parentNode; if (!p || !p.closest) continue;
      if (p.closest('abbr,select,option,textarea,script,svg,.pv-bits,.pv-ctb')) continue;
      abbrRe.lastIndex = 0; if (abbrRe.test(n.nodeValue)) nodes.push(n);
    }
    nodes.forEach(function (tn) {
      var s = tn.nodeValue, frag = document.createDocumentFragment(), last = 0, m;
      abbrRe.lastIndex = 0;
      while ((m = abbrRe.exec(s))) {
        var st = m.index + m[1].length, t = abbrTitle(m[2]);
        if (!t) continue;
        frag.appendChild(document.createTextNode(s.slice(last, st)));
        var ab = document.createElement('abbr'); ab.className = 'pv-ab'; ab.title = t; ab.textContent = m[2]; frag.appendChild(ab);
        last = st + m[2].length;
      }
      if (!last) return;
      frag.appendChild(document.createTextNode(s.slice(last)));
      tn.parentNode.replaceChild(frag, tn);
    });
  }
  function abbrFull(a) { return String(a || '').split(' / ').map(function (x) { var r = abbrInfo(x.trim()); return r ? r.full : ''; }).filter(Boolean).join(' / '); }
  /** Hộp "Cách đọc viết tắt": quy tắc phần đầu + hậu tố, và tên đầy đủ mọi mã của cơ chế đang xem. */
  function abbrDlgHtml() {
    var A = (TP() || {}).abbrev || {}, sc = pv.sc;
    var tbl = function (title, list) { return '<h3>' + esc(title) + '</h3><table class="values pv-abt"><tbody>' + (list || []).map(function (e) { return '<tr><td><b>' + esc(e.abbr) + '</b></td><td>' + esc(e.full) + '</td><td>' + esc(e.vi) + '</td></tr>'; }).join('') + '</tbody></table>'; };
    var mine = sc ? (sc.requests || []).concat(sc.status || []).filter(function (r) { return r && r.abbr && abbrInfo(r.abbr); }) : [];
    var gl = ((TP() || {}).glossary || []).filter(Boolean);
    return '<div class="pv-abin" role="document"><div class="pv-abhd"><h2>Thuật ngữ &amp; cách đọc viết tắt</h2><button type="button" class="btn-icon" data-pact="abbr" aria-label="Đóng" title="Đóng (Esc)">' + ic('x') + '</button></div>' +
      (A.note ? '<p class="pv-abnote">' + esc(A.note) + '</p>' : '') +
      (mine.length ? '<h3>Mã của ' + esc(sc.short || sc.name) + '</h3><table class="values pv-abt"><tbody>' + mine.map(function (r) { var x = abbrInfo(r.abbr); return '<tr><td><b>' + esc(r.abbr) + '</b>' + (r.code ? ' <small class="mono">' + esc(r.code) + '</small>' : '') + '</td><td>' + esc(x.full) + '</td><td>' + esc(r.plain || x.vi) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
      '<div class="pv-abgrid">' + tbl('Phần đầu (xin gì)', A.heads) + tbl('Hậu tố (ở đâu / mức nào)', A.suffixes) + tbl('Viết tắt khác (đọc nguyên cụm)', A.others) + '</div>' +
      (gl.length ? '<h3>Thuật ngữ</h3><dl class="pv-gl">' + gl.map(function (g) { return '<dt>' + esc(g.abbr) + (g.name && g.name !== g.abbr ? ' <span class="muted">· ' + esc(g.name) + '</span>' : '') + '</dt><dd>' + esc(g.desc || '') + '</dd>'; }).join('') + '</dl>' : '') + '</div>';
  }
  function toggleAbbr() {
    var d = $('#pv-abdlg'); if (!d) return;
    var open = d.hidden; d.hidden = !open;
    if (open) { d.innerHTML = abbrDlgHtml(); var b = d.querySelector('button'); if (b) b.focus(); }
  }

  // ---------- nhật ký tuần tự trực tiếp (Mô phỏng tự do) ----------
  function renderSeq() {
    var ol = $('#pv-seq'); if (!ol) return;
    var sim = pv.sim, ep = episodeStart(), t0 = ep ? ep.t : 0, from = ep ? ep.i : 0, ring = ProtModel.isRing(pv.sc.kind);
    var list = [];
    for (var i = from; i < sim.marks.length; i++) { var m = sim.marks[i]; if (seqWanted(m)) list.push({ m: m, i: i }); }
    list = list.slice(-120);
    if (pv.seqN === list.length && pv.seqT === sim.t) return;
    pv.seqN = list.length; pv.seqT = sim.t;
    ol.innerHTML = list.length ? list.map(function (o, k) {
      var m = o.m, txt = seqText(sim, m, ring), cls = 'pv-sq-' + m.type + (m.preempt ? ' pv-sq-preempt' : '');
      return '<li class="' + cls + (k === list.length - 1 ? ' is-new' : '') + '" data-pseq="' + o.i + '" title="Bấm để xem bước này ở tab Từng bước"><span class="pv-sqtm">+' + esc(ms(m.t - t0)) + '</span>' + txt + '</li>';
    }).join('') : '<li class="muted">Chưa có bản tin. Cắt một sợi để bắt đầu.</li>';
    abbrDecorate(ol);
    ol.scrollTop = ol.scrollHeight;
  }
  /** Bấm một dòng nhật ký tuần tự → tab Từng bước, nguồn "Lần cắt của tôi", đúng bước đó. */
  function seqToStep(mi) {
    var m = pv.sim.marks[mi]; if (!m) return;
    openStepFor('mine');
    var sm = pv.sm; if (!sm) return;
    var k = -1;
    sm.steps.forEach(function (s, i) {
      if (k >= 0 || s.node !== m.node || Math.abs(s.t - m.t) > 1e-6) return;
      if (m.type === 'tx') { if (s.tx[0] && s.tx[0].to === m.to) k = i; } else k = i;
    });
    if (k < 0) sm.steps.forEach(function (s, i) { if (k < 0 && s.t >= m.t - 1e-6) k = i; });
    if (k < 0) return;
    if (!sm.major[k] && !sm.all) { sm.all = pv.st.smAll = true; var cb = $('#pv-small'); if (cb) cb.checked = true; }
    sm.k = k; smRender();
  }

  // ---------- bố cục rộng: ẩn điều hướng, ngăn kéo Thuật ngữ ----------
  function wideBtnsHtml() {
    // gộp "Cách đọc viết tắt" + "Thuật ngữ" (Z2 #5): một hộp có cả quy tắc phần đầu + hậu tố và bảng thuật ngữ
    return '<span class="pv-wbtns"><button type="button" class="btn btn--sm" data-pact="abbr" aria-haspopup="dialog" title="Thuật ngữ và cách đọc viết tắt (phần đầu + hậu tố)">' + icl('book-a', 'Thuật ngữ') + '</button></span>';
  }
  function applyWide() {
    var app = document.getElementById('app'); if (!app) return;
    app.classList.toggle('pv-wide', !!pv.active);
    app.classList.toggle('pv-help', !!(pv.active && pv.help));
    $$('[data-pact="help"]').forEach(function (b) { b.setAttribute('aria-pressed', String(!!pv.help)); b.classList.toggle('is-on', !!pv.help); });
    if (pv.active && pv.sc && pv.mode === 'free') setTimeout(fitFree, 80);
  }

  // ---------- panel phải ----------
  function renderDetail(sc) {
    var T = TP(), gl = (T.glossary || []).filter(Boolean);
    document.getElementById('detail').innerHTML = '<div class="detail-card"><span class="eyebrow">Chuyển mạch bảo vệ</span><h2>' + esc(sc ? sc.name : 'So sánh') + '</h2>' +
      (sc && sc.standard ? '<p class="muted">Chuẩn: ' + esc(sc.standard) + '</p>' : '') + '</div>' +
      (gl.length ? '<div class="detail-empty"><h2>Thuật ngữ</h2><dl class="pv-gl">' + gl.map(function (g) { return '<dt>' + esc(g.abbr) + (g.name && g.name !== g.abbr ? ' <span class="muted">· ' + esc(g.name) + '</span>' : '') + '</dt><dd>' + esc(g.desc || '') + '</dd>'; }).join('') + '</dl></div>' : '');
    if (window.FSHelp) FSHelp.set('prot', 'Cách dùng', '<ol>' +
      '<li>Bấm một sợi trên sơ đồ → chọn <b>Cắt</b>, <b>SD</b> hoặc <b>Sửa</b>. Đồng hồ chạy chậm (mặc định ×1 000: 1 ms mô phỏng = 1 s thật).</li>' +
      '<li>Chấm tròn là lưu lượng: xanh trên W, cam trên P. Ô chữ nhỏ là byte APS đang bay; “2/3” = đang đếm khung để chấp nhận.</li>' +
      '<li>Ở mỗi nút: cần gạt = bộ chọn (selector); vạch vàng = cầu (bridge); cung ↺ = vòng lại (ring switch).</li>' +
      '<li>“Từng bước” xử lý đúng một mốc sự kiện; “Ví dụ chuẩn” chạy kịch bản trong chuẩn và đối chiếu từng byte.</li></ol>');
  }

  // ---------- trang So sánh ----------
  function renderCompare() {
    var T = TP(), v = document.getElementById('view-prot'), C = T.compare || { cols: [], rows: [] }, list = schemes();
    v.innerHTML = '<section class="stack-head pv-head"><div><span class="eyebrow">Thực hành · Chuyển mạch bảo vệ</span><h1 class="stack-title">So sánh các cơ chế bảo vệ</h1>' +
      (T.intro ? '<p class="stack-summary pv-sum" title="' + esc(T.intro) + '">' + esc(T.intro) + '</p>' : '') + '</div></section>' +
      '<div class="toolbar pv-moderow">' + pickSelHtml('compare') + wideBtnsHtml() + '</div>' + abDlgShell() +
      '<section class="card" id="pv-sec-cmp" aria-labelledby="pv-cmp-t"><div class="section-title"><h2 id="pv-cmp-t">Bảng so sánh</h2><span class="muted">bấm tên cột để mở mô phỏng</span></div><div class="tbl-wrap"><table class="values pv-cmp"><thead><tr><th>Tiêu chí</th>' +
      (C.cols || []).map(function (c) { var s = schemeById(c.id); return '<th>' + (s ? '<a href="#prot/' + esc(c.id) + '">' + esc(c.label || c.id) + '</a>' : esc(c.label || c.id)) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      (C.rows || []).map(function (r) {
        return '<tr><th scope="row">' + esc(r.label) + (r.source ? '<div class="muted pv-small">' + esc(r.source) + '</div>' : '') + '</th>' +
          (C.cols || []).map(function (c) { var val = r.values && has(r.values, c.id) ? r.values[c.id] : '—'; return '<td>' + esc(val) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div></section>' +
      '<section class="card" id="pv-sec-cards"><div class="section-title"><h2>Các cơ chế</h2><span class="muted">bấm để mở mô phỏng</span></div><div class="pv-cards">' + list.map(function (s) {
        return '<a class="pv-card" href="#prot/' + esc(s.id) + '"><b>' + esc(s.name) + '</b><span class="chip">' + esc(s.layer || '') + '</span><span class="muted pv-small">' + esc(s.summary || '') + '</span></a>';
      }).join('') + '</div></section>' + introHtml(null);
    renderDetail(null);
    tocSet();
  }
  /** Mục lục trong trang (thanh trái, FSToc): chỉ các phần đang hiện của chế độ hiện tại. */
  function tocSet() {
    if (!root.FSToc) return;
    var L = pv.id === 'compare' ? [['pv-sec-cmp', 'Bảng so sánh'], ['pv-sec-cards', 'Các cơ chế'], ['pv-sec-intro', 'Giới thiệu']]
      : pv.mode === 'step' ? [['pv-sw', 'Từng bước'], ['pv-sec-sum', 'Cơ chế tóm tắt'], ['pv-sec-pit2', 'Hiểu lầm hay gặp'], ['pv-sec-intro2', 'Giới thiệu']]
      : [['pv-sec-dia', 'Sơ đồ mạng'], ['pv-sec-steps', 'Diễn biến từng bước'], ['pv-sec-aps', 'Byte APS'], ['pv-sec-tl', 'Dòng thời gian'], ['pv-sec-ctl', 'Điều khiển & lệnh'],
        ['pv-sec-ex', 'Ví dụ chuẩn'], ['pv-sec-rq', 'Bảng ưu tiên'], ['pv-sec-pit', 'Hiểu lầm hay gặp'], ['pv-sec-intro', 'Giới thiệu']];
    root.FSToc.set(L.map(function (x) { return { id: x[0], label: x[1] }; }));
  }

  // =====================================================================
  // Vòng lặp thời gian
  // =====================================================================
  function startLoop() { if (!pv.raf) { pv.last = performance.now(); pv.raf = requestAnimationFrame(frame); } }
  function stopLoop() { if (pv.raf) cancelAnimationFrame(pv.raf); pv.raf = 0; pv.playing = false; }
  /** Thời gian hiển thị: trong một nhịp sự kiện là thời gian nội suy tới mốc kế tiếp, ngoài ra là sim.t. */
  function curT() { return pv.beat && pv.vt != null ? pv.vt : pv.sim.t; }
  function setPlaying(on) {
    if (pv.beat) { var nw = performance.now(); if (!on) pv.beat.frac = Math.min(1, (nw - pv.beat.t0) / pv.beat.dur); else if (pv.beat.frac != null) { pv.beat.t0 = nw - pv.beat.frac * pv.beat.dur; pv.beat.frac = null; } }
    pv.playing = on;
    var b = $('#pv-play'); if (b) { b.innerHTML = on ? icl('pause', 'Dừng') : icl('play', 'Chạy'); b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); }
    if (on) pv.done = false;
  }
  function frame(now) {
    pv.raf = 0;
    if (!pv.active || !pv.sim || !document.getElementById('pv-svg')) return;
    var dt = Math.min(100, now - pv.last); pv.last = now;
    var sim = pv.sim;
    if (pv.playing && pv.st.pace !== 'real') {
      // Nhịp theo sự kiện: mỗi mốc sự kiện kế tiếp chiếm một nhịp cố định; trong nhịp, thời gian hiển thị chạy từ t hiện tại tới mốc đó
      // (gói APS bay dần theo đúng thời gian thật của chúng), hết nhịp thì xử lý mốc. Thời gian thật 0,1 ms hay 300 s đều một nhịp.
      if (!pv.beat) {
        var nx2 = ProtModel.nextAt(sim);
        if (nx2 == null) {
          pv.idleMs = (pv.idleMs || 0) + dt;
          if (pv.idleMs > 700) { setPlaying(false); pv.idleMs = 0; pv.done = true; pv.ff = 'Mạng đã ổn định.'; }
        } else { pv.idleMs = 0; pv.beat = { t0: now, from: sim.t, to: nx2, dur: BEAT_MS / (pv.st.paceF || 1) }; pv.ff = 'mốc kế tiếp: +' + msAuto(nx2 - sim.t) + ' (thời gian thật)'; }
      }
      if (pv.beat) {
        var fr = Math.min(1, (now - pv.beat.t0) / pv.beat.dur);
        pv.vt = pv.beat.from + (pv.beat.to - pv.beat.from) * fr;
        if (fr >= 1) { ProtModel.step(sim); pv.beat = null; pv.vt = null; }
      }
    } else if (pv.playing) {
      var rate = 1000 / pv.speed; // µs mô phỏng mỗi ms thật
      var dUs = dt * rate, nx = ProtModel.nextAt(sim);
      var inFlight = sim.flights.some(function (f) { return f.tAcc > sim.t; });
      if (nx != null && nx - sim.t > 4000 * rate && !inFlight) {
        // chờ lâu (WTR, SD…): tua nhanh tới trước mốc kế tiếp 1,5 s thật
        var jump = nx - 1500 * rate - sim.t;
        if (jump > 0) { ProtModel.advance(sim, jump); pv.ff = '⏩ tua nhanh ' + msAuto(jump); }
      }
      ProtModel.advance(sim, dUs);
      if (nx == null && !inFlight) {
        // hết sự kiện: chạy thêm một chút rồi dừng
        pv.idleMs = (pv.idleMs || 0) + dt;
        if (pv.idleMs > 1200) { setPlaying(false); pv.idleMs = 0; pv.done = true; pv.ff = 'Mạng đã ổn định.'; }
      } else pv.idleMs = 0;
    }
    if (sim.ver !== pv.ver && now - pv.lastRefresh > 60) { refresh(); pv.lastRefresh = now; }
    $('#pv-clock').textContent = msAuto(curT());
    var ep = episodeStart();
    $('#pv-clock2').textContent = ep ? 'từ lỗi/lệnh gần nhất: +' + msAuto(sim.t - ep.t) : 'chưa có lỗi';
    var ff = $('#pv-ff'); if (ff && ff.textContent !== pv.ff) ff.textContent = pv.ff;
    if (pv.z) zoomFrame(now);
    animRun(now); animPkts(); animLevers();
    pv.raf = requestAnimationFrame(frame);
  }

  // =====================================================================
  // Tương tác
  // =====================================================================
  /** Mô phỏng tự do: bấm nhóm bit ở thẻ byte → bảng mã của byte đó (giá trị đang phát, giá trị trước đó). */
  function openFreeCodes(key, go) {
    var box = $('#pv-ctfree'), sim = pv.sim, h = sim.hist[key]; if (!box || !h || !h.length) return;
    var last = h[h.length - 1], prevE = null;
    for (var i = h.length - 2; i >= 0; i--) if (JSON.stringify(h[i].tx) !== JSON.stringify(last.tx)) { prevE = h[i]; break; }
    var ring = ProtModel.isRing(pv.sc.kind), to = ring ? (ProtModel.rside(sim, last.node, last.side) || {}).nb : (apsChannels().filter(function (c) { return c.key === key; })[0] || {}).to;
    var x = { from: last.node, to: to, val: last.tx, prev: prevE ? prevE.tx : null };
    box.innerHTML = '<div class="pv-cthd"><b>Bảng mã</b> · byte ' + esc(x.from) + ' → ' + esc(x.to || '') + ' lúc t = ' + esc(msAuto(last.t)) + ' <span class="muted pv-small">(bấm thẻ khác để đổi)</span></div><div class="pv-ctsc" id="pv-ctfsc">' + codesBodyHtml(sim, x, ring) + '</div>';
    ctScroll($('#pv-ctfsc'), go, true);
  }
  function logUser(ev) { (pv.userLog = pv.userLog || []).push({ at: pv.sim.t, ev: copy(ev) }); }
  function userEvent(ev) {
    closeMenu();
    logUser(ev);
    pv.beat = null; pv.vt = null;
    ProtModel.apply(pv.sim, ev);
    pv.ff = '';
    refresh(true);
    if (!pv.playing) setPlaying(true);
  }
  function openMenu(kind, id, anchor) {
    var m = $('#pv-menu'), sim = pv.sim, sc = pv.sc, items = [];
    if (kind === 'fib') {
      var F = sim.topo.fib[id]; if (!F) return;
      var st = sim.fib[id] || 'ok';
      items.push('<div class="pv-mh">Sợi ' + esc(id) + '<small>' + esc(fiberDesc(F.f, F.link)) + '</small></div>');
      if (st !== 'sf') items.push(mi('cut', 'fiber', id, 'Cắt sợi này (SF)'));
      if (st === 'ok') items.push(mi('sd', 'fiber', id, 'Suy giảm (SD)'));
      if (st !== 'ok') items.push(mi(st === 'sd' ? 'clear-sd' : 'repair', 'fiber', id, 'Sửa sợi'));
      items.push(mi('cut', 'link', F.link.id, 'Cắt cả nhịp ' + F.link.a + '–' + F.link.b + ' (đứt cáp)'));
      items.push(defectMenu(id));
      if ((F.link.fibers || []).some(function (f) { return sim.fib[f.id]; })) items.push(mi('repair', 'link', F.link.id, 'Sửa cả nhịp'));
    } else if (kind === 'link') {
      var L = sim.topo.linkById[id]; if (!L) return;
      items.push('<div class="pv-mh">Nhịp ' + esc(L.a + '–' + L.b) + '<small>' + esc((L.km != null ? fnum(L.km) + ' km, ' : '') + (L.fibers || []).length + ' sợi') + '</small></div>');
      items.push(mi('cut', 'link', id, 'Cắt cả nhịp (SF)'), mi('sd', 'link', id, 'Suy giảm cả nhịp (SD)'), mi('repair', 'link', id, 'Sửa nhịp'));
    } else {
      items.push('<div class="pv-mh">' + esc(nodeLabel(id)) + '</div>');
      if (ProtModel.isRing(sc.kind)) items.push(sim.down[id] ? mi('node-repair', 'node', id, 'Sửa nút') : mi('node-fail', 'node', id, 'Làm hỏng nút (mất điện)'));
      items.push('<button type="button" class="pv-mi" role="menuitem" data-pmcmd="' + esc(id) + '">⌨ Lệnh ngoài tại nút này…</button>');
    }
    m.innerHTML = items.join('');
    m.hidden = false;
    var stage = $('#pv-stage').getBoundingClientRect(), a = anchor.getBoundingClientRect();
    var stEl = $('#pv-stage'), x = a.left + a.width / 2 - stage.left + stEl.scrollLeft, y = a.top + a.height / 2 - stage.top;
    m.style.left = Math.max(4 + stEl.scrollLeft, Math.min(stEl.scrollLeft + stage.width - 230, x - 110)) + 'px';
    m.style.top = Math.max(4, Math.min(stage.height - 40, y + 12)) + 'px';
    pv.menu = { kind: kind, id: id, anchor: anchor };
    var first = m.querySelector('.pv-mi'); if (first) first.focus();
  }
  /** Lỗi theo trigger (TIM, UNEQ, AIS…) trên sợi: chọn luồng (lỗi của luồng) + mỗi mục ghi kiểu giám sát nào thấy. */
  function defectMenu(fid) {
    var sim = pv.sim, sc = pv.sc, trs = (sc.triggers || []).filter(function (t) { return t && !/^(LOS|DEG)$/.test(t.id) && !ProtModel.isRing(sc.kind); });
    if (!trs.length) return '';
    var cur = sim.defect && sim.defect[fid];
    var svcs = (sim.groups || []).filter(function (g) { return [0].concat(Object.keys(g.chans).map(Number)).some(function (c) { var ch = g.chans[c]; return ch && ch.links.indexOf(sim.topo.fib[fid].link.id) >= 0; }); }).map(function (g) { return g.svc[0].s; });
    var out = '<div class="pv-mh pv-mh2">Lỗi theo luồng / tín hiệu<small>chỉ kiểu giám sát được ghi mới thấy</small></div>';
    if (cur) {
      var t0 = ProtModel.trigById(sim, cur.t);
      return out + '<button type="button" class="pv-mi" role="menuitem" data-pmev="clear-defect" data-pmk="fiber" data-pmid="' + esc(fid) + '" data-pmtrig="' + esc(cur.t) + '">' + ic('wrench', 14) + 'Hết ' + esc(t0 ? t0.label || t0.id : cur.t) + (cur.svc ? ' (luồng ' + esc(cur.svc) + ')' : '') + '</button>';
    }
    if (svcs.length > 1) out += '<label class="pv-mlab">luồng <select id="pv-mdsvc" class="pv-sel">' + svcs.map(function (v) { return '<option value="' + esc(v.id) + '">' + esc(v.id + ' · ' + (v.label || v.id)) + '</option>'; }).join('') + '<option value="">mọi luồng qua sợi</option></select></label>';
    else if (svcs.length === 1) out += '<input type="hidden" id="pv-mdsvc" value="' + esc(svcs[0].id) + '">';
    return out + trs.map(function (t) {
      return '<button type="button" class="pv-mi" role="menuitem" data-pmev="defect" data-pmk="fiber" data-pmid="' + esc(fid) + '" data-pmtrig="' + esc(t.id) + '" title="' + esc(t.label || t.id) + '">' + ic('zap', 14) + esc(t.id) + ' <small class="muted">· thấy: ' + esc((t.types || ['mọi kiểu']).join(', ')) + '</small></button>';
    }).join('');
  }
  var MI_IC = { cut: 'scissors', repair: 'wrench', sd: 'activity', 'node-fail': 'server-off', 'node-repair': 'wrench' };
  function mi(type, k, id, label) { return '<button type="button" class="pv-mi" role="menuitem" data-pmev="' + type + '" data-pmk="' + k + '" data-pmid="' + esc(id) + '">' + ic(MI_IC[type] || 'chevron-right', 14) + esc(label) + '</button>'; }
  function closeMenu() { var m = $('#pv-menu'); if (m) m.hidden = true; if (pv.menu && pv.menu.anchor && pv.menu.anchor.focus && document.activeElement && document.activeElement.closest && document.activeElement.closest('.pv-menu')) pv.menu.anchor.focus(); pv.menu = null; }

  function runExampleOnDiagram(exId) {
    var ex = (pv.sc.examples || []).filter(function (e) { return e.id === exId; })[0]; if (!ex) return;
    if (ex.setup) {
      for (var k in ex.setup) pv.opts[k] = ex.setup[k];
    }
    var ctl = document.getElementById('pv-ctl-t');
    newSim();
    (ex.events || []).forEach(function (e) { ProtModel.apply(pv.sim, e, num(e.atMs, 0) + 0.001); pv.userLog.push({ at: num(e.atMs, 0) * 1000 + 1, ev: copy(e) }); });
    pv.mineOpts = ex.setup ? copy(ex.setup) : null;
    pv.exRunning = exId;
    // cập nhật nút chế độ theo setup
    if (ctl) { var sec = ctl.closest('section'); var tmp = document.createElement('div'); tmp.innerHTML = ctlHtml(pv.sc); sec.parentNode.replaceChild(tmp.firstChild, sec); }
    refresh(true);
    setPlaying(true);
    var d = $('#pv-dia-t'); if (d && d.scrollIntoView) d.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function onClick(e) {
    if (!pv.active) return;
    var t = e.target; if (!t.closest) return;
    var b;
    if (pv.z && zoomClick(t)) return;
    if ((b = t.closest('[data-vzact]'))) { vzClick(b); return; }
    if ((b = t.closest('[data-pzoom]'))) { zoomOpen(b.getAttribute('data-pzoom')); return; }
    if ((b = t.closest('[data-pmode]'))) { setMode(b.getAttribute('data-pmode')); return; }
    if ((b = t.closest('[data-pseq]'))) { seqToStep(+b.getAttribute('data-pseq')); return; }
    if ((b = t.closest('[data-pmsvc]'))) { var mv = b.getAttribute('data-pmsvc'); pv.miniSel = pv.miniSel === mv ? null : mv; if (pv.sm) smRender(); return; }
    if ((b = t.closest('[data-psvc]')) && !t.closest('[data-pmev],[data-pq]')) { var sv = b.getAttribute('data-psvc'); pv.routeSel = pv.routeSel === sv ? null : sv; renderSvcs(); abbrDecorate($('#pv-svcs')); drawFlows(); drawRoute(); return; }
    if ((b = t.closest('[data-ppace]'))) { pv.st.pace = b.getAttribute('data-ppace'); save(); pv.beat = null; pv.vt = null;
      $$('[data-ppace]').forEach(function (x) { x.classList.toggle('is-on', x.getAttribute('data-ppace') === pv.st.pace); });
      $$('.pv-pacef').forEach(function (x) { x.hidden = pv.st.pace === 'real'; }); $$('.pv-realonly').forEach(function (x) { x.hidden = pv.st.pace !== 'real'; }); return; }
    if ((b = t.closest('[data-ppf]'))) { pv.st.paceF = +b.getAttribute('data-ppf'); save(); if (pv.beat) pv.beat.dur = BEAT_MS / pv.st.paceF; $$('[data-ppf]').forEach(function (x) { x.classList.toggle('is-on', +x.getAttribute('data-ppf') === pv.st.paceF); }); return; }
    if ((b = t.closest('[data-ctfree]'))) { openFreeCodes(b.getAttribute('data-ctfree'), b.getAttribute('data-ctgo')); return; }
    if ((b = t.closest('#pv-sw [data-ctgo]'))) { pv.ctFocus = b.getAttribute('data-ctgo'); var cbx = $('#pv-codes'); if (cbx) cbx.classList.remove('is-closed'); ctScroll($('#pv-ctsc'), pv.ctFocus, true); return; }
    if ((b = t.closest('[data-pctog]'))) { var cx = $('#pv-codes'); if (cx) { var cl = cx.classList.toggle('is-closed'); b.setAttribute('aria-expanded', String(!cl)); } return; }
    if ((b = t.closest('[data-psm]'))) { var sa = b.getAttribute('data-psm'); if (sa === 'auto') smSetAuto(!pv.smTimer); else { smSetAuto(false); smGo(sa === 'next' ? 1 : -1); } return; }
    if ((b = t.closest('#pv-sw [data-pk]'))) { if (pv.sm) { smSetAuto(false); pv.sm.k = +b.getAttribute('data-pk'); smRender(); } return; }
    if ((b = t.closest('[data-pexstep]'))) { openStepFor(b.getAttribute('data-pexstep')); return; }
    if ((b = t.closest('[data-pmev]'))) {
      var k = b.getAttribute('data-pmk'), id = b.getAttribute('data-pmid'), ty = b.getAttribute('data-pmev'), ev = { type: ty };
      ev[k === 'fiber' ? 'fiber' : k === 'link' ? 'link' : 'node'] = id;
      if (k === 'fiber') ev.link = pv.sim.topo.fib[id].link.id;
      if (b.getAttribute('data-pmtrig')) { ev.trigger = b.getAttribute('data-pmtrig'); var ms = $('#pv-mdsvc'); if (ev.type === 'defect' && ms && ms.value) ev.svc = ms.value; }
      userEvent(ev); return;
    }
    if ((b = t.closest('[data-pmcmd]'))) {
      pv.cmdNode = b.getAttribute('data-pmcmd'); closeMenu();
      var sel = $('#pv-cnode'); if (sel) { sel.value = pv.cmdNode; rebuildCmds(); var c = $('.pv-cmds'); if (c) { c.scrollIntoView({ block: 'center', behavior: 'smooth' }); var f = c.querySelector('[data-pcmd]'); if (f) f.focus(); } }
      return;
    }
    if ((b = t.closest('[data-pfib]'))) { openMenu('fib', b.getAttribute('data-pfib'), b); return; }
    if ((b = t.closest('[data-pq]'))) {
      if (b.getAttribute('data-pq') === 'fibers') {
        var ids = b.getAttribute('data-pfibs').split(','), simF = pv.sim, anyF = ids.some(function (x) { return simF.fib[x] === 'sf'; });
        ids.forEach(function (x, i) { var ev1 = { type: anyF ? 'repair' : 'cut', fiber: x, link: simF.topo.fib[x].link.id }; if (i < ids.length - 1) { logUser(ev1); ProtModel.apply(simF, ev1); } else userEvent(ev1); });
        return;
      }
      if (b.getAttribute('data-pq') === 'cut') {
        var lid = b.getAttribute('data-plink'), L = pv.sim.topo.linkById[lid];
        var anyCut = (L.fibers || []).some(function (f) { return pv.sim.fib[f.id] === 'sf'; });
        userEvent({ type: anyCut ? 'repair' : 'cut', link: lid });
      } else {
        var nid = b.getAttribute('data-pnode');
        userEvent({ type: pv.sim.down[nid] ? 'node-repair' : 'node-fail', node: nid });
      }
      return;
    }
    if ((b = t.closest('.pv-ll[data-plink]'))) { openMenu('link', b.getAttribute('data-plink'), b); return; }
    if ((b = t.closest('.pv-node[data-pnode]'))) { openMenu('node', b.getAttribute('data-pnode'), b); return; }
    if ((b = t.closest('[data-pact]'))) {
      var a = b.getAttribute('data-pact');
      if (a === 'play') { if (!pv.playing && pv.done) pv.ff = ''; setPlaying(!pv.playing); }
      else if (a === 'tostep') { openStepFor('mine'); }
      else if (a === 'cmpmon') { pv.cmpOpen = !pv.cmpOpen; if (pv.cmpOpen) { pv.cmp = null; } cmpRender(); var cm = $('#pv-cmpmon'); if (pv.cmpOpen && cm && cm.scrollIntoView) cm.scrollIntoView({ block: 'nearest' }); }
      else if (a === 'cmprun') { (pv.cmp = pv.cmp || cmpDefaults()).ran = true; cmpRender(); }
      else if (a === 'step') {
        setPlaying(false); pv.beat = null; pv.vt = null;
        var nx = ProtModel.nextAt(pv.sim);
        if (nx == null) { pv.ff = 'Không còn sự kiện chờ — hãy cắt một sợi.'; }
        else { var gap = nx - pv.sim.t; ProtModel.step(pv.sim); pv.ff = 'Bước tới +' + msAuto(gap) + ' (t = ' + msAuto(pv.sim.t) + ')'; }
        refresh(true);
      } else if (a === 'reset') { pv.beat = null; pv.vt = null; newSim(); refresh(true); setPlaying(false); pv.ff = 'Đã đặt lại.'; }
      else if (a === 'abbr') toggleAbbr();
      else if (a === 'help') { pv.help = !pv.help; applyWide(); }
      else if (a === 'repair-all') {
        var sim = pv.sim;
        Object.keys(sim.fib).forEach(function (fid) { var e1 = { type: 'repair', fiber: fid, link: sim.topo.fib[fid].link.id }; logUser(e1); ProtModel.apply(sim, e1); });
        Object.keys(sim.down).forEach(function (nid) { var e2 = { type: 'node-repair', node: nid }; logUser(e2); ProtModel.apply(sim, e2); });
        refresh(true); setPlaying(true);
      }
      return;
    }
    if ((b = t.closest('[data-pspeed]'))) {
      pv.speed = +b.getAttribute('data-pspeed'); save();
      $$('[data-pspeed]').forEach(function (x) { var on = +x.getAttribute('data-pspeed') === pv.speed; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
      return;
    }
    if ((b = t.closest('[data-popt]'))) {
      var name = b.getAttribute('data-popt'); pv.opts[name] = b.getAttribute('data-pval'); saveOpts();
      $$('[data-popt="' + name + '"]').forEach(function (x) { var on = x.getAttribute('data-pval') === pv.opts[name]; x.classList.toggle('is-on', on); x.setAttribute('aria-pressed', String(on)); });
      newSim(); refresh(true); setPlaying(false); pv.ff = 'Đã đặt lại theo chế độ mới.';
      return;
    }
    if ((b = t.closest('[data-pcmd]'))) {
      var cm = pv.sc.commands[+b.getAttribute('data-pcmd')], node = ($('#pv-cnode') || {}).value || pv.cmdNode;
      var ev2 = { type: 'cmd', node: node, cmd: { role: cm.role, scope: cm.scope, target: cm.target } };
      var cs = $('#pv-cside'); if (cs) ev2.side = cs.value;
      var cc = $('#pv-cch'); if (cc) ev2.cmd.ch = +cc.value;
      var csv = $('#pv-csvc'); if (csv && csv.value) ev2.cmd.svc = csv.value;
      userEvent(ev2); return;
    }
    if ((b = t.closest('[data-pex]'))) { runExampleOnDiagram(b.getAttribute('data-pex')); return; }
  }
  function saveOpts() { pv.st.opts[pv.sc.id] = pv.opts; save(); }
  function rebuildCmds() {
    var box = $('.pv-cmds'); if (!box) return;
    var tmp = document.createElement('div'); tmp.innerHTML = cmdHtml(pv.sc); box.parentNode.replaceChild(tmp.firstChild, box);
  }
  function onChange(e) {
    if (e.target.classList && e.target.classList.contains('pv-picksel')) { var h = '#prot/' + e.target.value; if (root.AppNav && root.AppNav.go) root.AppNav.go(h); else location.hash = h; return; }
    if (!pv.active) return;
    var pc = e.target.getAttribute && e.target.getAttribute('data-pcmp');
    if (pc) { (pv.cmp = pv.cmp || cmpDefaults())[pc] = e.target.value; pv.cmp.ran = false; cmpRender(); return; }
    if (e.target.id === 'pv-zsrc' && pv.z) { zoomPlay(false); zoomBuild(e.target.value, null); pv.z.demo = false; zoomRefresh(true); return; }
    if (e.target.id === 'pv-smsrc') { smSetAuto(false); smLoad(e.target.value); smRender(); return; }
    if (e.target.id === 'pv-small') { pv.st.smAll = !!e.target.checked; save(); if (pv.sm) { pv.sm.all = pv.st.smAll; if (!pv.sm.all && !pv.sm.major[pv.sm.k]) { var nl = navList(pv.sm), kk = pv.sm.k; pv.sm.k = nl.filter(function (x) { return x <= kk; }).pop() || nl[0] || 0; } smRender(); } return; }
    if (e.target.id === 'pv-cnode') { pv.cmdNode = e.target.value; rebuildCmds(); var s = $('#pv-cnode'); if (s) s.focus(); }
    var r = e.target.getAttribute && e.target.getAttribute('data-prange');
    if (r) { pv.opts[r] = +e.target.value; saveOpts(); newSim(); refresh(true); setPlaying(false); pv.ff = 'Đã đặt lại theo ' + (r === 'wtrS' ? 'WTR' : 'hold-off') + ' mới.'; }
  }
  function onInput(e) {
    var r = e.target.getAttribute && e.target.getAttribute('data-prange');
    if (r === 'holdOffMs') $('#pv-ho-v').textContent = fnum(+e.target.value) + ' ms';
    if (r === 'wtrS') $('#pv-wtr-v').textContent = fnum(+e.target.value) + ' s';
  }
  function onKey(e) {
    if (!pv.active) return;
    if (e.key === 'Escape' && pv.menu) { e.preventDefault(); closeMenu(); return; }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('[data-pfib], .pv-node[data-pnode]')) {
      e.preventDefault();
      if (e.target.hasAttribute('data-pfib')) openMenu('fib', e.target.getAttribute('data-pfib'), e.target);
      else openMenu('node', e.target.getAttribute('data-pnode'), e.target);
      return;
    }
    if (pv.menu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      var items2 = $$('#pv-menu .pv-mi'), i = items2.indexOf(document.activeElement);
      e.preventDefault(); var j = e.key === 'ArrowDown' ? Math.min(items2.length - 1, i + 1) : Math.max(0, i - 1); if (items2[j]) items2[j].focus();
    }
  }

  root.ProtView = { init: init, show: show, hide: hide, items: items,
    // dùng cho script kiểm (Chrome): bộ máy của màn phóng to / Mô phỏng tự do
    _zsim: function () { return pv.z && pv.z.sim; }, _vz: function (k) { return vzState(k); }, _zst: function () { return pv.z; }, _fsim: function () { return pv.sim; },
    // dùng cho script kiểm (Chrome): nhảy tới bước k của nguồn đang chọn
    _step: function (k) { if (pv.sm) { pv.sm.k = Math.max(0, Math.min(pv.sm.steps.length - 1, k)); smRender(); } var st = pv.sm && pv.sm.steps[pv.sm.k]; return pv.sm ? { k: pv.sm.k, n: pv.sm.steps.length, nav: navList(pv.sm), node: st && st.node, type: st && st.type, t: st && st.t, pre: !!(st && st.info && st.info.preempt), fwd: !!(st && st.tx[0] && fwdOf(pv.sm.sim, st.tx[0])) } : null; } };
})(typeof window !== 'undefined' ? window : globalThis);
