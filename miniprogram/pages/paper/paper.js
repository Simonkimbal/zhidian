const theme = require('../../utils/theme');
const store = require('../../utils/store');
const D = store.D;
const SUBJECTS = (D.SUBJECTS || []).filter(function (s) { return s.active !== false; });
const GRADES = [{ id: '高一上', name: '高一上学期' }, { id: '高一下', name: '高一下学期' }];
const TYPES = [
  { key: '选择', name: '单项选择题', def: 3 },
  { key: '多选', name: '多项选择题', def: 2 },
  { key: '填空', name: '填空题', def: 2 },
  { key: '解答', name: '解答题', def: 1 },
];
const EXTRA = [
  { qid: 'PX1', kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '选择', stem: '不等式 2x-4>0 的解集是（　）', options: ['A. x>2', 'B. x<2', 'C. x>-2', 'D. x<-2'], answer: 'A' },
  { qid: 'PX2', kp: 'MATH.H1.ALG.004', subject: 'MATH', type: '多选', stem: '下列各数为实数的有（　）', options: ['A. 2', 'B. 3i', 'C. -1', 'D. 1+2i'], answer: 'AC' },
  { qid: 'PX3', kp: 'MATH.H1.FUN.001', subject: 'MATH', type: '填空', stem: '函数 f(x)=√(x-3) 的定义域为 ______。', answer: 'x≥3' },
  { qid: 'PX4', kp: 'MATH.H1.FUN.002', subject: 'MATH', type: '解答', stem: '求函数 f(x)=x²-2x+3 的最小值，并写出取最小值时的 x。', answer: '最小值 2，x=1' },
  { qid: 'PX5', kp: 'PHYS.H1.KIN.002', subject: 'PHYS', type: '填空', stem: '速度是 ______ 量（填“矢”或“标”）。', answer: '矢' },
];

