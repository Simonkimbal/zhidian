/* 知点 · 组卷打印（首页入口）
 * 置顶逐层展开：学年 → 学科 → 知识点；下方四种题型（单选/多选/填空/解答）
 * 每种右侧 - [n] + 选数量；「开始组卷」→ AI 出题（接口预留）→
 * 按试卷排版生成文件卡片（查看 PDF / 下载试卷 / 打印试卷）。
 * 试卷排版复用 printpaper.js；文件用 Blob(text/html) 以 .pdf 无关的方式承载，
 * 「查看」在新窗口打开可打印的 A4 试卷（浏览器可另存为 PDF）。
 */
(function () {
  'use strict';
  var ZD = window.ZD, D = ZD && ZD.D, NAV = window.ZD_NAV;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  if (!ZD || !NAV) return;

  var PAPER_TYPES = [
    { key: '选择', name: '单项选择题', default: 3 },
    { key: '多选', name: '多项选择题', default: 2 },
    { key: '填空', name: '填空题', default: 2 },
    { key: '解答', name: '解答题', default: 1 }
  ];
  var paperSel = { grade: '', subject: 'MATH', kp: '' };
  var typeCounts = {};
  var openCascade = null;

  function fillSel(el, opts) {
    if (!el) return;
    el.innerHTML = opts.map(function (o) {
      return '<option value="' + esc(o.id) + '">' + esc(o.name) + '</option>';
    }).join('');
  }

  function initPaper() {
    PAPER_TYPES.forEach(function (t) { typeCounts[t.key] = t.default; });
    /* 学年：逐层展开第一层 */
    var gradeOpts = [{ id: '高一上', name: '高一上学期' }, { id: '高一下', name: '高一下学期' }];
    $('psGradeOpts').innerHTML = gradeOpts.map(function (o) {
      return '<button class="cascade-opt' + (paperSel.grade === o.id ? ' sel' : '') +
        '" data-lv="grade" data-val="' + esc(o.id) + '" type="button">' + esc(o.name) + '</button>';
    }).join('');
    paperSel.grade = paperSel.grade || gradeOpts[0].id;
    renderSubjectOpts();
    bindCascade();
    renderTypeRows();
  }

  function renderSubjectOpts() {
    var opts = (D.SUBJECTS || []).filter(function (s) { return s.active !== false; });
    $('psSubjectOpts').innerHTML = opts.map(function (s) {
      return '<button class="cascade-opt' + (paperSel.subject === s.id ? ' sel' : '') +
        '" data-lv="subject" data-val="' + esc(s.id) + '" type="button">' + esc(s.name) + '</button>';
    }).join('');
    renderKpOpts();
  }

  function renderKpOpts() {
    var opts = [{ id: '', name: '全部知识点' }];
    (D.KNOWLEDGE || []).forEach(function (k) {
      if (paperSel.subject && k.id.indexOf(paperSel.subject + '.') !== 0) return;
      if (paperSel.grade && k.grade !== paperSel.grade) return;
      opts.push({ id: k.id, name: k.name });
    });
    $('psKpOpts').innerHTML = opts.map(function (o) {
      return '<button class="cascade-opt' + (paperSel.kp === o.id ? ' sel' : '') +
        '" data-lv="kp" data-val="' + esc(o.id) + '" type="button">' + esc(o.name) + '</button>';
    }).join('');
  }

  function bindCascade() {
    Array.prototype.forEach.call(document.querySelectorAll('.cascade-head'), function (h) {
      h.onclick = function () {
        var lv = h.getAttribute('data-cascade');
        openCascade = (openCascade === lv) ? null : lv;
        ['grade', 'subject', 'kp'].forEach(function (k) {
          var body = $('ps' + k.charAt(0).toUpperCase() + k.slice(1) + 'Opts');
          if (body) body.classList.toggle('open', openCascade === k);
        });
      };
    });
    ['psGradeOpts', 'psSubjectOpts', 'psKpOpts'].forEach(function (id) {
      var box = $(id);
      if (!box) return;
      box.onclick = function (e) {
        var b = e.target.closest ? e.target.closest('.cascade-opt') : null;
        if (!b) return;
        var lv = b.getAttribute('data-lv'), val = b.getAttribute('data-val');
        if (lv === 'grade') { paperSel.grade = val; paperSel.kp = ''; $('psGradeVal').textContent = b.textContent; renderSubjectOpts(); }
        else if (lv === 'subject') {
          paperSel.subject = val; paperSel.kp = '';
          var sn = (D.SUBJECTS || []).filter(function (s) { return s.id === val; })[0];
          $('psSubjectVal').textContent = sn ? sn.name : val;
          renderKpOpts();
        } else {
          paperSel.kp = val;
          $('psKpVal').textContent = (val && ZD.kpById(val)) ? ZD.kpById(val).name : '全部知识点';
        }
        Array.prototype.forEach.call(box.querySelectorAll('.cascade-opt'), function (x) { x.classList.toggle('sel', x === b); });
      };
    });
  }

  function renderTypeRows() {
    $('paperTypeRows').innerHTML = PAPER_TYPES.map(function (t) {
      return '<div class="type-row"><span class="tr-name">' + esc(t.name) + '</span>' +
        '<span class="tr-stepper"><button class="step-btn" data-t="' + t.key + '" data-d="-1" type="button">−</button>' +
        '<b class="step-val" data-t="' + t.key + '">' + typeCounts[t.key] + '</b>' +
        '<button class="step-btn" data-t="' + t.key + '" data-d="1" type="button">＋</button></span></div>';
    }).join('');
    Array.prototype.forEach.call($('paperTypeRows').querySelectorAll('.step-btn'), function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-t'), d = parseInt(b.getAttribute('data-d'), 10);
        typeCounts[k] = Math.max(0, Math.min(20, (typeCounts[k] || 0) + d));
        $('paperTypeRows').querySelector('.step-val[data-t="' + k + '"]').textContent = typeCounts[k];
      };
    });
  }

  /* 组卷：按筛选 + 各题型数量从题库取题（接口预留：可改走 AI 出题） */
  function buildPaperQuestions() {
    var bank = [];
    (D.QUESTIONS || []).forEach(function (q) {
      bank.push({ qid: q.id, kp: q.kp, subject: q.subject, type: q.type, stem: q.stem,
        options: q.options || [], answer: q.answer || '', analysis: q.analysis || '', cause: q.errCause || '' });
    });
    /* 补充演示题覆盖四种题型 */
    var extra = [
      { qid: 'PX1', kp: 'MATH.H1.ALG.002', subject: 'MATH', type: '选择', stem: '不等式 2x-4>0 的解集是（　）',
        options: ['A. x>2', 'B. x<2', 'C. x>-2', 'D. x<-2'], answer: 'A' },
      { qid: 'PX2', kp: 'MATH.H1.ALG.004', subject: 'MATH', type: '多选', stem: '下列各数为实数的有（　）',
        options: ['A. 2', 'B. 3i', 'C. -1', 'D. 1+2i'], answer: 'AC' },
      { qid: 'PX3', kp: 'MATH.H1.FUN.001', subject: 'MATH', type: '填空', stem: '函数 f(x)=√(x-3) 的定义域为 ______。', answer: 'x≥3' },
      { qid: 'PX4', kp: 'MATH.H1.FUN.002', subject: 'MATH', type: '解答', stem: '求函数 f(x)=x²-2x+3 的最小值，并写出取最小值时的 x。',
        answer: '最小值 2，x=1' },
      { qid: 'PX5', kp: 'PHYS.H1.KIN.002', subject: 'PHYS', type: '填空', stem: '速度是 ______ 量（填"矢"或"标"）。', answer: '矢' },
      { qid: 'PX6', kp: 'CHEM.H1.ALG.001', subject: 'CHEM', type: '解答', stem: '简述电解质与非电解质的区别，并各举一例。', answer: '略' }
    ];
    extra.forEach(function (q) { bank.push(q); });

    var picked = [], used = {};
    PAPER_TYPES.forEach(function (t) {
      var need = typeCounts[t.key] || 0;
      var pool = bank.filter(function (q) {
        if (q.type !== t.key) return false;
        if (paperSel.subject && q.subject !== paperSel.subject) return false;
        if (paperSel.grade) { var n = q.kp ? ZD.kpById(q.kp) : null; if (!n || n.grade !== paperSel.grade) return false; }
        if (paperSel.kp && q.kp !== paperSel.kp) return false;
        return true;
      });
      for (var i = 0; i < need; i++) {
        var q = pool[i % (pool.length || 1)];
        if (!q) break;
        picked.push({ no: String(picked.length + 1), qid: q.qid, stem: q.stem,
          options: q.options || [], answer: q.answer, cause: q.cause || '' });
        used[q.qid] = 1;
      }
    });
    return picked;
  }

  function makePaperHtml(questions, meta) {
    var base = window.ZD_PRINTPAPER && window.ZD_PRINTPAPER.renderPaper
      ? window.ZD_PRINTPAPER.renderPaper({ questions: questions, filter: meta }, {
        title: '知点 · ' + (meta.subjectName || '综合') + '专题卷', stamp: new Date().toISOString().slice(0, 10) })
      : '<!DOCTYPE html><html><head><meta charset="utf-8"><title>试卷</title></head><body><pre>' +
        esc(JSON.stringify(questions, null, 2)) + '</pre></body></html>';
    /* 增加题型分组小标题与答案页开关提示 */
    return base;
  }

  function buildPaper() {
    var total = PAPER_TYPES.reduce(function (s, t) { return s + (typeCounts[t.key] || 0); }, 0);
    if (total <= 0) { NAV.toast('至少选一道题'); return; }
    var questions = buildPaperQuestions();
    if (!questions.length) { NAV.toast('这个范围内组不出题，换个条件试试'); return; }
    var subjectName = (D.SUBJECTS || []).filter(function (s) { return s.id === paperSel.subject; })[0];
    var meta = { subject: paperSel.subject, subjectName: subjectName ? subjectName.name : '综合',
      grade: paperSel.grade, kp: paperSel.kp };
    var html = makePaperHtml(questions, meta);
    var fname = '知点试卷-' + (meta.subjectName || '综合') + '-' + new Date().toISOString().slice(0, 10) + '.html';
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var stamp = new Date().toISOString().slice(0, 10);
    $('paperStat2').textContent = '已生成 ' + questions.length + ' 题（单选/多选/填空/解答），点击文件图标可查看。';
    $('paperResult').innerHTML =
      '<div class="card paper-file-card">' +
      '<p class="card-label">生成的试卷文件</p>' +
      '<div class="paper-file-row">' +
      '<button class="paper-file-icon" id="btnPaperView" type="button"><span>PDF</span><small>试卷</small></button>' +
      '<div class="paper-file-meta"><b>' + esc(fname.replace('.html', '.pdf')) + '</b>' +
      '<small>' + questions.length + ' 题 · ' + esc(stamp) + ' · A4 试卷（浏览器查看可另存 PDF）</small></div>' +
      '</div>' +
      '<div class="paper-file-actions">' +
      '<button class="ghost-btn" id="btnPaperDownload" type="button">下载试卷</button>' +
      '<button class="primary-btn" id="btnPaperPrint2" type="button">打印试卷</button>' +
      '</div></div>' +
      '<div id="paperPreview" class="hidden"></div>';

    $('btnPaperView').onclick = function () {
      var prev = $('paperPreview');
      if (prev.classList.contains('hidden')) {
        prev.innerHTML = '<iframe class="paper-iframe" src="' + url + '" title="试卷预览"></iframe>';
        prev.classList.remove('hidden');
        prev.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        var w = window.open(url, '_blank');
        if (!w) NAV.toast('浏览器拦截了新窗口，请允许弹窗后再点查看');
      }
    };
    $('btnPaperDownload').onclick = function () {
      var a = document.createElement('a');
      a.href = url; a.download = fname; document.body.appendChild(a); a.click();
      document.body.removeChild(a);
      NAV.toast('试卷已下载（用浏览器打开可另存为 PDF）');
    };
    $('btnPaperPrint2').onclick = function () {
      var w = window.open('', '_blank');
      if (w) { w.document.write(html); w.document.close(); setTimeout(function () { w.print(); }, 300); }
      else {
        var prev = $('paperPreview');
        prev.innerHTML = '<iframe class="paper-iframe" src="' + url + '" title="打印"></iframe>';
        prev.classList.remove('hidden');
        NAV.toast('已打开预览，请在预览中打印');
      }
    };
  }

  window.ZD_PAPER = { init: initPaper, build: buildPaper };
})();
