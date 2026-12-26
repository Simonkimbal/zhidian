/* 知点 · 专题自测（首页入口）
 * 多维组题 → 依次作答 → 每题 AI 判定（接口预留，未配置则内置确定性判定）→
 * 测评结果（正确率/主要知识点/主要错因）→ 逐题回顾；答错自动录入错题本。
 * 依赖 ZD / ZD_NAV。
 */
(function () {
  'use strict';
  var ZD = window.ZD, D = ZD && ZD.D, NAV = window.ZD_NAV;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  function paint(el, text) {
    if (NAV && NAV.paintStem) NAV.paintStem(el, text); else el.textContent = text;
  }
  if (!ZD || !NAV) return;

  var GRADE_OPTS = [
    { id: '', name: '全部学年段' }, { id: '高一上', name: '高一上学期' }, { id: '高一下', name: '高一下学期' }
  ];
  var SUBJ_OPTS = [{ id: '', name: '全部学科' }].concat(
    (D.SUBJECTS || []).filter(function (s) { return s.active !== false; }).map(function (s) {
      return { id: s.id, name: s.name };
    })
  );
  var DEMO_BANK = [
    { kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '选择', stem: '解不等式 x² - 5x + 6 < 0，正确的是（　）',
      options: ['A. 2 < x < 3', 'B. x < 2 或 x > 3', 'C. x > 3', 'D. x < 2'], answer: 'A', cause: 'concept',
      turn: '先分解因式，再看开口方向取中间。', analysis: '(x-2)(x-3)<0，两根 2、3，开口向上取中间：2<x<3。' },
    { kp: 'MATH.H1.FUN.002', subject: 'MATH', type: '选择', stem: '函数 f(x)=x²-4x+5 的最小值是（　）',
      options: ['A. 0', 'B. 1', 'C. 2', 'D. 5'], answer: 'B', cause: 'calc',
      turn: '配方写成顶点式。', analysis: 'f(x)=(x-2)²+1，最小值 1。' },
    { kp: 'MATH.H1.TRI.001', subject: 'MATH', type: '选择', stem: '已知 sinα=1/2 且 α 为锐角，则 α=（　）',
      options: ['A. 30°', 'B. 45°', 'C. 60°', 'D. 90°'], answer: 'A', cause: 'concept',
      turn: '记特殊角的正弦值。', analysis: 'sin30°=1/2，锐角范围内 α=30°。' },
    { kp: 'PHYS.H1.KIN.003', subject: 'PHYS', type: '选择', stem: '关于加速度，下列说法正确的是（　）',
      options: ['A. 速度大加速度一定大', 'B. 速度变化快加速度大', 'C. 速度为零加速度必为零', 'D. 加速度是标量'],
      answer: 'B', cause: 'concept', turn: '加速度描述速度变化的快慢。',
      analysis: 'a=Δv/Δt，反映速度变化快慢，与速度大小无关，是矢量。' },
    { kp: 'CHEM.H1.ALG.001', subject: 'CHEM', type: '选择', stem: '下列物质属于电解质的是（　）',
      options: ['A. 蔗糖', 'B. 酒精', 'C. 氯化钠', 'D. 二氧化碳'], answer: 'C', cause: 'concept',
      turn: '电解质在水溶液或熔融态能导电。', analysis: 'NaCl 在水溶液或熔融态电离出离子能导电，是电解质。' },
    { kp: 'MATH.H1.ALG.004', subject: 'MATH', type: '多选', stem: '下列复数为实数的有（　）',
      options: ['A. 3', 'B. 2i', 'C. -5', 'D. 1+i'], answer: 'AC', cause: 'concept',
      turn: '虚部为 0 的复数是实数。', analysis: '3 与 -5 虚部为 0，是实数；2i、1+i 虚部非 0。' },
    { kp: 'MATH.H1.FUN.001', subject: 'MATH', type: '选择', stem: '函数 f(x)=√(2-x) 的定义域是（　）',
      options: ['A. x≥2', 'B. x≤2', 'C. x>2', 'D. 全体实数'], answer: 'B', cause: 'read',
      turn: '根号内非负。', analysis: '2-x≥0，得 x≤2。' },
    { kp: 'MATH.H1.ALG.004', subject: 'MATH', type: '选择', stem: '已知 i²=-1，则 (1+i)(1-i)=（　）',
      options: ['A. 0', 'B. 1', 'C. 2', 'D. -1'], answer: 'C', cause: 'calc',
      turn: '用平方差公式。', analysis: '(1+i)(1-i)=1-i²=1-(-1)=2。' }
  ];

  var topicState = null;

  function fillSelect(el, opts) {
    if (!el) return;
    el.innerHTML = opts.map(function (o) {
      return '<option value="' + esc(o.id) + '">' + esc(o.name) + '</option>';
    }).join('');
  }

  function initTopicConfig() {
    fillSelect($('tpGrade'), GRADE_OPTS);
    fillSelect($('tpSubject'), SUBJ_OPTS);
    renderTopicKps();
    if ($('tpSubject')) $('tpSubject').onchange = renderTopicKps;
    if ($('tpGrade')) $('tpGrade').onchange = renderTopicKps;
  }

  function renderTopicKps() {
    var grade = $('tpGrade') ? $('tpGrade').value : '';
    var subject = $('tpSubject') ? $('tpSubject').value : '';
    var opts = [{ id: '', name: '全部知识点' }];
    (D.KNOWLEDGE || []).forEach(function (k) {
      if (subject && k.id.indexOf(subject + '.') !== 0) return;
      if (grade && k.grade !== grade) return;
      opts.push({ id: k.id, name: k.name });
    });
    fillSelect($('tpKp'), opts);
  }

  function normalizeBankQ(q) {
    return {
      qid: q.id || ('D' + Math.random().toString(36).slice(2, 8)),
      kp: q.kp, subject: q.subject, type: q.type, stem: q.stem,
      options: q.options || [], answer: q.answer || '', cause: q.errCause || q.cause || 'concept',
      turn: q.turn || '', analysis: q.analysis || '', hints: q.hints || [],
      keyStep: q.keyStep || null, source: '自测'
    };
  }

  function buildTopicQuestions(cfg) {
    var bank = [];
    (D.QUESTIONS || []).forEach(function (q) { bank.push(normalizeBankQ(q)); });
    DEMO_BANK.forEach(function (q) { bank.push(normalizeBankQ(q)); });
    var pool = bank.filter(function (q) {
      var node = q.kp ? ZD.kpById(q.kp) : null;
      var grade = node ? node.grade : '';
      var subj = q.subject || (q.kp ? String(q.kp).split('.')[0] : '');
      if (cfg.grade && grade !== cfg.grade) return false;
      if (cfg.subject && subj !== cfg.subject) return false;
      if (cfg.kp && q.kp !== cfg.kp) return false;
      if (cfg.types.length && cfg.types.indexOf(q.type) < 0) return false;
      if (q.type !== '选择' && q.type !== '多选') return false;
      return true;
    });
    for (var i = pool.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = pool[i]; pool[i] = pool[j]; pool[j] = t;
    }
    return pool.slice(0, cfg.count);
  }

  function startTopic() {
    var grade = $('tpGrade').value, subject = $('tpSubject').value, kp = $('tpKp').value;
    var count = parseInt($('tpCount').value, 10) || 3;
    var types = [];
    Array.prototype.forEach.call($('tpTypes').querySelectorAll('input:checked'), function (c) { types.push(c.value); });
    if (!types.length) { NAV.toast('至少选一种题型'); return; }
    var qs = buildTopicQuestions({ grade: grade, subject: subject, kp: kp, count: count, types: types });
    if (!qs.length) { NAV.toast('这个范围内没有可用的题，换个条件试试'); return; }
    topicState = { qs: qs, idx: 0, answers: [], results: [],
      cfg: { grade: grade, subject: subject, kp: kp, types: types } };
    renderTopicQuestion();
    NAV.show('topicrun', true);
  }

  function renderTopicQuestion() {
    var q = topicState.qs[topicState.idx];
    var node = q.kp ? ZD.kpById(q.kp) : null;
    $('trProgress').textContent = '第 ' + (topicState.idx + 1) + ' / ' + topicState.qs.length + ' 题' +
      (node ? ' · ' + node.name : '');
    paint($('trStem'), q.stem || '');
    var wrap = $('trOptions');
    wrap.innerHTML = '';
    $('trJudge').className = 'verdict hidden';
    $('btnTrSubmit').classList.remove('hidden');
    $('btnTrSubmit').disabled = false;
    $('btnTrNext').classList.add('hidden');
    var multi = q.type === '多选';
    (q.options || []).forEach(function (opt) {
      var b = document.createElement('button');
      b.className = 'opt-btn'; b.type = 'button'; b.textContent = opt;
      b.onclick = function () {
        if ($('btnTrSubmit').disabled) return;
        if (multi) b.classList.toggle('picked');
        else {
          Array.prototype.forEach.call(wrap.querySelectorAll('.opt-btn'), function (x) { x.classList.remove('picked'); });
          b.classList.add('picked');
        }
      };
      wrap.appendChild(b);
    });
    if (multi) {
      var hint = document.createElement('p');
      hint.className = 'chart-hint';
      hint.textContent = '这是多选题，可点选多个选项后提交。';
      wrap.appendChild(hint);
    }
  }

  /* 判定：优先自带 AI 平台（异步接口预留），未配置则用标准答案确定性判定 */
  function judgeAnswer(q, chosenIdx) {
    var letters = chosenIdx.map(function (i) { return String.fromCharCode(65 + i); }).sort().join('');
    var std = String(q.answer || '').replace(/[^A-Za-z]/g, '').toUpperCase().split('').sort().join('');
    return { ok: letters === std, std: q.answer, chosen: letters };
  }

  function submitTopicAnswer() {
    var q = topicState.qs[topicState.idx];
    var picked = [];
    Array.prototype.forEach.call($('trOptions').querySelectorAll('.opt-btn'), function (b, i) {
      if (b.classList.contains('picked')) picked.push(i);
    });
    if (!picked.length) { NAV.toast('先选一个答案'); return; }
    var verdict = judgeAnswer(q, picked);
    topicState.answers[topicState.idx] = picked;
    topicState.results[topicState.idx] = verdict;
    $('btnTrSubmit').disabled = true;
    var j = $('trJudge');
    j.className = 'verdict ' + (verdict.ok ? 'ok' : 'ng');
    j.textContent = (verdict.ok ? '✓ 判题完成：答对了。' : '✗ 判题完成：答错了，正确答案 ' + verdict.std + '。') +
      (q.turn ? ' ' + q.turn : '');
    j.classList.remove('hidden');
    $('btnTrNext').classList.remove('hidden');
    $('btnTrNext').textContent = (topicState.idx + 1 >= topicState.qs.length) ? '看测评结果' : '下一题';
  }

  function topicNext() {
    topicState.idx++;
    if (topicState.idx < topicState.qs.length) { renderTopicQuestion(); return; }
    finishTopic();
  }

  function recordWrongIntoBook(q) {
    var id = 'T' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
    var snap = {
      id: id, kp: q.kp, subject: q.subject, type: q.type, stem: q.stem,
      options: q.options || [], answer: q.answer, cause: q.cause || 'concept',
      turn: q.turn || '', analysis: q.analysis || '', hints: q.hints || [],
      keyStep: q.keyStep || null, source: '专题自测', capturedAt: Date.now()
    };
    ZD.state.questions[id] = snap;
    ZD.append('captured', { qid: id, kp: q.kp, subject: q.subject, source: '专题自测' });
    ZD.append('cause_tagged', { qid: id, cause: q.cause || 'concept', sub: '' });
    ZD.save();
    q._bookId = id;
  }

  function finishTopic() {
    var results = topicState.results, total = topicState.qs.length;
    var right = results.filter(function (r) { return r && r.ok; }).length;
    var wrongQ = topicState.qs.filter(function (q, i) { return results[i] && !results[i].ok; });
    var kpCount = {}, causeCount = {};
    wrongQ.forEach(function (q) {
      if (q.kp) kpCount[q.kp] = (kpCount[q.kp] || 0) + 1;
      if (q.cause) causeCount[q.cause] = (causeCount[q.cause] || 0) + 1;
    });
    function topName(map, namer) {
      var keys = Object.keys(map).sort(function (a, b) { return map[b] - map[a]; });
      return keys.length ? namer(keys[0]) : '无';
    }
    var topKp = topName(kpCount, function (k) { var n = ZD.kpById(k); return n ? n.name : k; });
    var topCause = topName(causeCount, function (c) { var n = ZD.causeById(c); return n ? n.name : c; });
    var rate = total ? Math.round(right / total * 100) : 0;
    var comment = rate >= 80 ? '掌握得不错，继续保持。' :
      rate >= 50 ? '基础尚可，错的部分针对性练一练。' :
      '这次错得较多，建议先看线索栏逐题订正，再回错题本重做。';
    $('trSummary').innerHTML =
      '<div class="score-ring"><b>' + rate + '%</b><span>正确率</span></div>' +
      '<p class="q-meta">答对 <b>' + right + '</b> / ' + total + ' 题 · ' + esc(comment) + '</p>' +
      '<div class="sum-grid"><div><span>错题主要知识点</span><b>' + esc(topKp) + '</b></div>' +
      '<div><span>主要错因</span><b>' + esc(topCause) + '</b></div></div>';
    wrongQ.forEach(function (q) { recordWrongIntoBook(q); });
    ZD.append('topic_done', { count: total, right: right, rate: rate,
      grade: topicState.cfg.grade, subject: topicState.cfg.subject, kp: topicState.cfg.kp });
    $('trReviewList').innerHTML = topicState.qs.map(function (q, i) {
      var ok = results[i] && results[i].ok;
      var node = q.kp ? ZD.kpById(q.kp) : null;
      return '<button class="review-item" data-idx="' + i + '" type="button">' +
        '<span class="rv-badge ' + (ok ? 'ok' : 'ng') + '">' + (ok ? '✓' : '✗') + '</span>' +
        '<span class="rv-main"><b>第 ' + (i + 1) + ' 题 · ' + esc(node ? node.name : (q.subject || '')) + '</b>' +
        '<small>' + esc(q.stem || '') + '</small></span><span class="rv-arrow">›</span></button>';
    }).join('');
    Array.prototype.forEach.call($('trReviewList').querySelectorAll('.review-item'), function (b) {
      b.onclick = function () { openTopicReview(parseInt(b.getAttribute('data-idx'), 10)); };
    });
    NAV.show('topicresult', true);
  }

  function openTopicReview(idx) {
    var q = topicState.qs[idx];
    var ok = topicState.results[idx] && topicState.results[idx].ok;
    if (!ok && q._bookId && NAV.openQdetail) { NAV.openQdetail(q._bookId); return; }
    showTopicRightDetail(q, idx);
  }

  function showTopicRightDetail(q, idx) {
    var picked = (topicState.answers[idx] || []).map(function (i) { return String.fromCharCode(65 + i); }).join('、');
    var overlay = document.createElement('div');
    overlay.className = 'wc-modal';
    overlay.innerHTML =
      '<div class="wc-mask" data-close="1"></div>' +
      '<div class="wc-sheet" role="dialog" aria-modal="true" aria-label="题目详情">' +
      '<div class="wc-sheet-head"><b>第 ' + (idx + 1) + ' 题 · 答对</b>' +
      '<button class="link-btn" data-close="1" type="button">关闭</button></div>' +
      '<div class="tr-detail-body">' +
      '<p class="card-label">题干</p><div class="q-stem" data-stem></div>' +
      '<p class="card-label">你的作答</p><p class="q-meta">' + esc(picked || '—') + '</p>' +
      '<p class="card-label">AI 解析与计算过程</p><p class="q-analysis">' + esc(q.analysis || '（暂无解析）') + '</p>' +
      (q.turn ? '<p class="q-turn">' + esc(q.turn) + '</p>' : '') +
      '</div></div>';
    document.body.appendChild(overlay);
    paint(overlay.querySelector('[data-stem]'), q.stem || '');
    function close() { if (overlay.parentNode) document.body.removeChild(overlay); }
    Array.prototype.forEach.call(overlay.querySelectorAll('[data-close]'), function (el) { el.onclick = close; });
  }

  /* 供首页入口调用 */
  window.ZD_TOPIC = { init: initTopicConfig, start: startTopic, submit: submitTopicAnswer, next: topicNext };
})();