Page({
  data: {
    themeStyle: theme.rootStyle(),
    gradeIndex: 0, subjectIndex: 0, kpIndex: 0,
    gradeNames: GRADES.map(function (g) { return g.name; }),
    subjectNames: SUBJECTS.map(function (s) { return s.name; }),
    kpNames: ['全部知识点'], kpIds: [''],
    types: TYPES.map(function (t) { return { key: t.key, name: t.name, count: t.def }; }),
    paper: null, fileName: '', filePath: '', paperStat: '',
    openCascade: '',
  },

  onLoad() { this.renderKps(); this.updateStat(); },

  toggleCascade(e) {
    const key = e.currentTarget.dataset.cascade;
    this.setData({ openCascade: this.data.openCascade === key ? '' : key });
  },
  pickGrade(e) { this.setData({ gradeIndex: Number(e.currentTarget.dataset.index), openCascade: '', paper: null }, this.renderKps); },
  pickSubject(e) { this.setData({ subjectIndex: Number(e.currentTarget.dataset.index), openCascade: '', paper: null }, this.renderKps); },
  pickKp(e) { this.setData({ kpIndex: Number(e.currentTarget.dataset.index), openCascade: '', paper: null }, this.updateStat); },
  updateStat() {
    const total = this.data.types.reduce(function (a, t) { return a + t.count; }, 0);
    this.setData({ paperStat: '共 ' + total + ' 题 · 选择题 ' + this.data.types[0].count + ' / 多选 ' + this.data.types[1].count + ' / 填空 ' + this.data.types[2].count + ' / 解答 ' + this.data.types[3].count });
  },
  renderKps() {
    const grade = GRADES[this.data.gradeIndex].id;
    const subject = SUBJECTS[this.data.subjectIndex].id;
    const kps = (D.KNOWLEDGE || []).filter(function (k) {
      return k.id.indexOf(subject + '.') === 0 && k.grade === grade;
    });
    this.setData({
      kpIds: [''].concat(kps.map(function (k) { return k.id; })),
      kpNames: ['全部知识点'].concat(kps.map(function (k) { return k.name; })),
      kpIndex: 0,
    }, this.updateStat);
  },

  step(e) {
    const i = Number(e.currentTarget.dataset.index), d = Number(e.currentTarget.dataset.d);
    const types = this.data.types.map(function (t, idx) {
      if (idx !== i) return t;
      return Object.assign({}, t, { count: Math.max(0, Math.min(20, t.count + d)) });
    });
    this.setData({ types, paper: null }, this.updateStat);
  },

  build() {
    const grade = GRADES[this.data.gradeIndex].id;
    const subject = SUBJECTS[this.data.subjectIndex].id;
    const kp = this.data.kpIds[this.data.kpIndex] || '';
    const bank = [];
    (D.QUESTIONS || []).forEach(function (q) {
      bank.push({ qid: q.id, kp: q.kp, subject: q.kp.split('.')[0], type: q.type, stem: q.stem, options: q.options || [], answer: q.answer });
    });
    EXTRA.forEach(function (q) { bank.push(q); });
    const sections = [];
    let no = 1;
    this.data.types.forEach(function (t) {
      const pool = bank.filter(function (q) {
        if (q.type !== t.key || q.subject !== subject) return false;
        const node = store.kpById(q.kp);
        if (!node || node.grade !== grade) return false;
        if (kp && q.kp !== kp) return false;
        return true;
      });
      const items = [];
      for (let i = 0; i < t.count; i++) {
        const q = pool[i % (pool.length || 1)];
        if (!q) break;
        items.push({ no: no++, stem: q.stem, options: q.options || [], answer: q.answer });
      }
      if (items.length) sections.push({ name: t.name, items });
    });
    if (!no || !sections.length) {
      wx.showToast({ title: '这个范围内组不出题', icon: 'none' });
      return;
    }
    const subjectName = SUBJECTS[this.data.subjectIndex].name;
    const paper = {
      title: '知点 · ' + subjectName + '专题卷',
      meta: grade + ' · ' + subjectName + ' · ' + (kp ? store.kpLabel({ kp }) : '全部知识点'),
      sections,
    };
    const html = this.makeHtml(paper);
    const fileName = '知点试卷-' + subjectName + '-' + store.dayKey(Date.now()) + '.html';
    this.setData({ paper, fileName, html });
  },

  makeHtml(paper) {
    let body = '<h1>' + paper.title + '</h1><p>' + paper.meta + '</p>';
    paper.sections.forEach(function (s) {
      body += '<h2>' + s.name + '</h2>';
      s.items.forEach(function (q) {
        body += '<p>' + q.no + '. ' + q.stem.replace(/\n/g, '<br/>') + '</p>';
        (q.options || []).forEach(function (o) { body += '<p style="margin-left:2em">' + o + '</p>'; });
      });
    });
    body += '<h2>参考答案</h2>';
    paper.sections.forEach(function (s) {
      s.items.forEach(function (q) { body += '<p>' + q.no + '. ' + q.answer + '</p>'; });
    });
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + paper.title + '</title>' +
      '<style>body{font-family:serif;padding:40px;line-height:1.8}h1{text-align:center}h2{margin-top:28px}</style>' +
      '</head><body>' + body + '</body></html>';
  },

  saveFile() {
    if (!this.data.html) return;
    const path = wx.env.USER_DATA_PATH + '/' + this.data.fileName;
    try {
      wx.getFileSystemManager().writeFileSync(path, this.data.html, 'utf8');
      this.setData({ filePath: path });
      wx.showToast({ title: '试卷已保存到本机' });
    } catch (e) { wx.showToast({ title: '保存失败', icon: 'none' }); }
  },

  shareFile() {
    if (!this.data.filePath) { this.saveFile(); }
    const path = this.data.filePath || (wx.env.USER_DATA_PATH + '/' + this.data.fileName);
    if (wx.shareFileMessage) {
      wx.shareFileMessage({ filePath: path, success() {}, fail() { wx.showToast({ title: '未选择聊天', icon: 'none' }); } });
    } else {
      wx.showToast({ title: '请用保存后转发', icon: 'none' });
    }
  },

  printPaper() {
    wx.showModal({
      title: '打印试卷', content: '小程序内请通过「转发文件」发给电脑或微信文件传输助手，再用电脑打开打印。',
      showCancel: false,
    });
  },
});
