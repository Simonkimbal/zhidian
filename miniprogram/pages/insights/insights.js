const theme = require('../../utils/theme');
const store = require('../../utils/store');
const core = require('../../utils/insight-core');
const colors = require('../../utils/chart-colors');
const jump = require('../../utils/jump');
const D = store.D || {};

// 与网页版 INSIGHT_BRANCH 同色：accent-ink / ok / warn / danger / ch-captured
const BRANCH = [
  { key: 'captured', label: '录入', color: '#8a5410' },
  { key: 'solved', label: '已解决', color: '#2f6b4f' },
  { key: 'doing', label: '进行中', color: '#8a5300' },
  { key: 'unsolved', label: '未解决', color: '#9a2f2a' },
  { key: 'practice', label: '练习', color: '#694d22' },
];

function dateLabel(key) {
  const p = String(key).split('-');
  return Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日';
}

Page({
  data: {
    themeStyle: theme.rootStyle(),
    layer: 'home',
    // ① 总览
    heatLabel: '', heatStats: '', heatCols: [],
    subjects: [],
    // ② 学科知识点
    subjectTitle: '', groups: [],
  },

  async onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    if (this.data.layer === 'subject' && this.data.subjectId) this.renderSubject(this.data.subjectId);
    else this.renderHome();
  },

  renderHome() {
    const st = store.getState();
    const days = core.activityByDay(st);
    const stat = core.streakStats(days);

    /* 与网页版同一口径：格子 13px / 间距 3px / 左侧星期栏 22px 固定不变，
       靠减少周数保证一屏放下。差异：网页 #main 左右各 16px 内边距，
       小程序是页面 24rpx + 卡片 28rpx 内边距，需按 rpx→px 比例换算；
       右侧再留 24px 给「12月」这类月份标签，避免它跑出卡片边界。 */
    const CELL = 13, GAP = 3, LEFT = 22, RIGHT_PAD = 24;
    let win;
    try { win = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync(); }
    catch (e) { win = { windowWidth: 390 }; }
    const vw = Math.min(win.windowWidth || 390, 560);
    const scale = (win.windowWidth || 390) / 750;
    const avail = vw - (24 + 28) * 2 * scale;
    let weeks = core.heatmapWeeksForWidth(avail, CELL, GAP, LEFT, RIGHT_PAD);
    let grid = core.heatmapGrid(days, weeks);
    while (weeks > 8 && LEFT + Math.ceil(grid.cells.length / 7) * (CELL + GAP) + RIGHT_PAD > avail) {
      weeks--;
      grid = core.heatmapGrid(days, weeks);
    }
    const cols = Math.ceil(grid.cells.length / 7);
    const heatCols = [];
    let lastMonth = -1;
    for (let c = 0; c < cols; c++) {
      const slice = grid.cells.slice(c * 7, c * 7 + 7);
      const first = slice[0];
      const mon = first ? Number(first.date.split('-')[1]) : -1;
      heatCols.push({
        month: mon !== lastMonth ? mon + '月' : '',
        cells: slice.map(function (d) {
          return {
            date: d.date, total: d.total, level: core.heatLevel(d.total),
            label: dateLabel(d.date) + '：' + d.total + ' 条记录（录入 ' + d.captured +
              '、答对 ' + d.ok + '、答错 ' + d.ng + '、自测 ' + d.quiz + '）',
          };
        }),
      });
      if (mon !== lastMonth) lastMonth = mon;
    }

    const subjects = (D.SUBJECTS || []).filter(function (s) { return s.active !== false; }).map(function (s) {
      const ov = core.subjectOverview(st, s.id);
      return {
        id: s.id, name: s.name, kpCount: ov.kpCount, captured: ov.captured,
        branches: BRANCH.map(function (b) { return { label: b.label, value: ov[b.key], color: b.color }; }),
        pieId: 'pie_' + s.id,
        pieTotal: ov.causePie.total,
        pieParts: ov.causePie.parts.map(function (p) {
          return Object.assign({}, p, { color: colors.resolve(p.color) });
        }),
        legend: ov.causePie.parts.map(function (p) {
          return { name: p.name, count: p.count, color: colors.resolve(p.color) };
        }),
      };
    });

    this.setData({
      layer: 'home',
      heatLabel: '最近 ' + weeks + ' 周 · 学习活跃',
      heatStats: '当前连续 ' + stat.current + ' 天 · 最长连续 ' + stat.longest + ' 天 · 累计活跃 ' + stat.activeDays + ' 天',
      heatCols, subjects,
    }, () => this.drawSubjectPies(subjects));
  },

  // 学科卡片里的环饼：对应网页版 subjectPieSVG（段中百分比 + 环心错题总数）
  drawSubjectPies(subjects) {
    const list = subjects.slice();
    if (!list.length) return;
    const query = wx.createSelectorQuery().in(this);
    list.forEach(function (s) { query.select('#' + s.pieId).fields({ node: true, size: true }); });
    query.exec(function (res) {
      res.forEach(function (r, i) {
        if (!r || !r.node || !list[i]) return;
        const canvas = r.node;
        const ctx = canvas.getContext('2d');
        const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2;
        const W = r.width || 104, H = r.height || 104;
        canvas.width = W * dpr; canvas.height = H * dpr;
        ctx.scale(dpr, dpr);
        const cx = 52, cy = 52, R = 38, SW = 17, C = 2 * Math.PI * R;
        const parts = list[i].pieParts;
        const total = list[i].pieTotal;
        ctx.lineWidth = SW;
        if (!total) {
          ctx.beginPath();
          ctx.arc(cx, cy, R, 0, Math.PI * 2);
          ctx.strokeStyle = '#eeefec';
          ctx.stroke();
          ctx.font = '12px sans-serif';
          ctx.fillStyle = '#7b8794';
          ctx.textAlign = 'center';
          ctx.fillText('暂无记录', cx, cy + 4);
          return;
        }
        let off = 0;
        parts.forEach(function (p) {
          const len = C * p.count / total;
          const start = -Math.PI / 2 + off / C * Math.PI * 2;
          const end = start + len / C * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(cx, cy, R, start, end);
          ctx.strokeStyle = p.color || '#9aa5b1';
          ctx.stroke();
          const pct = p.count / total;
          const mid = (off + len / 2) / C * Math.PI * 2 - Math.PI / 2;
          const lx = cx + R * Math.cos(mid), ly = cy + R * Math.sin(mid) + 2.6;
          ctx.font = '700 ' + (pct < 0.08 ? 7 : 8) + 'px sans-serif';
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(Math.round(pct * 100) + '%', lx, ly);
          off += len;
        });
        ctx.font = '9px sans-serif';
        ctx.fillStyle = '#7b8794';
        ctx.textAlign = 'center';
        ctx.fillText('错题', cx, 48);
        ctx.font = '700 13px sans-serif';
        ctx.fillStyle = '#1f2933';
        ctx.fillText(total + ' 道', cx, 63);
      });
    });
  },

  // 热力图格子 → 错题本，按日期筛选并包含当天生成的训练题（与网页版 jumpToWrongbook 一致）
  onHeatCell(e) {
    const d = e.currentTarget.dataset;
    if (Number(d.total) <= 0) return;
    jump.jumpToWrongbook({
      label: d.label, date: d.date, includePractice: true,
    });
  },

  // 学科卡片 → 第②层，同页切换、不压栈、不回首页（与网页版一致）
  onSubject(e) {
    const id = e.currentTarget.dataset.id;
    this.setData({ layer: 'subject', subjectId: id });
    this.renderSubject(id);
    wx.pageScrollTo({ scrollTop: 0 });
  },

  onBack() {
    this.setData({ layer: 'home' });
    this.renderHome();
    wx.pageScrollTo({ scrollTop: 0 });
  },

  renderSubject(subjectId) {
    const st = store.getState();
    const subj = (D.SUBJECTS || []).filter(function (s) { return s.id === subjectId; })[0];
    const status = core.kpStatus(st);
    const units = {};
    let n = 0;

    (D.KNOWLEDGE || []).forEach(function (k) {
      if (String(k.id).indexOf(subjectId + '.') !== 0) return;
      n++;
      if (!units[k.unit]) units[k.unit] = [];
      units[k.unit].push(k);
    });
    // 内置细叶归入父节点所在 unit，紧跟父节点之后
    (D.KP_LEAVES || []).forEach(function (leaf) {
      if (String(leaf.id).indexOf(subjectId + '.') !== 0) return;
      const parent = store.kpById(leaf.parent);
      const unit = (parent && parent.unit) || leaf.unit || '其他';
      if (!units[unit]) units[unit] = [];
      units[unit].push(leaf);
      n++;
    });
    Object.keys(units).forEach(function (u) {
      units[u].sort(function (a, b) {
        if (!a.leaf && b.leaf) return -1;
        if (a.leaf && !b.leaf) return 1;
        return String(a.id).localeCompare(String(b.id));
      });
    });

    const self = this;
    const groups = Object.keys(units).map(function (u) {
      return {
        unit: u,
        items: units[u].map(function (k) {
          const s = status[k.id] || { count: 0, retired: false, label: '无记录' };
          return {
            id: k.id, name: (k.leaf ? '· ' : '') + k.name,
            count: s.count, badge: s.label,
            badgeClass: s.retired ? 'ok' : (s.count >= 2 ? 'warn' : ''),
          };
        }),
      };
    });

    const ext = (st.knowledgeExt || []).filter(function (x) { return x.subject === subjectId; });
    if (ext.length) {
      n += ext.length;
      groups.push({
        unit: '我自建的知识点',
        items: ext.map(function (k) {
          const s = status[k.id] || { count: 0, retired: false, label: '无记录' };
          const p = store.kpById(k.parent);
          return {
            id: k.id, name: '◆ ' + k.name, parentName: p ? '挂在 ' + p.name : '挂在 根',
            count: s.count, badge: s.label,
            badgeClass: s.retired ? 'ok' : (s.count >= 2 ? 'warn' : ''),
          };
        }),
      });
    }

    this.setData({
      subjectId, layer: 'subject',
      subjectTitle: (subj ? subj.name : subjectId) + ' · 共 ' + n + ' 个知识点',
      groups,
    });
  },

  // 知识点 → 独立知识点分析页；无记录只提示，不跳空页（与网页版一致）
  onKp(e) {
    const d = e.currentTarget.dataset;
    if (!Number(d.count)) {
      wx.showToast({ title: '这个知识点还没有错题记录', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: '/pages/kpa/kpa?kp=' + encodeURIComponent(d.id) });
  },
});
