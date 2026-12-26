const theme = require('../../utils/theme');
const store = require('../../utils/store');
const jump = require('../../utils/jump');
const D = store.D;
const SUBJECTS = (D.SUBJECTS || []).filter(function (s) { return s.active !== false; });
const CAUSES = D.CAUSES || [];
const KPS = (D.KNOWLEDGE || []).concat(D.KP_LEAVES || []);

Page({
  data: {
    themeStyle: theme.rootStyle(),
    keyword: '', subjectIndex: 0, kpIndex: 0, causeIndex: 0, onlyPriority: false,
    subjectNames: ['全部学科'].concat(SUBJECTS.map(function (s) { return s.name; })),
    kpNames: ['全部知识点'].concat(KPS.map(function (k) { return k.name; })),
    causeNames: ['全部错因'].concat(CAUSES.map(function (c) { return c.name; })),
    list: [],
    jumpFilter: null, filterLabel: '',
  },

  async onShow() {
    this.setData({ themeStyle: theme.rootStyle() });
    const app = getApp();
    await app.ready();
    // 学情图表点进来的筛选条件：tabBar 页不能带 query，故走本地缓存交接
    const f = jump.takeWrongbookJump();
    if (f) this.setData({ jumpFilter: f, filterLabel: f.label || '' });
    this.render();
  },

  render() {
    const s = this.data;
    const jf = s.jumpFilter || {};
    const filter = { keyword: s.keyword };
    if (s.subjectIndex > 0) filter.subject = SUBJECTS[s.subjectIndex - 1].id;
    if (s.causeIndex > 0) filter.cause = CAUSES[s.causeIndex - 1].id;
    const kpFilter = s.kpIndex > 0 ? KPS[s.kpIndex - 1].id : '';

    const entries = store.wrongbook(filter).map(function (d) {
      return { d: d, day: store.dayKey(d.capturedAt) };
    });

    // 按日期跳转时包含当天生成的训练题（与网页版 includePractice 同口径）
    if (jf.includePractice && jf.date && !filter.cause) {
      const st = store.getState();
      const seen = {};
      entries.forEach(function (x) { seen[x.d.qid] = true; });
      st.events.forEach(function (ev) {
        if (ev.e !== 'practice_started' || !ev.qid) return;
        if (store.dayKey(ev.t) !== jf.date) return;
        if (seen[ev.qid]) return;
        const d = store.questionDetail(ev.qid);
        if (!d) return;
        entries.push({ d: d, day: store.dayKey(ev.t) });
        seen[ev.qid] = true;
      });
    }

    const list = entries.filter(function (x) {
      if (kpFilter && x.d.q.kp !== kpFilter) return false;
      if (jf.kp && x.d.q.kp !== jf.kp) return false;
      if (jf.date && x.day !== jf.date) return false;
      if (jf.cause && x.d.cause !== jf.cause) return false;
      if (s.onlyPriority && !x.d.priority) return false;
      return true;
    }).map(function (x) {
      return {
        qid: x.d.qid, stem: x.d.q.stem, kp: x.d.kpLabel, cause: x.d.causeLabel,
        subject: x.d.subjectLabel, date: x.day,
        priority: x.d.priority, options: x.d.q.options || [],
      };
    });
    this.setData({ list });
  },

  clearFilter() {
    this.setData({ jumpFilter: null, filterLabel: '' });
    this.render();
  },

  onKeyword(e) { this.setData({ keyword: e.detail.value }, this.render); },
  onSubject(e) { this.setData({ subjectIndex: Number(e.detail.value) }, this.render); },
  onKp(e) { this.setData({ kpIndex: Number(e.detail.value) }, this.render); },
  onCause(e) { this.setData({ causeIndex: Number(e.detail.value) }, this.render); },
  togglePriority() { this.setData({ onlyPriority: !this.data.onlyPriority }, this.render); },
  goDetail(e) {
    wx.navigateTo({ url: '/pages/question/detail?id=' + e.currentTarget.dataset.id });
  },
  goCapture() { wx.navigateTo({ url: '/pages/capture/capture' }); },
});
