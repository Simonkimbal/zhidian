const theme = require('../../utils/theme');
const store = require('../../utils/store');

Page({
  data: {
    themeStyle: theme.rootStyle(),
    rate: 0, right: 0, total: 0, comment: '', topKp: '无', topCause: '无', review: [],
  },

  onLoad() {
    const s = wx.getStorageSync('zd_topic_session');
    if (!s || !s.qs) return;
    const total = s.qs.length;
    const right = s.results.filter(function (r) { return r && r.ok; }).length;
    const wrong = [];
    const review = [];
    const kpCount = {}, causeCount = {};
    s.qs.forEach(function (q, i) {
      const r = s.results[i] || {};
      review.push({
        idx: i, ok: !!r.ok, stem: q.stem,
        kp: store.kpLabel(q), verdict: r.ok ? '答对' : '答错',
      });
      if (!r.ok) {
        wrong.push(q);
        if (q.kp) kpCount[q.kp] = (kpCount[q.kp] || 0) + 1;
        if (q.cause) causeCount[q.cause] = (causeCount[q.cause] || 0) + 1;
      }
    });
    function top(map, namer) {
      const keys = Object.keys(map).sort(function (a, b) { return map[b] - map[a]; });
      return keys.length ? namer(keys[0]) : '无';
    }
    const rate = total ? Math.round(right / total * 100) : 0;
    const comment = rate >= 80 ? '掌握得不错，继续保持。' :
      rate >= 50 ? '基础尚可，错的部分针对性练一练。' :
        '这次错得较多，建议先看线索栏逐题订正，再回错题本重做。';
    this.setData({
      rate, right, total, comment,
      topKp: top(kpCount, function (k) { const n = store.kpById(k); return n ? n.name : k; }),
      topCause: top(causeCount, function (c) { return store.causeLabel(c); }),
      review,
    });

    if (!s.finished) {
      wrong.forEach(function (q) {
        const qid = store.addQuestion(Object.assign({}, q, {
          id: null, source: '专题自测', capturedAt: Date.now(),
          myAnswer: (s.answers[s.qs.indexOf(q)] || []).map(function (i) { return String.fromCharCode(65 + i); }).join(''),
        }));
        s.qs[s.qs.indexOf(q)]._bookId = qid;
      });
      store.append('topic_done', { count: total, right, rate, grade: s.cfg.grade, subject: s.cfg.subject, kp: s.cfg.kp });
      s.finished = true;
      wx.setStorageSync('zd_topic_session', s);
      this.setData({ review: s.qs.map(function (q, i) {
        const r = s.results[i] || {};
        return { idx: i, ok: !!r.ok, stem: q.stem, kp: store.kpLabel(q), verdict: r.ok ? '答对' : '答错', qid: q._bookId || '' };
      }) });
    }
  },

  openReview(e) {
    const item = this.data.review[Number(e.currentTarget.dataset.index)];
    if (item.qid) wx.navigateTo({ url: '/pages/question/detail?id=' + item.qid });
    else wx.showModal({ title: '第 ' + (item.idx + 1) + ' 题', content: '这道题答对了。' + (item.stem || ''), showCancel: false });
  },
  goHome() { wx.switchTab({ url: '/pages/home/home' }); },
  again() { wx.redirectTo({ url: '/pages/topic/config' }); },
});
