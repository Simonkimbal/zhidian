const theme = require('../../utils/theme');
const store = require('../../utils/store');
const core = require('../../utils/insight-core');
const colors = require('../../utils/chart-colors');
const jump = require('../../utils/jump');

const BAR_W = 40, GAP = 22, LEFT = 34, RIGHT = 12;
const PLOT_H = 130, BASE_Y = 162, H = 194;
const PIE_SIZE = 180, PIE_C = 90, PIE_R = 46, PIE_SW = 24;

function dateLabel(key) {
  const p = String(key).split('-');
  return Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日';
}
function dec(v) {
  try { return decodeURIComponent(v || ''); } catch (e) { return v || ''; }
}

Page({
  data: {
    themeStyle: theme.rootStyle(),
    kpId: '', kpName: '',
    bars: [], barWidth: 300, grid: [],
    pieParts: [], pieTotal: 0,
  },
  _pieSegs: [],

  async onLoad(options) {
    this.setData({ kpId: dec(options.kp) });
  },

  async onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    this.render();
  },

  render() {
    const st = store.getState();
    const kpId = this.data.kpId;
    const kp = store.kpById(kpId);
    const kpName = kp ? kp.name : kpId;
    const series = core.kpDailySeries(st, kpId);

    const maxTotal = series.reduce(function (a, d) { return Math.max(a, d.total); }, 1);
    const top = Math.max(4, Math.ceil(maxTotal / 2) * 2);
    const unit = PLOT_H / top;
    const W = Math.max(300, LEFT + series.length * (BAR_W + GAP) + RIGHT);
    const grid = [];
    for (let v = 0; v <= top; v += 2) grid.push({ v: v, y: BASE_Y - v * unit });

    const bars = series.map(function (d, i) {
      const x = LEFT + GAP / 2 + i * (BAR_W + GAP);
      let y = BASE_Y;
      const segs = [];
      [
        ['captured', d.captured, colors.resolve('var(--ch-captured)')],
        ['ok', d.ok, colors.resolve('var(--ch-ok)')],
        ['ng', d.ng, colors.resolve('var(--ch-ng)')],
      ].forEach(function (seg) {
        if (!seg[1]) return;
        const h = seg[1] * unit;
        y -= h;
        segs.push({ y: y, h: h, color: seg[2], n: seg[1] });
      });
      const p = d.date.split('-');
      return {
        date: d.date, total: d.total, x: x, left: x, segs: segs,
        dateText: Number(p[1]) + '-' + Number(p[2]),
        label: kpName + ' · ' + dateLabel(d.date) + ' 录入与生成（含训练题，共 ' + d.total + ' 道）',
      };
    });

    const pie = core.kpCausePie(st, kpId);
    const pieParts = pie.parts.map(function (p) {
      return Object.assign({}, p, { color: colors.resolve(p.color) });
    });
    this._pieSegs = [];

    this.setData({ kpName, bars, barWidth: W, grid, pieParts, pieTotal: pie.total }, function () {
      this.drawBars();
      this.drawPie();
    });
  },

  drawBars() {
    const self = this;
    const query = wx.createSelectorQuery().in(this);
    query.select('#barChart').fields({ node: true, size: true }).exec(function (res) {
      if (!res || !res[0] || !res[0].node) return;
      const canvas = res[0].node, ctx = canvas.getContext('2d');
      const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2;
      canvas.width = self.data.barWidth * dpr;
      canvas.height = H * dpr;
      ctx.scale(dpr, dpr);

      ctx.lineWidth = 1;
      ctx.strokeStyle = '#c3c8ce';
      self.data.grid.forEach(function (g) {
        ctx.beginPath();
        ctx.moveTo(LEFT, g.y);
        ctx.lineTo(self.data.barWidth - RIGHT, g.y);
        ctx.stroke();
        ctx.font = '13px sans-serif';
        ctx.fillStyle = '#4c545e';
        ctx.textAlign = 'right';
        ctx.fillText(String(g.v), LEFT - 7, g.y + 4);
      });

      self.data.bars.forEach(function (b) {
        b.segs.forEach(function (s) {
          ctx.fillStyle = s.color;
          ctx.fillRect(b.x, s.y, BAR_W, s.h);
          if (s.h >= 15) {
            ctx.font = '12px sans-serif';
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.fillText(String(s.n), b.x + BAR_W / 2, s.y + s.h / 2 + 4);
          }
        });
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#2b2a26';
        ctx.fillText(String(b.total), b.x + BAR_W / 2, BASE_Y - PLOT_H - 12);
        ctx.fillStyle = '#4c545e';
        ctx.fillText(b.dateText, b.x + BAR_W / 2, BASE_Y + 18);
      });
    });
  },

  drawPie() {
    const self = this;
    const query = wx.createSelectorQuery().in(this);
    query.select('#causePie').fields({ node: true, size: true }).exec(function (res) {
      if (!res || !res[0] || !res[0].node) return;
      const canvas = res[0].node, ctx = canvas.getContext('2d');
      const dpr = (wx.getWindowInfo ? wx.getWindowInfo().pixelRatio : 2) || 2;
      canvas.width = PIE_SIZE * dpr;
      canvas.height = PIE_SIZE * dpr;
      ctx.scale(dpr, dpr);
      const total = self.data.pieTotal;
      ctx.lineWidth = PIE_SW;
      if (!total) {
        ctx.beginPath();
        ctx.arc(PIE_C, PIE_C, PIE_R, 0, Math.PI * 2);
        ctx.strokeStyle = '#c3c8ce';
        ctx.stroke();
        return;
      }
      const CIRC = 2 * Math.PI * PIE_R;
      let offset = 0;
      self._pieSegs = [];
      self.data.pieParts.forEach(function (p) {
        const len = CIRC * p.count / total;
        const start = -Math.PI / 2 + offset / CIRC * Math.PI * 2;
        const end = start + len / CIRC * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(PIE_C, PIE_C, PIE_R, start, end);
        ctx.strokeStyle = p.color;
        ctx.stroke();
        self._pieSegs.push({ id: p.id, start: start, end: end });
        offset += len;
      });
      ctx.font = '12px sans-serif';
      ctx.fillStyle = '#4c545e';
      ctx.textAlign = 'center';
      ctx.fillText('错因', PIE_C, PIE_C - 4);
      ctx.font = '600 15px sans-serif';
      ctx.fillStyle = '#2b2a26';
      ctx.fillText(total + ' 道', PIE_C, PIE_C + 15);
    });
  },

  // 柱状图某天 → 错题本：知识点 + 日期 + 含训练题
  onBar(e) {
    const d = e.currentTarget.dataset;
    jump.jumpToWrongbook({
      label: d.label, kp: this.data.kpId, date: d.date, includePractice: true,
    });
  },

  // 环饼整段可点：按落点角度命中（与网页版 pie-seg 点击等价）
  onPieTap(e) {
    if (!this._pieSegs.length) return;
    const x = e.detail.x - PIE_C, y = e.detail.y - PIE_C;
    const dist = Math.sqrt(x * x + y * y);
    if (dist < PIE_R - PIE_SW || dist > PIE_R + PIE_SW) return;
    let ang = Math.atan2(y, x);
    if (ang < -Math.PI / 2) ang += Math.PI * 2;
    const seg = this._pieSegs.filter(function (s) { return ang >= s.start && ang < s.end; })[0];
    if (!seg) return;
    const p = this.data.pieParts.filter(function (x2) { return x2.id === seg.id; })[0];
    this.gotoCause(seg.id, p ? p.name : seg.id);
  },

  // 图例点击 → 错题本：知识点 + 错因
  onCause(e) {
    this.gotoCause(e.currentTarget.dataset.id, e.currentTarget.dataset.name);
  },

  gotoCause(causeId, causeName) {
    const label = this.data.kpName + ' · ' + causeName + '（共 ' +
      (this.data.pieParts.filter(function (p) { return p.id === causeId; })[0] || {}).count + ' 道）';
    jump.jumpToWrongbook({
      label, kp: this.data.kpId, cause: causeId,
    });
  },
});
