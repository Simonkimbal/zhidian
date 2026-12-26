const theme = require('../../utils/theme');
const store = require('../../utils/store');
const model = require('../../utils/model');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    session: null, current: null, progress: '', picked: [], pickedMap: {},
    verdict: '', submitted: false, loading: false,
  },

  onLoad() {
    const s = wx.getStorageSync('zd_topic_session');
    if (!s || !s.qs || !s.qs.length) {
      wx.showToast({ title: '自测会话已失效', icon: 'none' });
      setTimeout(function () { wx.navigateBack(); }, 600);
      return;
    }
    this.setData({ session: s });
    this.render();
  },

  render() {
    const s = this.data.session;
    const q = s.qs[s.idx];
    const kp = store.kpById(q.kp);
    this.setData({
      current: q,
      progress: '第 ' + (s.idx + 1) + ' / ' + s.qs.length + ' 题' + (kp ? ' · ' + kp.name : ''),
      picked: [], pickedMap: {}, verdict: '', submitted: false,
    });
  },

  pick(e) {
    if (this.data.submitted) return;
    const i = Number(e.currentTarget.dataset.index);
    const q = this.data.current;
    let picked = this.data.picked.slice();
    if (q.type === '多选') {
      if (picked.indexOf(i) >= 0) picked = picked.filter(function (x) { return x !== i; });
      else picked.push(i);
    } else picked = [i];
    const pickedMap = {};
    picked.forEach(function (x) { pickedMap[x] = true; });
    this.setData({ picked, pickedMap });
  },

  async submit() {
    if (!this.data.picked.length) { wx.showToast({ title: '先选答案', icon: 'none' }); return; }
    this.setData({ loading: true });
    const s = this.data.session;
    const q = this.data.current;
    const letters = this.data.picked.map(function (i) { return String.fromCharCode(65 + i); });
    try {
      const r = await model.judge(q, letters);
      s.results[s.idx] = r;
      s.answers[s.idx] = this.data.picked;
      this.setData({
        session: s, submitted: true, loading: false,
        verdict: (r.ok ? '✓ ' : '✗ ') + r.comment + (r.turn ? ' ' + r.turn : ''),
      });
    } catch (e) {
      this.setData({ loading: false, verdict: (e && e.message) || '判题失败' });
    }
  },

  next() {
    const s = this.data.session;
    s.idx++;
    this.setData({ session: s });
    if (s.idx < s.qs.length) this.render();
    else {
      wx.setStorageSync('zd_topic_session', s);
      wx.redirectTo({ url: '/pages/topic/result' });
    }
  },
});
