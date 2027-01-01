/*
 * nav.js — vỏ ứng dụng dùng chung cho mọi mảng (Z3 R1: hướng A "Bàn kỹ sư"):
 *  - rail 4 khu Tra cứu / Thực hành / Công cụ / Ôn tập + cây danh mục của khu đang xem;
 *    thu gọn/bung từng nhóm, LƯU trạng thái + mục đang xem (localStorage) để mở lại đúng như cũ;
 *  - ô tìm kiếm trên thanh trên (Ctrl K) lọc cây của MỌI khu (tự bung nhóm có kết quả, không ghi đè trạng thái đã lưu);
 *  - định tuyến hash: #<stackId> (mảng IP, giữ tương thích), #t/<frameId>, #lab/<labId>, #quiz/<chủ đề>, #calc, #calc/cm[/<id>],
 *    #sim/<kịch bản>, #line/<chuỗi>, #conn/<pinout|cable|convert>, #prot/<scheme|compare>[/zoom] — parseHash/hashOf không đổi;
 *  - breadcrumb vị trí, bảng chi tiết (inspector) thu gọn được, Mở rộng toàn cục, sáng/tối;
 *  - API chung cho view: window.FSHelp (hộp Hướng dẫn), window.FSToc (mục lục trong trang), window.AppNav.
 * Các mảng đăng ký view: window.IPView, TransView, MuxLab, QuizView, CalcView, MapSimView, LineView, ConnView, ProtView — mỗi view có init/show/hide.
 */
