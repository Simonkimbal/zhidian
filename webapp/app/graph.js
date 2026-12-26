/* 知点 · 知识图谱形态渲染层
 * 五个纯函数布局器：按各科依赖拓扑把知识点摆成星图 / 通天塔 / 法阵 / 浮空岛 / 世界树。
 * 约束：纯 SVG 字符串输出，零第三方库、零网络请求，file:// 可直接打开。
 * 数据流：D.KNOWLEDGE -> layout(subject) -> {pos, decor, labels, edges, nodes} -> render()
 */
(function (global) {
  'use strict';
  var D = global.SA_DATA, SA = global.SA, esc = SA.util.esc;
  var W = 1040, H = 660, CX = W / 2, CY = H / 2;

  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 16777619) >>> 0; }
    return h >>> 0;
  }
  function rnd(seed) { return (hash(String(seed)) % 10000) / 10000; }
  function uniq(a) { var o = {}, r = []; a.forEach(function (x) { if (!o[x]) { o[x] = 1; r.push(x); } }); return r; }
  function short(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; }
  function n1(v) { return Number(v).toFixed(1); }
  function by(arr, key) { var o = {}; arr.forEach(function (x) { (o[x[key]] = o[x[key]] || []).push(x); }); return o; }
  function maxOf(a, f) { return a.length ? Math.max.apply(null, a.map(f)) : 0; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  function clusterCenters(names, rx, ry, cx, cy, start) {
    var m = {};
    names.forEach(function (c, i) {
      var a = (start || -Math.PI / 2) + i * 2 * Math.PI / names.length;
      m[c] = { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, a: a };
    });
    return m;
  }
  function curve(a, b, bend) {
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y;
    var len = Math.sqrt(dx * dx + dy * dy) || 1;
    var off = bend != null ? bend : Math.min(38, len * 0.15) * (rnd(a.x + '-' + b.y) > 0.5 ? 1 : -1);
    return 'M' + n1(a.x) + ' ' + n1(a.y) + ' Q' + n1(mx - dy / len * off) + ' ' + n1(my + dx / len * off) + ' ' + n1(b.x) + ' ' + n1(b.y);
  }
  function label(x, y, text, cls, anchor) {
    return '<text class="' + cls + '" x="' + n1(x) + '" y="' + n1(y) + '"' + (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + esc(text) + '</text>';
  }

  /* 标签避让：节点密集时依次尝试下 / 上 / 右 / 左 / 更远位，避免文字糊成一团 */
  function avoidLabels(nodes) {
    var boxes = [];
    nodes.forEach(function (n) { boxes.push({ x: n.x - n.r, y: n.y - n.r, w: n.r * 2, h: n.r * 2 }); });
    function hit(b) {
      return boxes.some(function (p) {
        return !(b.x + b.w + 1 < p.x || p.x + p.w + 1 < b.x || b.y + b.h + 1 < p.y || p.y + p.h + 1 < b.y);
      });
    }
    nodes.slice().sort(function (a, b) { return a.y - b.y; }).forEach(function (n) {
      var text = short(n.name, 6), w = text.length * 11 + 4;
      var r = n.r;
      var cands = [
        { dx: 0, dy: r + 15, anchor: 'middle' },
        { dx: 0, dy: -(r + 7), anchor: 'middle' },
        { dx: r + 11, dy: 4, anchor: 'start' },
        { dx: -(r + 11), dy: 4, anchor: 'end' },
        { dx: 0, dy: r + 30, anchor: 'middle' },
        { dx: 0, dy: -(r + 22), anchor: 'middle' },
        { dx: r + 14, dy: 21, anchor: 'start' },
        { dx: -(r + 14), dy: 21, anchor: 'end' }
      ];
      for (var i = 0; i < cands.length; i++) {
        var c = cands[i];
        var x0 = c.dx + (c.anchor === 'start' ? 0 : c.anchor === 'end' ? -w : -w / 2);
        var b = { x: n.x + x0, y: n.y + c.dy - 11, w: w, h: 13 };
        if (!hit(b)) { boxes.push(b); n.label = { text: text, dx: c.dx, dy: c.dy, anchor: c.anchor }; return; }
      }
      var f = cands[0];
      n.label = { text: text, dx: f.dx, dy: f.dy, anchor: f.anchor };
    });
  }

  /* ---------------- 1. 数学：星座 ---------------- */
  function layoutConstellation(ns) {
    var clusters = uniq(ns.map(function (n) { return n.cluster; }));
    var ctr = clusterCenters(clusters, 352, 208, CX, CY + 6, -Math.PI / 2);
    var pos = {}, decor = [], labels = [];
    clusters.forEach(function (c) {
      var c0 = ctr[c], group = ns.filter(function (n) { return n.cluster === c; });
      var mt = maxOf(group, function (n) { return n.tier; });
      var rad = 38 + mt * 26 + 24;
      decor.push('<circle class="const-ring" cx="' + n1(c0.x) + '" cy="' + n1(c0.y) + '" r="' + n1(rad) + '"/>');
      labels.push(label(c0.x, clamp(c0.y - rad - 10, 26, H - 16), c + '座', 'cluster-label', 'middle'));
      var tiers = by(group, 'tier');
      Object.keys(tiers).forEach(function (t) {
        var arr = tiers[t], rr = Number(t) === 0 ? 0 : 28 + Number(t) * 26;
        var base = c0.a + Number(t) * 0.85;
        arr.forEach(function (n, i) {
          var a = arr.length === 1 ? base : base + (i - (arr.length - 1) / 2) * (2 * Math.PI / Math.max(4, arr.length));
          pos[n.id] = {
            x: clamp(c0.x + Math.cos(a) * rr, 58, W - 58),
            y: clamp(c0.y + Math.sin(a) * rr, 58, H - 58),
            r: 7 + (n.diff - 1) * 1.5
          };
        });
      });
    });
    return { pos: pos, decor: decor, labels: labels };
  }

  /* ---------------- 2. 物理：符文通天塔 ---------------- */
  function layoutSpire(ns) {
    var main = ns.filter(function (n) { return n.role !== 'branch'; });
    var side = ns.filter(function (n) { return n.role === 'branch'; });
    var tiers = by(main, 'tier'), pos = {}, decor = [], labels = [];
    var topY = H - 90 - maxOf(main, function (n) { return n.tier; }) * 74;
    decor.push('<path class="spire-frame" d="M' + (CX - 172) + ' ' + (H - 42) + ' L' + (CX - 58) + ' ' + n1(topY - 42) + ' L' + (CX + 58) + ' ' + n1(topY - 42) + ' L' + (CX + 172) + ' ' + (H - 42) + ' Z"/>');
    Object.keys(tiers).forEach(function (t) {
      var y = H - 90 - Number(t) * 74, w = clamp(320 - Number(t) * 30, 150, 320);
      decor.push('<rect class="spire-tier" x="' + n1(CX - w / 2) + '" y="' + n1(y - 21) + '" width="' + n1(w) + '" height="42" rx="7"/>');
      labels.push(label(CX - w / 2 - 12, y + 4, '第 ' + (Number(t) + 1) + ' 层', 'tier-label', 'end'));
      var arr = tiers[t], gap = w / (arr.length + 1);
      arr.forEach(function (n, i) { pos[n.id] = { x: CX - w / 2 + gap * (i + 1), y: y, r: 8 + (n.diff - 1) * 1.4 }; });
    });
    side.forEach(function (n, i) {
      var x = i % 2 ? W - 118 : 118, y = 236 + Math.floor(i / 2) * 96;
      decor.push('<rect class="spire-side" x="' + (x - 62) + '" y="' + (y - 26) + '" width="124" height="52" rx="9"/>');
      pos[n.id] = { x: x, y: y, r: 8 + (n.diff - 1) * 1.4 };
      labels.push(label(x, y - 34, '低耦合侧枝', 'tier-label', 'middle'));
    });
    labels.push(label(CX, H - 14, '塔基：受力分析与运动学', 'axis-label', 'middle'));
    return { pos: pos, decor: decor, labels: labels };
  }

  /* ---------------- 3. 化学：炼金法阵 ---------------- */
  function layoutCircle(ns) {
    var core = ns.filter(function (n) { return n.role === 'core' && n.tier === 0; })[0] ||
      ns.filter(function (n) { return n.role === 'core'; })[0] || ns[0];
    var rest = ns.filter(function (n) { return n.id !== core.id; });
    var maxT = maxOf(rest, function (n) { return n.tier; });
    var ringR = function (t) { return 78 + t * 55; };
    var pos = {}, decor = [], labels = [];
    for (var t = 0; t <= maxT; t++) {
      decor.push('<circle class="rune-ring" cx="' + CX + '" cy="' + CY + '" r="' + n1(ringR(t)) + '"/>');
    }
    labels.push(label(40, 42, '由内向外 ' + (maxT + 1) + ' 环 · 环层＝依赖深度', 'axis-label', 'start'));
    var outer = ringR(maxT) + 10;
    for (var i = 0; i < 32; i++) {
      var a = i * Math.PI / 16, r2 = outer + (i % 2 ? 7 : 14);
      decor.push('<path class="rune-tick" d="M' + n1(CX + Math.cos(a) * outer) + ' ' + n1(CY + Math.sin(a) * outer) +
        ' L' + n1(CX + Math.cos(a) * r2) + ' ' + n1(CY + Math.sin(a) * r2) + '"/>');
    }
    for (var k = 0; k < 6; k++) {
      var a1 = k * Math.PI / 3 - Math.PI / 2, a2 = (k + 2) * Math.PI / 3 - Math.PI / 2;
      decor.push('<path class="rune-seal" d="M' + n1(CX + Math.cos(a1) * 62) + ' ' + n1(CY + Math.sin(a1) * 62) +
        ' L' + n1(CX + Math.cos(a2) * 62) + ' ' + n1(CY + Math.sin(a2) * 62) + '"/>');
    }
    pos[core.id] = { x: CX, y: CY, r: 17 };
    labels.push(label(CX, 38, '阵眼 · ' + core.name + '（全部计算的换算中枢）', 'core-label', 'middle'));
    var tiers = by(rest, 'tier');
    Object.keys(tiers).forEach(function (tt) {
      var arr = tiers[tt], rr = ringR(Number(tt)), start = -Math.PI / 2 + (Number(tt) % 2 ? 0.19 : 0);
      arr.forEach(function (n, i) {
        var a = start + i * 2 * Math.PI / arr.length;
        pos[n.id] = { x: CX + Math.cos(a) * rr, y: CY + Math.sin(a) * rr, r: 7 + (n.diff - 1) * 1.4 };
      });
    });
    return { pos: pos, decor: decor, labels: labels };
  }

  /* ---------------- 4. 地理：浮空群岛与元素环流 ---------------- */
  function layoutIsles(ns) {
    var names = uniq(ns.map(function (n) { return n.cluster; })).filter(function (c) { return c !== '工具'; });
    var ctr = clusterCenters(names, 352, 192, CX, CY - 18, -Math.PI / 2);
    var pos = {}, decor = [], labels = [];
    names.forEach(function (c) {
      var c0 = ctr[c], group = ns.filter(function (n) { return n.cluster === c; });
      var iw = 132, ih = 46 + group.length * 22, pts = [];
      for (var k = 0; k < 11; k++) {
        var a = k * 2 * Math.PI / 11, rr = 1 + (rnd(c + '-' + k) - 0.5) * 0.3;
        pts.push(n1(c0.x + Math.cos(a) * iw / 2 * rr) + ',' + n1(c0.y + Math.sin(a) * ih / 3 * rr));
      }
      decor.push('<polygon class="isle-body" points="' + pts.join(' ') + '"/>');
      decor.push('<path class="isle-tip" d="M' + n1(c0.x - iw / 3) + ' ' + n1(c0.y + ih / 5) +
        ' Q' + n1(c0.x) + ' ' + n1(c0.y + ih / 2 + 34) + ' ' + n1(c0.x + iw / 3) + ' ' + n1(c0.y + ih / 5) + '"/>');
      labels.push(label(c0.x, c0.y - ih / 3 - 12, c + ' · 浮岛', 'cluster-label', 'middle'));
      group.forEach(function (n, j) {
        pos[n.id] = { x: c0.x + (j % 2 ? 24 : -24), y: c0.y - ih / 3 + 14 + j * 21, r: 7 + (n.diff - 1) * 1.3 };
      });
    });
    /* 工具层：独立底图 */
    var tools = ns.filter(function (n) { return n.cluster === '工具'; });
    decor.push('<rect class="tool-strip" x="90" y="' + (H - 84) + '" width="' + (W - 180) + '" height="52" rx="10"/>');
    labels.push(label(104, H - 90, '全局工具层 · 空间定位与图例判读（支撑所有区域题）', 'axis-label', 'start'));
    tools.forEach(function (n, i) {
      pos[n.id] = { x: CX + (i - (tools.length - 1) / 2) * 190, y: H - 58, r: 8 + (n.diff - 1) * 1.3 };
    });
    return { pos: pos, decor: decor, labels: labels };
  }

  /* ---------------- 5. 英语：世界树 / 语法树 ---------------- */
  function layoutTree(ns) {
    var pos = {}, decor = [], labels = [], rootY = H - 46;
    decor.push('<path class="tree-root" d="M' + CX + ' ' + (H - 12) + ' C' + (CX - 80) + ' ' + (H - 30) + ' ' + (CX - 150) + ' ' + (H - 62) + ' ' + (CX - 218) + ' ' + (H - 96) +
      ' M' + CX + ' ' + (H - 12) + ' C' + (CX + 80) + ' ' + (H - 30) + ' ' + (CX + 150) + ' ' + (H - 62) + ' ' + (CX + 218) + ' ' + (H - 96) + '"/>');
    decor.push('<path class="tree-trunk" d="M' + CX + ' ' + rootY + ' C' + (CX - 14) + ' ' + (CY + 40) + ' ' + (CX + 14) + ' ' + (CY - 20) + ' ' + CX + ' 96"/>');
    decor.push('<path class="tree-bough" d="M' + CX + ' ' + (CY + 90) + ' C' + (CX - 90) + ' ' + (CY + 60) + ' ' + (CX - 170) + ' ' + (CY + 20) + ' ' + (CX - 215) + ' ' + (CY - 10) +
      ' M' + CX + ' ' + (CY + 90) + ' C' + (CX + 90) + ' ' + (CY + 60) + ' ' + (CX + 170) + ' ' + (CY + 20) + ' ' + (CX + 215) + ' ' + (CY - 10) + '"/>');
    decor.push('<circle class="tree-crown" cx="' + CX + '" cy="' + CY + '" r="292"/>');
    labels.push(label(CX - 215, H - 104, '词法 · 句法主干', 'chain-label', 'middle'));
    labels.push(label(CX + 215, H - 104, '词汇 · 语篇主干', 'chain-label', 'middle'));
    labels.push(label(CX, 62, '树冠 · 输出能力', 'chain-label', 'middle'));
    var xBase = { grammar: CX - 215, lexis: CX + 215, skill: CX };
    var tiers = by(ns, 'tier');
    Object.keys(tiers).forEach(function (t) {
      var y = H - 118 - Number(t) * 94;
      labels.push(label(74, y + 4, '第 ' + (Number(t) + 1) + ' 层', 'tier-label', 'start'));
      ['grammar', 'lexis', 'skill'].forEach(function (ch) {
        var arr = tiers[t].filter(function (n) { return n.chain === ch; });
        arr.forEach(function (n, i) {
          var spread = arr.length > 1 ? 116 : 0;
          var x = xBase[ch] + (arr.length > 1 ? (i - (arr.length - 1) / 2) * spread : 0);
          pos[n.id] = { x: clamp(x, 74, W - 74), y: y, r: 7 + (n.diff - 1) * 1.4 };
        });
      });
    });
    return { pos: pos, decor: decor, labels: labels };
  }

  var LAYOUTS = {
    constellation: layoutConstellation, spire: layoutSpire, circle: layoutCircle,
    isles: layoutIsles, tree: layoutTree
  };

  /* ---------------- 统一布局入口 ---------------- */
  function layout(subject) {
    var meta = D.MYTH[subject] || D.MYTH.MATH;
    var ks = D.KNOWLEDGE.filter(function (k) { return k.s === subject; });
    var nodes = ks.map(function (k) {
      var st = SA.stars.state(k.id) || {};
      return {
        id: k.id, name: k.name, s: k.s, diff: k.diff, grade: k.grade, tier: k.tier,
        cluster: k.cluster, chain: k.chain, role: k.role, skeleton: k.skeleton,
        unit: k.unit, sourceNote: k.sourceNote, links: k.links, k: k,
        lit: !!st.lit, shaky: !!st.shaky, near: st.state === 'near',
        count: st.count || 0, threshold: st.threshold || 30,
        required: st.required || [], covered: st.covered || [], missing: st.missing || [],
        hinted: st.hinted || 0,
        state: k.skeleton ? 'skeleton' : (st.shaky ? 'shaky' : st.lit ? 'lit' : (st.state === 'near' ? 'near' : 'idle'))
      };
    });
    var inGraph = {};
    nodes.forEach(function (n) { inGraph[n.id] = 1; });
    var edges = [];
    nodes.forEach(function (n) {
      (n.links || []).forEach(function (l) {
        edges.push({ from: n.id, to: l.to, kind: l.kind, reason: l.reason, cross: !inGraph[l.to] });
      });
    });
    var box = (LAYOUTS[meta.shape] || layoutConstellation)(nodes);
    nodes.forEach(function (n) {
      var p = box.pos[n.id] || { x: CX + (rnd(n.id) - 0.5) * 400, y: CY + (rnd(n.id + 'y') - 0.5) * 300, r: 8 };
      n.x = p.x; n.y = p.y; n.r = p.r;
    });
    avoidLabels(nodes);
    return { subject: subject, meta: meta, W: W, H: H, nodes: nodes, edges: edges, decor: box.decor, labels: box.labels };
  }

  /* ---------------- 渲染 ---------------- */
  function starfield() {
    var s = '';
    for (var i = 0; i < 74; i++) {
      var x = 20 + rnd('sx' + i) * (W - 40), y = 20 + rnd('sy' + i) * (H - 40);
      s += '<circle class="bg-star" cx="' + n1(x) + '" cy="' + n1(y) + '" r="' + (0.6 + rnd('sr' + i) * 1.3).toFixed(1) + '"/>';
    }
    return s;
  }
  function drawEdge(e, pos) {
    var a = pos[e.to], b = pos[e.from];
    if (!a || !b || e.cross) return '';
    var cls = 'medge e-' + e.kind;
    var d = curve(a, b);
    return '<path class="' + cls + '" d="' + d + '" data-from="' + esc(e.from) + '" data-to="' + esc(e.to) + '"' +
      (e.kind === 'hard' ? ' marker-end="url(#mythArrow)"' : '') + '><title>' + esc(e.reason || '') + '</title></path>';
  }
  function drawNode(n) {
    var cls = 'mnode st-' + n.state + (n.skeleton ? ' is-skel' : '') + (n.role === 'core' ? ' is-core' : '') +
      (n.role === 'tool' ? ' is-tool' : '') + (n.role === 'branch' ? ' is-branch' : '');
    var s = '<g class="' + cls + '" data-act="graph-node" data-node="' + esc(n.id) + '" transform="translate(' + n1(n.x) + ' ' + n1(n.y) + ')">';
    s += '<title>' + esc(n.name + ' · ' + (n.skeleton ? '框架节点' : n.state === 'lit' ? '已点亮' : n.state === 'shaky' ? '待巩固' : n.state === 'near' ? '接近点亮' : '未点亮')) + '</title>';
    s += '<circle class="mnode-halo" r="' + n1(n.r + 9) + '"/>';
    if (n.role === 'core') s += '<path class="mnode-diamond" d="M0 ' + n1(-n.r - 3) + ' L' + n1(n.r + 3) + ' 0 L0 ' + n1(n.r + 3) + ' L' + n1(-n.r - 3) + ' 0 Z"/>';
    s += '<circle class="mnode-body" r="' + n1(n.r) + '"/>';
    if (n.state === 'lit' || n.state === 'shaky') {
      for (var k = 0; k < 4; k++) {
        var a = k * Math.PI / 2, r1 = n.r + 3, r2 = n.r + 8;
        s += '<path class="mnode-ray" d="M' + n1(Math.cos(a) * r1) + ' ' + n1(Math.sin(a) * r1) + ' L' + n1(Math.cos(a) * r2) + ' ' + n1(Math.sin(a) * r2) + '"/>';
      }
    }
    if (n.state === 'shaky') s += '<circle class="mnode-crack" r="' + n1(n.r + 4) + '"/>';
    var lb = n.label || { text: short(n.name, 6), dx: 0, dy: n.r + 15, anchor: 'middle' };
    s += '<text class="mnode-label" x="' + n1(lb.dx) + '" y="' + n1(lb.dy) + '" text-anchor="' + lb.anchor + '">' + esc(lb.text) + '</text>';
    s += '</g>';
    return s;
  }

  function render(subject) {
    var L = layout(subject), pos = {};
    L.nodes.forEach(function (n) { pos[n.id] = { x: n.x, y: n.y }; });
    var s = '<svg class="myth-svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + esc(L.meta.name + '：' + L.meta.basis) + '">';
    s += '<defs><marker id="mythArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M1 1 L9 5 L1 9" fill="none" stroke="#8098c8" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>';
    s += '<rect class="myth-bg" width="' + W + '" height="' + H + '" rx="14"/>' + starfield();
    s += '<g id="graphRoot" class="graph-root">';
    s += L.decor.join('');
    s += L.edges.map(function (e) { return drawEdge(e, pos); }).join('');
    s += L.nodes.map(drawNode).join('');
    s += L.labels.join('');
    s += '</g></svg>';
    return s;
  }

  /* ---------------- 前置链回溯与节点详情 ---------------- */
  function ancestors(id) {
    var map = {}, seen = {}, out = [];
    D.KNOWLEDGE.forEach(function (k) { map[k.id] = k; });
    function walk(cur) {
      var k = map[cur]; if (!k || seen[cur]) return;
      seen[cur] = 1; out.push(cur);
      (k.links || []).forEach(function (l) { if (l.kind === 'hard' && !l.cross && map[l.to]) walk(l.to); });
    }
    walk(id);
    return out;
  }
  function findNode(id) {
    return D.KNOWLEDGE.filter(function (k) { return k.id === id; })[0] || null;
  }
  function detail(id) {
    var k = findNode(id); if (!k) return '<div class="notice">未找到该知识点</div>';
    var st = SA.stars.state(id) || {}, L = layout(k.s), n = L.nodes.filter(function (x) { return x.id === id; })[0] || {};
    var byId = {}; D.KNOWLEDGE.forEach(function (x) { byId[x.id] = x; });
    var stateTxt = k.skeleton ? '框架节点（不计点亮）' : n.shaky ? '待巩固' : n.lit ? '已点亮' : n.near ? '接近点亮' : '未点亮';
    var h = '<div class="row" style="gap:6px;flex-wrap:wrap">' +
      '<span class="tag">' + esc(D.SUBJECTS.filter(function (s) { return s.id === k.s; })[0].name) + '</span>' +
      '<span class="tag">' + esc(k.grade) + '</span><span class="tag">难度 ' + k.diff + '/5</span>' +
      '<span class="tag ' + (n.lit ? 'tag-green' : '') + '">' + esc(stateTxt) + '</span></div>';
    h += '<div class="notice mt12">' + esc(L.meta.name) + ' · ' + esc(L.meta.mapping) + '</div>';
    h += '<div class="list mt12"><div class="list-item"><div class="title">唯一编号</div><div class="meta">' + esc(k.id) + '</div></div>' +
      '<div class="list-item"><div class="title">所属模块</div><div class="meta">' + esc(k.cluster) + ' · 依赖层级 ' + (k.tier + 1) + ' · 形态角色 ' + esc({ core: '枢纽 / 阵眼', root: '根节点', star: '普通节点', branch: '低耦合侧枝', tool: '全局工具层' }[k.role] || '普通节点') + '</div></div>' +
      '<div class="list-item"><div class="title">来源</div><div class="meta">' + esc(k.sourceNote) + '</div></div></div>';

    (k.links || []).forEach(function (l) {
      var target = byId[l.to], name = target ? target.name : l.to;
      h += '<div class="graph-rel rel-' + l.kind + '"><b>' + esc({ hard: '硬前置', soft: '软依赖', related: '横向关联' }[l.kind]) + '</b> ' +
        esc(short(name, 18)) + (target && target.s !== k.s ? '（跨学科）' : '') +
        '<div class="muted">' + esc(l.reason || '') + '</div></div>';
    });
    if (!(k.links || []).length) h += '<div class="muted mt12">该知识点是根节点，没有前置依赖。</div>';

    h += '<div class="divider"></div>';
    if (k.skeleton) {
      h += '<div class="notice">这是<b>框架节点</b>：用于展示学科知识结构，暂未接入题库，不参与「覆盖各类题型且独立作答正确 ≥30 次」的点亮统计。导入题目后可在设置中把知识点绑定到它。</div>';
    } else {
      h += '<div class="row-between small"><span>独立作答正确</span><b>' + n.count + ' / ' + n.threshold + ' 次</b></div>' +
        '<div class="progress"><i style="width:' + Math.min(100, n.count / n.threshold * 100) + '%"></i></div>' +
        '<div class="mt12 small">题型覆盖：' + (n.required || []).map(function (t) {
          return '<span class="tag ' + ((n.covered || []).indexOf(t) >= 0 ? 'tag-green' : '') + '">' + esc(t) + ((n.covered || []).indexOf(t) >= 0 ? ' ✓' : '') + '</span>';
        }).join(' ') + '</div>' +
        (n.hinted ? '<div class="muted mt8">提示后完成 ' + n.hinted + ' 次（如实记录，不计入点亮）</div>' : '');
    }
    h += '<div class="muted mt12">学情是原始学习记录的函数，此处不显示掌握百分比。</div>';
    return h;
  }

  global.SA.graph = {
    layout: layout, render: render, ancestors: ancestors, detail: detail,
    W: W, H: H, CX: CX, CY: CY
  };
})(window);
