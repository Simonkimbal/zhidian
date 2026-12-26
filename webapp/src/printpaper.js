/* 知点 · 纸质卷打印排版（第三阶段，新建）
 * 前期只有灰置按钮 + 过薄的 @media print，无成品。这里新建：
 *  - A4 分页、题号连续、break-inside:avoid
 *  - 答题区（每题留白）
 *  - 答案单独一页（print 时另起一页）
 * 输出 HTML 字符串（纯函数，可在浏览器/Node 测试）。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = factory();
  } else {
    root.ZD_PRINTPAPER = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PRINT_CSS = [
    '@page { size: A4; margin: 16mm 14mm; }',
    'body { font-family: "PingFang SC","Microsoft YaHei",serif; color:#111; font-size:12pt; line-height:1.7; }',
    '.zd-paper { max-width:100%; }',
    '.zd-paper h1 { font-size:16pt; text-align:center; margin:0 0 6pt; }',
    '.zd-paper .zd-meta { text-align:center; font-size:9pt; color:#555; margin-bottom:14pt; }',
    '.zd-q { break-inside:avoid; page-break-inside:avoid; margin:0 0 14pt; }',
    '.zd-q .zd-stem { white-space:pre-wrap; }',
    '.zd-q .zd-opts { margin:4pt 0 0 1em; }',
    '.zd-q .zd-opts div { margin:1pt 0; }',
    '.zd-answer-area { border-bottom:1px solid #bbb; min-height:56pt; margin-top:8pt; }',
    '.zd-answer-page { break-before:page; page-break-before:always; }',
    '.zd-answer-page h2 { font-size:13pt; margin:0 0 10pt; }',
    '.zd-answer-row { margin:3pt 0; font-size:10pt; }',
    '@media screen { .zd-paper,.zd-answer-page { max-width:720px; margin:16px auto; background:#fff; padding:24px 28px; box-shadow:0 2px 12px rgba(0,0,0,.08); } }',
    '@media print { body{background:#fff;} .zd-screen-only{display:none !important;} }'
  ].join('\n');

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderQuestion(q, withAnswer) {
    var opts = '';
    if (Array.isArray(q.options) && q.options.length) {
      opts = '<div class="zd-opts">' + q.options.map(function (o, i) {
        var label = String.fromCharCode(65 + i);
        var text = (o && typeof o === 'object') ? (o.text || o.label || '') : o;
        return '<div>' + label + '. ' + esc(text) + '</div>';
      }).join('') + '</div>';
    }
    var answer = '';
    if (withAnswer) {
      answer = '<div class="zd-answer-row">' + q.no + '. ' + esc(q.answer || '（无标准答案）') +
        (q.cause ? '　错因：' + esc(q.cause) : '') + '</div>';
    }
    return {
      body: '<div class="zd-q" data-qid="' + esc(q.qid) + '">' +
        '<div class="zd-stem">' + q.no + '. ' + esc(q.stem) + '</div>' + opts +
        '<div class="zd-answer-area"></div></div>',
      answer: answer
    };
  }

  /* 生成完整独立 HTML 文档（含打印样式） */
  function renderPaper(paper, opts) {
    opts = opts || {};
    var title = opts.title || '知点 · 巩固练习卷';
    var questions = (paper && paper.questions) || [];
    var stamp = opts.stamp || new Date().toISOString().slice(0, 10);
    var metaBits = [];
    if (paper && paper.filter) {
      if (paper.filter.kp) metaBits.push('知识点：' + paper.filter.kp);
      if (paper.filter.cause) metaBits.push('错因：' + paper.filter.cause);
      if (paper.filter.subject) metaBits.push('学科：' + paper.filter.subject);
    }
    metaBits.push('共 ' + questions.length + ' 题');
    metaBits.push(stamp);

    var bodies = [], answers = [];
    questions.forEach(function (q) {
      var r = renderQuestion(q, false);
      bodies.push(r.body);
      var a = renderQuestion(q, true);
      if (a.answer) answers.push(a.answer);
    });

    var html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title><style>' + PRINT_CSS + '</style></head><body>' +
      '<div class="zd-screen-only" style="max-width:720px;margin:12px auto;font:13px sans-serif;color:#555">' +
      '打印提示：在浏览器打印对话框选择 A4、纵向、缩放 100%；答案页会自动另起一页。' +
      '<button onclick="window.print()" style="padding:8px 16px;margin-top:8px;cursor:pointer">打印本卷</button></div>' +
      '<div class="zd-paper"><h1>' + esc(title) + '</h1>' +
      '<div class="zd-meta">' + esc(metaBits.join('　·　')) + '</div>' +
      bodies.join('') + '</div>' +
      (answers.length ? '<div class="zd-answer-page"><h2>参考答案（打印时另起一页）</h2>' +
        answers.join('') + '</div>' : '') +
      '</body></html>';
    return html;
  }

  return {
    renderPaper: renderPaper,
    renderQuestion: renderQuestion,
    PRINT_CSS: PRINT_CSS
  };
});