(function () {
  'use strict';

  var NAV_KEY = 'fs.nav.v1';
  var INSP_KEY = 'fs.insp.v1';
  var THEMES = ['auto', 'light', 'dark'];
  var THEME_LABEL = { auto: 'Tự động (theo hệ thống)', light: 'Sáng', dark: 'Tối' };
  var THEME_ICON = { auto: 'sun-moon', light: 'sun', dark: 'moon' };
  var ZONES = [
    { id: 'ref', name: 'Tra cứu', icon: 'book-open', hint: 'Cấu trúc khung IP/Ethernet, PDH, SDH, OTN, FlexE; sơ đồ chân đầu nối' },
    { id: 'lab', name: 'Thực hành', icon: 'flask-conical', hint: 'Lab ghép kênh, mô phỏng ánh xạ, chuyển mạch bảo vệ, từ khung tới bước sóng' },
    { id: 'tools', name: 'Công cụ', icon: 'calculator', hint: 'Máy tính tốc độ, Tính Cm vào OTN, Tìm cáp chế' },
    { id: 'quiz', name: 'Ôn tập', icon: 'graduation-cap', hint: 'Câu hỏi tự sinh từ dữ liệu, theo chủ đề' }
  ];
  var FAMILY = {
    pdh: { name: 'PDH', hint: 'Phân cấp cận đồng bộ (E1…E4)', order: 1 },
    sdh: { name: 'SDH', hint: 'Phân cấp số đồng bộ (STM-N)', order: 2 },
    otn: { name: 'OTN', hint: 'Mạng truyền tải quang (OTUk/ODUk)', order: 3 },
    flexe: { name: 'FlexE', hint: 'Flexible Ethernet (OIF FlexE IA): instance 100G, khe lịch 5G', order: 4 }
  };
  var SIM_METHOD = { AMP: 'AMP – chèn không đồng bộ', BMP: 'BMP – bit đồng bộ', GMP: 'GMP – ánh xạ chung', 'GFP-F': 'GFP-F – đóng khung theo gói', IMP: 'IMP – chèn Idle', PDH: 'PDH – chèn bit' };
  var CONTAINER = { ip: 'view-ip', t: 'view-t', lab: 'view-lab', quiz: 'view-quiz', calc: 'view-calc', sim: 'view-sim', line: 'view-line', conn: 'view-conn', prot: 'view-prot' };
  var APP_NAME = 'Frame Structure';

  var nav = { domains: [], items: {}, nodes: {}, route: null, query: '', zoneView: null, store: { open: {}, last: null, scroll: 0 }, theme: 'auto' };

  // ---------- tiện ích ----------
  function $(sel, el) { return (el || document).querySelector(sel); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function icon(name, o) { return window.FSIcon ? window.FSIcon(name, o) : ''; }
  function storeGet(key) { try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function storeSet(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* riêng tư… */ } }
  function saveNav() { storeSet(NAV_KEY, nav.store); }
  function num(n) { return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ''); }
  function reduced() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }

  // ---------- định tuyến ----------
  /** "#t/stm-1" → { view:'t', id:'stm-1' }; "#gre-ipv4" → { view:'ip', id:'gre-ipv4' }. */
  function parseHash(h) {
    var s = decodeURIComponent(String(h || '').replace(/^#/, ''));
    if (!s) return null;
    if (s === 'calc') return { view: 'calc', id: 'calc' };
    var cm = /^calc\/(cm|gfp)(?:\/(.+))?$/.exec(s);
    if (cm) return cm[2] ? { view: 'calc', id: cm[1], sub: cm[2] } : { view: 'calc', id: cm[1] };
    var m = /^(t|lab|quiz|sim|line|conn|prot)\/(.+)$/.exec(s);
    // #prot/<scheme>/zoom: mở thẳng màn phóng to sơ đồ (GD14g)
    if (m && m[1] === 'prot' && /\/zoom$/.test(m[2])) return { view: 'prot', id: m[2].replace(/\/zoom$/, ''), sub: 'zoom' };
    return m ? { view: m[1], id: m[2] } : { view: 'ip', id: s };
  }
  function hashOf(r) { if (r.view === 'calc') return r.id === 'cm' || r.id === 'gfp' ? '#calc/' + r.id + (r.sub ? '/' + r.sub : '') : '#calc'; return '#' + (r.view === 'ip' ? '' : r.view + '/') + encodeURIComponent(r.id).replace(/%2F/g, '/') + (r.sub ? '/' + r.sub : ''); }
  function keyOf(r) { return r.view + ':' + r.id; }
  function valid(r) { return !!(r && nav.items[keyOf(r)]); }

  function firstRoute() {
    for (var i = 0; i < nav.domains.length; i++) {
      var it = firstItem(nav.domains[i]);
      if (it) return it.route;
    }
    return null;
  }
  function firstItem(node) {
    if (node.items && node.items.length) return node.items[0];
    for (var i = 0; node.groups && i < node.groups.length; i++) { var it = firstItem(node.groups[i]); if (it) return it; }
    return null;
  }

  function go(r, replace) {
    var prev = nav.route;
    if (!valid(r)) r = firstRoute();
    if (!r) { // không có dữ liệu nào: để mảng IP hiện thông báo "chưa có dữ liệu"
      if (window.IPView) { showContainer('ip'); window.IPView.show(null); }
      return;
    }
    var h = hashOf(r);
    if (h !== location.hash) {
      var done = false;
      if (replace && history.replaceState) {
        try { history.replaceState(null, '', location.href.split('#')[0] + h); done = true; } catch (e) { /* vd trang có <base> khác thư mục */ }
      }
      if (!done) { nav.route = r; location.hash = h; }
    }
    nav.route = r;
    nav.zoneView = null; // khu đang xem theo mục mới
    lastGoAt = Date.now();
    document.body.setAttribute('data-view', r.view);
    document.body.classList.remove('detail-open');
    nav.store.last = h;
    saveNav();
    showContainer(r.view);
    window.FSHelp.clear();
    window.FSToc.clear();
    var v = viewOf(r.view);
    try { v.show(r.id, r.sub); } catch (e) {
      $('#alerts').innerHTML = '<div class="alert alert--error"><strong>Lỗi hiển thị:</strong> ' + esc(e && e.message) + '</div>';
      if (window.console) console.error(e);
    }
    var it = nav.items[keyOf(r)];
    document.title = (it ? it.label + ' · ' : '') + APP_NAME + ' — Cấu trúc khung';
    renderCrumb();
    if (!prev || keyOf(prev) !== keyOf(r)) {
      // mục mới nằm trong nhóm người dùng từng gập → mở lại nhóm đó để thấy mục đang xem
      if (it && prev) it.anc.forEach(function (k) { if (nav.store.open[k] === false) delete nav.store.open[k]; });
      saveNav();
      var navFocus = document.activeElement && document.activeElement.closest && document.activeElement.closest('#nav');
      renderNav();
      revealActive();
      if (navFocus) { var act = $('#nav .nav-item.is-active'); if (act) act.focus({ preventScroll: true }); }
    } else markActive();
    document.body.classList.remove('nav-open');
    var mb = $('#menu-btn'); if (mb) mb.setAttribute('aria-expanded', 'false');
    syncDetailBtn();
    if (!prev || keyOf(prev) !== keyOf(r)) window.scrollTo(0, 0);
  }

  function viewOf(name) { return { ip: window.IPView, t: window.TransView, lab: window.MuxLab, quiz: window.QuizView, calc: window.CalcView, sim: window.MapSimView, line: window.LineView, conn: window.ConnView, prot: window.ProtView }[name]; }
  function showContainer(view) {
    Object.keys(CONTAINER).forEach(function (k) {
      var el = document.getElementById(CONTAINER[k]);
      if (el) el.hidden = k !== view;
    });
    Object.keys(CONTAINER).forEach(function (k) { if (k !== view && viewOf(k) && viewOf(k).hide) viewOf(k).hide(); });
    if (view !== 'ip') $('#alerts').innerHTML = '';
  }

  // ---------- dựng cây dữ liệu ----------
  // Cây: khu (ZONES) → mảng (nav.domains, mỗi mảng có zone, section tuỳ chọn) → nhóm → mục.
  // Mảng `flat` vẽ mục thẳng, không có dòng đầu mảng (Công cụ, Ôn tập).
  function addItem(route, label, meta, search, tip, extra) {
    var it = { route: route, label: label, meta: meta || '', search: normQ(search), tip: tip || '' };
    if (extra) Object.keys(extra).forEach(function (k) { it[k] = extra[k]; });
    nav.items[keyOf(route)] = it;
    return it;
  }
  /** Bỏ meta khi nó lặp lại chữ đã có trong tên (vd "Lab ghép kênh PDH" + "PDH"). */
  function metaNotIn(label, meta) { return meta && String(label).toUpperCase().indexOf(String(meta).toUpperCase()) < 0 ? meta : ''; }

  function buildDomains() {
    nav.domains = []; nav.items = {};
    var REF_FR = 'Cấu trúc khung';
    // IP / Ethernet
    var stacks = window.IPView ? window.IPView.stacks() : [];
    if (stacks.length) {
      var heads = window.HEADERS || {};
      var cats = [], byCat = {};
      stacks.forEach(function (st) {
        var c = st.category || 'Khác';
        if (!byCat[c]) { byCat[c] = { key: 'c:ip:' + c, name: c, items: [] }; cats.push(byCat[c]); }
        var bytes = '';
        try { bytes = num(window.EthViz.buildModel(st, {}, heads, stacks).totals.frameBytes) + ' B'; } catch (e) { bytes = '!'; }
        var hay = [st.id, st.name, st.summary, st.category];
        (function walk(list) {
          (list || []).forEach(function (sn) {
            if (!sn) return;
            if (sn.children) { hay.push(sn.group); walk(sn.children); return; }
            hay.push(sn.header, sn.label);
            var h = heads[sn.header];
            if (h) {
              hay.push(h.name, h.short);
              // tên field/group để tìm được "route distinguisher", "route target"…
              (function fields(fs) { (fs || []).forEach(function (f) { if (f) { hay.push(f.name, f.abbr); fields(f.children); } }); })(h.fields);
            }
          });
        })(st.tree);
        byCat[c].items.push(addItem({ view: 'ip', id: st.id }, st.name || st.id, bytes, hay.join(' \u0001 '),
          'Kích thước frame mặc định (cấu hình gốc của stack, không tính preamble/SFD)'));
      });
      nav.domains.push({ key: 'd:ip', name: 'IP / Ethernet', zone: 'ref', section: REF_FR, groups: cats });
    }
    // Truyền dẫn: mỗi họ (PDH/SDH/OTN/FlexE) là một mảng; họ chỉ có một nhóm thì mục nằm thẳng dưới họ (bỏ cấp thừa)
    var FR = window.TFRAMES || {}, TV = window.TransViz;
    var frames = Object.keys(FR).map(function (k) { return FR[k]; }).filter(function (f) { return f && f.id && f.grid; });
    if (frames.length && window.TransView) {
      var fams = {};
      frames.forEach(function (f) {
        var fk = f.family || 'khác';
        var fam = fams[fk] || (fams[fk] = { key: 'd:' + fk, name: (FAMILY[fk] || { name: fk.toUpperCase() }).name, zone: 'ref', section: REF_FR,
          hint: (FAMILY[fk] || {}).hint, order: (FAMILY[fk] || { order: 9 }).order, groups: [], byCat: {} });
        var c = f.category || 'Khác';
        if (!fam.byCat[c]) { fam.byCat[c] = { key: 'c:t:' + fk + ':' + c, name: c, items: [], frames: [] }; fam.groups.push(fam.byCat[c]); }
        fam.byCat[c].frames.push(f);
      });
      var famList = Object.keys(fams).map(function (k) { return fams[k]; }).sort(function (a, b) { return a.order - b.order; });
      famList.forEach(function (fam) {
        fam.groups.forEach(function (g) {
          g.frames.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
          g.items = g.frames.map(function (f) {
            var meta = TV ? TV.fmtRate(f.rateKbps) : '';
            return addItem({ view: 't', id: f.id }, f.name || f.id, meta,
              [f.id, f.name, f.summary, f.category, f.family, f.unit].join(' '), (f.grid.rows + ' × ' + f.grid.cols) + (f.grid.cellBits === 1 ? ' bit' : ' ô') + ', chu kỳ ' + (TV ? TV.fmtNum(f.periodUs, 2) : f.periodUs) + ' µs');
          });
        });
        if (fam.groups.length === 1) { fam.items = fam.groups[0].items; fam.groups = []; }
        delete fam.byCat;
        nav.domains.push(fam);
      });
    }
    // Đấu nối (CONN_*): mỗi họ một mảng → Sơ đồ chân / Cáp & đầu chuyển / Nút loopback; "Tìm cáp chế" sang Công cụ
    var cm = null;
    if (window.ConnView) { try { cm = window.ConnView.navModel(); } catch (e) { cm = null; } }
    if (cm && cm.families.length) {
      cm.families.forEach(function (f) {
        var sub = [];
        if (f.pinouts.length) sub.push({ key: 'c:conn:' + f.key + ':p', name: 'Sơ đồ chân', items: f.pinouts.map(function (x) {
          return addItem({ view: 'conn', id: x.id }, x.name, x.meta, x.search, x.tip); }) });
        if (f.cables.length) sub.push({ key: 'c:conn:' + f.key + ':c', name: 'Cáp & đầu chuyển', items: f.cables.map(function (x) {
          return addItem({ view: 'conn', id: x.id }, x.name, x.meta, x.search, x.tip); }) });
        if (f.loops && f.loops.length) sub.push({ key: 'c:conn:' + f.key + ':l', name: 'Nút loopback (kiểm tra cổng)', items: f.loops.map(function (x) {
          return addItem({ view: 'conn', id: x.id }, x.name, x.meta, x.search, x.tip); }) });
        nav.domains.push({ key: 'f:conn:' + f.key, name: f.name, zone: 'ref', section: 'Đấu nối', groups: sub });
      });
    }
    // ---- Thực hành ----
    var labs = (Array.isArray(window.TLABS) ? window.TLABS : []).filter(function (l) { return l && l.id; });
    if (labs.length && window.MuxLab) {
      nav.domains.push({ key: 'd:lab', name: 'Lab ghép kênh', icon: 'boxes', zone: 'lab',
        items: labs.map(function (l) {
          return addItem({ view: 'lab', id: l.id }, l.name || l.id, metaNotIn(l.name || l.id, (l.family || '').toUpperCase()),
            [l.id, l.name, l.intro, l.family].concat(l.roots || [], l.palette || []).join(' '), l.intro);
        }) });
    }
    // Mô phỏng ánh xạ (TMAPS): "So sánh" đứng đầu, rồi nhóm theo cách ánh xạ (AMP/BMP/GMP/GFP-F/IMP/PDH)
    var sims = [];
    if (window.MapSimView) { try { sims = window.MapSimView.items() || []; } catch (e) { sims = []; } }
    if (sims.length) {
      var sTop = [], sGroups = [], sBy = {};
      sims.forEach(function (x) {
        var it = addItem({ view: 'sim', id: x.id }, x.name, '', 'mô phỏng ánh xạ mapping ' + x.method + ' ' + x.id + ' ' + x.name + ' ' + (x.hint || ''), x.hint || '');
        if (x.id === 'compare') { sTop.push(it); return; }
        var m = x.method || 'Khác';
        if (!sBy[m]) { sBy[m] = { key: 'c:sim:' + m, name: SIM_METHOD[m] || m, items: [] }; sGroups.push(sBy[m]); }
        sBy[m].items.push(it);
      });
      nav.domains.push({ key: 'd:sim', name: 'Mô phỏng ánh xạ', icon: 'monitor-play', zone: 'lab', items: sTop, groups: sGroups });
    }
    // Chuyển mạch bảo vệ (TPROT): một mục mỗi cơ chế + So sánh (tên đã đủ, bỏ meta lặp tên)
    var prots = [];
    if (window.ProtView) { try { prots = window.ProtView.items() || []; } catch (e) { prots = []; } }
    if (prots.length) {
      nav.domains.push({ key: 'd:prot', name: 'Chuyển mạch bảo vệ', icon: 'shield-check', zone: 'lab',
        items: prots.map(function (x) {
          return addItem({ view: 'prot', id: x.id }, x.name, '', 'chuyển mạch bảo vệ protection switching mô phỏng sncp msp ms spring mspring ms-spring blsr aps k1 k2 aps/pcc sf sd wtr hold off bridge selector cầu bộ chọn squelch ring span switch revertive lockout forced manual ' + (x.search || '') + ' ' + x.id + ' ' + x.name, x.hint || '');
        }) });
    }
    // Từ khung tới bước sóng (TLINE)
    var lines = [];
    if (window.LineView) { try { lines = window.LineView.items() || []; } catch (e) { lines = []; } }
    if (lines.length) {
      nav.domains.push({ key: 'd:line', name: 'Từ khung tới bước sóng', icon: 'audio-waveform', zone: 'lab',
        items: lines.map(function (x) {
          return addItem({ view: 'line', id: x.id }, x.name, '', 'từ khung tới bước sóng giao diện đường truyền coherent fec gbd ký hiệu điều chế dwdm ghz ' + x.id + ' ' + x.name + ' ' + (x.hint || ''), x.hint || '');
        }) });
    }
    // ---- Công cụ ----
    var tools = [];
    if (window.CalcView) {
      tools.push(addItem({ view: 'calc', id: 'calc' }, 'Máy tính tốc độ', '', 'máy tính tốc độ calc hiệu suất overhead gfp ethernet tối đa mtu mss phân mảnh policer cir khai báo',
        'Tốc độ, chuỗi ghép, số nhánh tối đa, GFP-F, hiệu suất stack', { icon: 'calculator' }));
      if (window.CmCalcView && window.TCM && (window.TCM.presets || []).length) tools.push(addItem({ view: 'calc', id: 'cm' }, 'Tính Cm vào OTN', '',
        'tính cm gmp amp bmp ppm ánh xạ otn opu odu chèn justification jc ttt chuyển mã sức chứa', 'Cm, ô chèn, JC theo ppm cho từng client CBR', { icon: 'sigma' }));
      if (window.GfpCalcView && (window.TMAPS || []).some(function (s) { return s.method === 'GFP-F'; })) tools.push(addItem({ view: 'calc', id: 'gfp' }, 'Tính GFP-F', '',
        'tính gfp-f gfp ethernet idle tải lấp preamble ifg pli vc-4-7v opu2 khung đồ chơi', 'Byte dây, phần lấp, Idle, vị trí khung đầu theo L và tải', { icon: 'calculator' }));
    }
    if (cm && cm.convert) tools.push(addItem({ view: 'conn', id: 'convert' }, 'Tìm cáp chế (chuyển đổi)', '', cm.convert.search, cm.convert.tip, { icon: 'cable' }));
    if (tools.length) nav.domains.push({ key: 'd:calc', name: 'Công cụ', zone: 'tools', flat: true, items: tools });
    // ---- Ôn tập: một mục; chủ đề chọn trong trang (hash #quiz/<chủ đề> cũ vẫn mở đúng chủ đề) ----
    var topics = [];
    if (window.QuizView) { try { topics = window.QuizView.items() || []; } catch (e) { topics = []; } }
    if (topics.length) {
      var qItems = topics.map(function (t) {
        return addItem({ view: 'quiz', id: t.id }, t.name, '', 'ôn tập quiz trắc nghiệm câu hỏi ' + t.id + ' ' + t.name + ' ' + (t.hint || ''), t.hint || '');
      });
      var qMain = { route: qItems[0].route, label: 'Ôn tập theo chủ đề', meta: topics.length + ' chủ đề', tip: topics.map(function (t) { return t.name; }).join(', '),
        search: normQ('ôn tập quiz trắc nghiệm câu hỏi ' + topics.map(function (t) { return t.name + ' ' + t.id; }).join(' ')), match: 'quiz', icon: 'graduation-cap' };
      nav.domains.push({ key: 'd:quiz', name: 'Ôn tập', zone: 'quiz', flat: true, items: [qMain], hiddenItems: qItems });
    }
  }

  /** Ghi it.anc = các key nhóm chứa mục (mảng → nhóm), node.count = số mục thật bên trong, nav.nodes[key] = node. */
  function markAncestors() {
    nav.nodes = {};
    (function walk(node, anc) {
      var a = node.key ? anc.concat(node.key) : anc;
      if (node.key) nav.nodes[node.key] = node;
      var c = 0;
      (node.items || []).forEach(function (it) { it.anc = a; it.domain = a[0]; c++; });
      (node.hiddenItems || []).forEach(function (it) { it.anc = a; it.domain = a[0]; });
      (node.groups || []).forEach(function (g) { c += walk(g, a); });
      node.count = c;
      return c;
    })({ key: null, groups: nav.domains }, []);
  }
  function zoneOf(it) { var d = it && nav.nodes[it.domain]; return d ? d.zone : null; }
  function shownZone() {
    if (nav.zoneView) return nav.zoneView;
    var it = nav.route && nav.items[keyOf(nav.route)];
    return zoneOf(it) || 'ref';
  }

  // ---------- vẽ cây ----------
  /** Lựa chọn người dùng đã lưu thắng; chưa chọn thì chỉ mở các nhóm chứa mục đang xem. */
  function isOpen(key) {
    if (key in nav.store.open) return nav.store.open[key] !== false;
    var it = nav.route && nav.items[keyOf(nav.route)];
    return !!(it && it.anc.indexOf(key) >= 0);
  }

  /** Chuẩn hoá chuỗi tìm: chữ thường, gạch nối/gạch dưới/khoảng trắng coi như một dấu cách ("route-target" = "route target"). */
  function normQ(s) { return String(s || '').toLowerCase().replace(/[\s\-_]+/g, ' '); }

  function matches(it, q) { return !q || it.search.indexOf(q) >= 0 || normQ(it.label).indexOf(q) >= 0; }

  function renderItems(list, q) {
    var lis = (list || []).filter(function (it) { return matches(it, q); }).map(renderItem).join('');
    return lis ? '<ul class="tn-list">' + lis + '</ul>' : '';
  }

  /** Vẽ một nút nhóm (mảng / nhóm). Trả về '' nếu không còn mục nào sau khi lọc. */
  function renderGroup(node, depth, q) {
    // mục trực tiếp đứng trước nhóm con (vd. "So sánh" đầu Mô phỏng ánh xạ)
    var inner = renderItems(node.items, q);
    if (node.groups) inner += node.groups.map(function (g) { return renderGroup(g, depth + 1, q); }).join('');
    if (!inner) return '';
    var open = q ? true : isOpen(node.key);
    var id = 'tn-' + node.key.replace(/[^\w-]+/g, '_');
    return '<div class="tn tn--d' + depth + (open ? ' is-open' : '') + '">' +
      '<button type="button" class="tn-head" data-nav-key="' + esc(node.key) + '" aria-expanded="' + open + '" aria-controls="' + id + '"' +
        ' title="' + esc((node.hint ? node.hint + ' — ' : '') + (open ? 'bấm để thu gọn' : 'bấm để bung') + ' (←/→)') + '">' +
        '<span class="tn-caret" aria-hidden="true">' + (icon('chevron-right', { size: 14 }) || (open ? '▾' : '▸')) + '</span>' +
        (node.icon ? '<span class="tn-icon" aria-hidden="true">' + icon(node.icon, { size: 15 }) + '</span>' : '') +
        '<span class="tn-name">' + esc(node.name) + '</span>' +
        (node.count ? '<span class="tn-count" aria-label="' + node.count + ' mục">' + node.count + '</span>' : '') +
      '</button>' +
      '<div class="tn-body" id="' + id + '"' + (open ? '' : ' hidden') + '>' + inner + '</div></div>';
  }

  function renderItem(it) {
    return '<li><a class="nav-item' + (it.icon ? ' nav-item--ico' : '') + '" href="' + esc(hashOf(it.route)) + '" data-route="' + esc(keyOf(it.route)) + '"' +
      (it.match ? ' data-match="' + esc(it.match) + '"' : '') + (it.tip && !it.meta ? ' title="' + esc(it.tip) + '"' : '') + '>' +
      (it.icon ? icon(it.icon, { size: 15 }) : '') +
      '<span class="nav-name">' + esc(it.label) + '</span>' +
      (it.meta ? '<span class="nav-meta" title="' + esc(it.tip) + '">' + esc(it.meta) + '</span>' : '') + '</a></li>';
  }

  function renderZone(z, q) {
    var sec = null, part = '';
    nav.domains.forEach(function (d) {
      if (d.zone !== z.id) return;
      var g = d.flat ? renderItems(d.items, q) : renderGroup(d, 0, q);
      if (!g) return;
      if (d.section && d.section !== sec) { sec = d.section; part += '<h3 class="nav-sec">' + esc(sec) + '</h3>'; }
      part += g;
    });
    if (!part) return '';
    var titled = q || !nav.domains.some(function (d) { return d.zone === z.id && d.section; });
    return '<section class="nav-zone" data-zone="' + z.id + '" aria-label="' + esc(z.name) + '">' +
      (titled ? '<h2 class="nav-zone-title">' + icon(z.icon, { size: 15 }) + esc(z.name) + '</h2>' : '') + part + '</section>';
  }

  function renderNav() {
    var q = normQ(nav.query).trim();
    var cur = shownZone();
    var html = ZONES.filter(function (z) { return q || z.id === cur; }).map(function (z) { return renderZone(z, q); }).join('');
    if (!html) html = '<p class="muted nav-empty">' + (nav.domains.length ? 'Không có kết quả cho “' + esc(nav.query) + '”.' : 'Chưa có dữ liệu.') + '</p>';
    $('#nav').innerHTML = html;
    renderRail();
    markActive();
  }

  function renderRail() {
    var r = $('#rail'); if (!r) return;
    var cur = shownZone(), here = zoneOf(nav.route && nav.items[keyOf(nav.route)]);
    var q = normQ(nav.query).trim();
    r.innerHTML = ZONES.filter(function (z) { return nav.domains.some(function (d) { return d.zone === z.id; }); }).map(function (z) {
      var on = !q && z.id === cur;
      return '<button type="button" class="rail-btn' + (z.id === here ? ' is-here' : '') + '" data-zone="' + z.id + '" aria-pressed="' + on + '" title="' + esc(z.hint) +
        (z.id === here ? ' (đang xem mục trong khu này)' : '') + '">' + icon(z.icon, { size: 20 }) + '<span>' + esc(z.name) + '</span></button>';
    }).join('');
  }

  function itemActive(a) {
    if (!nav.route) return false;
    var m = a.getAttribute('data-match');
    return m ? nav.route.view === m : a.getAttribute('data-route') === keyOf(nav.route);
  }
  function markActive() {
    Array.prototype.forEach.call(document.querySelectorAll('#nav .nav-item'), function (a) {
      var on = itemActive(a);
      a.classList.toggle('is-active', on);
      if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    renderToc();
  }

  /** Cuộn thanh trái (không cuộn trang) để mục đang xem nằm trong tầm nhìn. */
  function revealActive() {
    var sb = $('#nav-scroll'), a = $('#nav .nav-item.is-active');
    if (!sb || !a) return;
    var sr = sb.getBoundingClientRect(), ar = a.getBoundingClientRect();
    if (ar.top < sr.top + 48 || ar.bottom > sr.bottom - 8) sb.scrollTop += ar.top - sr.top - sb.clientHeight / 3;
  }

  function toggleGroup(key) {
    if (nav.query.trim()) return; // đang lọc: nhóm luôn bung, không đổi trạng thái lưu
    nav.store.open[key] = !isOpen(key);
    saveNav();
    renderNav();
    var b = document.querySelector('#nav [data-nav-key="' + (window.CSS && CSS.escape ? CSS.escape(key) : key) + '"]');
    if (b) b.focus();
  }

  /** Rail: đổi khu đang xem trong thanh trái (không chuyển trang); khu chỉ có một mục thì mở luôn mục đó. */
  function showZone(id) {
    var d = nav.domains.filter(function (x) { return x.zone === id; });
    var all = []; d.forEach(function (x) { (function walk(n) { (n.items || []).forEach(function (i) { all.push(i); }); (n.groups || []).forEach(walk); })(x); });
    if (nav.query.trim()) { nav.query = ''; var s = $('#search'); if (s) s.value = ''; }
    if (all.length === 1) { nav.zoneView = null; go(all[0].route); return; }
    nav.zoneView = id;
    renderNav();
    var sb = $('#nav-scroll'); if (sb && id !== zoneOf(nav.route && nav.items[keyOf(nav.route)])) sb.scrollTop = 0; else revealActive();
  }

  // ---------- breadcrumb ----------
  function renderCrumb() {
    var el = $('#crumb'); if (!el) return;
    var it = nav.route && nav.items[keyOf(nav.route)];
    if (!it) { el.innerHTML = ''; return; }
    var z = ZONES.filter(function (x) { return x.id === zoneOf(it); })[0];
    var parts = [];
    if (z) parts.push(z.name);
    (it.anc || []).forEach(function (k) { var n = nav.nodes[k]; if (n && !n.flat) parts.push(n.name); });
    var sep = '<span class="crumb-sep" aria-hidden="true">' + (icon('chevron-right', { size: 12 }) || '›') + '</span>';
    // phần đầu (tên khu) có lớp riêng để CSS bỏ khi chật — rail đã cho biết khu
    el.innerHTML = parts.map(function (p, i) { return '<span' + (i === 0 && z ? ' class="crumb-zone"' : '') + '>' + esc(p) + '</span>'; }).join(sep) + sep + '<b aria-current="page">' + esc(it.label) + '</b>';
    el.title = parts.concat(it.label).join(' › ');
  }

  // ---------- theme ----------
  function applyTheme(t) {
    nav.theme = t;
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    var b = $('#theme-btn');
    if (b) {
      var nx = THEMES[(THEMES.indexOf(t) + 1) % THEMES.length];
      b.innerHTML = icon(THEME_ICON[t], { size: 16 }) || ({ auto: '◐', light: '☀', dark: '☾' }[t]);
      b.title = 'Giao diện: ' + THEME_LABEL[t] + ' — bấm để chuyển sang ' + THEME_LABEL[nx];
      b.setAttribute('aria-label', 'Giao diện: ' + THEME_LABEL[t] + '. Bấm để chuyển sang ' + THEME_LABEL[nx]);
    }
  }

  // ---------- Mở rộng toàn cục (Shift+F) + bảng chi tiết (I) ----------
  // body.app-full: thanh danh mục + bảng chi tiết thành ngăn kéo, vùng nội dung giãn hết chiều ngang (CSS: "Mở rộng toàn cục").
  // Một cờ chung FULL_KEY ('1'/'0'); lần đầu nhận cờ cũ của #prot (fs.prot.v1.full) để không mất lựa chọn đã lưu.
  // body.insp-off: (không Mở rộng) bảng chi tiết thu gọn, vùng nội dung giãn ra; nhớ trong INSP_KEY.
  var FULL_KEY = 'fs.full.v1';
  var AUTO_DETAIL = { ip: 1, t: 1, lab: 1, conn: 1 }; // trang mà bấm vào một phần tử thường mở bảng chi tiết → tự bật ngăn kéo
  function fullLoad() {
    try {
      var v = localStorage.getItem(FULL_KEY);
      if (v === '1' || v === '0') return v === '1';
      var old = JSON.parse(localStorage.getItem('fs.prot.v1') || 'null');
      return !!(old && old.full);
    } catch (e) { return false; }
  }
  function isFull() { return document.body.classList.contains('app-full'); }
  function fireResize() {
    // canvas/SVG vẽ theo bề rộng vùng chính: báo đổi cỡ (sau khi bố cục ổn định) rồi báo riêng cho view nào cần
    var fire = function () { window.dispatchEvent(new Event('resize')); document.dispatchEvent(new Event('fs-full')); };
    setTimeout(fire, 30); setTimeout(fire, 300);
  }
  function setFull(on, noSave) {
    document.body.classList.toggle('app-full', !!on);
    document.body.classList.remove('nav-open', 'detail-open');
    var fb = $('#full-btn');
    if (fb) {
      fb.innerHTML = icon(on ? 'minimize-2' : 'maximize-2') + '<span class="tb-txt">' + (on ? 'Thu lại' : 'Mở rộng') + '</span>';
      fb.setAttribute('aria-pressed', String(!!on));
      fb.title = on ? 'Thu lại: hiện thanh danh mục và bảng chi tiết (Shift+F)' : 'Mở rộng: ẩn danh mục và bảng chi tiết, dùng hết chiều ngang (Shift+F)';
    }
    var mb = $('#menu-btn'); if (mb) mb.setAttribute('aria-expanded', 'false');
    syncDetailBtn();
    if (!noSave) { try { localStorage.setItem(FULL_KEY, on ? '1' : '0'); } catch (e) { /* riêng tư */ } }
    fireResize();
  }
  function inspOn() { return !document.body.classList.contains('insp-off'); }
  function setInsp(on, noSave) {
    document.body.classList.toggle('insp-off', !on);
    if (!noSave) { try { localStorage.setItem(INSP_KEY, on ? '1' : '0'); } catch (e) { /* riêng tư */ } }
    syncDetailBtn();
    fireResize();
  }
  function setDetailOpen(on) {
    document.body.classList.toggle('detail-open', !!on);
    if (on) document.body.classList.remove('nav-open');
    syncDetailBtn();
  }
  /** Bật/tắt bảng chi tiết: Mở rộng → ngăn kéo; thường → thu gọn/mở cột phải. */
  function toggleDetail() {
    if (isFull()) setDetailOpen(!document.body.classList.contains('detail-open'));
    else setInsp(!inspOn());
  }
  function hasDetail() { var d = $('#detail'); return !!(d && d.textContent.trim()) && !(nav.route && nav.route.view === 'prot'); }
  function syncDetailBtn() {
    var db = $('#detail-btn'); if (!db) return;
    var has = hasDetail();
    db.hidden = !has;
    document.body.classList.toggle('no-detail', !has);
    var shown = isFull() ? document.body.classList.contains('detail-open') : inspOn();
    db.setAttribute('aria-pressed', String(shown));
    db.title = (shown ? 'Ẩn' : 'Hiện') + ' bảng chi tiết (phím I)';
    if (shown) db.classList.remove('is-new');
  }
  var lastGoAt = 0;
  function typingIn(tg) { var tn = tg && tg.tagName; return tn === 'INPUT' || tn === 'SELECT' || tn === 'TEXTAREA' || !!(tg && tg.isContentEditable); }
  function bindFull() {
    var d = $('#detail');
    if (d && window.MutationObserver) {
      new MutationObserver(function () {
        var user = Date.now() - lastGoAt > 700 && d.textContent.trim();
        syncDetailBtn();
        // nội dung chi tiết đổi do người dùng bấm (không phải do chuyển trang) → mở ngăn kéo cho thấy ngay (Mở rộng),
        // hoặc chấm nhắc trên nút Chi tiết khi người dùng đã thu bảng (không tự mở lại thứ người dùng đã đóng)
        if (!user) return;
        if (isFull() && nav.route && AUTO_DETAIL[nav.route.view]) setDetailOpen(true);
        else if (!isFull() && !inspOn()) { var db = $('#detail-btn'); if (db) db.classList.add('is-new'); }
      }).observe(d, { childList: true, subtree: true });
    }
    document.addEventListener('keydown', function (e) {
      var tg = e.target, typing = typingIn(tg);
      // Ctrl/⌘ K: tìm kiếm (cả khi đang gõ ở ô khác)
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); focusSearch(); return; }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === 'Escape' && $('#help-dlg') && $('#help-dlg').open) return;
      if (e.key === 'Escape' && tg && tg.id === 'search') {
        if (tg.value) { tg.value = ''; nav.query = ''; renderNav(); } else tg.blur();
        document.body.classList.remove('nav-open');
        return;
      }
      if (e.key === 'Escape' && (isFull() || window.innerWidth < 820)) {
        if (document.body.classList.contains('nav-open')) { document.body.classList.remove('nav-open'); var mb = $('#menu-btn'); if (mb) { mb.setAttribute('aria-expanded', 'false'); mb.focus(); } }
        else if (document.body.classList.contains('detail-open')) setDetailOpen(false);
        return;
      }
      if (typing) return;
      if (e.key === '?') { if (help.html) { e.preventDefault(); helpOpen(); } return; }
      if ((e.key === 'i' || e.key === 'I') && !e.shiftKey) { var db = $('#detail-btn'); if (db && !db.hidden && window.innerWidth >= 900) { e.preventDefault(); toggleDetail(); } return; }
      if (!e.shiftKey || (e.key !== 'F' && e.key !== 'f')) return;
      if (window.innerWidth < 900) return; // điện thoại: không có chế độ này
      e.preventDefault(); setFull(!isFull());
    });
  }
  function focusSearch() {
    var s = $('#search'); if (!s) return;
    s.focus(); s.select();
  }

  // ---------- "Hướng dẫn" chung (window.FSHelp) ----------
  // View gọi FSHelp.set(key, title, html) mỗi lần render; go() gọi clear() trước khi view render.
  // Hộp dùng <dialog>.showModal(): trình duyệt lo Esc, chặn focus ngoài hộp, nằm trên mọi ngăn kéo.
  var HELP_SEEN = 'fs.help.seen.v1';
  var help = { key: null, title: '', html: '' };
  var KEYS_HTML = '<h3 class="help-keys-h">Phím tắt chung</h3><ul class="help-keys">' +
    '<li><kbd>Ctrl</kbd> <kbd>K</kbd> tìm khung, header, field, chân…</li>' +
    '<li><kbd>?</kbd> mở hộp hướng dẫn này</li>' +
    '<li><kbd>I</kbd> hiện/ẩn bảng chi tiết</li>' +
    '<li><kbd>Shift</kbd> <kbd>F</kbd> Mở rộng / Thu lại</li>' +
    '<li><kbd>Esc</kbd> đóng hộp, ngăn kéo; bỏ chọn</li>' +
    '<li>Trong cây: <kbd>↑</kbd> <kbd>↓</kbd> di chuyển, <kbd>←</kbd> <kbd>→</kbd> thu/bung</li></ul>';
  function helpSync() {
    var b = $('#help-btn'); if (!b) return;
    b.hidden = !help.html;
    var seen = storeGet(HELP_SEEN) || {};
    b.classList.toggle('is-new', !!help.html && !seen[help.key]);
    var d = $('#help-dlg');
    if (d && d.open) { if (help.html) helpFill(); else d.close(); }
  }
  function helpFill() { $('#help-title').textContent = help.title || 'Hướng dẫn'; $('#help-body').innerHTML = help.html + KEYS_HTML; }
  function helpOpen() {
    var d = $('#help-dlg'); if (!d || !help.html || d.open) return;
    helpFill();
    var seen = storeGet(HELP_SEEN) || {}; seen[help.key] = 1; storeSet(HELP_SEEN, seen);
    $('#help-btn').classList.remove('is-new');
    d.showModal(); d.focus();
  }
  function bindHelp() {
    var d = $('#help-dlg'); if (!d) return;
    d.addEventListener('click', function (e) { if (e.target === d || (e.target.closest && e.target.closest('.help-close'))) d.close(); }); // e.target === d: bấm vào nền mờ
    d.addEventListener('close', function () { var b = $('#help-btn'); if (b && !b.hidden) b.focus(); });
  }
  window.FSHelp = {
    set: function (key, title, html) { help = { key: String(key || ''), title: title || '', html: html || '' }; helpSync(); },
    clear: function () { help = { key: null, title: '', html: '' }; helpSync(); }
  };

  // ---------- Mục lục trong trang (window.FSToc) ----------
  // View gọi FSToc.set([{ id, label }]) sau khi vẽ (id = id phần tử trong trang); go() gọi clear() trước khi view render.
  // Hiện dưới mục đang xem ở thanh trái; bấm → cuộn tới phần đó; phần đang đọc được tô (theo vị trí cuộn).
  var toc = [];
  function renderToc() {
    Array.prototype.forEach.call(document.querySelectorAll('#nav .nav-toc'), function (u) { u.remove(); });
    var a = $('#nav .nav-item.is-active');
    var list = toc.filter(function (t) { var el = document.getElementById(t.id); return el && el.getClientRects().length; });
    if (!a || list.length < 2) return;
    a.insertAdjacentHTML('afterend', '<ul class="nav-toc" aria-label="Trong trang này">' + list.map(function (t) {
      return '<li><a href="#' + esc(t.id) + '" data-toc="' + esc(t.id) + '">' + esc(t.label) + '</a></li>';
    }).join('') + '</ul>');
    tocSpy();
  }
  var tocRaf = 0;
  function tocSpy() {
    tocRaf = 0;
    var links = document.querySelectorAll('#nav [data-toc]'); if (!links.length) return;
    var top = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 44) + 24, cur = null;
    Array.prototype.forEach.call(links, function (l) {
      var el = document.getElementById(l.getAttribute('data-toc'));
      if (el && el.getClientRects().length && el.getBoundingClientRect().top <= top + 40) cur = l;
    });
    if (!cur) cur = links[0];
    Array.prototype.forEach.call(links, function (l) { l.classList.toggle('is-on', l === cur); if (l === cur) l.setAttribute('aria-current', 'location'); else l.removeAttribute('aria-current'); });
  }
  function tocGo(id) {
    var el = document.getElementById(id); if (!el) return;
    el.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
    if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    try { el.focus({ preventScroll: true }); } catch (e) { /* cũ */ }
    document.body.classList.remove('nav-open');
  }
  window.FSToc = {
    set: function (list) { toc = (Array.isArray(list) ? list : []).filter(function (t) { return t && t.id && t.label; }); renderToc(); },
    clear: function () { toc = []; renderToc(); }
  };

  // ---------- sự kiện ----------
  function bind() {
    document.addEventListener('click', function (e) {
      var t = e.target; if (!t.closest) return;
      var b;
      if (t.closest('#full-btn')) { setFull(!isFull()); return; }
      if (t.closest('#help-btn')) { helpOpen(); return; }
      if (t.closest('#detail-btn') || t.closest('#insp-close')) { toggleDetail(); return; }
      if ((b = t.closest('#theme-btn'))) {
        var t2 = THEMES[(THEMES.indexOf(nav.theme) + 1) % THEMES.length];
        applyTheme(t2); storeSet('ethviz.theme', t2); return;
      }
      if ((b = t.closest('#menu-btn'))) {
        var on = document.body.classList.toggle('nav-open');
        b.setAttribute('aria-expanded', String(on));
        if (on) { var f = $('#nav .nav-item.is-active') || $('#rail .rail-btn'); if (f) f.focus({ preventScroll: true }); revealActive(); }
        return;
      }
      if (t.closest('#scrim')) { document.body.classList.remove('nav-open'); return; }
      if ((b = t.closest('#rail [data-zone]'))) { showZone(b.getAttribute('data-zone')); return; }
      if ((b = t.closest('#nav [data-toc]'))) { e.preventDefault(); tocGo(b.getAttribute('data-toc')); return; }
      if ((b = t.closest('#nav [data-nav-key]'))) { toggleGroup(b.getAttribute('data-nav-key')); return; }
      if ((b = t.closest('#nav .nav-item'))) {
        // cùng mục → không đổi hash, chỉ đóng menu di động
        if (itemActive(b)) { e.preventDefault(); document.body.classList.remove('nav-open'); }
      }
    });
    var s = $('#search');
    s.addEventListener('input', function (e) {
      nav.query = e.target.value; renderNav();
      // thanh trái đang ẩn (điện thoại / Mở rộng) → mở ngăn kéo để thấy kết quả
      if (nav.query.trim() && (isFull() || window.innerWidth < 820)) { document.body.classList.add('nav-open'); var mb = $('#menu-btn'); if (mb) mb.setAttribute('aria-expanded', 'true'); }
    });
    s.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { var a = $('#nav .nav-item'); if (a) { e.preventDefault(); a.click(); s.blur(); } }
      if (e.key === 'ArrowDown') { var a2 = $('#nav .nav-item'); if (a2) { e.preventDefault(); a2.focus(); } }
    });
    $('#nav').addEventListener('keydown', function (e) {
      var b = e.target.closest && e.target.closest('[data-nav-key]');
      if (!b || nav.query.trim()) return;
      var k = b.getAttribute('data-nav-key');
      if ((e.key === 'ArrowLeft' && isOpen(k)) || (e.key === 'ArrowRight' && !isOpen(k))) { e.preventDefault(); toggleGroup(k); }
    });
    var sb = $('#nav-scroll'), tm = null;
    if (sb) sb.addEventListener('scroll', function () {
      clearTimeout(tm);
      tm = setTimeout(function () { nav.store.scroll = sb.scrollTop; saveNav(); }, 200);
    });
    window.addEventListener('scroll', function () { if (!tocRaf && toc.length) tocRaf = requestAnimationFrame(tocSpy); }, { passive: true });
    window.addEventListener('hashchange', function () {
      var r = parseHash(location.hash);
      if (!r || !valid(r)) return;
      if (!nav.route || keyOf(r) !== keyOf(nav.route) || (r.sub && r.sub !== nav.route.sub)) go(r, true);
    });
  }

  /** Icon tĩnh trong index.html: <x data-icon="tên">. Nút chỉ icon (.btn-icon) thay chữ dự phòng, nút có chữ thì thêm icon đầu. */
  function fillIcons(root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('[data-icon]'), function (el) {
      var s = icon(el.getAttribute('data-icon'), { size: +el.getAttribute('data-icon-size') || 16 });
      if (!s) return;
      if (el.classList.contains('btn-icon')) el.innerHTML = s; else el.insertAdjacentHTML('afterbegin', s);
      el.removeAttribute('data-icon');
    });
  }

  // ---------- khởi động ----------
  function showFatal(html) {
    var b = $('#boot');
    if (b) { b.hidden = false; b.innerHTML = '<div class="alert alert--error"><strong>Không khởi động được.</strong> ' + html + '</div>'; }
  }

  function boot() {
    fillIcons();
    var t = storeGet('ethviz.theme');
    applyTheme(THEMES.indexOf(t) >= 0 ? t : 'auto');
    var saved = storeGet(NAV_KEY);
    if (saved && typeof saved === 'object') {
      nav.store.open = saved.open && typeof saved.open === 'object' ? saved.open : {};
      nav.store.last = typeof saved.last === 'string' ? saved.last : null;
      nav.store.scroll = +saved.scroll || 0;
    }
    if (!window.IPView) { showFatal('Không nạp được <code>js/app.js</code>.'); return; }
    ['IPView', 'TransView', 'MuxLab', 'QuizView', 'CalcView', 'MapSimView', 'LineView', 'ConnView', 'ProtView'].forEach(function (name) {
      var v = window[name];
      if (!v || !v.init) return;
      try { v.init(); } catch (e) {
        if (name === 'IPView') throw e;
        window[name] = null; // mảng phụ lỗi → ẩn mảng, mảng IP vẫn chạy
        (window.__ethvizLoad = window.__ethvizLoad || { failed: [], errors: [] }).errors.push(name + ': ' + e.message);
      }
    });
    buildDomains();
    markAncestors();
    $('#app').hidden = false;
    var bootEl = $('#boot'); if (bootEl) bootEl.hidden = true;
    bind();
    bindHelp();
    bindFull();
    var iv = null; try { iv = localStorage.getItem(INSP_KEY); } catch (e) { /* riêng tư */ }
    document.body.classList.toggle('insp-off', iv === '0');
    setFull(fullLoad(), true);
    renderNav();
    var sb = $('#nav-scroll'); if (sb && nav.store.scroll) sb.scrollTop = nav.store.scroll;
    // ưu tiên: hash trong URL → mục xem lần trước → mục đầu tiên
    var r = parseHash(location.hash);
    if (!valid(r)) r = parseHash(nav.store.last);
    go(valid(r) ? r : firstRoute(), true);
  }

  function safeBoot() {
    try { boot(); } catch (err) {
      showFatal('Lỗi: ' + esc(err && err.message) + '. Mở Console (F12) để xem chi tiết.');
      if (window.console) console.error(err);
    }
  }

  /** HTML cảnh báo script không nạp được (dùng chung cho mọi view). */
  function loadAlertsHtml() {
    var L = window.__ethvizLoad || {}, out = '';
    (L.failed || []).forEach(function (src) {
      out += '<div class="alert alert--warn"><strong>Không nạp được <code>' + esc(src) + '</code>.</strong> File chưa tồn tại hoặc sai đường dẫn.</div>';
    });
    (L.errors || []).forEach(function (msg) { out += '<div class="alert alert--error"><strong>Lỗi script:</strong> ' + esc(msg) + '</div>'; });
    return out;
  }

  window.AppNav = {
    go: function (hash) { var r = parseHash(hash); if (valid(r)) go(r); },
    has: function (hash) { return valid(parseHash(hash)); },
    /** Mọi hash hợp lệ trong danh mục (cả khu đang ẩn và chủ đề Ôn tập) — cho test/tìm kiếm ngoài. */
    routes: function () { return Object.keys(nav.items).map(function (k) { return hashOf(nav.items[k].route); }); },
    loadAlertsHtml: loadAlertsHtml,
    storeGet: storeGet, storeSet: storeSet, esc: esc,
    icon: icon, fillIcons: fillIcons,
    /** Thay đổi #detail ngay sau lệnh này không tự mở ngăn kéo / chấm nhắc (vd bỏ chọn bằng Esc). */
    quietDetail: function () { lastGoAt = Date.now(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeBoot);
  else setTimeout(safeBoot, 0);
})();
