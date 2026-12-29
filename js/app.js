/*
 * app.js — phần VẼ giao diện. Chỉ đọc model từ EthViz.buildModel; không hardcode giao thức.
 * Cấp thu gọn: stack-group (sgroup) → header → group field → field.
 * Chạy dưới thanh điều hướng chung (js/nav.js): nav gọi IPView.init() rồi IPView.show(stackId);
 * thanh bên trái, định tuyến hash và giao diện sáng/tối do nav.js lo.
 */
(function () {
  'use strict';

  var LAYER_LABEL = {
    phy: 'Vật lý', l2: 'Lớp 2', l2_5: 'Lớp 2.5', l3: 'Lớp 3', l4: 'Lớp 4', l7: 'Lớp 7 – ứng dụng',
    tunnel: 'Tunnel', payload: 'Payload', trailer: 'Trailer'
  };
  var LEVELS = [
    { n: 0, label: 'Thu', icon: 'chevrons-down-up', hint: 'Thu gọn tất cả: chỉ hiện các nhóm cấp stack và header' },
    { n: 1, label: 'Header', hint: 'Cấp header: bung nhóm stack, mỗi header một dòng' },
    { n: 2, label: 'Nhóm trường', hint: 'Cấp nhóm trường: bung header, các nhóm trường gộp thành một khối' },
    { n: 3, label: 'Bung', icon: 'chevrons-up-down', hint: 'Bung tất cả: hiện mọi trường và bit' }
  ];
  function icon(name, o) { return window.FSIcon ? window.FSIcon(name, o) : ''; }
  var STORE_PREFIX = 'ethviz.v1.';

  var GROUPBY_KEY = 'ethviz.groupBy';
  var GROUPBY = [
    { id: 'struct', label: 'Cấu trúc', hint: 'Nhóm theo cấu trúc header của stack (vd. "Ethernet II header")' },
    { id: 'role', label: 'Vai trò', hint: 'Nhóm theo vai trò đóng gói: Link › Delivery › Encapsulation › Passenger' }
  ];

  var app = {
    stacks: [], headers: {}, current: null, state: null, model: null, query: '',
    hl: null, focusPath: null, groupBy: 'struct', runs: [], roleParent: {}, active: false
  };

  // ---------- tiện ích ----------
  function $(sel, el) { return (el || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function attr(s) { return esc(s); }
  function has(o, k) { return o != null && Object.prototype.hasOwnProperty.call(o, k); }
  function cssEsc(s) { return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&'); }
  function num(n) { return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''); }

  function storeGet(key) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; }
  }
  function storeSet(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* bỏ qua: chế độ riêng tư… */ }
  }

  /** "4 byte" nếu tròn byte, ngược lại "12 bit". */
  function fmtBytes(bits) { return bits % 8 === 0 ? num(bits / 8) + ' byte' : bits + ' bit'; }
  /** "4 byte (32 bit)" hoặc "12 bit". */
  function fmtSize(bits) { return bits % 8 === 0 ? num(bits / 8) + ' byte (' + bits + ' bit)' : bits + ' bit'; }
  function byteRange(offsetBit, bits) {
    if (offsetBit == null || !bits) return '';
    if (offsetBit % 8 || bits % 8) return 'bit ' + offsetBit + '–' + (offsetBit + bits - 1);
    var a = offsetBit / 8, b = (offsetBit + bits) / 8 - 1;
    return a === b ? 'byte ' + a : 'byte ' + a + '–' + b;
  }
  function bitRange(offset, bits) {
    if (offset == null || !bits) return '';
    return bits === 1 ? 'bit ' + offset : 'bit ' + offset + '–' + (offset + bits - 1);
  }

  // ---------- trạng thái ----------
  // open = trạng thái mở/đóng ở chế độ Cấu trúc; roleOpen = riêng cho chế độ Vai trò
  function defaultState() { return { level: 1, open: {}, roleOpen: {}, enabled: {}, varBytes: {}, selected: null }; }
  function loadState(id) {
    var s = storeGet(STORE_PREFIX + id);
    var d = defaultState();
    if (!s || typeof s !== 'object') return d;
    Object.keys(d).forEach(function (k) { if (!has(s, k)) s[k] = d[k]; });
    return s;
  }
  function saveState() { if (app.current) storeSet(STORE_PREFIX + app.current.id, app.state); }

  /** Chế độ Vai trò chỉ có hiệu lực khi stack có role. */
  function roleMode() { return app.groupBy === 'role' && !!(app.model && app.model.hasRoles); }
  function openMap() {
    var k = roleMode() ? 'roleOpen' : 'open';
    if (!app.state[k] || typeof app.state[k] !== 'object') app.state[k] = {};
    return app.state[k];
  }
  /** Cha trong cây đang hiển thị: ở chế độ Vai trò cha của header là đoạn vai trò chứa nó. */
  function parentOf(node) {
    if (!node) return null;
    if (roleMode() && node.kind === 'header') return app.model.index[app.roleParent[node.path]] || null;
    return app.model.index[node.parentPath] || null;
  }

  /** Mặc định mở/đóng theo cấp; state.open (hoặc roleOpen) ghi đè cho từng node. */
  function isOpen(node) {
    if (!node) return false;
    var om = openMap();
    if (has(om, node.path)) return !!om[node.path];
    var lv = app.state.level;
    if (node.kind === 'sgroup' || node.kind === 'rrun') return lv >= 1;
    if (node.kind === 'header') return lv >= 2;
    if (node.kind === 'group') return lv >= 3;
    return false;
  }
  function canOpen(node) {
    return node && (node.kind === 'sgroup' || node.kind === 'rrun' || node.kind === 'group' || (node.kind === 'header' && !node.missing));
  }
  function setOpen(node, open) { openMap()[node.path] = !!open; }
  function openAncestors(node) {
    var p = parentOf(node);
    while (p) { setOpen(p, true); p = parentOf(p); }
  }

  // ---------- khởi động (nav.js gọi) ----------
  function init() {
    if (!window.EthViz) throw new Error('Không nạp được js/model.js');
    app.headers = window.HEADERS || {};
    app.stacks = (Array.isArray(window.STACKS) ? window.STACKS : []).filter(function (s) { return s && s.id; });
    app.load = window.__ethvizLoad || { failed: [], errors: [] };
    app.groupBy = storeGet(GROUPBY_KEY) === 'role' ? 'role' : 'struct';
    bindEvents();
  }

  function showStack(id) {
    app.active = true;
    if (!app.stacks.length) { renderEmpty(); return; }
    var st = app.stacks.filter(function (s) { return s.id === id; })[0] || app.stacks[0];
    app.current = st;
    app.state = loadState(st.id);
    app.focusPath = null;
    render();
    var main = $('#main'); if (main) main.scrollTop = 0;
    window.scrollTo(0, 0);
  }

  function rebuild() {
    try {
      app.model = EthViz.buildModel(app.current, app.state, app.headers, app.stacks);
      indexRoleRuns();
    } catch (e) {
      app.model = null;
      app.buildError = e;
    }
  }

  /** Tính các đoạn vai trò và đưa vào index (để chọn/thu gọn/bàn phím như node thường). */
  function indexRoleRuns() {
    app.runs = app.model.hasRoles ? EthViz.roleRuns(app.model) : [];
    app.roleParent = {};
    app.runs.forEach(function (r) {
      r.parentPath = null;
      app.model.index[r.path] = r;
      r.headers.forEach(function (h) { app.roleParent[h.path] = r.path; });
    });
  }
  function runOf(headerPath) { return app.model.index[app.roleParent[headerPath]] || null; }

  function renderEmpty() {
    $('#alerts').innerHTML = loadAlerts();
    $('#stack-head').innerHTML = '<div class="empty"><h1>Chưa có dữ liệu stack</h1>' +
      '<p>Ứng dụng đọc dữ liệu từ <code>data/headers-*.js</code> và <code>data/stacks.js</code>. ' +
      'Hiện chưa có stack nào được nạp — có thể các file dữ liệu chưa được tạo hoặc bị lỗi cú pháp.</p></div>';
    $('#framemap').innerHTML = '';
    $('#ip-extra').innerHTML = ''; $('#tree-tools').innerHTML = '';
    $('#tree').innerHTML = '';
    setHelp(); $('#detail').innerHTML = '';
  }

  // ---------- render chính ----------
  function render() {
    rebuild();
    if (!app.model) {
      $('#alerts').innerHTML = loadAlerts() + '<div class="alert alert--error"><strong>Lỗi khi tính cấu trúc stack “' +
        esc(app.current.id) + '”:</strong> ' + esc(app.buildError && app.buildError.message) + '</div>';
      $('#stack-head').innerHTML = ''; $('#framemap').innerHTML = ''; $('#tree').innerHTML = '';
      $('#ip-extra').innerHTML = ''; $('#tree-tools').innerHTML = '';
      setHelp(); $('#detail').innerHTML = '';
      return;
    }
    if (app.state.selected && !app.model.index[app.state.selected]) app.state.selected = null;
    $('#alerts').innerHTML = loadAlerts() + modelAlerts();
    $('#stack-head').innerHTML = renderHead();
    $('#framemap').innerHTML = renderFrameMap();
    $('#ip-extra').innerHTML = renderExtra();
    $('#tree-tools').innerHTML = renderToolbar();
    var top = roleMode() ? app.runs : app.model.nodes;
    $('#tree').innerHTML = top.map(function (n) { return renderNode(n, 1); }).join('') ||
      '<p class="muted">Stack này chưa có header nào.</p>';
    renderBits();
    renderDetail();
    setHelp();
    setToc();
    restoreFocus();
    layoutRoleBand();
    applyHighlight(app.hl);
  }

  function loadAlerts() {
    var L = app.load || {};
    var out = '';
    (L.failed || []).forEach(function (src) {
      out += '<div class="alert alert--warn"><strong>Không nạp được <code>' + esc(src) + '</code>.</strong> ' +
        'File chưa tồn tại hoặc sai đường dẫn — các stack/header trong file này sẽ bị thiếu.</div>';
    });
    (L.errors || []).forEach(function (msg) {
      out += '<div class="alert alert--error"><strong>Lỗi script:</strong> ' + esc(msg) + '</div>';
    });
    return out;
  }

  function modelAlerts() {
    var m = app.model, out = '';
    if (m.errors.length) {
      out += '<div class="alert alert--error"><strong>Stack tham chiếu header không có:</strong><ul>' +
        m.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
    }
    if (m.warnings.length) {
      out += '<details class="alert alert--warn"><summary>' + m.warnings.length + ' cảnh báo dữ liệu</summary><ul>' +
        m.warnings.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></details>';
    }
    return out;
  }

  function renderHead() {
    var st = app.current, t = app.model.totals;
    return '' +
      '<div class="head-top">' +
        (st.category ? '<span class="eyebrow">' + esc(st.category) + '</span>' : '') +
        '<h1 class="stack-title">' + esc(st.name || st.id) + '</h1>' +
        (st.summary ? '<p class="stack-summary">' + esc(st.summary) + '</p>' : '') +
      '</div>' +
      '<div class="stats">' +
        stat('Kích thước frame', num(t.frameBytes) + ' byte', t.wireBytes ? 'chưa tính ' + num(t.wireBytes) + ' byte preamble/SFD trên dây' : 'không tính phần chỉ có trên dây') +
        stat('Overhead (header + trailer)', num(t.overheadBytes) + ' byte', t.overheadPct.toFixed(1) + '% frame · gồm cả header gói bên trong',
          'Overhead = mọi byte không phải payload, gồm cả header của gói bên trong (vd. Inner IPv4 trong tunnel).') +
        (t.compare ? stat('Tăng thêm so với ' + t.compare.name, (t.compare.deltaBytes >= 0 ? '+' : '−') + num(Math.abs(t.compare.deltaBytes)) + ' byte',
          num(t.frameBytes) + ' − ' + num(t.compare.frameBytes) + ' byte (frame mặc định của stack gốc)',
          'Chi phí đóng gói thực: kích thước frame hiện tại trừ kích thước frame mặc định của "' + t.compare.name + '" (cùng cách tính, không tính phần chỉ có trên dây).') : '') +
        stat('Payload', num(t.payloadBytes) + ' byte', 'chỉnh độ dài ở panel chi tiết') +
      '</div>';
  }

  /** Dưới bản đồ frame: giải thích stack (gập). Biến thể kích thước nằm ngay trên bản đồ (renderFrameMap). */
  function renderExtra() {
    var st = app.current;
    var base = st.compareTo && app.stacks.filter(function (s) { return s.id === st.compareTo; })[0];
    return (st.detail ? '<details class="stack-detail" id="ip-explain"><summary>Giải thích stack này</summary><p>' + esc(st.detail) + '</p>' +
        (base ? '<p class="muted">So sánh với <a href="#' + attr(base.id) + '">' + esc(base.name) + '</a>: header được thêm có nhãn <span class="badge badge--add">+ thêm</span>.</p>' : '') +
        '</details>' : '');
  }

  /** Một hàng điều khiển gắn ngay trên cây "Cấu trúc chi tiết". */
  function renderToolbar() {
    var levelBtns = LEVELS.map(function (L) {
      var on = app.state.level === L.n;
      return '<button type="button" data-level="' + L.n + '" title="' + attr(L.hint) +
        '" aria-pressed="' + on + '">' + (L.icon ? icon(L.icon, { size: 14 }) : '') + esc(L.label) + '</button>';
    }).join('');
    // .tb-item giữ nhãn và nhóm nút của nó trên cùng một dòng khi hàng phải xuống dòng
    return '<div class="toolbar tree-tools" role="toolbar" aria-label="Cách hiển thị cây">' +
        (app.model.hasRoles ? '<span class="tb-item">' +
          '<div class="seg" role="group" aria-label="Nhóm theo" title="Nhóm theo cấu trúc hoặc vai trò đóng gói">' + GROUPBY.map(function (g) {
            var on = (roleMode() ? 'role' : 'struct') === g.id;
            return '<button type="button" data-groupby="' + g.id + '" title="' + attr(g.hint) +
              '" aria-pressed="' + on + '">' + esc(g.label) + '</button>';
          }).join('') + '</div></span>' : '') +
        '<span class="tb-item">' +
        '<div class="seg" role="group" aria-label="Cấp hiển thị" title="Cấp hiển thị của cây">' + levelBtns + '</div></span>' +
        '<button type="button" class="btn-icon" data-action="reset" aria-label="Khôi phục mặc định" title="Khôi phục mặc định: xoá mọi thay đổi thu gọn/bật tắt/độ dài của stack này">' +
          (icon('rotate-ccw') || '↺') + '</button>' +
      '</div>';
  }
  function stat(label, value, sub, tip) {
    return '<div class="stat"' + (tip ? ' title="' + attr(tip) + '"' : '') + '><div class="stat-label">' + esc(label) +
      (tip ? ' <span class="stat-tip" aria-hidden="true">ⓘ</span>' : '') + '</div><div class="stat-value">' + esc(value) +
      '</div><div class="stat-sub" title="' + attr(sub) + '">' + esc(sub) + '</div></div>';
  }

  // ---------- frame map ----------
  function renderFrameMap() {
    var layers = {};
    function seg(n) {
      if (n.kind === 'sgroup' && isOpen(n)) {
        return '<div class="fm-group' + (n.added ? ' is-added' : '') + '" style="flex-grow:' + Math.max(n.bits / 8, 1) + '">' +
          (n.addedLabel ? '<span class="fm-add">+ thêm</span>' : '') +
          '<div class="fm-row">' + n.children.map(seg).join('') + '</div>' +
          '<div class="fm-cap" title="' + attr(n.name) + '"><span>' + esc(n.name) + ' · ' + esc(fmtBytes(n.bits)) + '</span></div></div>';
      }
      var bytes = n.bits / 8;
      if (!n.missing) layers[n.layer] = true;
      var name = n.kind === 'sgroup' ? n.name : (n.short || n.name);
      var cls = 'fm-seg layer-' + n.layer + (n.wire ? ' is-wire' : '') + (n.added ? ' is-added' : '') +
        (n.missing ? ' is-missing' : '') + (n.kind === 'sgroup' ? ' is-group' : '') +
        (app.state.selected === n.path ? ' is-sel' : '');
      var title = (n.kind === 'sgroup' ? 'Nhóm: ' : '') + (n.label ? n.label + ' — ' : '') + n.name + ' — ' +
        (n.missing ? 'thiếu dữ liệu' : fmtSize(n.bits)) + (n.wire ? ' (chỉ trên dây)' : '') +
        (n.offsetBit != null ? ' — ' + byteRange(n.offsetBit, n.bits) : '');
      return '<button type="button" class="' + cls + '" data-path="' + attr(n.path) + '" data-hl="' + attr(n.path) +
        '" style="flex-grow:' + Math.max(bytes, 0.5) + '" title="' + attr(title) + '">' +
        (n.addedLabel ? '<span class="fm-add">+ thêm</span>' : '') +
        '<span class="fm-name">' + esc(name) + '</span>' +
        '<span class="fm-size">' + (n.missing ? '?' : esc(num(bytes)) + ' B') + '</span></button>';
    }
    var body = app.model.nodes.map(seg).join('');
    var hasAdded = /fm-add/.test(body);
    var legend = Object.keys(LAYER_LABEL).filter(function (k) { return layers[k]; }).map(function (k) {
      return '<span class="lg-item"><span class="lg-sw layer-' + k + '"></span>' + esc(LAYER_LABEL[k]) + '</span>';
    }).join('');
    var roles = app.runs.length > 0;
    return '<div class="panel-head"><h2>Bản đồ frame</h2><span class="hint">rộng theo số byte; bấm một khối để xem field</span></div>' +
      renderVariantCard() +
      '<div class="fm-scroll"><div class="fm-stage">' + (roles ? renderRoleBand() : '') + '<div class="fm">' + body + '</div></div></div>' +
      '<div class="legend">' + legend + '<span class="lg-item"><span class="lg-sw lg-wire"></span>Chỉ trên dây</span>' +
        (hasAdded ? '<span class="lg-item" title="Header được thêm so với stack gốc (+ thêm)"><span class="lg-add" aria-hidden="true"></span>Header thêm khi đóng gói</span>' : '') + '</div>' +
      (roles ? renderRoleLegend() : '');
  }

  // ---------- dải vai trò (trên bản đồ frame) ----------
  function roleCls(role) { return 'role-' + (role || 'none'); }
  function runSizeTxt(r) { return r.wire ? 'chỉ trên dây' : num(r.bytes) + ' B'; }
  function runTitle(r) {
    return r.long + ' — ' + (r.wire ? 'chỉ trên dây' : fmtSize(r.bits) + (r.offsetBit != null ? ', ' + byteRange(r.offsetBit, r.bits) : '')) +
      (r.wireBits && !r.wire ? ' (+' + fmtBytes(r.wireBits) + ' preamble/SFD chỉ trên dây, không tính)' : '') +
      '\nGồm: ' + r.headers.map(function (h) { return h.label || h.short || h.name; }).join(', ') + '\n' + r.desc;
  }

  /** Mỗi đoạn một "ngoặc" màu; vị trí ngang được đo theo ô header ở layoutRoleBand(). */
  function renderRoleBand() {
    return '<div class="fm-roles" aria-label="Vai trò đóng gói">' + app.runs.map(function (r) {
      return '<button type="button" class="fm-role ' + roleCls(r.role) + (r.wire ? ' is-wire' : '') + '" data-run="' + attr(r.path) +
        '" data-hl="' + attr(r.path) + '" title="' + attr(runTitle(r)) + '">' +
        '<span class="fm-role-lbl"><b>' + esc(r.short) + '</b><span class="fm-role-sep"> · </span><span class="fm-role-sz">' + esc(runSizeTxt(r)) + '</span></span></button>';
    }).join('') + '</div>';
  }

  function renderRoleLegend() {
    var note = app.current && app.current.roleNote;
    return '<div class="legend legend--roles"><span class="lg-title">Vai trò:</span>' + EthViz.ROLES.map(function (R) {
      return '<span class="lg-item" title="' + attr(R.desc) + '"><span class="role-sw ' + roleCls(R.id) + '"></span>' + esc(R.long) + '</span>';
    }).join('') + '</div>' +
      (note ? '<p class="role-note"><b>Mẹo nhớ:</b> ' + esc(note) + '</p>' : '');
  }

  /** Ô trên bản đồ đại diện cho một header: chính nó, hoặc group cha gần nhất đang thu gọn. */
  function fmElFor(path) {
    var n = app.model.index[path];
    while (n) {
      var el = document.querySelector('#framemap .fm [data-path="' + cssEsc(n.path) + '"]');
      if (el) return el;
      n = app.model.index[n.parentPath];
    }
    return null;
  }

  /** Đặt left/width mỗi ngoặc vai trò khớp đúng mép các ô header của đoạn đó. */
  function layoutRoleBand() {
    var stage = document.querySelector('#framemap .fm-stage');
    if (!stage || !app.runs.length) return;
    var base = stage.getBoundingClientRect().left;
    Array.prototype.forEach.call(stage.querySelectorAll('.fm-role'), function (el) {
      var r = app.model.index[el.getAttribute('data-run')];
      if (!r) return;
      var lo = Infinity, hi = -Infinity;
      r.headers.forEach(function (h) {
        var c = fmElFor(h.path);
        if (!c) return;
        var b = c.getBoundingClientRect();
        lo = Math.min(lo, b.left); hi = Math.max(hi, b.right);
      });
      if (lo === Infinity) { el.hidden = true; return; }
      el.hidden = false;
      el.style.left = (lo - base) + 'px';
      el.style.width = Math.max(hi - lo, 8) + 'px';
      // không đủ chỗ cho "Tên · N B" trên một dòng → xếp hai dòng
      el.classList.remove('is-narrow');
      var lbl = el.firstChild;
      if (lbl && lbl.scrollWidth > lbl.clientWidth + 1) el.classList.add('is-narrow');
    });
  }

  // ---------- cây cấu trúc ----------
  // Nút caret không vào thứ tự Tab và ẩn với trình đọc màn hình: dòng (treeitem) đã có aria-expanded + phím ←/→.
  function caret(node, open) {
    if (!canOpen(node)) return '<span class="caret caret--none" aria-hidden="true"></span>';
    return '<button type="button" class="caret" data-action="toggle" tabindex="-1" aria-hidden="true" title="' + (open ? 'Thu gọn' : 'Bung') + '">' +
      (icon('chevron-right', { size: 14 }) || (open ? '▾' : '▸')) + '</button>';
  }

  function rowAttrs(node, level, open) {
    var sel = app.state.selected === node.path;
    return ' role="treeitem" aria-level="' + level + '"' + (canOpen(node) ? ' aria-expanded="' + open + '"' : '') +
      ' aria-selected="' + sel + '" tabindex="-1" data-path="' + attr(node.path) + '" data-hl="' + attr(node.path) + '" style="--lvl:' + level + '"';
  }
  /** Cột "vai trò" của cây dạng bảng (chỉ khi stack có role). */
  function roleCell(n) {
    if (!app.model.hasRoles || n.kind !== 'header') return '';
    var R = EthViz.roleInfo(n.role || (n.wire ? 'link' : null));
    return '<span class="row-role ' + roleCls(R.id) + '" title="' + attr(R.desc) + '">' + esc(R.name) + '</span>';
  }
  function szShort(bits) { return bits % 8 === 0 ? num(bits / 8) + ' B' : bits + ' bit'; }

  function renderNode(node, level) {
    if (node.kind === 'rrun') return renderRun(node, level);
    if (node.kind === 'sgroup') return renderSGroup(node, level);
    if (node.kind === 'header') return renderHeader(node, level);
    return renderField(node, level);
  }

  function renderSGroup(n, level) {
    var open = isOpen(n);
    return '<div class="node node--sgroup layer-' + n.layer + (open ? ' is-open' : '') + '" style="--lvl:' + level + '">' +
      '<div class="row row--sgroup' + sel(n) + '"' + rowAttrs(n, level, open) + '>' + caret(n, open) +
        '<span class="row-icon" aria-hidden="true">▤</span>' +
        '<span class="row-name"><span class="nm">' + esc(n.name) + '</span><span class="muted">' + esc(n.children.length + ' phần') + '</span>' +
        (n.addedLabel ? '<span class="badge badge--add">+ thêm</span>' : '') +
        (n.wire ? '<span class="badge badge--wire">chỉ trên dây</span>' : '') + '</span>' +
        '<b class="sz row-sz">' + esc(szShort(n.bits)) + '</b>' +
        '<span class="row-meta">' + (n.offsetBit != null ? esc(byteRange(n.offsetBit, n.bits)) : '') + '</span>' +
      '</div>' +
      (open ? '<div class="node-body" role="group">' + (n.note ? '<p class="note">' + esc(n.note) + '</p>' : '') +
        n.children.map(function (c) { return renderNode(c, level + 1); }).join('') + '</div>' : '') +
      '</div>';
  }

  /** Dòng nhóm của chế độ Vai trò: bên trong là các header như chế độ Cấu trúc (bỏ group cấu trúc). */
  function renderRun(r, level) {
    var open = isOpen(r);
    var range = r.offsetBit != null && r.bits ? byteRange(r.offsetBit, r.bits) : (r.wire ? 'chỉ trên dây' : '');
    return '<div class="node node--rrun ' + roleCls(r.role) + (open ? ' is-open' : '') + '">' +
      '<div class="row row--rrun' + sel(r) + '"' + rowAttrs(r, level, open) + '>' + caret(r, open) +
        '<span class="role-sw" aria-hidden="true"></span>' +
        '<span class="row-name"><span class="nm">' + esc(r.long) + '</span><span class="muted">' + esc(r.headers.length + ' header') + '</span>' +
          (r.wireBits && !r.wire ? '<span class="badge badge--wire" title="Preamble/SFD đặt trong đoạn này nhưng không tính vào kích thước frame">+' + esc(fmtBytes(r.wireBits)) + ' trên dây</span>' : '') +
          (r.wire ? '<span class="badge badge--wire">chỉ trên dây</span>' : '') + '</span>' +
        '<b class="sz row-sz">' + esc(szShort(r.wire ? r.wireBits : r.bits)) + '</b>' +
        '<span class="row-meta">' + esc(range) + '</span>' +
        '<span class="row-desc">' + esc(r.desc) + '</span>' +
      '</div>' +
      (open ? '<div class="node-body" role="group">' + r.headers.map(function (h) { return renderNode(h, level + 1); }).join('') + '</div>' : '') +
      '</div>';
  }

  function sel(n) { return app.state.selected === n.path ? ' is-sel' : ''; }

  function renderHeader(n, level) {
    if (n.missing) {
      return '<div class="node node--header is-missing">' +
        '<div class="row row--header' + sel(n) + '"' + rowAttrs(n, level, false) + '>' + caret(n, false) +
        '<span class="row-name"><span class="nm">' + esc(n.name) + '</span><span class="badge badge--err">thiếu dữ liệu</span></span>' +
        '<span class="row-meta">' + esc(n.error) + '</span></div></div>';
    }
    var open = isOpen(n);
    var av = n.variants && n.variants.length ? variantOf(n, n.activeVariantId) : null;
    return '<div class="node node--header layer-' + n.layer + (open ? ' is-open' : '') + (n.wire ? ' is-wire' : '') + '" style="--lvl:' + level + '">' +
      '<div class="row row--header' + sel(n) + '"' + rowAttrs(n, level, open) + '>' + caret(n, open) +
        '<span class="swatch layer-' + n.layer + '" aria-hidden="true"></span>' +
        // một dòng như bảng: tên ngắn + nhãn ngữ cảnh + "+ thêm" trước; tên đầy đủ, biến thể, khoảng kích thước sau (bị cắt trước khi hẹp)
        '<span class="row-name" title="' + attr(n.name + (n.label ? ' — ' + n.label : '')) + '"><span class="nm">' + esc(n.short || n.name) + '</span>' +
          (n.label ? '<span class="chip">' + esc(n.label) + '</span>' : '') +
          (n.addedLabel ? '<span class="badge badge--add">+ thêm</span>' : '') +
          (n.wire ? '<span class="badge badge--wire">chỉ trên dây</span>' : '') +
          (n.short && n.short !== n.name ? '<span class="abbr">' + esc(n.name) + '</span>' : '') +
          (av ? '<span class="badge badge--var" title="Biến thể đang khớp">' + esc(av.name) + '</span>' : '') +
          (n.variantRange && n.variantRange.min !== n.variantRange.max ? '<span class="badge badge--range" title="Kích thước thay đổi theo biến thể">' + esc(n.variantRange.min + '–' + n.variantRange.max + ' B') + '</span>' : '') +
        '</span>' + roleCell(n) +
        '<b class="sz row-sz" title="' + attr(fmtSize(n.bits)) + '">' + esc(szShort(n.bits)) + '</b>' +
        '<span class="row-meta">' + esc(n.offsetBit != null ? byteRange(n.offsetBit, n.bits) : (n.wire ? 'chỉ trên dây' : '')) + '</span>' +
      '</div>' +
      (open ? '<div class="node-body node-body--header" role="group">' +
        (n.note ? '<p class="note">' + esc(n.note) + '</p>' : '') +
        renderVariantBar(n) + renderBitmap(n) +
        '<div class="fields">' + n.children.map(function (c) { return renderField(c, level + 1); }).join('') + '</div>' +
      '</div>' : '') +
      '</div>';
  }

  // ---------- biến thể ----------
  function variantOf(hn, id) {
    return (hn.variants || []).filter(function (v) { return v.id === id; })[0] || null;
  }
  function variantBytesTxt(v) { return num(v.bytes) + ' B'; }

  function renderVariantBar(n) {
    if (!n.variants || !n.variants.length) return '';
    var custom = n.activeVariantId == null;
    return '<div class="var-bar" role="group" aria-label="Biến thể của ' + attr(n.name) + '"><span class="var-bar-label">Biến thể</span>' +
      n.variants.map(function (v) {
        var on = v.id === n.activeVariantId;
        return '<button type="button" class="var-chip' + (on ? ' is-on' : '') + '" data-action="variant" data-hp="' + attr(n.path) +
          '" data-vid="' + attr(v.id) + '" aria-pressed="' + on + '" title="' + attr(v.note || '') + '">' + esc(v.name) +
          ' <span class="var-chip-sz">· ' + esc(variantBytesTxt(v)) + '</span></button>';
      }).join('') +
      (custom ? '<span class="var-chip is-on is-custom" title="Cấu hình hiện tại không trùng biến thể nào">Tuỳ chỉnh <span class="var-chip-sz">· ' + esc(num(n.bits / 8)) + ' B</span></span>' : '') +
      '</div>';
  }

  function renderVariantTable(n) {
    if (!n.variants || !n.variants.length) return '';
    return '<h3>Các biến thể</h3><p class="muted var-hint">Bấm một dòng để áp dụng cấu hình đó.</p>' +
      '<div class="tbl-wrap"><table class="values var-table"><thead><tr><th>Tên</th><th>Giá trị đặc trưng</th><th>Kích thước</th><th>Ghi chú</th></tr></thead><tbody>' +
      n.variants.map(function (v) {
        var on = v.id === n.activeVariantId;
        var sets = v.set ? Object.keys(v.set).map(function (k) { return '<code>' + esc(k + ' = ' + v.set[k]) + '</code>'; }).join(' ') : '<span class="muted">—</span>';
        return '<tr class="var-row' + (on ? ' is-active' : '') + '" tabindex="0" data-action="variant" data-hp="' + attr(n.path) + '" data-vid="' + attr(v.id) +
          '"><td><b>' + esc(v.name) + '</b></td><td>' + sets + '</td><td>' + esc(variantBytesTxt(v)) +
          '</td><td>' + esc(v.note || '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  /** Header (kể cả trong sgroup) có biến thể, theo thứ tự xuất hiện. */
  function variantHeaders() {
    var out = [];
    (function walk(list) {
      list.forEach(function (n) {
        if (n.kind === 'sgroup') walk(n.children);
        else if (n.kind === 'header' && !n.missing && n.variants && n.variants.length) out.push(n);
      });
    })(app.model.nodes);
    return out;
  }

  /** Card nổi bật: mọi header có biến thể, chip bấm được ngay cả khi header đang thu gọn. */
  function renderVariantCard() {
    var hs = variantHeaders();
    if (!hs.length) return '';
    var rows = hs.map(function (n) {
      var custom = n.activeVariantId == null;
      var name = (n.short || n.name) + (n.label ? ' · ' + n.label : '');
      var chips = n.variants.map(function (v) {
        var on = v.id === n.activeVariantId;
        return '<button type="button" class="var-chip' + (on ? ' is-on' : '') + '" data-action="variant" data-reveal="1" data-hp="' + attr(n.path) +
          '" data-vid="' + attr(v.id) + '" aria-pressed="' + on + '" title="' + attr(v.note || '') + '">' + esc(v.name) +
          ' <span class="var-chip-sz">· ' + esc(variantBytesTxt(v)) + '</span></button>';
      }).join('') + (custom ? '<span class="var-chip is-on is-custom" title="Cấu hình hiện tại không trùng biến thể nào">Tuỳ chỉnh <span class="var-chip-sz">· ' + esc(num(n.bits / 8)) + ' B</span></span>' : '');
      return '<div class="vc-row" data-hl="' + attr(n.path) + '"><span class="vc-name" title="Hiện tại ' + attr(fmtBytes(n.bits)) + '; bấm một biến thể để áp dụng, kích thước frame cập nhật theo">Biến thể ' + esc(name) + '</span>' +
        '<div class="var-bar vc-chips" role="group" aria-label="Biến thể của ' + attr(n.name) + '">' + chips + '</div></div>';
    }).join('');
    return '<div class="var-card" role="group" aria-label="Biến thể kích thước header">' + rows + '</div>';
  }

  /** Mở header + các nhóm chứa field mà variant.set chạm tới để thấy từng bit (vd C, K, S). */
  function revealVariant(hp, v) {
    var hn = app.model.index[hp];
    if (!hn) return;
    openAncestors(hn);
    setOpen(hn, true);
    Object.keys(v.set || {}).forEach(function (k) {
      var f = app.model.index[hp + '/' + k];
      if (!f) return;
      var p = app.model.index[f.parentPath];
      while (p && p.path !== hp) { setOpen(p, true); p = app.model.index[p.parentPath]; }
    });
  }

  function flashHeader(hp) {
    var els = document.querySelectorAll('.fm-seg[data-hl="' + cssEsc(hp) + '"], #tree .row--header[data-hl="' + cssEsc(hp) + '"]');
    Array.prototype.forEach.call(els, function (e) { e.classList.add('is-flash'); });
    setTimeout(function () {
      Array.prototype.forEach.call(document.querySelectorAll('.is-flash'), function (e) { e.classList.remove('is-flash'); });
    }, 1600);
  }

  function applyVariant(hp, vid, reveal) {
    var hn = app.model.index[hp];
    var v = hn && variantOf(hn, vid);
    if (!v) return;
    var vs = EthViz.variantState(hn.header, v.def);
    app.state.enabled[hp] = vs.enabled;
    app.state.varBytes[hp] = vs.varBytes;
    if (reveal) revealVariant(hp, v);
    saveState();
    render();
    if (reveal) {
      var wrap = document.querySelector('#tree .node--header .row--header[data-path="' + cssEsc(hp) + '"]');
      var bm = wrap && wrap.parentNode.querySelector('.bm-wrap');
      var target = bm || wrap;
      if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
      flashHeader(hp);
    }
  }

  function renderField(n, level) {
    var open = n.kind === 'group' && isOpen(n);
    var hdr = app.model.index[n.headerPath];
    var size, meta;
    if (!n.present) {
      size = n.enabled ? 'nhóm cha đang tắt' : 'đang tắt';
      meta = 'nếu bật: ' + fmtBytes(n.sizeIfOn);
    } else {
      size = n.isVar ? fmtBytes(n.bits) + ' (thay đổi)' : fmtBytes(n.bits);
      meta = bitRange(n.offsetInHeader, n.bits);
    }
    var name = esc(n.name) + (n.abbr && n.abbr !== n.name ? ' <span class="abbr">(' + esc(n.abbr) + ')</span>' : '');
    var cls = 'node node--' + n.kind + ' layer-' + (hdr ? hdr.layer : 'l2') + (open ? ' is-open' : '') + (n.present ? '' : ' is-off');
    return '<div class="' + cls + '" style="--d:' + n.depth + ';--lvl:' + level + '">' +
      '<div class="row row--' + n.kind + sel(n) + '"' + rowAttrs(n, level, open) + '>' + caret(n, open) +
        '<span class="row-name"><span class="nm">' + name + '</span>' +
          (n.value != null ? '<span class="val">= ' + esc(n.value) + '</span>' : '') +
          (n.reserved ? '<span class="badge badge--res">dự trữ</span>' : '') +
          (n.optional ? optToggle(n) : '') +
        '</span>' +
        '<span class="sz row-sz' + (n.present ? '' : ' muted') + '" title="' + attr(size) + '">' + esc(n.present ? szShort(n.bits) : 'tắt') + '</span>' +
        '<span class="row-meta">' + esc(meta) + '</span>' +
      '</div>' +
      (open ? '<div class="node-body" role="group">' + n.children.map(function (c) { return renderField(c, level + 1); }).join('') + '</div>' : '') +
      '</div>';
  }

  /** Các node optional cùng choice với n trong header của nó (gồm n). */
  function choiceSiblings(n) {
    var hn = app.model.index[n.headerPath];
    return collectOptional((hn && hn.children) || [], []).filter(function (c) { return c.choice === n.choice; });
  }

  /** Công tắc kiểu radio cho node thuộc nhóm loại trừ `choice`: luôn đúng một lựa chọn bật. */
  function choiceToggle(n) {
    var names = choiceSiblings(n).map(function (c) { return c.optional; }).join(' / ');
    var title = 'Chọn một trong: ' + names + ' (luôn đúng một lựa chọn). ' +
      (n.enabled ? 'Đang chọn; bấm lựa chọn khác để đổi.' : 'Bấm để chọn, lựa chọn đang bật tự tắt.');
    return '<button type="button" class="opt opt--choice" role="radio" data-action="opt" data-hp="' + attr(n.headerPath) + '" data-id="' + attr(n.id) +
      '" aria-checked="' + n.enabled + '"' + (n.enabled ? ' aria-disabled="true"' : '') + ' tabindex="-1" title="' + attr(title) + '">' +
      '<span class="opt-cond">' + esc(n.optional) + '</span><span class="opt-radio" aria-hidden="true"></span>' +
      '<span class="sr-only">' + (n.enabled ? 'Đang chọn' : 'Chưa chọn') + '</span></button>';
  }

  function optToggle(n) {
    if (n.choice) return choiceToggle(n);
    return '<button type="button" class="opt" data-action="opt" data-hp="' + attr(n.headerPath) + '" data-id="' + attr(n.id) +
      '" aria-pressed="' + n.enabled + '" tabindex="-1" title="Trường tuỳ chọn, có mặt khi: ' + attr(n.optional) + '">' +
      '<span class="opt-cond">' + esc(n.optional) + '</span><span class="opt-sw" aria-hidden="true"></span>' +
      '<span class="sr-only">' + (n.enabled ? 'Đang bật' : 'Đang tắt') + '</span></button>';
  }

  // ---------- sơ đồ bit ----------
  function valuesInside(node) {
    var out = [];
    (function walk(list) {
      list.forEach(function (c) {
        if (!c.present) return;
        if (c.value != null) out.push((c.abbr || c.name) + '=' + c.value);
        if (c.children) walk(c.children);
      });
    })(node.children || []);
    return out.join(' ');
  }

  function renderBitmap(h) {
    var rows = EthViz.layoutBits(h, isOpen, 32);
    var hasCollapsed = rows.some(function (r) { return r.collapsed || (r.cells || []).some(function (c) { return c.collapsed; }); });
    if (!rows.length) return '<p class="muted">Header này không có bit nào ở cấu hình hiện tại.</p>';
    var ruler = '';
    for (var i = 0; i < 32; i++) {
      ruler += '<span class="bm-tick' + (i % 8 === 0 ? ' is-byte' : '') + '"><i>' + (i % 10 === 0 ? i / 10 : '') + '</i><i>' + (i % 10) + '</i></span>';
    }
    var body = rows.map(function (r) {
      var off = '<span class="bm-off" title="Byte bắt đầu của hàng trong header">+' + num(r.startBit / 8) + '</span>';
      if (r.type === 'band') {
        var n = r.node, bytes = r.bits / 8;
        var label = (n.abbr || n.name) + ' – ' + num(bytes) + ' byte' + (bytes === 0 ? ' (không có)' : '');
        return '<div class="bm-row">' + off + '<button type="button" class="bm-band layer-' + h.layer + (r.collapsed ? ' is-collapsed' : '') +
          (bytes === 0 ? ' is-empty' : '') + selCls(n) + '" data-path="' + attr(n.path) + '" data-hl="' + attr(n.path) + '"' +
          (r.collapsed ? ' data-expand="1"' : '') + ' title="' + attr(n.name + ' — độ dài thay đổi' + (n.varRange ? ' (' + n.varRange.min + '–' + n.varRange.max + ' byte)' : '')) + '">' +
          '<span class="bc-name">' + esc(label) + '</span><span class="bm-dots">… ' + esc(num(bytes)) + ' byte</span></button></div>';
      }
      var cells = r.cells.map(function (c) {
        var style = 'grid-column:' + (c.col + 1) + ' / span ' + c.span;
        if (c.pad) return '<span class="bc bc--pad" style="' + style + '" aria-hidden="true"></span>';
        var n = c.node;
        var label = c.collapsed ? n.name : (n.abbr || n.name);
        var val = c.collapsed ? valuesInside(n) : (n.value != null ? '= ' + n.value : '');
        var tip = (c.collapsed ? 'Nhóm ' : '') + n.name + ' — ' + fmtSize(n.bits) + ' — ' + bitRange(n.offsetInHeader, n.bits) +
          (c.cont ? ' (phần tiếp)' : '') + (c.collapsed ? ' — bấm để bung nhóm' : '');
        return '<button type="button" class="bc layer-' + h.layer + (c.collapsed ? ' is-collapsed' : '') + (c.cont ? ' is-cont' : '') +
          (n.reserved ? ' is-reserved' : '') + (c.span <= 2 ? ' is-tiny' : '') + selCls(n) + '" style="' + style + '" data-path="' + attr(n.path) +
          '" data-hl="' + attr(n.path) + '"' + (c.collapsed ? ' data-expand="1"' : '') + ' title="' + attr(tip) + '">' +
          '<span class="bc-name">' + (c.collapsed ? '<span class="bc-grp" aria-hidden="true">' + (icon('plus', { size: 11 }) || '+') + '</span>' : '') + esc(label) +
            (c.cont ? ' <span class="bc-cont">(tiếp)</span>' : '') + '</span>' +
          (val ? '<span class="bc-val">' + esc(val) + '</span>' : '') +
          '<span class="bc-bits">' + c.span + (c.cont || c.more ? '/' + n.bits : '') + '</span></button>';
      }).join('');
      return '<div class="bm-row">' + off + '<div class="bm-grid">' + cells + '</div></div>';
    }).join('');
    return '<div class="bm-wrap"><div class="bm" aria-label="Sơ đồ bit của ' + attr(h.name) + '">' +
      '<div class="bm-row bm-row--ruler"><span class="bm-off" aria-hidden="true">byte</span><div class="bm-grid bm-ruler" aria-hidden="true">' + ruler + '</div></div>' +
      body + '</div></div>' +
      '<p class="bm-hint muted">Mỗi hàng 32 bit (4 byte).' + (hasCollapsed ? ' Ô có dấu <span class="bc-grp">' + (icon('plus', { size: 11 }) || '+') + '</span> là một nhóm đang thu gọn — bấm để bung.' : '') + '</p>';
  }
  function selCls(n) { return app.state.selected === n.path ? ' is-sel' : ''; }

  // ---------- cột phải: sơ đồ bit của header đang xem (chỉ hiện khi vùng nội dung ≥ 1100 px, CSS container query) ----------
  /** Mọi header có dữ liệu, theo thứ tự trong frame. */
  function allHeaders() {
    var out = [];
    (function walk(list) { list.forEach(function (n) { if (n.kind === 'sgroup') walk(n.children); else if (n.kind === 'header' && !n.missing) out.push(n); }); })(app.model.nodes);
    return out;
  }
  /** Header cần vẽ: header chứa phần tử đang chọn → header đang bung đầu tiên → header được thêm đầu tiên → header đầu tiên. */
  function bitsHeader() {
    var hs = allHeaders(); if (!hs.length) return null;
    var n = app.state.selected && app.model.index[app.state.selected];
    if (n) {
      if (n.kind === 'header' && !n.missing) return n;
      if (n.headerPath && app.model.index[n.headerPath]) return app.model.index[n.headerPath];
      var kids = n.kind === 'rrun' ? n.headers : n.kind === 'sgroup' ? n.children : [];
      for (var i = 0; i < kids.length; i++) if (kids[i].kind === 'header' && !kids[i].missing) return kids[i];
    }
    var real = hs.filter(function (h) { return !h.wire; }); // preamble/SFD chỉ trên dây: không chọn mặc định
    return real.filter(function (h) { return isOpen(h); })[0] || real.filter(function (h) { return h.added; })[0] || real[0] || hs[0];
  }
  function renderBits() {
    var el = $('#ip-bits'); if (!el) return;
    var h = bitsHeader();
    app.bitsPath = h ? h.path : null;
    if (!h) { el.innerHTML = ''; return; }
    var hs = allHeaders();
    var pick = hs.length > 1 ? '<label class="tools"><span class="toolbar-label">Header</span><select data-action="bits-hdr" aria-label="Chọn header để xem theo bit">' + hs.map(function (x) {
      return '<option value="' + attr(x.path) + '"' + (x.path === h.path ? ' selected' : '') + '>' + esc((x.label ? x.label + ' · ' : '') + (x.short || x.name) + ' · ' + szShort(x.bits)) + '</option>';
    }).join('') + '</select></label>' : '';
    el.innerHTML = '<div class="panel-head"><h2>' + esc(h.short || h.name) + ' theo bit</h2><span class="hint">hàng 32 bit như hình trong RFC</span>' + pick + '</div>' +
      (h.note ? '<p class="note">' + esc(h.note) + '</p>' : '') +
      '<div class="bm-box">' + renderBitmap(h) + '</div>'; // biến thể đã ở ngay trên bản đồ frame: không lặp ở đây
  }
  /** Mục lục trong trang (thanh trái, dưới mục đang xem). */
  function setToc() {
    if (!window.FSToc) return;
    window.FSToc.set([
      { id: 'framemap', label: 'Bản đồ frame' },
      app.current && app.current.detail ? { id: 'ip-explain', label: 'Giải thích stack' } : null,
      { id: 'tree-card', label: 'Cấu trúc chi tiết' },
      { id: 'ip-bits', label: 'Sơ đồ bit' }
    ].filter(Boolean));
  }

  // ---------- panel chi tiết ----------
  /** "Cách dùng" của trang IP: đăng ký vào nút ? trên thanh trên (FSHelp trong nav.js). */
  function setHelp() {
    if (!window.FSHelp) return;
    window.FSHelp.set('ip', 'Cách dùng trang IP/Ethernet', '<ol>' +
      '<li>Chọn một loại frame ở danh sách bên trái.</li>' +
      '<li>Bản đồ frame cho thấy mỗi header chiếm bao nhiêu byte; bấm một đoạn để xem chi tiết.</li>' +
      '<li>Dùng nhóm nút cấp hiển thị (Thu · Header · Nhóm trường · Bung, trên cây Cấu trúc chi tiết) để xem tổng thể (thu gọn) hoặc chi tiết (bung).</li>' +
      '<li>Bấm mũi tên › đầu dòng để bung / thu gọn từng nhóm, header hoặc nhóm trường; bấm ô có dấu + trong sơ đồ bit để bung nhóm đó.</li>' +
      '<li>Màn rộng: sơ đồ bit của header đang chọn hiện ở cột phải, cạnh cây; chọn header khác ở ô chọn trên sơ đồ.</li>' +
      '<li>Chọn một dòng hoặc một ô để xem giải thích ở bảng chi tiết.</li>' +
      '<li>Bàn phím: ↑/↓ di chuyển, ←/→ thu/bung, Enter chọn, Space thu/bung, Esc bỏ chọn.</li></ol>');
  }

  function renderDetail() {
    var el = $('#detail');
    var n = app.state.selected && app.model.index[app.state.selected];
    if (!n) {
      el.innerHTML = '<p class="detail-empty detail-hint">Bấm một header, field hoặc ô trên bản đồ frame để xem giải thích ở đây.</p>';
      return;
    }
    var html = '';
    if (n.kind === 'rrun') html = detailRun(n);
    else if (n.kind === 'sgroup') html = detailSGroup(n);
    else if (n.kind === 'header') html = detailHeader(n);
    else html = detailField(n);
    el.innerHTML = '<div class="detail-card">' + html + '</div>';
  }

  function dl(rows) {
    return '<dl class="kv">' + rows.filter(Boolean).map(function (r) {
      return '<dt>' + esc(r[0]) + '</dt><dd>' + r[1] + '</dd>';
    }).join('') + '</dl>';
  }

  function detailSGroup(n) {
    return '<span class="eyebrow">Nhóm header</span><h2>' + esc(n.name) + '</h2>' +
      dl([
        ['Kích thước', esc(fmtSize(n.bits))],
        n.offsetBit != null ? ['Vị trí trong frame', esc(byteRange(n.offsetBit, n.bits))] : null,
        ['Gồm', '<ul class="plain">' + n.children.map(function (c) {
          return '<li><a href="#" data-goto="' + attr(c.path) + '">' + esc(c.label || c.name) + '</a> <span class="muted">' + esc(c.missing ? 'thiếu' : fmtBytes(c.bits)) + '</span></li>';
        }).join('') + '</ul>']
      ]) + (n.note ? '<p>' + esc(n.note) + '</p>' : '');
  }

  function detailRun(r) {
    return '<span class="eyebrow"><span class="role-sw ' + roleCls(r.role) + '"></span>Vai trò đóng gói</span><h2>' + esc(r.long) + '</h2>' +
      '<p class="lead">' + esc(r.desc) + '</p>' +
      dl([
        ['Kích thước', r.wire ? 'Chỉ có trên dây — không tính vào kích thước frame' : esc(fmtSize(r.bits))],
        r.offsetBit != null && r.bits ? ['Vị trí trong frame', esc(byteRange(r.offsetBit, r.bits))] : null,
        r.wireBits && !r.wire ? ['Trên dây', esc('+' + fmtBytes(r.wireBits) + ' preamble/SFD (không tính)')] : null,
        ['Gồm', '<ul class="plain">' + r.headers.map(function (c) {
          return '<li><a href="#" data-goto="' + attr(c.path) + '">' + esc(c.label || c.name) + '</a> <span class="muted">' +
            esc(c.missing ? 'thiếu' : fmtBytes(c.bits) + (c.wire ? ' · chỉ trên dây' : '')) + '</span></li>';
        }).join('') + '</ul>']
      ]) + (app.current.roleNote ? '<p class="role-note"><b>Mẹo nhớ:</b> ' + esc(app.current.roleNote) + '</p>' : '');
  }

  function roleLine(n) {
    if (!app.model.hasRoles) return null;
    var R = EthViz.roleInfo(n.role || (n.wire ? 'link' : null));
    var run = runOf(n.path);
    return ['Vai trò', '<span class="role-sw ' + roleCls(R.id) + '"></span>' +
      (run ? '<a href="#" data-goto="' + attr(run.path) + '"><b>' + esc(R.name) + '</b></a>' : '<b>' + esc(R.name) + '</b>') +
      ' — ' + esc(R.desc)];
  }

  function collectOptional(list, out) {
    list.forEach(function (c) { if (c.optional) out.push(c); if (c.children) collectOptional(c.children, out); });
    return out;
  }

  function detailHeader(n) {
    if (n.missing) {
      return '<span class="eyebrow">Header</span><h2>' + esc(n.name) + '</h2><div class="alert alert--error">' + esc(n.error) + '</div>';
    }
    var h = n.header;
    var opts = collectOptional(n.children, []);
    var vars = [];
    (function walk(list) { list.forEach(function (c) { if (c.isVar) vars.push(c); if (c.children) walk(c.children); }); })(n.children);
    return '<span class="eyebrow"><span class="swatch layer-' + n.layer + '"></span>Header · ' + esc(LAYER_LABEL[n.layer] || n.layer) + '</span>' +
      '<h2>' + esc(h.name) + (n.label ? ' <span class="chip">' + esc(n.label) + '</span>' : '') + '</h2>' +
      (n.added ? '<p><span class="badge badge--add">+ thêm</span> ' + (n.addedLabel ? 'so với stack gốc' : 'thuộc nhóm được thêm so với stack gốc') + '</p>' : '') +
      (h.summary ? '<p class="lead">' + esc(h.summary) + '</p>' : '') +
      dl([
        roleLine(n),
        ['Kích thước', esc(fmtSize(n.bits))],
        ['Cố định / tối đa', esc((h.fixedBytes != null ? h.fixedBytes + ' byte' : '?') + (h.maxBytes ? ' / ' + h.maxBytes + ' byte' : ''))],
        n.wire ? ['Vị trí', 'Chỉ có trên dây — không tính vào kích thước frame'] : ['Vị trí trong frame', esc(byteRange(n.offsetBit, n.bits))],
        h.standard ? ['Chuẩn', esc(h.standard)] : null
      ]) +
      (n.note ? '<h3>Vai trò ở vị trí này</h3><p>' + esc(n.note) + '</p>' : '') +
      (h.detail ? '<h3>Hoạt động</h3><p>' + esc(h.detail) + '</p>' : '') +
      (opts.length ? '<h3>Phần tuỳ chọn</h3><ul class="plain">' + opts.map(function (o) {
        return '<li class="opt-line">' + optToggle(o) + ' <a href="#" data-goto="' + attr(o.path) + '">' + esc(o.name) + '</a> <span class="muted">' + esc(fmtBytes(o.sizeIfOn)) + '</span></li>';
      }).join('') + '</ul>' : '') +
      vars.map(varInput).join('') + renderVariantTable(n);
  }

  function varInput(f) {
    var r = f.varRange || {};
    return '<div class="var-box"><label>Độ dài <b>' + esc(f.name) + '</b> (byte)' +
      '<input type="number" data-action="var" data-hp="' + attr(f.headerPath) + '" data-id="' + attr(f.id) + '" value="' + f.varLen + '"' +
      (r.min != null ? ' min="' + r.min + '"' : '') + (r.max != null ? ' max="' + r.max + '"' : '') + ' step="1" inputmode="numeric"></label>' +
      '<span class="muted">' + (r.min != null ? 'từ ' + r.min : '') + (r.max != null ? ' đến ' + r.max : '') + ' byte</span></div>';
  }

  function detailField(n) {
    var h = app.model.index[n.headerPath];
    var crumbs = [];
    var p = app.model.index[n.parentPath];
    while (p && p.kind !== 'sgroup') { crumbs.unshift(p); if (p.kind === 'header') break; p = app.model.index[p.parentPath]; }
    var d = n.def || {};
    var pos = n.present ? bitRange(n.offsetInHeader, n.bits) + (n.offsetInHeader % 8 === 0 && n.bits % 8 === 0 ? ' · ' + byteRange(n.offsetInHeader, n.bits) : '') : '—';
    var abs = n.present && n.offsetBit != null ? bitRange(n.offsetBit, n.bits) + (n.offsetBit % 8 === 0 && n.bits % 8 === 0 ? ' · ' + byteRange(n.offsetBit, n.bits) : ' · trong byte ' + Math.floor(n.offsetBit / 8)) : (h && h.wire ? 'chỉ trên dây' : '—');
    var html = '<nav class="crumbs">' + crumbs.map(function (c) {
      return '<a href="#" data-goto="' + attr(c.path) + '">' + esc(c.kind === 'header' ? (c.label || c.name) : c.name) + '</a>';
    }).join(' › ') + '</nav>' +
      '<span class="eyebrow">' + (n.kind === 'group' ? 'Nhóm trường' : 'Trường') + '</span>' +
      '<h2>' + esc(n.name) + (n.abbr && n.abbr !== n.name ? ' <span class="abbr">(' + esc(n.abbr) + ')</span>' : '') + '</h2>' +
      dl([
        ['Kích thước', n.present ? esc(fmtSize(n.bits)) + (n.isVar ? ' — độ dài thay đổi' : '') : esc('đang tắt (nếu bật: ' + fmtSize(n.sizeIfOn) + ')')],
        ['Vị trí trong header', esc(pos)],
        ['Offset trong frame', esc(abs)],
        n.value != null ? ['Giá trị trong ngữ cảnh', '<code class="val">' + esc(n.value) + '</code>' +
          (n.flagFor && app.model.index[n.flagFor] ? ' <span class="muted">theo công tắc ' + esc(app.model.index[n.flagFor].name) + '</span>' : '')] : null,
        d.example != null ? ['Ví dụ', '<code>' + esc(d.example) + '</code>'] : null,
        n.reserved ? ['Dự trữ', 'Có — phải bằng 0 khi gửi'] : null,
        n.optional ? ['Có mặt khi', '<code>' + esc(n.optional) + '</code> ' + optToggle(n)] : null,
        h && h.header && h.header.standard ? ['Chuẩn', esc(h.header.standard)] : null
      ]) +
      (d.desc ? '<p>' + esc(d.desc) + '</p>' : '') +
      (n.isVar ? varInput(n) : '');
    if (Array.isArray(d.values) && d.values.length) {
      html += '<h3>Giá trị đáng nhớ</h3><div class="tbl-wrap"><table class="values"><thead><tr><th>Giá trị</th><th>Ý nghĩa</th></tr></thead><tbody>' +
        d.values.map(function (v) {
          var hit = n.value != null && String(v.v).toLowerCase() === String(n.value).toLowerCase();
          return '<tr' + (hit ? ' class="is-hit"' : '') + '><td><code>' + esc(v.v) + '</code></td><td>' + esc(v.m) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    if (n.kind === 'group') {
      html += '<h3>Gồm</h3><ul class="plain">' + n.children.map(function (c) {
        return '<li><a href="#" data-goto="' + attr(c.path) + '">' + esc(c.abbr || c.name) + '</a> <span class="muted">' +
          esc(c.present ? fmtBytes(c.bits) + ' · ' + bitRange(c.offsetInHeader, c.bits) : 'đang tắt') + '</span></li>';
      }).join('') + '</ul>';
    }
    return html;
  }

  // ---------- hành động ----------
  function select(path, opts) {
    opts = opts || {};
    var node = app.model.index[path];
    if (!node) return;
    app.state.selected = path;
    if (opts.reveal) {
      openAncestors(node);
      if (opts.open && canOpen(node)) setOpen(node, true);
      saveState();
      app.focusPath = path;
      render();
      var row = rowEl(path);
      if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      return;
    }
    saveState();
    // cập nhật nhẹ: chỉ class chọn + panel chi tiết
    Array.prototype.forEach.call(document.querySelectorAll('.is-sel'), function (e) { e.classList.remove('is-sel'); });
    Array.prototype.forEach.call(document.querySelectorAll('[aria-selected="true"]'), function (e) { e.setAttribute('aria-selected', 'false'); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-hl="' + cssEsc(path) + '"]'), function (e) {
      e.classList.add('is-sel');
      if (e.getAttribute('role') === 'treeitem') e.setAttribute('aria-selected', 'true');
    });
    var bh = bitsHeader();
    if ((bh ? bh.path : null) !== app.bitsPath) renderBits();
    renderDetail();
    if (opts.showDetail && window.matchMedia && window.matchMedia('(max-width: 1100px)').matches) {
      $('#detail').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function toggle(path, force) {
    var node = app.model.index[path];
    if (!canOpen(node)) return;
    setOpen(node, force == null ? !isOpen(node) : force);
    saveState();
    app.focusPath = path;
    render();
  }

  function setLevel(n) {
    app.state.level = n;
    if (roleMode()) app.state.roleOpen = {}; else app.state.open = {};
    saveState();
    render();
  }

  function setOptional(hp, id) {
    var node = app.model.index[hp + '/' + id];
    var hn = app.model.index[hp];
    if (!node || !hn || !hn.header) return;
    // map đầy đủ trạng thái hiện hành → toggleEnabled lo luật choice (bật một = tắt các node cùng choice)
    var cur = {};
    collectOptional(hn.children || [], []).forEach(function (c) { cur[c.id] = !!c.enabled; });
    var next = EthViz.toggleEnabled(hn.header, cur, id);
    if (!next) return; // tắt node đang bật duy nhất của choice → bỏ qua
    app.state.enabled[hp] = next;
    saveState();
    render();
  }

  function setVar(hp, id, val) {
    app.state.varBytes[hp] = app.state.varBytes[hp] || {};
    app.state.varBytes[hp][id] = Number(val) || 0;
    saveState();
    render();
  }

  function setGroupBy(id) {
    app.groupBy = id === 'role' ? 'role' : 'struct';
    storeSet(GROUPBY_KEY, app.groupBy);
    app.focusPath = null;
    render();
  }

  function rowEl(path) { return document.querySelector('#tree .row[data-path="' + cssEsc(path) + '"]'); }

  function restoreFocus() {
    var tree = $('#tree');
    var rows = tree.querySelectorAll('.row');
    if (!rows.length) return;
    var target = (app.focusPath && rowEl(app.focusPath)) || (app.state.selected && rowEl(app.state.selected)) || rows[0];
    target.setAttribute('tabindex', '0');
    if (app.focusPath && rowEl(app.focusPath)) {
      try { target.focus({ preventScroll: true }); } catch (e) { target.focus(); }
    }
  }

  function focusRow(row) {
    if (!row) return;
    Array.prototype.forEach.call(document.querySelectorAll('#tree .row[tabindex="0"]'), function (r) { r.setAttribute('tabindex', '-1'); });
    row.setAttribute('tabindex', '0');
    row.focus();
    app.focusPath = row.getAttribute('data-path');
  }

  // ---------- highlight ↔ ----------
  function applyHighlight(path) {
    Array.prototype.forEach.call(document.querySelectorAll('.is-hl'), function (e) { e.classList.remove('is-hl'); });
    if (!path) return;
    var paths = [path];
    var run = app.model && app.model.index[path];
    // đoạn vai trò → sáng cả các header (và group thu gọn chứa chúng trên bản đồ)
    if (run && run.kind === 'rrun') run.headers.forEach(function (h) {
      paths.push(h.path);
      var c = fmElFor(h.path);
      if (c) c.classList.add('is-hl');
    });
    paths.forEach(function (p) {
      Array.prototype.forEach.call(document.querySelectorAll('[data-hl="' + cssEsc(p) + '"]'), function (e) { e.classList.add('is-hl'); });
    });
  }

  // ---------- sự kiện ----------
  function bindEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('change', onChange);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mouseover', function (e) {
      if (!app.active) return;
      var t = e.target.closest && e.target.closest('[data-hl]');
      var p = t ? t.getAttribute('data-hl') : null;
      if (p !== app.hl) { app.hl = p; applyHighlight(p); }
    });
    document.addEventListener('mouseleave', function () { if (app.active) { app.hl = null; applyHighlight(null); } });
    $('#tree').addEventListener('keydown', onTreeKey);
    $('#tree').addEventListener('focusin', function (e) {
      var row = e.target.closest('.row');
      if (row) { app.hl = row.getAttribute('data-hl'); applyHighlight(app.hl); }
    });
    window.addEventListener('resize', function () { if (app.active && app.model) layoutRoleBand(); });
  }

  function onClick(e) {
    var t = e.target;
    if (!t.closest) return;
    var btn;
    // chỉ xử lý khi mảng IP đang hiển thị, và chỉ trong vùng của nó (+ panel chi tiết)
    if (!app.active || !app.model || !(t.closest('#view-ip') || t.closest('#detail'))) return;
    if ((btn = t.closest('[data-level]'))) { setLevel(Number(btn.getAttribute('data-level'))); return; }
    if ((btn = t.closest('[data-groupby]'))) { setGroupBy(btn.getAttribute('data-groupby')); return; }
    if ((btn = t.closest('.fm-role'))) { select(btn.getAttribute('data-run'), roleMode() ? { reveal: true } : { showDetail: true }); return; }
    if ((btn = t.closest('[data-action="reset"]'))) {
      app.state = defaultState(); saveState(); render(); return;
    }
    if ((btn = t.closest('[data-action="variant"]'))) {
      e.preventDefault(); applyVariant(btn.getAttribute('data-hp'), btn.getAttribute('data-vid'), btn.hasAttribute('data-reveal')); return;
    }
    if ((btn = t.closest('[data-action="opt"]'))) {
      e.preventDefault(); e.stopPropagation();
      setOptional(btn.getAttribute('data-hp'), btn.getAttribute('data-id')); return;
    }
    if ((btn = t.closest('[data-goto]'))) { e.preventDefault(); select(btn.getAttribute('data-goto'), { reveal: true }); return; }
    if ((btn = t.closest('.fm-seg'))) { select(btn.getAttribute('data-path'), { reveal: true, open: true }); return; }
    if ((btn = t.closest('.bc, .bm-band'))) {
      var p = btn.getAttribute('data-path');
      if (btn.hasAttribute('data-expand')) { app.state.selected = p; toggle(p, true); }
      else select(p, { showDetail: true });
      return;
    }
    if ((btn = t.closest('[data-action="toggle"]'))) {
      var row = btn.closest('.row');
      toggle(row.getAttribute('data-path'));
      return;
    }
    var r = t.closest('#tree .row');
    if (r) { focusRow(r); select(r.getAttribute('data-path'), { showDetail: true }); }
  }

  function onChange(e) {
    var t = e.target;
    if (!app.active) return;
    if (t.matches && t.matches('[data-action="var"]')) setVar(t.getAttribute('data-hp'), t.getAttribute('data-id'), t.value);
    if (t.matches && t.matches('[data-action="bits-hdr"]')) { select(t.value, { reveal: true }); var s = $('#ip-bits select'); if (s) s.focus(); }
  }
  /** Esc: bỏ chọn (khi không có hộp/ngăn kéo nào đang mở — nav.js lo việc đóng chúng). */
  function onKey(e) {
    if (e.key !== 'Escape' || !app.active || !app.model || !app.state.selected) return;
    var b = document.body.classList, d = $('#help-dlg');
    if (b.contains('nav-open') || b.contains('detail-open') || (d && d.open) || (e.target && e.target.id === 'search')) return;
    if (window.AppNav && AppNav.quietDetail) AppNav.quietDetail(); // không tự mở ngăn kéo chi tiết vì bỏ chọn
    app.state.selected = null; saveState(); render();
  }

  function onTreeKey(e) {
    var row = e.target.closest && e.target.closest('.row');
    if (!row) return;
    var rows = Array.prototype.slice.call(document.querySelectorAll('#tree .row'));
    var i = rows.indexOf(row);
    var path = row.getAttribute('data-path');
    var node = app.model.index[path];
    var open = isOpen(node);
    switch (e.key) {
      case 'ArrowDown': focusRow(rows[Math.min(i + 1, rows.length - 1)]); break;
      case 'ArrowUp': focusRow(rows[Math.max(i - 1, 0)]); break;
      case 'Home': focusRow(rows[0]); break;
      case 'End': focusRow(rows[rows.length - 1]); break;
      case 'ArrowRight':
        if (canOpen(node) && !open) toggle(path, true);
        else focusRow(rows[i + 1] && rows[i + 1].closest('.node') && row.closest('.node').contains(rows[i + 1]) ? rows[i + 1] : row);
        break;
      case 'ArrowLeft':
        if (canOpen(node) && open) toggle(path, false);
        else if (parentOf(node) && rowEl(parentOf(node).path)) focusRow(rowEl(parentOf(node).path));
        break;
      case 'Enter': select(path, { showDetail: true }); break;
      case ' ': toggle(path); break;
      default: return;
    }
    e.preventDefault();
  }

  /** Ẩn mảng IP (nav chuyển sang mảng khác): ngừng nhận sự kiện. */
  function hide() { app.active = false; app.hl = null; }

  window.IPView = {
    init: init,
    show: showStack,
    hide: hide,
    stacks: function () { return app.stacks; },
    current: function () { return app.current; }
  };
})();
