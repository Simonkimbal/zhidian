/* 知点 · 演示数据注入（原产品 state 结构）
 * 把各阶段测试样例转成 core.js 的 zhidian_v1 state，让首页/错题本/学情开箱有数据。
 * 只在 localStorage 无 'zhidian_v1' 时注入；提供 window.ZD_DEMO.reset() 重置。
 * 注意：本文件在 core.js 之前加载，直接写 localStorage，不依赖 ZD API。
 */
(function (root) {
  'use strict';
  var KEY = 'zhidian_v1';

  function ls() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('__zd_p__', '1'); localStorage.removeItem('__zd_p__');
        return localStorage;
      }
    } catch (e) {}
    var m = {};
    return { getItem: function (k) { return k in m ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } };
  }
  var storage = ls();

  function build() {
    var now = Date.now(), DAY = 86400000;
    // 上限：不早于本月 1 号，保证首页「本月错题」统计有数据（跨月边界兼容）
    var monthStart = new Date(now); monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    var floor = monthStart.getTime();
    var ago = function (d) { return Math.max(floor + 1000, now - d * DAY); };
    var q = function (o) { return Object.assign({ source: '拍照', capturedAt: now }, o); };

    return {
      v: 1,
      profile: { name: '追风少年', stage: '高一下学期', age: null, guardianConsent: true },
      settings: { theme: 'auto', skin: 'paper', aiMode: null, aiModeExplicit: false, motion: null, contrast: false },
      customCauses: [], customKps: [], knowledgeExt: [],
      /* 题目快照：用真实 kp id，保证错题本/学情归类正确 */
      questions: {
        C1001: q({ id: 'C1001', kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '选择',
          stem: '解一元二次不等式 x²-2x-3>0，正确的解集是',
          options: ['x<-1 或 x>3', '-1<x<3', 'x>3', 'x<-1'],
          answer: 'x<-1 或 x>3', cause: 'concept',
          turn: '先分解因式，再看开口方向', analysis: '(x-3)(x+1)>0，两根 -1 与 3，开口向上取两边。',
          hints: ['先把左边因式分解', '注意不等号方向与开口'],
          keyStep: { prompt: '写出因式分解结果', kw: ['x<-1', 'x>3'] },
          capturedAt: ago(6), figureKey: 'FIG-C1001', pageFigureKey: 'PAGE-C1001' }),
        C1002: q({ id: 'C1002', kp: 'MATH.H1.FUN.002', subject: 'MATH', type: '选择',
          stem: '函数 f(x)=x²-2x+3 的最小值是',
          options: ['1', '2', '3', '4'], answer: '2', cause: 'calc',
          turn: '配方法写成顶点式', analysis: 'f(x)=(x-1)²+2，顶点 (1,2)，最小值 2。',
          hints: ['试试配平方'], keyStep: { prompt: '写出顶点式', kw: ['2', 'x=1'] },
          capturedAt: ago(5) }),
        C1003: q({ id: 'C1003', kp: 'MATH.H1.TRI.001', subject: 'MATH', type: '解答',
          stem: '已知 sinα=3/5，α 在第二象限，求 cosα',
          answer: '-4/5', cause: 'concept',
          analysis: '第二象限余弦为负，cosα=-√(1-9/25)=-4/5。',
          keyPoints: [{ k: '符号判断', kw: ['负', '-'] }, { k: '计算结果', kw: ['4/5'] }],
          capturedAt: ago(4) }),
        C1004: q({ id: 'C1004', kp: 'MATH.H1.ALG.003', subject: 'MATH', type: '选择',
          stem: '复数 z=(1+i)/(1-i) 的实部是',
          options: ['0', '1', '-1', '2'], answer: '0', cause: 'calc',
          analysis: '分子分母同乘 (1+i)：(1+i)²/2 = 2i/2 = i，实部为 0。',
          keyStep: { prompt: '写出化简结果', kw: ['i', '0'] }, capturedAt: ago(3) }),
        C1005: q({ id: 'C1005', kp: 'MATH.H1.FUN.001', subject: 'MATH', type: '选择',
          stem: '函数 f(x)=√(x-1) 的定义域是',
          options: ['x≥1', 'x>1', '全体实数', 'x≤1'], answer: 'x≥1', cause: 'read',
          analysis: '根号内非负：x-1≥0，得 x≥1。',
          keyStep: { prompt: '写出定义域', kw: ['x≥1'] }, capturedAt: ago(2), source: '家长补位' })
      },
      media: {},
      figures: {}, /* 演示不放真实图片，题目文字完整可读；figureKey 指向空时界面回退文字版 */
      events: [
        { t: ago(6), e: 'captured', qid: 'C1001', kp: 'MATH.H1.ALG.002', subject: 'MATH', source: '拍照' },
        { t: ago(6) + 1000, e: 'cause_tagged', qid: 'C1001', cause: 'concept', sub: '' },
        { t: ago(5), e: 'captured', qid: 'C1002', kp: 'MATH.H1.FUN.002', subject: 'MATH', source: '拍照' },
        { t: ago(5) + 1000, e: 'cause_tagged', qid: 'C1002', cause: 'calc', sub: '' },
        { t: ago(4), e: 'captured', qid: 'C1003', kp: 'MATH.H1.TRI.001', subject: 'MATH', source: '拍照' },
        { t: ago(4) + 1000, e: 'cause_tagged', qid: 'C1003', cause: 'concept', sub: '' },
        { t: ago(3), e: 'captured', qid: 'C1004', kp: 'MATH.H1.ALG.003', subject: 'MATH', source: '拍照' },
        { t: ago(3) + 1000, e: 'cause_tagged', qid: 'C1004', cause: 'calc', sub: '' },
        { t: ago(2), e: 'captured', qid: 'C1005', kp: 'MATH.H1.FUN.001', subject: 'MATH', source: '家长补位' },
        { t: ago(2) + 1000, e: 'cause_tagged', qid: 'C1005', cause: 'read', sub: '' },
        /* 练习事件：ALG.002 连续三次答对（出栈）；FUN.002 答错打断后再三次 */
        { t: ago(5), e: 'practice_done', qid: 'C1001', kp: 'MATH.H1.ALG.002', ok: true, text: 'x<-1 或 x>3' },
        { t: ago(4), e: 'practice_done', qid: 'C1001', kp: 'MATH.H1.ALG.002', ok: true, text: 'x<-1 或 x>3' },
        { t: ago(3), e: 'practice_done', qid: 'C1001', kp: 'MATH.H1.ALG.002', ok: true, text: 'x<-1 或 x>3' },
        { t: ago(3), e: 'practice_done', qid: 'C1002', kp: 'MATH.H1.FUN.002', ok: false, text: '1' },
        { t: ago(2), e: 'practice_done', qid: 'C1002', kp: 'MATH.H1.FUN.002', ok: true, text: '2' },
        { t: ago(1), e: 'practice_done', qid: 'C1002', kp: 'MATH.H1.FUN.002', ok: true, text: '2' },
        { t: ago(1) + 1000, e: 'practice_done', qid: 'C1002', kp: 'MATH.H1.FUN.002', ok: true, text: '2' },
        { t: ago(2), e: 'quiz_done', stage: '高一下学期', count: 5, right: 3 },
        { t: ago(1), e: 'quiz_done', stage: '高一下学期', count: 5, right: 4 }
      ],
      draft: null, errorLog: []
    };
  }

  function ensure() {
    var raw = storage.getItem(KEY);
    if (raw) return false;
    storage.setItem(KEY, JSON.stringify(build()));
    return true;
  }
  function reset() { storage.setItem(KEY, JSON.stringify(build())); return true; }
  function isDemo() {
    var raw = storage.getItem(KEY);
    if (!raw) return false;
    try { return !!(JSON.parse(raw).profile && JSON.parse(raw).profile.name === '追风少年'); } catch (e) { return false; }
  }

  root.ZD_DEMO = { KEY: KEY, build: build, ensure: ensure, reset: reset, isDemo: isDemo, storage: storage };

  // 在 core.js 读取之前尽早注入（本脚本在 index.html 中排在 data/core 之前）
  ensure();
})(typeof globalThis !== 'undefined' ? globalThis : this);
