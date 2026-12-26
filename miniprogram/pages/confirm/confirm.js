const theme = require('../../utils/theme');
const store = require('../../utils/store');
const D = store.D;

const SUBJECTS = (D.SUBJECTS || []).filter(function (s) { return s.active !== false; });
const TYPES = (D.TYPES || []).map(function (t) { return { id: t.value, name: t.name }; });
const CAUSES = D.CAUSES || [];

function findIndex(list, id, fallback) {
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return i;
  return fallback || 0;
}

Page({
  data: {
    themeStyle: theme.rootStyle(),
    questions: [],
    current: 0,
    kpNames: [],
    kpIds: [],
    subjectNames: [],
    typeNames: [],
    causeNames: [],
    kpIndex: 0,
    subjectIndex: 0,
    typeIndex: 0,
    causeIndex: 0,
    myAnswer: '',
    editing: null,
  },

  onLoad() {
    let qs = [];
    try { qs = wx.getStorageSync('zd_pending_questions') || []; } catch (e) {}
    if (!qs.length) {
      wx.showToast({ title: '没有待确认的题目', icon: 'none' });
      setTimeout(function () { wx.navigateBack(); }, 600);
    }
    qs = qs.map(function (q, i) {
      return Object.assign({ no: i + 1, selected: i === 0 }, q);
    });
    const kps = D.KNOWLEDGE || [];
    this.setData({
      questions: qs,
      kpNames: ['请选择知识点'].concat(kps.map(function (k) { return k.name; })),
      kpIds: [''].concat(kps.map(function (k) { return k.id; })),
      subjectNames: SUBJECTS.map(function (s) { return s.name; }),
      typeNames: TYPES.map(function (t) { return t.name; }),
      causeNames: CAUSES.map(function (c) { return c.name; }),
    });
    this.applyCurrent(0);
  },

  applyCurrent(index) {
    const q = this.data.questions[index] || {};
    this.setData({
      current: index,
      kpIndex: findIndex(this.data.kpIds, q.kp, 0),
      subjectIndex: findIndex(SUBJECTS, q.subject, 0),
      typeIndex: findIndex(TYPES, q.type, 0),
      causeIndex: findIndex(CAUSES, q.cause, 0),
      myAnswer: q.myAnswer || '',
    });
  },

  selectQuestion(e) {
    const i = Number(e.currentTarget.dataset.index);
    const qs = this.data.questions.map(function (q, idx) { return Object.assign({}, q, { selected: idx === i }); });
    this.setData({ questions: qs });
    this.applyCurrent(i);
  },

  onKp(e) { this.setData({ kpIndex: Number(e.detail.value) }); },
  onSubject(e) { this.setData({ subjectIndex: Number(e.detail.value) }); },
  onType(e) { this.setData({ typeIndex: Number(e.detail.value) }); },
  onCause(e) { this.setData({ causeIndex: Number(e.detail.value) }); },
  onAnswer(e) { this.setData({ myAnswer: e.detail.value }); },

  saveOne() {
    const q = this.data.questions[this.data.current];
    if (!q) return;
    if (!this.data.kpIndex) {
      wx.showToast({ title: '请选择知识点', icon: 'none' });
      return;
    }
    const merged = Object.assign({}, q, {
      kp: this.data.kpIds[this.data.kpIndex],
      subject: SUBJECTS[this.data.subjectIndex].id,
      type: TYPES[this.data.typeIndex].id,
      cause: CAUSES[this.data.causeIndex].id,
      myAnswer: this.data.myAnswer,
      source: q.source || '拍照录入',
      capturedAt: Date.now(),
    });
    const qid = store.addQuestion(merged);
    store.append('answer_shown', { qid, note: q.idea || '' });
    wx.removeStorageSync('zd_pending_questions');
    wx.redirectTo({ url: '/pages/question/detail?id=' + qid });
  },

  saveAll() {
    const self = this;
    let count = 0;
    this.data.questions.forEach(function (q) {
      const merged = Object.assign({}, q, {
        kp: q.kp && q.kp !== 'MATH.H1.ALG.001' ? q.kp : self.data.kpIds[self.data.kpIndex],
        subject: q.subject || SUBJECTS[self.data.subjectIndex].id,
        type: q.type || TYPES[self.data.typeIndex].id,
        cause: q.cause || CAUSES[self.data.causeIndex].id,
        source: q.source || '拍照录入',
        capturedAt: Date.now(),
      });
      store.addQuestion(merged);
      count++;
    });
    wx.removeStorageSync('zd_pending_questions');
    wx.showToast({ title: '已录入 ' + count + ' 题' });
    setTimeout(function () { wx.switchTab({ url: '/pages/home/home' }); }, 700);
  },
});
