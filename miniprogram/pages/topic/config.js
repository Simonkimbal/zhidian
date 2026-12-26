const theme = require('../../utils/theme');
const store = require('../../utils/store');
const D = store.D;
const SUBJECTS = (D.SUBJECTS || []).filter(function (s) { return s.active !== false; });
const GRADES = ['', '高一上', '高一下'];
const COUNTS = [1, 3, 5, 10, 20];

const EXTRA_BANK = [
  { kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '选择', stem: '解不等式 x² - 5x + 6 < 0，正确的是（　）', options: ['A. 2 < x < 3', 'B. x < 2 或 x > 3', 'C. x > 3', 'D. x < 2'], answer: 'A', cause: 'concept', turn: '先分解因式，再看开口方向取中间。', analysis: '(x-2)(x-3)<0，取两根之间。' },
  { kp: 'MATH.H1.FUN.002', subject: 'MATH', type: '选择', stem: '函数 f(x)=x²-4x+5 的最小值是（　）', options: ['A. 0', 'B. 1', 'C. 2', 'D. 5'], answer: 'B', cause: 'calc', turn: '配方写成顶点式。', analysis: 'f(x)=(x-2)²+1，最小值 1。' },
  { kp: 'MATH.H1.TRI.001', subject: 'MATH', type: '选择', stem: '已知 sinα=1/2 且 α 为锐角，则 α=（　）', options: ['A. 30°', 'B. 45°', 'C. 60°', 'D. 90°'], answer: 'A', cause: 'concept', turn: '记特殊角的正弦值。', analysis: 'sin30°=1/2。' },
  { kp: 'PHYS.H1.KIN.003', subject: 'PHYS', type: '选择', stem: '关于加速度，下列说法正确的是（　）', options: ['A. 速度大加速度一定大', 'B. 速度变化快加速度大', 'C. 速度为零加速度必为零', 'D. 加速度是标量'], answer: 'B', cause: 'concept', turn: '加速度描述速度变化的快慢。', analysis: 'a=Δv/Δt，与速度大小无关。' },
  { kp: 'MATH.H1.ALG.004', subject: 'MATH', type: '多选', stem: '下列复数为实数的有（　）', options: ['A. 3', 'B. 2i', 'C. -5', 'D. 1+i'], answer: 'AC', cause: 'concept', turn: '虚部为 0 的复数是实数。', analysis: '3 与 -5 虚部为 0。' },
];

Page({
  data: {
    themeStyle: theme.rootStyle(),
    gradeNames: ['全部学年段', '高一上学期', '高一下学期'],
    subjectNames: ['全部学科'].concat(SUBJECTS.map(function (s) { return s.name; })),
    kpNames: ['全部知识点'],
    countNames: COUNTS.map(function (n) { return n + ' 题'; }),
    gradeIndex: 0, subjectIndex: 0, kpIndex: 0, countIndex: 1,
    types: [{ id: '选择', name: '单项选择', on: true }, { id: '多选', name: '多项选择', on: true }],
    kpIds: [''],
  },

  onGrade(e) { this.setData({ gradeIndex: Number(e.detail.value) }, this.renderKps); },
  onSubject(e) { this.setData({ subjectIndex: Number(e.detail.value) }, this.renderKps); },
  onCount(e) { this.setData({ countIndex: Number(e.detail.value) }); },
  toggleType(e) {
    const i = Number(e.currentTarget.dataset.index);
    const types = this.data.types.map(function (t, idx) { return idx === i ? Object.assign({}, t, { on: !t.on }) : t; });
    this.setData({ types });
  },
  onKp(e) { this.setData({ kpIndex: Number(e.detail.value) }); },

  renderKps() {
    const grade = GRADES[this.data.gradeIndex];
    const subject = this.data.subjectIndex > 0 ? SUBJECTS[this.data.subjectIndex - 1].id : '';
    const kps = (D.KNOWLEDGE || []).filter(function (k) {
      if (subject && k.id.indexOf(subject + '.') !== 0) return false;
      if (grade && k.grade !== grade) return false;
      return true;
    });
    this.setData({
      kpIds: [''].concat(kps.map(function (k) { return k.id; })),
      kpNames: ['全部知识点'].concat(kps.map(function (k) { return k.name; })),
      kpIndex: 0,
    });
  },

  start() {
    const grade = GRADES[this.data.gradeIndex];
    const subject = this.data.subjectIndex > 0 ? SUBJECTS[this.data.subjectIndex - 1].id : '';
    const kp = this.data.kpIds[this.data.kpIndex] || '';
    const count = COUNTS[this.data.countIndex];
    const types = this.data.types.filter(function (t) { return t.on; }).map(function (t) { return t.id; });
    if (!types.length) { wx.showToast({ title: '至少选一种题型', icon: 'none' }); return; }
    const bank = [];
    (D.QUESTIONS || []).forEach(function (q) {
      bank.push({ kp: q.kp, subject: q.kp.split('.')[0], type: q.type, stem: q.stem, options: q.options || [], answer: q.answer, cause: q.errCause || 'concept', turn: q.turn, analysis: q.analysis });
    });
    EXTRA_BANK.forEach(function (q) { bank.push(q); });
    const pool = bank.filter(function (q) {
      const node = store.kpById(q.kp);
      const g = node ? node.grade : '';
      const sub = q.subject || (q.kp ? q.kp.split('.')[0] : '');
      if (grade && g !== grade) return false;
      if (subject && sub !== subject) return false;
      if (kp && q.kp !== kp) return false;
      if (types.indexOf(q.type) < 0) return false;
      return true;
    });
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    if (!pool.length) { wx.showToast({ title: '这个范围内没有题，换个条件', icon: 'none' }); return; }
    const qs = pool.slice(0, count);
    wx.setStorageSync('zd_topic_session', {
      qs, idx: 0, answers: [], results: [],
      cfg: { grade, subject, kp, count, types },
    });
    wx.navigateTo({ url: '/pages/topic/run' });
  },
});
