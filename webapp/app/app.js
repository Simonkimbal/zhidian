/* 知点 webapp · 界面层
 * 跳转原则（大纲定稿）：
 * - 底部 4 tab（首页/错题本/测验/学情），设置入首页右上角；
 * - 结果页是中枢：错因入库、历史呈现、练习发起都挂在拍完的那 5 秒；
 * - 任何错题详情 3 次点击内可达；空态一律写「暂无记录」；
 * - 措辞：「当前不用再练」，不说「已掌握」。
 */
(function () {
  'use strict';

  var ZD = window.ZD, M = window.ZD_MODEL, D = ZD.D;
  var $ = function (id) { return document.getElementById(id); };

  /* ---------------- 路由 ---------------- */
  var VIEW_TITLES = {
    home: '支点', capture: '识别确认', scan: '识别中', result: '结果', lecture: '讲题', practice: '练习',
    wrongbook: '错题本', qdetail: '错题详情', quiz: '搭子', quizrun: '自测中',
    insight: '学情', kpanalysis: '知识点分析', settings: '系统配置', pick: '选择题目', crop: '切出这道题',
    chat: '对话', topic: '专题自测', topicrun: '答题中', topicresult: '测评结果', paper: '组卷打印'
  };
  var current = 'home';
  var backStack = [];

  function showView(id, pushStack) {
    if (pushStack && current !== id) backStack.push(current);
    document.querySelectorAll('.view').forEach(function (v) { v.classList.add('hidden'); });
    $('view-' + id).classList.remove('hidden');
    /* 旋转图标是视口级 fixed 浮层，不属于 .view（避开切页 transform 劫持定位）；
       只在切图页显示，随视图切换自动收起。 */
    $('gateRotFloat').classList.toggle('hidden', id !== 'crop');
    $('viewTitle').textContent = VIEW_TITLES[id] || '知点';
    /* 首页顶栏标题淡出：大标题已在 hero 里，避免「知点」重复出现两次 */
    document.body.classList.toggle('on-home', id === 'home');
    var isTab = ['home', 'wrongbook', 'quiz', 'insight'].indexOf(id) >= 0;
    document.querySelectorAll('.tab').forEach(function (t) {
      var on = t.dataset.tab === id;
      t.classList.toggle('active', on);
      if (on) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    $('tabbar').classList.toggle('hidden', !isTab);
    $('btnBack').classList.toggle('hidden', backStack.length === 0);
    $('btnSettings').classList.toggle('hidden', id !== 'home');
    current = id;
    window.scrollTo(0, 0);
  }
  function goBack() {
    var prev = backStack.pop() || 'home';
    showView(prev);
  }

  /* toast：短提示沿用 2.2 秒自动消失；长提示（约 24 字以上，正是「云端识别未成功…
     本次显示模拟样例；可在系统配置切回云端重试」这类要紧话）不自动消失，改为
     点屏幕任意处才关闭——40 多字 2.2 秒根本读不完，实测用户视角来不及读全。
     关闭监听延迟 300ms 武装，避免触发提示的那次点击冒泡上来立刻把它关掉。 */
  var TOAST_HOLD_LEN = 24;
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._h);
    t._armed = false;
    if (String(msg || '').length >= TOAST_HOLD_LEN) {
      t._sticky = true;
      t._h = setTimeout(function () { t._armed = true; }, 300);   // 只武装，不隐藏
    } else {
      t._sticky = false;
      t._h = setTimeout(function () { t.classList.add('hidden'); }, 2200);
    }
  }
  /* 长提示：点屏幕任意处关闭。触摸与鼠标都覆盖，外观与短提示完全一致（不加按钮）。 */
  function hideStickyToast() {
    var t = $('toast');
    if (!t._sticky || !t._armed || t.classList.contains('hidden')) return;
    t.classList.add('hidden');
    t._sticky = false;
    t._armed = false;
    clearTimeout(t._h);
  }

  /* ---------------- 题面渲染：长题干分段 / 选项 / 折叠 ---------------- */
  /* 云端 OCR 常把物理、化学的实验场景描述吐成一整段无换行长串。
     按中文句读切段（保留原卷换行），段与段之间靠 pre-wrap 的空行拉开间距；
     超 180 字降一档字号、超 260 字折叠并给「展开全文」。全部走 textContent，绝不进 innerHTML。 */
  function formatStemText(s) {
    var t = String(s || '').replace(/\r/g, '').replace(/[ \t]+/g, ' ');
    t = t.replace(/([。；！？])\s*(?=[^\s])/g, '$1\n');
    return t.replace(/\n{3,}/g, '\n\n').trim();
  }
  /* 「（见图）/（如图）」这类占位词：有原卷裁剪图时，把图就地插到文字流里，
     而不是让题干写一句「（见图）」、图却单独挂在下面一块。全部用 DOM 节点构建。 */
  var FIG_PLACE = /[（(]\s*(?:见图|如图|见下图|见右图|见上图|下图|图见[右下上]|如图所示|如下图所示)\s*[）)]/g;

  /* 把 AI 圈画标注叠到题干文字上：只用 DOM 节点切段，绝不拼 innerHTML。
     annotations 由 core.sanitizeAnnotations 校验过（片段必在原文、类别白名单、互不重叠），
     这里再按 pos 排序逐段包裹 <mark>，未命中/越界的直接跳过。 */
  function paintAnnotatedText(el, text, anns) {
    var list = (Array.isArray(anns) ? anns : []).slice().sort(function (a, b) { return a.pos - b.pos; });
    el.textContent = '';
    var cursor = 0;
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      var p = Number(a.pos);
      if (!isFinite(p) || p < cursor || p >= text.length) continue;
      var end = Math.min(text.length, p + String(a.text || '').length);
      if (end <= p) continue;
      if (p > cursor) el.appendChild(document.createTextNode(text.slice(cursor, p)));
      var mk = document.createElement('mark');
      mk.className = 'q-mark q-mark-' + (a.kind || '考点词');
      mk.textContent = text.slice(p, end);
      mk.setAttribute('title', (a.kind || '考点') + (a.note ? '：' + a.note : ''));
      el.appendChild(mk);
      cursor = end;
    }
    if (cursor < text.length) el.appendChild(document.createTextNode(text.slice(cursor)));
    return cursor > 0;
  }

  function paintStem(el, raw, fig, anns) {
    if (!el) return false;
    var old = el.parentNode ? el.parentNode.querySelector('.stem-more') : null;
    if (old) old.parentNode.removeChild(old);
    var src = String(raw || '');
    /* 有圈画标注时走独立渲染：标注自带位置，不能先 formatStemText 改写文本再定位。
       仍保留超长折叠的可用性——带标注时只折到 320 字，避免把考点切掉。 */
    if (anns && anns.length) {
      el.classList.remove('is-long');
      if (src.length > 320) {
        paintAnnotatedText(el, src.slice(0, 320) + '…', anns);
        var more = document.createElement('button');
        more.type = 'button'; more.className = 'link-btn stem-more'; more.textContent = '展开全文';
        more.addEventListener('click', function () {
          var open = more.textContent === '展开全文';
          paintAnnotatedText(el, open ? src : (src.slice(0, 320) + '…'), anns);
          more.textContent = open ? '收起' : '展开全文';
        });
        if (el.parentNode) el.parentNode.insertBefore(more, el.nextSibling);
      } else paintAnnotatedText(el, src, anns);
      return false;
    }
    var parts = fig ? src.split(FIG_PLACE) : [src];
    if (parts.length > 1) {
      /* 有图且题干确实带占位词：逐段拼文本 + 内联图，不折叠（带图题干一般不长） */
      el.textContent = '';
      el.classList.toggle('is-long', src.length > 180);
      for (var i = 0; i < parts.length; i++) {
        var seg = formatStemText(parts[i]);
        if (seg) el.appendChild(document.createTextNode(seg));
        if (i < parts.length - 1) {
          var im = document.createElement('img');
          im.className = 'q-inline-figure'; im.src = fig;
          im.alt = '题干中的原卷图形';
          el.appendChild(im);
        }
      }
      return true;   // 已内联，调用方应隐藏下面那块独立的「本题图形」，避免同一张图出现两次
    }
    var t = formatStemText(src);
    el.classList.toggle('is-long', t.length > 180);
    var LIMIT = 260;
    if (t.length <= LIMIT) { el.textContent = t; return false; }
    el.textContent = t.slice(0, LIMIT) + '…';
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'link-btn stem-more'; b.textContent = '展开全文';
    b.addEventListener('click', function () {
      var open = b.textContent === '展开全文';
      el.textContent = open ? t : (t.slice(0, LIMIT) + '…');
      b.textContent = open ? '收起' : '展开全文';
    });
    if (el.parentNode) el.parentNode.insertBefore(b, el.nextSibling);
    return false;
  }

  /* 四个选项都是图形时，把每个选项的小图裁出来内联到对应那一行。
     bbox 是模型给的 0–100 相对坐标，本地 canvas 裁剪，零云端调用、不额外存库。 */
  function cropBbox(dataUrl, b) {
    return new Promise(function (resolve) {
      if (!dataUrl || !b) { resolve(''); return; }
      var img = new Image();
      img.onload = function () {
        try {
          var W = img.width, H = img.height;
          var x = Math.max(0, Math.round(W * b[0] / 100));
          var y = Math.max(0, Math.round(H * b[1] / 100));
          var w = Math.min(W - x, Math.max(1, Math.round(W * (b[2] - b[0]) / 100)));
          var h = Math.min(H - y, Math.max(1, Math.round(H * (b[3] - b[1]) / 100)));
          var c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d').drawImage(img, x, y, w, h, 0, 0, w, h);
          resolve(c.toDataURL('image/jpeg', 0.85));
        } catch (e) { resolve(''); }
      };
      img.onerror = function () { resolve(''); };
      img.src = dataUrl;
    });
  }

  function paintOptions(el, options, optFigures, fig) {
    if (!el) return;
    var figs = (Array.isArray(optFigures) ? optFigures : []).filter(function (x) { return x && x.bbox; });
    /* 图形选项转录失败时，AI 只吐回 "A." "B" 这类空壳标号。这类选项若也没配到
       裁图，就是一排没用的空行——直接过滤掉，别占地方。判空用 core 的纯函数，
       拿不准一律保留；若某条虽是空壳但按标号/序号配到了图形，则保留显示图形。 */
    function hasFigure(o, i) {
      if (!figs.length || !fig) return false;
      var L = String(o).trim().charAt(0).toUpperCase();
      for (var j = 0; j < figs.length; j++) {
        if (String(figs[j].label || '').trim().toUpperCase() === L) return true;
      }
      return figs.length === i + 1 && !!figs[i]; /* 无标号时按顺序一一对应 */
    }
    var arr = (Array.isArray(options) ? options.filter(function (x) { return !!x; }) : [])
      .filter(function (o, i) {
        return (ZD.hasOptionContent ? ZD.hasOptionContent(o) : true) || hasFigure(o, i);
      });
    if (!figs.length || !fig) {
      el.textContent = arr.join('\n');
      el.classList.toggle('hidden', arr.length === 0);
      return;
    }
    el.textContent = '';
    el.classList.remove('hidden');
    function pick(label) {
      for (var i = 0; i < figs.length; i++) {
        if (String(figs[i].label || '').trim().toUpperCase() === String(label).toUpperCase()) return figs[i];
      }
      return null;
    }
    for (var k = 0; k < arr.length; k++) {
      var row = document.createElement('div'); row.className = 'q-opt-row';
      var tx = document.createElement('span'); tx.className = 'q-opt-text';
      tx.textContent = arr[k];
      row.appendChild(tx);
      var L = String(arr[k]).trim().charAt(0).toUpperCase();
      var f = pick(L) || (figs.length === arr.length ? figs[k] : null);
      if (f) {
        var holder = document.createElement('div'); holder.className = 'q-opt-thumb';
        holder.title = '按模型估计位置裁出，可能有偏差';
        var im = document.createElement('img'); im.alt = '选项 ' + L + ' 的图形';
        holder.appendChild(im); row.appendChild(holder);
        if (f.caption) {
          var cap = document.createElement('span'); cap.className = 'q-opt-cap';
          cap.textContent = f.caption; row.appendChild(cap);
        }
        /* 必须用 IIFE 固定住当前这一行的 img 节点：var 是函数作用域，
           直接写 .then(function(u){ im.src = u }) 会让 4 个回调全指向最后一张图。 */
        (function (imgNode, box) {
          cropBbox(fig, box).then(function (u) { if (u) imgNode.src = u; });
        })(im, f.bbox);
      }
      el.appendChild(row);
    }
  }

  /* 完整解析按子问题号重新起段，不再 (1)(2)(3) 挤成一堵墙。
     老数据没有分段字段，splitSubAnswers 用同一口径兜底。 */
  function renderAnalysis(el, text) {
    if (!el) return;
    var segs = ZD.splitSubAnswers(text);
    el.textContent = '';
    if (segs.length <= 1) { el.textContent = String(text || ''); return; }
    for (var i = 0; i < segs.length; i++) {
      var p = document.createElement('p');
      p.className = 'ana-seg'; p.textContent = segs[i];
      el.appendChild(p);
    }
  }
  function autoGrow(ta) {
    if (!ta) return;
    /* 必须在视图可见后调用：hidden(display:none) 时 scrollHeight 会算成 0，
       导致输入框只露出一行半、内容被裁掉。+8px 预留边框/padding/行高余量。 */
    ta.style.height = 'auto';
    var h = ta.scrollHeight + 8;
    ta.style.height = Math.min(h, Math.round(window.innerHeight * 0.6)) + 'px';
  }

  /* ---------------- 主题 ---------------- */
  function applyTheme() {
    var mode = ZD.state.settings.theme || 'auto';
    var dark = mode === 'dark' || (mode === 'auto' &&
      window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }

  /* 界面风格：6 套设计语言，独立于明暗主题（data-theme）。
     切换风格时把明暗落到该风格的推荐值，之后用户仍可单独改明暗。 */
  var SKIN_PREFS = {
    paper: null, ranked: 'dark', specimen: 'light',
    store: 'light', nightshift: 'dark', sticker: 'light'
  };
  var SKIN_NAMES = {
    paper: '纸卷', ranked: '段位', specimen: '标本',
    store: '便利店', nightshift: '夜航', sticker: '手账'
  };
  function applySkin() {
    var skin = ZD.state.settings.skin || 'paper';
    document.documentElement.setAttribute('data-skin', skin);
    var btns = document.querySelectorAll('.skin-opt');
    for (var i = 0; i < btns.length; i++) {
      btns[i].setAttribute('aria-pressed', btns[i].getAttribute('data-skin') === skin ? 'true' : 'false');
    }
  }

  /* 无障碍呈现层：只写根元素属性，CSS 负责减弱动效与高对比度覆盖。
     motion=null 跟随系统；用户显式选过 full/reduce 后系统偏好不再覆盖。 */
  function applyAccessibility() {
    var st = ZD.state.settings || {};
    var follows = !st.motion || st.motion === 'auto';
    var systemReduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var reduce = st.motion === 'reduce' || (follows && systemReduce);
    document.documentElement.setAttribute('data-motion', reduce ? 'reduce' : 'full');
    document.documentElement.setAttribute('data-contrast', st.contrast ? 'high' : 'normal');
  }

  /* ---------------- 首页 ---------------- */
  function renderHome() {
    var s = ZD.homeStats();
    $('homeStats').textContent = '本月错题 ' + s.month + ' · 已解决 ' + s.solved + ' · 累计 ' + s.total;
    $('simBadge').classList.toggle('hidden', !M.isSim());
    renderDraftCard();
  }

  /* 扫描草稿只在 24 小时内可恢复，过期自动隐藏（避免老草稿把首页占满） */
  function renderDraftCard() {
    var card = $('draftCard');
    if (!card) return;
    var d = ZD.getDraft();
    if (!d || !d.questions || !d.questions.length || Date.now() - (d.t || 0) > 86400000) {
      card.classList.add('hidden'); return;
    }
    $('draftInfo').textContent = '识别到 ' + d.questions.length + ' 道题，上次没录完。' +
      (d.figure ? '恢复后用的是缩略图，清晰度略降；要更准建议重拍。' : '原图未留存，恢复后建议重拍。');
    card.classList.remove('hidden');
  }

  function resumeDraft() {
    var d = ZD.getDraft();
    if (!d || !d.questions || !d.questions.length) { toast('草稿已不可用'); renderDraftCard(); return; }
    rawCtx = null;   // 草稿只留缩略图，没有原图可切
    scanCtx.figure = d.figure || '';
    scanCtx.figureKey = 'F' + Date.now();
    scanCtx.figureKind = d.figureKind || 'page';
    scanCtx.gateRange = d.gateRange || null;
    if (scanCtx.figureKind !== 'single') toast('这份草稿是整页图，题图可能含其他题；要更准建议重新拍照');
    scanSeq++;
    scanAborted = false;
    failCtx = null;
    batch = null;
    capCtx = null;
    if (d.questions.length === 1) {
      capCtx = { question: d.questions[0], suggestedCause: defaultCause(d.questions[0]) };
      showView('scan', true);
      prepareAndShowAnswer(d.questions[0], 1, 1);
    } else {
      showPickView(d.questions);
      (d.selected || []).forEach(function (sel, i) {
        if (sel && pickCtx.selected[i] === false) togglePick(i);
      });
      toast('已恢复上次的选题，确认后继续');
    }
  }

  /* ---------------- 拍题 → 识别确认 ---------------- */
  var capCtx = null; // {question}
  var capSaving = false; // 题图压缩保存期间防重复点击「录入」

  function fillSelect(sel, items, valueKey, labelKey) {
    sel.innerHTML = '';
    items.forEach(function (it) {
      var o = document.createElement('option');
      o.value = it[valueKey]; o.textContent = it[labelKey];
      sel.appendChild(o);
    });
  }

  /* ---------------- 拍题 → 过渡页（扫描→答案）→ 录入判断 ---------------- */
  var scanUrl = null, scanDupQid = null, batch = null;
  /* 一次拍照的上下文：整页压缩图只在内存里留一份（识别/求解用）；
     figureKey 只是「裁剪失败退回整页原图」时的兜底 key，正常录入每题各存一张单题裁剪图。 */
  var scanCtx = { figure: '', figureKey: '', figureKind: '', gateRange: null };
  /* 拍照后切图：rawCtx 只活在内存里，保存原始全分辨率 Image 与 objectURL。
     切图必须从原图裁，不能从 readAndPrepare 压过的整页图裁，否则切图并不能提升清晰度。 */
  var rawCtx = null, gateCtx = null;
  /* 识别取消：seq 递增让所有在途回调立即失效，同时中断云端 SSE */
  var scanSeq = 0, scanAborted = false;
  var failCtx = null; // {q,idx,total,seq,kind}：求解失败现场，留在扫描页等用户选下一步
  function delay(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function setScanHint(msg) { var el = $('scanHint'); if (el) el.textContent = msg; }

  /* ---------------- 失败可追溯：分类 + 本地日志 + 扫描草稿 ----------------
   * 三类失败走不同出口：传输类可重试、内容类要重拍、取消类不记失败；
   * 日志只记类型与原始 message，绝不记题干/答案；草稿只留题号目录与缩略图。 */
  function failKind(err) { return (M && M.errorKind) ? M.errorKind(err) : 'unknown'; }
  function logScanError(stage, err, extra) {
    try {
      var e = { stage: stage, kind: failKind(err), msg: (err && err.message) || String(err || 'unknown') };
      for (var k in (extra || {})) e[k] = extra[k];
      ZD.logError(e);
    } catch (ignore) {}
  }
  function failMessage(kind) {
    if (kind === 'needLogin') return '云端识别需要先登录 WorkBuddy 账号：手机浏览器默认没有登录态。到「系统配置」点「登录 WorkBuddy」完成一次授权，再回来重试本题即可，不用重拍。';
    if (kind === 'timeout') return '云端在 15 秒内没有返回结果（已按 deepseek 优先逐个换过模型）。网络恢复后可以直接重试，也建议重拍一张更清楚、只框住一道题的照片。本次没有用模拟样例代替。';
    if (kind === 'network') return '网络没连上。这道题已经识别好了，直接重试即可，不用重拍。';
    if (kind === 'format') return '云端返回的答案不完整，已自动重试过。可以再试一次，或重拍时让整题入镜。';
    if (kind === 'content') return '模型说这道题看不清、条件不足。重试同样的图不会有帮助，建议重拍：正对纸面、整题入镜、避开阴影。';
    if (kind === 'cancelled') return '这次求解已取消。可以重试本题，或重拍一张。';
    return '这次没能取到答案。可以重试本题，或重拍这张照片。';
  }
  function saveDraft(patch) {
    var d = ZD.getDraft() || { figure: '', questions: [], selected: [], idx: 0 };
    for (var k in (patch || {})) d[k] = patch[k];
    /* 草稿绝不携带 _crop 大图；只留求解与重建选题页需要的字段 */
    d.questions = (d.questions || []).map(function (q) {
      var c = {};
      for (var key in q) if (key !== '_crop' && key !== 'annotations') c[key] = q[key];
      return c;
    });
    ZD.setDraft(d);
  }

  /* 默认错因建议（模拟模式占位；云端接入后由 AI 返回真实错因） */
  function defaultCause(q) {
    if (!q) return 'concept';
    if (q.type === '选择' || q.type === '填空' || q.type === '多选') return 'calc';
    return 'concept';
  }

  /* 把拍照文件压到 ≤ maxSide 像素再读成 dataURL，交给云端多模态识别。
     A3：长边由 1280 提到 2048、质量 0.8，保住一页 5–6 题的密集小字（旧压缩会糊掉题干开头）。
     手机原图常 2–4MB，仍需压缩以免超云端大小上限/超时；这张图同时作为题图存进题目快照。
     i 版起与「拍后本地质检」合并成一次读图（readAndPrepare），这里不再单独实现。 */

  /* ---------------- 图片落库兜底：本地重编码 ----------------
   * 只在写盘失败时由 core.saveImageResilient 调用：把 dataURL 解码后按最长边与质量
   * 重新编码成 JPEG，逐级缩小。纯本地 canvas，不上传、不调模型、不占 token。 */
  function compressDataUrl(dataUrl, maxSide, quality) {
    return new Promise(function (resolve) {
      if (!dataUrl) { resolve(''); return; }
      var img = new Image();
      img.onload = function () {
        try {
          var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale));
          c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/jpeg', quality));
        } catch (e) { resolve(''); }
      };
      img.onerror = function () { resolve(''); };   // 老备份里的非图片占位串直接跳过
      img.src = dataUrl;
    });
  }

  /* ---------------- 拍后本地质检 ----------------
   * 拍照后先在本地把图缩小、转灰度、算清晰度/亮度/过曝，判断这张照片能不能读：
   * 明显拍坏时先给一次重拍机会（用户可坚持识别），省掉一次注定错的云端识别；
   * 勉强能读的只在扫描页提一句，不打断。全程本机 canvas，不上传、不调用云端、不占 token。
   * 解码失败（异常文件）静默放行，绝不因为质检把拍照流程卡死。 */
  var QA_SIDE = 720;

  function grayOfImage(img) {
    var scale = Math.min(1, QA_SIDE / Math.max(img.width, img.height));
    var w = Math.max(3, Math.round(img.width * scale));
    var h = Math.max(3, Math.round(img.height * scale));
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    var d = ctx.getImageData(0, 0, w, h).data;
    var gray = new Uint8Array(w * h);
    /* Rec.601 加权亮度，比简单平均更接近肉眼对「纸白/字黑」的明暗感受 */
    for (var i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (d[p] * 299 + d[p + 1] * 587 + d[p + 2] * 114) / 1000;
    }
    return { gray: gray, w: w, h: h };
  }

  /* 一次读图同时产出：转正后的原图（烘焙掉 EXIF 方向）+ 给云端的压缩图 + 本地质检结论。
     横拍照片的 EXIF 标记在各浏览器「是否自动转向」不一致：显示正、canvas 裁出来歪。
     故在源头读标记、把方向烘进像素，之后显示/切图/送 AI/存档全用这一张正向图；
     另在切图页留手动旋转按钮，兜底极少数不带标记的图。 */
  function readAndPrepare(file, maxSide) {
    return new Promise(function (resolve) {
      var fr = new FileReader();
      fr.onload = function () {
        var info;
        try { info = ZD.exifInfo(fr.result); }
        catch (e) { info = { orientation: 1, width: 0, height: 0 }; }

        /* 把解码结果（位图或 img）按 EXIF 矩阵画成正画布；已自动转向的不再重复转 */
        function orient(raw, w, h) {
          if (ZD.browserAppliedExif(info.orientation, info.width, info.height, w, h)) {
            var same = document.createElement('canvas');
            same.width = w; same.height = h;
            same.getContext('2d').drawImage(raw, 0, 0);
            return same;
          }
          var spec = ZD.uprightSpec(info.orientation, w, h);
          var cv = document.createElement('canvas');
          cv.width = spec.width; cv.height = spec.height;
          var ctx = cv.getContext('2d');
          ctx.setTransform.apply(ctx, spec.m);
          ctx.drawImage(raw, 0, 0);
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          return cv;
        }
        function finish(upright) {
          var qa = null;
          try {
            var g = grayOfImage(upright);
            qa = ZD.qaJudge(ZD.qaMetrics(g.gray, g.w, g.h));
          } catch (e) { qa = null; }   // 取像素失败（内存/异常图）时当作没质检，继续拍照流程
          var scale = Math.min(1, maxSide / Math.max(upright.width, upright.height));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(upright.width * scale));
          c.height = Math.max(1, Math.round(upright.height * scale));
          c.getContext('2d').drawImage(upright, 0, 0, c.width, c.height);
          var dataUrl = c.toDataURL('image/jpeg', 0.8);
          /* rawImg 用正向 canvas 而非原始 Image：切图从它裁，方向必与显示/存档一致 */
          resolve({ dataUrl: dataUrl, uprightUrl: dataUrl, qa: qa,
            rawImg: upright, rawW: upright.width, rawH: upright.height,
            orientation: info.orientation });
        }
        /* 首选 none 模式拿未转向的原始像素，避免各浏览器对 <img> 的隐式转向差异 */
        if (typeof createImageBitmap === 'function') {
          createImageBitmap(file, { imageOrientation: 'none' }).then(function (bmp) {
            var cv = orient(bmp, bmp.width, bmp.height);
            if (bmp.close) bmp.close();
            finish(cv);
          }).catch(function () { viaImage(); });
        } else viaImage();

        function viaImage() {
          var img = new Image();
          img.onload = function () {
            /* 降级：<img> 可能已自动转向，用 SOF 原始宽高判断，避免重复转 90° */
            if (ZD.browserAppliedExif(info.orientation, info.width, info.height,
                img.naturalWidth, img.naturalHeight)) {
              var same = document.createElement('canvas');
              same.width = img.naturalWidth; same.height = img.naturalHeight;
              same.getContext('2d').drawImage(img, 0, 0);
              finish(same);
            } else finish(orient(img, img.naturalWidth, img.naturalHeight));
          };
          img.onerror = function () { resolve({ dataUrl: null, qa: null }); };
          var fr2 = new FileReader();
          fr2.onload = function () { img.src = fr2.result; };
          fr2.onerror = function () { resolve({ dataUrl: null, qa: null }); };
          fr2.readAsDataURL(file);
        }
      };
      fr.onerror = function () { resolve({ dataUrl: null, qa: null }); };
      fr.readAsArrayBuffer(file);
    });
  }

  /* 软提示：只是扫描页下的一行小字，不阻断识别 */
  function showQaNote(text) {
    var el = $('scanQaNote');
    if (!el) return;
    el.textContent = text ? (text + '，识别结果可能受影响') : '';
    el.classList.toggle('hidden', !text);
  }

  /* 明显拍坏：先给重拍机会。返回 'go'（继续识别）或 'retake'（重拍）。
     input.click() 必须留在这次点击的调用栈里，否则移动端浏览器会拦掉相机。 */
  function askRetake(qa) {
    return new Promise(function (resolve) {
      var box = $('scanQa'), list = $('scanQaList');
      if (!box || !list) { resolve('go'); return; }
      while (list.firstChild) list.removeChild(list.firstChild);
      (qa.reasons || []).forEach(function (txt) {
        var li = document.createElement('li');
        li.textContent = txt;          // 本地文案也走 textContent，不拼 HTML
        list.appendChild(li);
      });
      box.classList.remove('hidden');
      /* 质检卡展开时把缩略图收窄：否则 58vh 的预览会把「重新拍一张」推到首屏以下，
         用户看到「看不清」却找不到按钮。 */
      $('scanStage').classList.add('qa-open');
      $('btnScanAbort').classList.add('hidden');   // 还没开始识别，不需要「取消识别」
      setScanHint('请确认照片是否清楚');
      function close() {
        box.classList.add('hidden');
        $('scanStage').classList.remove('qa-open');
        $('btnQaRetake').onclick = null;
        $('btnQaGoOn').onclick = null;
      }
      $('btnQaRetake').onclick = function () {
        var input = $('fileInput');
        close();
        try { input.value = ''; } catch (e) {}
        input.click();
        resolve('retake');
      };
      $('btnQaGoOn').onclick = function () { close(); resolve('go'); };
    });
  }

  /* 题位 → 裁剪上下边界（0–1 比例）。阶段②求解与确认页拖动共用同一口径：
     模型给的 box 是 0–100 百分比；没有就按题目数量等分；上下各留 6% 页高、
     条带最小 22% 页高，容忍估计偏差和题目下方附的图形。
     抽成纯函数，保证「确认页调准的位置」与「求解时裁的位置」起点一致。 */
  function cropRange(box, idx, total) {
    var n = Math.max(1, total || 1);
    var i = Math.max(0, idx || 0);
    var y0, y1;
    if (box && box.y1 > box.y0) { y0 = box.y0 / 100; y1 = box.y1 / 100; }
    else { y0 = i / n; y1 = (i + 1) / n; }
    y0 = Math.max(0, y0 - 0.06);
    y1 = Math.min(1, y1 + 0.06);
    if (y1 - y0 < 0.22) { var mid = (y0 + y1) / 2; y0 = Math.max(0, mid - 0.11); y1 = Math.min(1, mid + 0.11); }
    if (y1 <= y0) { y0 = 0; y1 = 1; }
    return { y0: y0, y1: y1 };
  }

  /* 把 0–1 的裁剪范围作用到图源，本地 canvas 输出 JPEG。纯端侧、零云端调用。
     确认页拖动时用它在预览区实时重裁，重裁结果直接覆盖 q._crop 供录入时存盘。 */
  function cropByRange(src, range, quality) {
    return new Promise(function (resolve) {
      if (!src || !range) { resolve(''); return; }
      var img = new Image();
      img.onload = function () {
        try {
          var W = img.width, H = img.height;
          var sy = Math.floor(H * range.y0);
          var sh = Math.max(1, Math.min(H - sy, Math.ceil(H * (range.y1 - range.y0))));
          var c = document.createElement('canvas');
          c.width = W; c.height = sh;
          c.getContext('2d').drawImage(img, 0, sy, W, sh, 0, 0, W, sh);
          resolve(c.toDataURL('image/jpeg', quality || 0.88));
        } catch (e) { resolve(''); }
      };
      img.onerror = function () { resolve(''); };
      img.src = src;
    });
  }

  /* 拍照后切图：从原始全分辨率图裁一条横带，再按需压到长边 maxSide。
     与 cropByRange 的区别是源图——旧版从已压到 2048 的整页图裁，单题只剩几百像素；
     新版直接从原图裁，单题独享完整分辨率预算，这才是切图提升清晰度的关键。 */
  function cropFromRaw(range, maxSide, quality) {
    return new Promise(function (resolve) {
      var img = rawCtx && rawCtx.img;
      if (!img || !range) { resolve(''); return; }
      try {
        var W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
        var sy = Math.floor(H * range.y0);
        var sh = Math.max(1, Math.min(H - sy, Math.ceil(H * (range.y1 - range.y0))));
        var c = document.createElement('canvas');
        c.width = W; c.height = sh;
        c.getContext('2d').drawImage(img, 0, sy, W, sh, 0, 0, W, sh);
        var scale = Math.min(1, (maxSide || 2048) / Math.max(c.width, c.height));
        if (scale < 1) {
          var out = document.createElement('canvas');
          out.width = Math.max(1, Math.round(c.width * scale));
          out.height = Math.max(1, Math.round(c.height * scale));
          out.getContext('2d').drawImage(c, 0, 0, out.width, out.height);
          c = out;
        }
        resolve(c.toDataURL('image/jpeg', quality || 0.8));
      } catch (e) {
        logScanError('gate-crop', e, { y0: range.y0, y1: range.y1 });
        resolve('');
      }
    });
  }

  function syncGateLines() {
    var b = gateCtx && gateCtx.range;
    if (!b) return;
    var top = $('gateTop'), bot = $('gateBottom'), band = $('gateBand');
    if (!top || !bot || !band) return;
    top.style.top = (b.y0 * 100).toFixed(2) + '%';
    bot.style.top = (b.y1 * 100).toFixed(2) + '%';
    band.style.top = (b.y0 * 100).toFixed(2) + '%';
    band.style.height = ((b.y1 - b.y0) * 100).toFixed(2) + '%';
    top.setAttribute('aria-valuenow', String(Math.round(b.y0 * 100)));
    bot.setAttribute('aria-valuenow', String(Math.round(b.y1 * 100)));
  }

  /* 手动转正兜底：个别照片不带 EXIF 标记，自动烘焙无从判断，让用户当场转 90°。
     dir=1 顺时针 / -1 逆时针。旋转的是 rawCtx.img（正向原图 canvas），
     显示图、切线范围、预览一并重置，确保「看到的」与「切出来的」始终同一方向。 */
  function rotateGate(dir) {
    if (!rawCtx || !rawCtx.img) { toast('没有可旋转的原图'); return; }
    var src = rawCtx.img;
    var sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
    var out = document.createElement('canvas');
    out.width = sh; out.height = sw;   // 90° 后宽高互换
    var ctx = out.getContext('2d');
    ctx.translate(sh / 2, sw / 2);
    ctx.rotate(dir * Math.PI / 2);
    ctx.drawImage(src, -sw / 2, -sh / 2);
    /* 旋转后全分辨率留在内存供切图；显示用压缩 dataURL，避免大 blob */
    var previewW = Math.min(sh, 1600), scale = Math.min(1, previewW / sh);
    var disp = document.createElement('canvas');
    disp.width = Math.max(1, Math.round(sh * scale));
    disp.height = Math.max(1, Math.round(sw * scale));
    disp.getContext('2d').drawImage(out, 0, 0, disp.width, disp.height);
    var url = disp.toDataURL('image/jpeg', 0.85);
    rawCtx.img = out;
    rawCtx.url = url;
    scanUrl = url;
    $('gateImg').src = url;
    if (gateCtx) { gateCtx.range = { y0: 0, y1: 1 }; syncGateLines(); }
    gatePreview(true);
    toast(dir > 0 ? '已顺时针转正 90°' : '已逆时针转正 90°');
  }

  var gatePreviewTimer = null;
  function gatePreview(immediate) {
    if (!gateCtx || !rawCtx) return;
    var token = gateCtx.range;
    function run() {
      cropFromRaw(token, 900, 0.72).then(function (u) {
        if (u && gateCtx && gateCtx.range === token) $('gatePreview').src = u;
      });
    }
    if (immediate) { run(); return; }
    if (gatePreviewTimer) clearTimeout(gatePreviewTimer);
    gatePreviewTimer = setTimeout(run, 90);
  }

  /* 质检通过后进入切图页：默认整页范围，用户把两条线拖到本题上下边界。
     本页零云端调用，只有点「识别这一道」才送图。 */
  function showCropGate() {
    if (!rawCtx || !rawCtx.img) { recognizeAndRoute(); return; }
    gateCtx = { range: { y0: 0, y1: 1 } };
    $('gateImg').src = scanUrl || '';
    syncGateLines();
    gatePreview(true);
    $('scanFail').classList.add('hidden');
    $('scanQa').classList.add('hidden');
    $('btnScanAbort').classList.add('hidden');
    backStack = [];
    showView('crop', true);
  }

  /* 切图确认：原图裁 → 长边 2048 → 本轮唯一送 AI 的图；
     同时记 figureKind='single'，让草稿恢复能分辨新旧口径。 */
  function confirmGate() {
    if (!gateCtx || !rawCtx) return;
    var btn = $('btnGateRecognize');
    btn.disabled = true;
    btn.textContent = '正在切图…';
    var range = { y0: gateCtx.range.y0, y1: gateCtx.range.y1 };
    cropFromRaw(range, 2048, 0.8).then(function (u) {
      btn.disabled = false;
      btn.textContent = '识别这一道';
      if (!u) { toast('切图失败，请重拍或换一张'); return; }
      scanCtx.figure = u;
      scanCtx.figureKey = 'F' + Date.now();
      scanCtx.figureKind = 'single';
      scanCtx.gateRange = range;
      saveDraft({ figure: u, figureKind: 'single', gateRange: range,
        questions: [], selected: [], idx: 0 });
      backStack = [];
      showView('scan');
      resetScanView();
      setScanHint('正在识别你框出的这道题…');
      recognizeAndRoute();
    });
  }

  /* 把整页图裁成「单题条带」：旧版阶段②用，阶段②已改用切图页结果，此函数仅留作兜底。 */
  function cropFigure(box, idx, total) {
    var src = scanCtx.figure;
    if (!src) return Promise.resolve('');
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () {
        /* 超大图的 canvas / toDataURL 可能抛异常（内存不足、尺寸超限）。
           旧版这里直接 reject 到统一失败出口 → 提示「未能取到答案」并跳首页；
           现在记日志后返回空串，由 ensureAnswer 回退整页原图，不让裁剪拖垮整题。 */
        try {
          var W = img.width, H = img.height;
          var range = cropRange(box, idx, total);
          var sy = Math.floor(H * range.y0);
          var sh = Math.max(1, Math.min(H - sy, Math.ceil(H * (range.y1 - range.y0))));
          var c = document.createElement('canvas');
          c.width = W; c.height = sh;
          c.getContext('2d').drawImage(img, 0, sy, W, sh, 0, 0, W, sh);
          resolve(c.toDataURL('image/jpeg', 0.88));
        } catch (e) {
          logScanError('crop', e, { w: img.width, h: img.height, srcLen: src.length });
          resolve('');
        }
      };
      img.onerror = function () {
        logScanError('crop-decode', new Error('题图解码失败'), { srcLen: src.length });
        resolve('');
      };
      img.src = src;
    });
  }

  function abortScan() {
    scanSeq++;               // 令所有在途识别/求解回调失效
    scanAborted = true;
    M.abort();               // 真中断云端 SSE，不让它继续烧 token
    batch = null;
    backStack = [];
    ZD.clearDraft();
    renderHome();
    showView('home');
    toast('已取消识别');
  }

  /* 阶段①：整页图 → 题号目录；阶段②：只对选中的题逐题求解（ensureAnswer）。
     进度文案随阶段变化，识别中可取消。 */
  function startScan(file) {
    if (!file) return;
    var seq = ++scanSeq;
    scanAborted = false;
    function alive() { return seq === scanSeq && !scanAborted; }
    showView('scan', true);
    if (scanUrl) URL.revokeObjectURL(scanUrl);
    scanUrl = URL.createObjectURL(file);
    $('scanImg').src = scanUrl;
    resetScanView();
    setScanHint('正在检查照片…');
    readAndPrepare(file, 2048).then(function (prep) {
      if (!alive()) return null;
      /* 图片解码失败（相册 HEIC/损坏/超大）：空图绝不进识别链。旧行为把空串交给
         recognize('')，CloudModel 静默换回内置模拟题库，用户看到与题干无关的题还以为
         识别成功。这里直接拦下并给明确提示 + 换图出口。 */
      if (!prep || !prep.dataUrl) { showDecodeFailure(file); return null; }
      /* 原始全分辨率图（已转正）留在内存供切图用；显示也改用转正图，
         否则 blob 原图在部分浏览器仍按未应用的 EXIF 显示成竖排，与切图方向对不上。
         createObjectURL 的临时 URL 及时回收，避免多次拍照累积。 */
      if (scanUrl) { try { URL.revokeObjectURL(scanUrl); } catch (e) {} }
      scanUrl = prep.uprightUrl || prep.dataUrl;
      $('scanImg').src = scanUrl;
      rawCtx = { img: prep.rawImg || null, url: scanUrl };
      scanCtx.figure = prep.dataUrl;
      scanCtx.figureKey = 'F' + Date.now();
      scanCtx.figureKind = 'pending';
      scanCtx.gateRange = null;
      /* 扫描草稿先落一份缩略图与空目录，后续阶段增量补齐。
         缩略图只用于失败恢复，识别/求解仍用内存里的原图，不影响答案质量。 */
      if (ZD.compressImage && scanCtx.figure) {
        ZD.compressImage(scanCtx.figure, 800, 0.5).then(function (thumb) {
          saveDraft({ figure: thumb || '', questions: [], selected: [], idx: 0 });
        }).catch(function () {});
      } else saveDraft({ figure: '', questions: [], selected: [], idx: 0 });
      var qa = prep && prep.qa;
      /* 拍后质检：明显读不了就先给一次重拍机会，避免白烧一次注定错的识别；
         勉强能读只在扫描页提一句，不打断。qa 为空（解码失败等）时直接放行。 */
      if (qa && qa.level === 'bad') {
        return askRetake(qa).then(function (v) { return { verdict: v }; });
      }
      if (qa && qa.level === 'soft') showQaNote(qa.text);
      return { verdict: 'go' };
    }).then(function (d) {
      if (!alive() || !d) return null;
      if (d.verdict === 'retake') {
        setScanHint('已放弃这一张，请重新拍一张');
        $('btnScanAbort').classList.remove('hidden');  // 留一个回首页的出口，避免卡在扫描页
        return null;
      }
      /* 质检通过先切图，不直接识别：由用户框出一道题后再送云端 */
      showCropGate();
      return null;
    });
  }

  /* 云端识别 + 结果分流，独立成函数供「重试识别」复用（同一张单题图重跑，不必重拍）。
     关键：云端调用失败（cloudFailed）绝不喂内置样例题，改为明确失败 + 写日志 + 原地留人重试。 */
  function recognizeAndRoute() {
    var seq = scanSeq;
    /* 不依赖 startScan 内的 alive()：本函数会被「重试识别」在 startScan 之外再次调用 */
    var live = function () { return seq === scanSeq && !scanAborted; };
    setScanHint('正在识别这道题…');
    return M.recognize(scanCtx.figure).then(function (r) {
      if (!live()) return null;
      /* 云端调用失败：自动重试已由模型层做过一次；仍失败就明确失败，不拿模拟题冒充真题 */
      if (r && r.cloudFailed) { showRecognizeFailure(r); return null; }
      if (!r || !r.ok) {
        if (r && r.cancelled) { setScanHint('已取消识别'); return null; }
        toast('识别失败：' + ((r && r.error) || '未知错误'));
        goBack(); return null;
      }
      var raw = r.questions || [];
      var qs = ZD.filterComplete(raw); // 不完整的题直接丢弃，不打扰用户
      saveDraft({ questions: qs, selected: [], idx: 0 });
      if (qs.length < raw.length) toast('部分题目识别不完整，已自动跳过');
      setScanHint('识别到这道题，正在整理…');
      /* 旧版这里人为 delay(700) 只为了让提示文字看得见；识别已按推荐链首个模型
         deepseek 秒回，再等 0.7 秒纯属拖慢主路径，直接放行。 */
      return live() ? qs : null;
    }).then(function (qs) {
      if (!live() || qs === null) return;
      if (!qs || !qs.length) { toast('没有识别到题目'); goBack(); return; }
      /* 切图前置后主路径不再进选题页：用户框出的那道就是目标。
         若模型仍返回多题（框太宽切进相邻题），只取第一道并提示重切。 */
      if (qs.length > 1) toast('这张图里识别到多道题，本次只处理第一道；可点「再切一道」继续');
      capCtx = { question: qs[0], suggestedCause: defaultCause(qs[0]) };
      prepareAndShowAnswer(qs[0], 1, 1);
    }).catch(function (err) {
      if (!live()) return;
      toast('识别失败：' + ((err && err.message) || '未知错误'));
      goBack();
    });
  }

  /* 云端识别失败：明确告知 + 写日志 + 原地留人。复用 scanFail 卡片，
     「重试」用同一张原图重跑识别（failCtx.recognize=true），不重拍、不喂样例题。 */
  function showRecognizeFailure(r) {
    var kind = r.kind || 'network';
    failCtx = { recognize: true, seq: scanSeq, kind: kind };
    $('btnFailRecrop').classList.toggle('hidden', !(rawCtx && rawCtx.img));
    $('scanFailKind').textContent = (kind === 'needLogin') ? '需要先登录 WorkBuddy'
      : (kind === 'timeout') ? '云端响应超时'
      : (kind === 'network') ? '云端没连上' : '云端没返回题目';
    updateFailLoginButtons(kind);
    $('scanFailText').textContent = (kind === 'needLogin')
      ? '云端识别需要先登录 WorkBuddy 账号：手机浏览器默认没有登录态。点「去登录 WorkBuddy」完成一次授权，再回来重试本题即可，不用重拍。'
      : (kind === 'timeout')
      ? '云端在 15 秒内没有返回结果（已按 deepseek 优先逐个换过模型）。请重拍一张更清楚、只框住一道题的照片，或稍后点「重试识别」。本次没有用模拟样例代替。'
      : r.retried
        ? '已经自动重试过一次，云端还是没能识别这一张。可以点「重试识别」再来一次，或换一张更清楚的图。本次没有用模拟样例代替。'
        : '云端这次没能识别这一张。可以点「重试识别」再来一次，或换一张更清楚的图。本次没有用模拟样例代替。';
    $('scanFailRaw').textContent = (r.error || '云端识别失败') +
      (r.firstError ? '（首次：' + r.firstError + '）' : '');
    $('btnFailRetry').textContent = '重试识别';
    $('btnFailSkip').textContent = '返回首页';
    $('scanFail').classList.remove('hidden');
    $('scanStage').classList.add('hidden');
    $('scanResult').classList.add('hidden');
    $('scanQa').classList.add('hidden');
    $('btnScanRecord').classList.add('hidden');
    $('btnScanCancel').classList.add('hidden');
    $('viewTitle').textContent = '识别失败';
    logScanError('recognize-' + kind, new Error(r.error || '云端识别失败'),
      { retried: r.retried === true, firstError: r.firstError || '' });
  }

  /* 把扫描页复位为「正在扫描」态 */
  function resetScanView() {
    $('scanStage').classList.remove('hidden');
    $('scanResult').classList.add('hidden');
    $('scanDup').classList.add('hidden');
    $('btnScanRecord').classList.add('hidden');
    $('btnScanCancel').classList.add('hidden');
    $('btnScanNextCrop').classList.add('hidden');
    var ra = $('btnRefreshAnswer');
    if (ra) { ra.classList.add('hidden'); ra.disabled = false; ra.textContent = '刷新答案'; }
    if ($('scanAnswerHint')) { $('scanAnswerHint').textContent = ''; $('scanAnswerHint').classList.add('hidden'); }
    scanAnswerCursor = -1;
    $('scanQa').classList.add('hidden');          // 质检卡与软提示每次拍照都重算，不沿用上一张的结论
    $('scanFail').classList.add('hidden');        // 失败卡不跨题/跨拍照残留
    $('btnFailRetry').classList.remove('hidden'); // 恢复「重试本题」（解码失败那次隐藏过）
    failCtx = null;
    showQaNote('');
    $('btnScanAbort').classList.remove('hidden');
    setScanHint('正在找准题号…');
  }

  /* 答案自检：模型老实说「无法确定/条件不足」时，绝不当成确定结论展示给用户。
     真实实测里旧实现会把这类回答原样显示在「正确答案」位置，看起来就是一个错答案。 */
  function isUncertainAnswer(r) {
    if (!r || !r.ok || !r.answer || r.cancelled) return true;
    if (r.uncertain) return true;
    return /无法确定|条件不足|缺少图中|缺少数|无法计算|信息不足|请补充|题目未给出|未提供|无法作答/.test(String(r.answer));
  }
  /* 选择题答案若写成「纯字母」却不在给定选项里（如凭空冒出 E），判为可疑；
     数值/文字答案不硬拦，交给不确定检测处理，避免误伤正常作答。 */
  function isBadChoiceAnswer(q, ans) {
    if (!q.options || !q.options.length) return false;
    if (q.type !== '选择' && q.type !== '多选') return false;
    var letters = q.options.map(function (o) { return String(o).trim().charAt(0).toUpperCase(); })
      .filter(function (x) { return /^[A-Z]$/.test(x); });
    if (!letters.length) return false;
    var a = String(ans || '').trim().toUpperCase();
    if (!/^[A-Z]{1,4}$/.test(a)) return false;
    return !letters.some(function (L) { return a.indexOf(L) >= 0; });
  }

  /* 阶段②：题图就是切图页裁出的那张单题图，不再按 box 二次裁、也不做整页复核
     （送的已是同一张图，重复问没有意义，只会多烧 token）。
     sim 模式样例题自带答案，直接放行；云端答案可疑时明确提示重切题图。 */
  function ensureAnswer(q, idx, total) {
    if (q.answer) return Promise.resolve(q);
    setScanHint('正在解这道题…');
    if (M.isSim()) {
      return M.answer(q).then(function (r) {
        if (!r || !r.ok || !r.answer) throw new Error((r && r.error) || '云端未返回答案');
        q.answer = r.answer; q.turn = r.turn || ''; q.analysis = r.analysis || '';
        return q;
      });
    }
    var img = q._crop || scanCtx.figure || '';
    if (!img) throw new Error('本题没有可用题图，请重新切图');
    q._crop = img;   // 临时字段，confirmCapture 用完即删
    /* 请求体过大是传输失败的常见原因：本地再压一档，牺牲一点清晰度换一次成功。 */
    if (img.length > 1200000 && ZD.compressImage) {
      return ZD.compressImage(img, 1280, 0.66).then(function (small) {
        return answerWithGate(q, small || img);
      });
    }
    return answerWithGate(q, img);
  }
  function answerWithGate(q, img) {
    return M.answer(q, img).then(function (r) {
      if (isUncertainAnswer(r)) {
        throw new Error((r && r.error) || '这道题没看清，请用「重新切题图」框得更准一些');
      }
      if (isBadChoiceAnswer(q, r.answer)) throw new Error('答案未落在题目选项内，请重新切题图或到确认页手动核对');
      var garbled = M.answerGarbled && M.answerGarbled(r);
      if (garbled) {
        var ge = new Error('答案返回' + garbled + '，已拦截。请点「刷新答案」换 AI 重试。');
        ge.garbledAnswer = true;
        throw ge;
      }
      q.answer = r.answer; q.turn = r.turn || ''; q.analysis = r.analysis || '';
      return q;
    });
  }
  function prepareAndShowAnswer(q, idx, total) {
    var seq = scanSeq;
    ensureAnswer(q, idx, total).then(function () {
      if (seq !== scanSeq || scanAborted) return;
      capCtx = { question: q, suggestedCause: defaultCause(q) };
      showScanAnswer(q);
    }).catch(function (err) {
      if (seq !== scanSeq || scanAborted) return;
      if (err && err.garbledAnswer) {
        // 乱码答案不进失败卡：留在确认页，给「刷新答案」出口，题干与题图都保留。
        q._answerHint = err.message;
        showScanAnswer(q);
        return;
      }
      showScanFailure(err, q, idx, total, seq);
    });
  }

  /* 求解失败：原地留人 + 可重试，不再 toast 后 goBack 把整次录入作废 */
  function showScanFailure(err, q, idx, total, seq) {
    var kind = failKind(err);
    var raw = (err && err.message) || '调用失败';
    failCtx = { q: q, idx: idx, total: total, seq: seq, kind: kind };
    $('scanFailKind').textContent = (kind === 'needLogin') ? '需要先登录 WorkBuddy'
      : (kind === 'timeout') ? '云端响应超时'
      : (kind === 'network') ? '网络或云端没连上'
      : (kind === 'content') ? '这道题的条件没看清'
      : (kind === 'cancelled') ? '这次求解已取消' : '这次没能取到答案';
    updateFailLoginButtons(kind);
    $('scanFailText').textContent = failMessage(kind);
    $('scanFailRaw').textContent = raw;
    $('btnFailSkip').textContent = (batch && idx < total) ? '跳过，下一题' : '跳过，返回首页';
    $('btnFailRecrop').classList.toggle('hidden', !(rawCtx && rawCtx.img));
    $('scanFail').classList.remove('hidden');
    $('scanStage').classList.add('hidden');
    $('scanResult').classList.add('hidden');
    $('scanQa').classList.add('hidden');
    $('btnScanRecord').classList.add('hidden');
    $('btnScanCancel').classList.add('hidden');
    $('viewTitle').textContent = '求解失败';
    logScanError('answer-' + kind, err, { idx: idx, total: total, no: q.no || '' });
    /* 现场写进草稿：即使随后页面被系统回收，重试也不必重拍重识别 */
    var d = ZD.getDraft() || {};
    saveDraft({ questions: (d.questions && d.questions.length ? d.questions : [q]), idx: idx - 1 });
  }

  /* 图片读不出来（相册 HEIC/损坏/超大）：明确提示换一张 JPG/PNG，而不是静默换成模拟题。
     复用 scanFail 卡片，但隐藏「重试本题」（同一张图重试无效），把出口换成重拍/相册。 */
  function showDecodeFailure(file) {
    var type = (file && file.type) || '';
    var name = (file && file.name) || '';
    var heic = /heic|heif/i.test(type + ' ' + name);
    failCtx = null;
    $('scanFailKind').textContent = '这张图片读不出来';
    $('scanFailText').textContent = heic
      ? 'iPhone 相册的 HEIC 格式暂时读不了。请在相册里选 JPG/PNG 格式的截图，或重新拍一张。'
      : '图片可能已损坏、过大或格式不被支持。请换一张 JPG/PNG 图片，或重新拍一张。这一张没有送去识别，也没有产生费用。';
    $('scanFailRaw').textContent = '解码失败 · ' + (type || '未知格式');
    $('btnFailRetry').classList.add('hidden');   // 同一张图重试无意义，不显示「重试本题」
    $('btnFailRecrop').classList.add('hidden');  // 解码失败时根本没有原图可切
    $('btnFailSkip').textContent = '返回首页';
    $('scanFail').classList.remove('hidden');
    $('scanStage').classList.add('hidden');
    $('scanResult').classList.add('hidden');
    $('scanQa').classList.add('hidden');
    $('btnScanRecord').classList.add('hidden');
    $('btnScanCancel').classList.add('hidden');
    $('viewTitle').textContent = '图片读不出来';
    logScanError('decode', new Error('图片解码失败'), { type: type });
  }

  /* 过渡页答案态：先给答案，满足只查答案的人；后台学科/题型/知识点/错因不在此展示 */
  function showScanAnswer(q) {
    capCtx = { question: q, suggestedCause: defaultCause(q) };
    renderScanAnswer(q);
    $('scanStage').classList.add('hidden');
    $('scanDup').classList.add('hidden');
    $('scanResult').classList.remove('hidden');
    $('btnScanRecord').classList.remove('hidden');
    $('btnScanCancel').classList.remove('hidden');
    var ra = $('btnRefreshAnswer');
    if (ra) ra.classList.toggle('hidden', !!M.isSim());
    $('btnScanNextCrop').classList.toggle('hidden', !rawCtx || !rawCtx.img);
    $('viewTitle').textContent = (batch && batch.questions.length > 1)
      ? ('第 ' + (batch.idx + 1) + ' / ' + batch.questions.length + ' 题')
      : '识别中';
  }

  /* 确认页「刷新答案」：直接换另一家 AI 重算，只改答案/关键一步/解析，
     题干、选项、知识点、错因一律不动；乱码结果不覆盖原答案、不入库。 */
  var scanAnswerCursor = -1;
  function refreshScanAnswer() {
    if (!capCtx || !capCtx.question || !M || M.isSim()) return;
    var q = capCtx.question;
    var btn = $('btnRefreshAnswer');
    if (!btn || btn.disabled) return;
    var cands = M.aiCandidates ? M.aiCandidates() : [];
    if (!cands.length) { toast('请在设置里配置自带 AI 或登录 WorkBuddy'); return; }
    var CM = window.ZD_MODEL && window.ZD_MODEL._CloudModel;
    var curEngine = (CM && CM._customChain && CM._customChain.length) ? 'custom' : 'workbuddy';
    var nextIdx = -1;
    for (var i = 0; i < cands.length; i++) {
      var at = (scanAnswerCursor + 1 + i) % cands.length;
      if (cands[at].engine !== curEngine) { nextIdx = at; break; }
    }
    if (nextIdx < 0) nextIdx = (scanAnswerCursor + 1) % cands.length;
    var cand = cands[nextIdx];
    btn.disabled = true;
    btn.textContent = '刷新中…';
    setScanHint('正在用 ' + cand.label + ' 重新生成答案…');
    var img = q._crop || scanCtx.figure || '';
    return M.answerWithEngine(q, img, cand.engine, cand.model).then(function (r) {
      btn.disabled = false; btn.textContent = '刷新答案';
      if (!r || !r.ok || (M.answerGarbled && M.answerGarbled(r))) {
        q._answerHint = (r && r.error) || '答案仍含乱码，已保留原答案';
        renderScanAnswer(q);
        toast('刷新未成功');
        return;
      }
      scanAnswerCursor = nextIdx;
      q.answer = r.answer; q.turn = r.turn || ''; q.analysis = r.analysis || '';
      q._answerHint = cands.length > 1 ? ('已换 ' + cand.label + ' 更新答案') : '已重新生成答案';
      renderScanAnswer(q);
      toast('答案已刷新');
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = '刷新答案';
      q._answerHint = (e && e.message) || '刷新失败';
      renderScanAnswer(q);
      toast('刷新未成功');
    });
  }

  /* 选题页：题号作徽标 + 题干前 10 个字预览，方便对着纸质试卷逐题确认；
     先不展示答案，支持复选。 */
  var pickCtx = { questions: [], selected: [] };
  /* 选题页预览：统一走核心层的去号口径，再压成单行（题号已由徽标显示） */
  function stripLeadingNumber(stem) {
    return ZD.stripQNumber(stem).replace(/\s+/g, ' ').trim();
  }
  function showPickView(qs) {
    pickCtx.questions = qs;
    pickCtx.selected = qs.map(function () { return false; });
    var labels = ZD.pickIdentifiers(qs);
    var ul = $('pickList');
    ul.innerHTML = '';
    qs.forEach(function (q, i) {
      var li = document.createElement('li');
      li.className = 'pick-item';
      li.dataset.idx = String(i);
      var tag = document.createElement('span');
      tag.className = 'pick-no';
      tag.textContent = labels[i];
      li.appendChild(tag);
      var prev = document.createElement('span');
      prev.className = 'pick-stem';
      var body = stripLeadingNumber(q.stem);
      prev.textContent = body.slice(0, 10) + (body.length > 10 ? '…' : '');
      li.appendChild(prev);
      li.addEventListener('click', function () { togglePick(i); });
      ul.appendChild(li);
    });
    $('pickTitle').textContent = '这张照片里识别出 ' + qs.length + ' 道题，选你想查的（可多选）';
    $('btnPickAll').textContent = '全选';
    updatePickCount();
    backStack = [];
    showView('pick');
  }
  function togglePick(i) {
    pickCtx.selected[i] = !pickCtx.selected[i];
    var li = $('pickList').children[i];
    if (li) li.classList.toggle('selected', pickCtx.selected[i]);
    updatePickCount();
  }
  function updatePickCount() {
    var n = pickCtx.selected.filter(Boolean).length;
    $('btnPickConfirm').textContent = '确认选择（已选 ' + n + '）';
    $('btnPickConfirm').disabled = n === 0;
  }

  /* 逐题处理：确认选择后按图片顺序一道一道来，同一时刻只处理一道 */
  function startBatch(questions) {
    batch = { questions: questions, idx: 0 };
    saveDraft({ questions: pickCtx.questions, selected: pickCtx.selected.slice(), idx: 0 });
    processBatchIndex(0);
  }
  function processBatchIndex(i) {
    if (i >= batch.questions.length) { finishBatch(); return; }
    batch.idx = i;
    saveDraft({ questions: batch.questions, selected: [], idx: i }); // 每处理一题刷新草稿，失败可原位恢复
    showView('scan'); // 切到过渡页（不压栈，返回键隐藏）
    resetScanView();
    prepareAndShowAnswer(batch.questions[i], i + 1, batch.questions.length);
  }
  function advanceBatch() {
    if (batch && batch.idx < batch.questions.length - 1) processBatchIndex(batch.idx + 1);
    else finishBatch();
  }
  function finishBatch() {
    batch = null;
    backStack = [];
    ZD.clearDraft();
    renderHome();
    showView('home');
  }

  /* 过渡页答案态：先给答案，满足只查答案的人；题干与选项一并展示。
     「我的作答」只在模拟模式由样例生成——真实拍摄的新卷子没有作答，绝不编造。 */
  function renderScanAnswer(q) {
    paintStem($('scanStem'), ZD.stripQNumber(q.stem));
    paintOptions($('scanOptions'), q.options);
    $('scanAnswer').textContent = q.answer || '';
    var hint = $('scanAnswerHint');
    if (hint) {
      var txt = q._answerHint || '';
      hint.textContent = txt;
      hint.classList.toggle('hidden', !txt);
    }
    $('scanTurn').textContent = q.turn || '';
    var ma = M.isSim() ? simulatedMyAnswer(q) : '';
    if (ma) { $('scanMyAnswer').textContent = '你的作答：' + ma; $('scanMyAnswer').classList.remove('hidden'); }
    else { $('scanMyAnswer').textContent = ''; $('scanMyAnswer').classList.add('hidden'); }
    $('scanSimNote').classList.toggle('hidden', !M.isSim());
  }

  /* 录入判断：题干完全一致视为已存在 → 记一次错误（+1）；否则跳确认页预填 */
  function handleScanRecord() {
    if (!capCtx || !capCtx.question) return;
    var q = capCtx.question;
    var existing = ZD.findExistingQuestion(q.stem, q.kp);
    if (existing) {
      ZD.append('recorded_again', { qid: existing, kp: q.kp, t: Date.now() });
      ZD.save();
      scanDupQid = existing;
      $('scanResult').classList.add('hidden');
      $('btnScanRecord').classList.add('hidden');
      $('btnScanCancel').classList.add('hidden');
      $('scanDup').classList.remove('hidden');
      $('scanDupText').textContent = '这道题已在错题本中，本次错误已记录（+1）。';
      $('btnScanHome').textContent = (batch && batch.idx < batch.questions.length - 1) ? '下一道题' : '返回首页';
      toast('已记录一次错误');
    } else {
      fillCapturePage(); // 预填学科/知识点/题型/题干/错因
      showView('capture', true);
      autoGrow($('capStem'));   // 视图可见后重算高度，避免内容被裁
      autoGrow($('capOptions'));
    }
  }

  /* 确认页切图：两条可拖动线共享 capCtx.cropBox（0–1 比例），预览用本地 canvas 重裁。
     触摸走 Pointer Events（setPointerCapture 保证手指划出细线后仍收到 move），
     键盘用上下方向键，role=slider 让读屏能报出边界位置。全程零云端调用。 */
  var recropTimer = null;
  function syncCropLines() {
    var b = capCtx && capCtx.cropBox;
    if (!b) return;
    var top = $('capCropTop'), bot = $('capCropBottom'), band = $('capCropBand');
    if (!top || !bot || !band) return;
    top.style.top = (b.y0 * 100).toFixed(2) + '%';
    bot.style.top = (b.y1 * 100).toFixed(2) + '%';
    band.style.top = (b.y0 * 100).toFixed(2) + '%';
    band.style.height = ((b.y1 - b.y0) * 100).toFixed(2) + '%';
    top.setAttribute('aria-valuenow', String(Math.round(b.y0 * 100)));
    bot.setAttribute('aria-valuenow', String(Math.round(b.y1 * 100)));
  }
  function recropPreview(immediate) {
    if (!capCtx || !capCtx.cropBox || !scanCtx.figure) return;
    var q = capCtx.question;
    function run() {
      cropByRange(scanCtx.figure, capCtx.cropBox, 0.88).then(function (u) {
        if (u && capCtx && capCtx.question === q) {
          q._crop = u;
          $('capCropPreview').src = u;
        }
      });
    }
    if (immediate) { run(); return; }
    if (recropTimer) clearTimeout(recropTimer);
    recropTimer = setTimeout(run, 90);
  }

  /* 把识别结果预填到「识别确认」页，供用户确认或修改。
     学科跟随云端识别（拍物理题就是物理），知识点下拉同步切到该学科，不再写死 MATH。 */
  function fillCapturePage() {
    var q = capCtx.question;
    var subject = q.subject || (q.kp ? String(q.kp).split('.')[0] : 'MATH');
    var known = D.SUBJECTS.some(function (s) { return s.id === subject; });
    if (!known) subject = 'MATH';
    fillSelect($('capSubject'), D.SUBJECTS, 'id', 'name');
    $('capSubject').value = subject;
    fillKpSelect(subject);
    $('capKp').value = q.kp;
    $('capType').value = q.type;
    /* 转录进错题本前就去掉原卷题号：确认页所见即所得，用户改完也不用再见编号 */
    $('capStem').value = ZD.stripQNumber(q.stem);
    $('capOptions').value = (q.options || []).join('\n');
    /* 确认页切图：有整页图时展示整页 + 两条可拖动线，下方实时预览裁出的本题；
       没有整页图（模拟模式／草稿图缺失）时退回静态单题图，不显示裁切线。 */
    var capFig = q._crop || scanCtx.figure;
    /* 切图已前置到拍照之后，确认页不再二次裁切：直接展示这一道题的题面。 */
    $('capFigureWrap').classList.toggle('hidden', !capFig);
    $('capCropStage').classList.add('crop-disabled');
    $('capCropTools').classList.add('hidden');
    $('capCropPreviewWrap').classList.add('hidden');
    $('capFigureLabel').textContent = capFig ? '本题题面（拍照时已切好）' : '本题图形';
    if (capFig) $('capFigureImg').src = capFig;
    capCtx.cropBox = null;
    fillSelect($('capCause'), D.CAUSES, 'id', 'name');
    $('capCause').value = capCtx.suggestedCause || 'concept';
    $('capSimNote').classList.toggle('hidden', !M.isSim());
  }

  /* 知识点值载体：内置 kp + 该学科全部自建节点（扁平），保证 capKp.value 任意树节点都能命中。
     视觉隐藏，只供确认/回填/验收读取；真正的交互在下面的分层树。 */
  function fillKpSelect(subjectId) {
    var kps = D.KNOWLEDGE.filter(function (k) { return k.id.indexOf(subjectId) === 0; });
    var leaves = (D.KP_LEAVES || []).filter(function (k) { return k.id.indexOf(subjectId + '.') === 0; });
    var ext = (ZD.state.knowledgeExt || []).filter(function (n) { return n.subject === subjectId; });
    fillSelect($('capKp'), kps.concat(leaves, ext), 'id', 'name');
    renderKpTree(subjectId);
  }

  /* 分层树：unit 分组 → 内置/自建节点（递归 children）。
     初始只显示一级分组、全部收起（不自动展开选中项路径）——避免一屏铺开上百个选项。
     交互：点分组标题展开/收起该组；点「词条行本身」＝选中＋展开/收起它的下级（不必只点小三角）；
     行首箭头保留为辅助入口，点它只切展开、不改选中。右侧【＋】弹悬浮窗在该节点下建真知识点。
     选中值写回 #capKp（值载体），confirmCapture 不改一行。 */
  function renderKpTree(subjectId) {
    var wrap = $('capKpTree');
    if (!wrap) return;
    wrap.innerHTML = '';
    var tree = ZD.kpTree(subjectId);
    var current = $('capKp').value;

    function setSelected(row) {
      [].slice.call(wrap.querySelectorAll('.kp-node')).forEach(function (r) {
        r.classList.remove('selected'); r.setAttribute('aria-selected', 'false');
      });
      row.classList.add('selected'); row.setAttribute('aria-selected', 'true');
    }

    /* 单一递归：节点行 + 子节点容器一起挂进 parent；open 完全由调用方决定（初始一律 false）。 */
    function nodeRow(node, parent, depth, isCustom) {
      var kids = node.children || [];
      var row = document.createElement('div');
      row.className = 'kp-node' + (node.id === current ? ' selected' : '') +
        (node.sk ? ' sk' : '') + (kids.length ? ' has-kids' : '');
      row.setAttribute('role', 'treeitem');
      row.setAttribute('tabindex', '0');
      row.setAttribute('data-kp-id', node.id);
      row.setAttribute('aria-selected', node.id === current ? 'true' : 'false');
      if (kids.length) row.setAttribute('aria-expanded', 'false');
      row.style.paddingLeft = (6 + depth * 14) + 'px';

      var name = document.createElement('span');
      name.className = 'kp-node-name' + (node.leaf ? ' leaf' : '');
      name.textContent = (isCustom ? '◆ ' : (node.leaf ? '· ' : '')) + node.name;
      row.appendChild(name);

      var kidBox = null, toggle = null;
      function applyOpen(open) {
        if (!kidBox) return;
        kidBox.classList.toggle('hidden', !open);
        if (toggle) {
          toggle.textContent = open ? '▾' : '▸';
          toggle.setAttribute('aria-label', (open ? '收起' : '展开') + '「' + node.name + '」的细分知识点');
        }
        row.setAttribute('aria-expanded', open ? 'true' : 'false');
      }
      if (kids.length) {
        toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'kp-node-toggle';
        toggle.textContent = '▸';
        toggle.setAttribute('aria-label', '展开「' + node.name + '」的细分知识点');
        toggle.addEventListener('click', function (e) {
          e.stopPropagation();
          applyOpen(kidBox.classList.contains('hidden'));
        });
        kidBox = document.createElement('div');
        kidBox.className = 'kp-children hidden';
        row._setOpen = applyOpen; // 供 revealKpNode 逐层展开
        row.appendChild(toggle);
      }

      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'kp-node-add';
      add.textContent = '＋';
      add.setAttribute('aria-label', '在「' + node.name + '」下新建知识点');
      add.addEventListener('click', function (e) {
        e.stopPropagation(); openKpCreate(node.id, node.name);
      });
      row.appendChild(add);

      /* 点词条行本身：选中 + （有下级时）展开/收起 —— 符合「点哪个词条展开哪个」 */
      var pick = function () {
        $('capKp').value = node.id;
        setSelected(row);
        if (kids.length) applyOpen(kidBox.classList.contains('hidden'));
      };
      row.addEventListener('click', pick);
      bindActivate(row, pick);
      parent.appendChild(row);

      if (kidBox) {
        parent.appendChild(kidBox);
        kids.forEach(function (c) { nodeRow(c, kidBox, depth + 1, true); });
      }
    }

    tree.forEach(function (group) {
      var h = document.createElement('button');
      h.type = 'button';
      h.className = 'kp-tree-group' + (group.nodes.length ? '' : ' no-kids');
      if (group.nodes.length) h.setAttribute('aria-expanded', 'false');
      var arrow = document.createElement('span');
      arrow.className = 'kp-group-arrow';
      arrow.textContent = group.nodes.length ? '▸' : '·';
      var label = document.createElement('span');
      label.textContent = group.unit + '（' + group.nodes.length + '）';
      h.appendChild(arrow); h.appendChild(label);

      var box = document.createElement('div');
      box.className = 'kp-group-children hidden';
      group.nodes.forEach(function (n) { nodeRow(n, box, 0, false); });
      if (group.nodes.length) {
        h._setOpen = function (open) {
          box.classList.toggle('hidden', !open);
          arrow.textContent = open ? '▾' : '▸';
          h.setAttribute('aria-expanded', open ? 'true' : 'false');
        };
        h.addEventListener('click', function () { h._setOpen(box.classList.contains('hidden')); });
      }
      wrap.appendChild(h);
      wrap.appendChild(box);
    });

    var hint = document.createElement('p');
    hint.className = 'q-note kp-create-hint';
    hint.textContent = '点分组或词条逐层展开；「· 」是细分知识点，「◆」是自己建的，都可选中录入、进学情、能出题。';
    wrap.appendChild(hint);
  }

  /* 展开到指定节点并高亮：新建词条成功、或采用已有相似词条后调用。
     初始渲染不自动展开；这是用户主动操作后的定位，不算「初始展开」。 */
  function revealKpNode(id) {
    var wrap = $('capKpTree');
    var row = [].slice.call(wrap.querySelectorAll('.kp-node'))
      .filter(function (r) { return r.getAttribute('data-kp-id') === id; })[0];
    if (!row) return;
    var cur = row;
    while (cur && cur.classList && cur.classList.contains('kp-node')) {
      if (cur._setOpen) cur._setOpen(true);
      var box = cur.parentElement;
      if (box && box.classList.contains('kp-children')) {
        var parentRow = box.previousElementSibling;
        if (parentRow && parentRow.classList.contains('kp-node')) { cur = parentRow; continue; }
      }
      if (box && box.classList.contains('kp-group-children')) {
        var gh = box.previousElementSibling;
        if (gh && gh._setOpen) gh._setOpen(true);
      }
      break;
    }
    $('capKp').value = id;
    [].slice.call(wrap.querySelectorAll('.kp-node')).forEach(function (r) {
      r.classList.remove('selected'); r.setAttribute('aria-selected', 'false');
    });
    row.classList.add('selected'); row.setAttribute('aria-selected', 'true');
    try { wrap.scrollTop = Math.max(0, row.offsetTop - wrap.offsetTop - 24); } catch (e) {}
  }

  /* 新建知识点：弹居中悬浮窗录入（手机软键盘弹起时输入框仍在上半屏，不被遮挡）。
     提交时先查相似度：>50% 弹确认让用户选已有词条或坚持新建；通过后才真正建节点。 */
  var kpCreateCtx = null;  // {parentId, parentName}
  var kpPendingName = '';  // 相似度确认期间暂存的输入名

  function openKpCreate(parentId, parentName) {
    kpCreateCtx = { parentId: parentId, parentName: parentName };
    $('kpCreateTitle').textContent = '新建知识点';
    $('kpCreateSub').textContent = '挂在「' + parentName + '」下，与它已有的下级词条并列';
    $('kpCreateInput').value = '';
    $('kpCreateModal').classList.remove('hidden');
    setTimeout(function () { try { $('kpCreateInput').focus(); } catch (e) {} }, 60);
  }
  function closeKpCreate() {
    $('kpCreateModal').classList.add('hidden');
    kpCreateCtx = null;
  }
  function closeKpSim() { $('kpSimModal').classList.add('hidden'); }

  /* 真正执行新建：重建载体与树，展开并高亮新节点（与已有下级并列） */
  function doCreateKp(name, parentId) {
    var node = ZD.createCustomKp(name, parentId);
    if (!node) { toast('新建失败，请换一个名字'); return; }
    closeKpCreate();
    fillKpSelect($('capSubject').value);
    revealKpNode(node.id);
    toast('已新建「' + name + '」，录入后会单独进学情');
  }

  function submitKpCreate() {
    if (!kpCreateCtx) return;
    var name = $('kpCreateInput').value.trim();
    if (!name) { $('kpCreateInput').focus(); return; }
    var sims = ZD.findSimilarKp(name, $('capSubject').value, 5, 0.5);
    if (sims.length) {
      kpPendingName = name;
      $('kpSimNote').textContent = '「' + name + '」与已有知识点相似。可选一个已有词条（不会新建），或坚持新建。';
      var list = $('kpSimList');
      list.innerHTML = '';
      sims.forEach(function (s) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'sim-item';
        var nm = document.createElement('span');
        nm.className = 'sim-name'; nm.textContent = '使用「' + s.name + '」';
        var sc = document.createElement('span');
        sc.className = 'sim-score'; sc.textContent = Math.round(s.score * 100) + '%';
        b.appendChild(nm); b.appendChild(sc);
        b.addEventListener('click', function () {
          closeKpSim(); closeKpCreate();
          revealKpNode(s.id);
          toast('已选用已有知识点「' + s.name + '」');
        });
        list.appendChild(b);
      });
      $('kpCreateModal').classList.add('hidden');
      $('kpSimModal').classList.remove('hidden');
      return;
    }
    doCreateKp(name, kpCreateCtx.parentId);
  }

  /* 模拟模式下「我的作答」：客观题给一条确定性的错误答案样本；
     主观题（解答 / 证明等手写量大）返回空，详情页改走「补拍原始答案」。
     界面明示「模拟识别结果」，绝不伪装成真实 OCR 结果。 */
  function simulatedMyAnswer(q) {
    if (q.type === '选择' || q.type === '多选') {
      var wrong = (q.options || []).map(function (o) { return o.charAt(0); })
        .filter(function (x) { return (q.answer || '').indexOf(x) < 0; });
      return wrong.length ? wrong[0] : '';
    }
    if (q.type === '填空') {
      var s = (q.answer || '').replace(/\d+/, function (m) { return String(Number(m) + 1); });
      return s === q.answer ? '' : s;
    }
    return '';
  }

  function confirmCapture() {
    if (capSaving || !capCtx || !capCtx.question) return;
    var q = capCtx.question;
    q.kp = $('capKp').value;
    /* 旧的「自定义说法」入口已移除，统一走分层树末层自建真知识点；
       老题快照已有的 kpCustom 原样保留，不在此处清空（兼容历史数据的显示）。 */
    q.type = $('capType').value;
    q.subject = $('capSubject').value;
    /* 落库口径：错题本里只存纯题干，原卷题号一律不进本地题库素材 */
    q.stem = ZD.stripQNumber($('capStem').value.trim() || q.stem);
    var optText = $('capOptions').value.trim();
    q.options = optText
      ? optText.split('\n').map(function (x) { return x.trim(); }).filter(Boolean)
      : null;
    /* 录入前最后闸门：题干/答案含乱码一律不写进错题本，回到确认页用「刷新答案」处理。 */
    if (M.recognitionGarbage && M.recognitionGarbage(q)) {
      toast('题干含乱码，请重新切题识别');
      return;
    }
    if (M.answerGarbled && M.answerGarbled(q)) {
      toast('答案含乱码，请点「刷新答案」后再录入');
      return;
    }
    delete q._answerHint;
    var qid = 'C' + Date.now();
    q.id = qid;
    /* 题图：优先用阶段②已裁好的单题图（一页多题各存各的，互不混淆）；
       裁剪不可用（模拟模式／无题位且图解码失败）才退回整页原图并共用 key。
       _crop 是临时缓存，用完即删，绝不写进题库快照。
       写盘放不下时不再直接跳过：core.saveImageResilient 会在本地逐级压缩后重试，
       再不行才降质历史大图腾空间；只有全部失败才明确提示「只保存文字」。 */
    var figure = q._crop || scanCtx.figure || '';
    var figureKey = q._crop ? ('FIG-' + qid) : scanCtx.figureKey;
    delete q._crop;
    ZD.state.questions[qid] = q;
    /* 文字与事件流先同步落库：图片压缩哪怕耗时或最终失败，题目本身不会丢。 */
    ZD.append('captured', {
      qid: qid, kp: q.kp, subject: q.subject, source: q.source,
      /* 真实云端识别不编造「我的作答」：新卷子没做过，留空走详情页「补拍原始答案」 */
      myAnswer: M.isSim() ? simulatedMyAnswer(q) : ''
    });
    ZD.append('cause_tagged', { qid: qid, cause: $('capCause').value, sub: null });
    ZD.append('answer_shown', { qid: qid });
    ZD.save();
    ZD.clearDraft();  // 录入成功，扫描现场不再需要保留
    function finish() {
      capSaving = false;
      openResult(qid, true);
    }
    /* 整页原卷留档：低质压缩档存 PAGE-<qid>，题目快照记 pageFigureKey，
       随 figures 桶与题目快照一起导出/导入。单题图是题面主体，整页图只是
       「看整页原卷」的补充，所以写不下就只放弃留档，绝不影响已落库的文字。 */
    function savePageFigure() {
      var pageSrc = scanCtx.figure || '';
      if (!pageSrc) return Promise.resolve(false);
      var pageKey = 'PAGE-' + qid;
      function write(data) {
        return ZD.saveImageResilient('figure', pageKey, data).then(function (r) {
          if (!r.ok) return false;
          q.pageFigureKey = pageKey;
          ZD.save();
          return true;
        }, function () { return false; });
      }
      if (ZD.compressImage) {
        return ZD.compressImage(pageSrc, 1280, 0.55).then(function (small) {
          return write(small || pageSrc);
        }, function () { return write(pageSrc); });
      }
      return write(pageSrc);
    }
    function afterFigure() {
      savePageFigure().then(function (ok) {
        if (!ok) toast('整页原卷太大，本次未留档；本题图形仍可回看');
        finish();
      });
    }
    if (figure && figureKey) {
      q.figureKey = figureKey;
      capSaving = true;
      ZD.saveImageResilient('figure', figureKey, figure).then(function (r) {
        if (!r.ok) {
          q.figureKey = '';
          ZD.save();
          toast('题图已自动压缩仍放不下，本机存储空间不足；本次只保存文字（题干与选项已保留）');
        } else if (r.compressed) {
          toast('题图已自动压缩后保存');
        }
        afterFigure();
      }, function () {
        q.figureKey = '';
        ZD.save();
        toast('题图保存失败，本次只保存文字（题干与选项已保留）');
        afterFigure();
      });
    } else {
      if (scanCtx.figure) capSaving = true;   // 留档压缩期间不能重复点「确认」
      afterFigure();
    }
  }

  /* 题面原卷大图全屏查看：结果页/详情页的题图与整页留档都可点开，纯本地展示 */
  function openLightbox(src) {
    var box = $('imgLightbox');
    if (!box || !src) return;
    $('lightboxImg').src = src;
    box.classList.remove('hidden');
    var btn = $('btnLightboxClose');
    if (btn) btn.focus();
  }
  function closeLightbox() {
    var box = $('imgLightbox');
    if (box) box.classList.add('hidden');
  }

  /* ---------------- 结果页（中枢） ---------------- */
  var resCtx = null; // {qid}

  function openResult(qid, freshCapture) {
    resCtx = { qid: qid, freshCapture: !!freshCapture };
    var det = ZD.questionDetail(qid);
    var q = det.q;
    var fig = q.figureKey ? ZD.getFigure(q.figureKey) : '';
    var page = q.pageFigureKey ? ZD.getFigure(q.pageFigureKey) : '';
    /* 题面原卷大图优先：图置于题干上方；题干只保留文字版，不再内联同一张图。
       结果页本身不展示结构化结果（按拆段约定）。 */
    var inlined = paintStem($('resStem'), ZD.stripQNumber(q.stem), null);
    paintOptions($('resOptions'), q.options);
    $('resFigure').classList.toggle('hidden', !fig || inlined);
    if (fig) $('resFigureImg').src = fig;
    var full = $('btnResFullPage');
    full.classList.toggle('hidden', !page);
    full.onclick = page ? function () { openLightbox(page); } : null;
    $('resFigureImg').onclick = fig ? function () { openLightbox(fig); } : null;
    $('resAnswer').textContent = q.answer;
    $('resTurn').textContent = q.turn || '';
    renderAnalysis($('resAnalysis'), q.analysis || '');
    $('resAnalysis').classList.add('hidden');
    $('btnToggleAnalysis').textContent = '展开完整解析';
    renderCauseButtons(det);
    closeCustomBox();
    if (det.cause) reflectCauseConfirmed(det);
    else { $('resCauseConfirmed').classList.add('hidden'); $('causePrompt').classList.remove('hidden'); }
    var lectureBtn = $('btnLecture');
    if (lectureBtn) lectureBtn.classList.add('hidden'); // 上一道题的分流结果不带到新题
    renderResultHistory(det);
    $('resActions').classList.remove('hidden');
    $('btnDone').classList.remove('hidden');
    $('btnDone').textContent = (batch && batch.idx < batch.questions.length - 1) ? '下一道题' : '结束';
    showView('result', true);
  }

  function renderCauseButtons(det) {
    var wrap = $('causeBtns');
    var box = $('customCauseBox');
    /* 上一轮把下拉插进了 wrap，清空前先移回卡片，避免连节点一起删掉 */
    if (box && box.parentNode === wrap) wrap.parentNode.appendChild(box);
    wrap.innerHTML = '';
    var preset = D.CAUSE_PRESET[det.q.type] || [];
    /* D.CAUSES 的数组顺序就是界面顺序：前 5 个是用户指定优先序，公式排第 6。
     * 高频只加淡描边与左侧细条，绝不往标签文字里拼后缀，也不改变顺序。 */
    D.CAUSES.forEach(function (c) {
      var b = document.createElement('button');
      b.className = 'cause-btn' + (preset.indexOf(c.id) >= 0 ? ' preset' : '') +
        (c.custom ? ' custom' : '');
      b.type = 'button';
      b.textContent = c.name;
      b.addEventListener('click', function () {
        if (c.custom) openCustomBox(det, b);
        else { closeCustomBox(); onCausePicked(c, det); }
      });
      wrap.appendChild(b);
      /* 自定义下拉就地插在「其他（自定义）」这一行下方 */
      if (c.custom) wrap.appendChild(box);
    });
    $('causeSubs').classList.add('hidden');
    $('causeSubs').innerHTML = '';
  }

  function onCausePicked(cause, det) {
    /* 一级标签先落库（3 秒主流程），二级可选细化 */
    ZD.append('cause_tagged', { qid: det.qid, cause: cause.id, sub: det.sub });
    det.cause = cause.id;
    det.causeLabel = ZD.causeLabel(det);
    toast('已记录：' + cause.name);
    renderSubButtons(cause, det);
    applyDivision(cause);
    reflectCauseConfirmed(det);
  }

  /* 结果页：错因已在「识别确认」页预选，此处以已选形态展示，点此可改回按钮 */
  function reflectCauseConfirmed(det) {
    $('causeBtns').classList.add('hidden');
    $('causeSubs').classList.add('hidden');
    closeCustomBox();
    $('causePrompt').classList.add('hidden');
    $('resCauseConfirmed').classList.remove('hidden');
    $('resCauseConfirmed').textContent = '已选错因：' + (det.causeLabel || '') + '（点此可改）';
  }

  function renderSubButtons(cause, det) {
    var wrap = $('causeSubs');
    wrap.innerHTML = '';
    if (!cause.subs || !cause.subs.length) { wrap.classList.add('hidden'); return; }
    wrap.classList.remove('hidden');
    /* 二级细化默认折叠，主流程保持「3 秒选一个」 */
    var link = document.createElement('button');
    link.className = 'link-btn';
    link.type = 'button';
    link.textContent = '更细一步（可选）';
    var list = document.createElement('div');
    list.className = 'sub-list hidden';
    cause.subs.forEach(function (s) {
      var b = document.createElement('button');
      b.className = 'sub-btn';
      b.type = 'button';
      b.textContent = s;
      b.addEventListener('click', function () {
        ZD.append('cause_tagged', { qid: det.qid, cause: cause.id, sub: s });
        toast('已细化：' + s);
      });
      list.appendChild(b);
    });
    link.addEventListener('click', function () {
      var hidden = list.classList.toggle('hidden');
      link.textContent = hidden ? '更细一步（可选）' : '收起细化';
    });
    wrap.appendChild(link);
    wrap.appendChild(list);
  }

  /* ---------------- 其他（自定义）：实时检索 + 提前点选 + 确认新建 ---------------- */
  var customCtx = null; // {det}

  function openCustomBox(det, btn) {
    customCtx = { det: det };
    $('customCauseBox').classList.remove('hidden');
    if (btn) btn.classList.add('open');
    $('customCauseInput').value = '';
    $('causeSubs').classList.add('hidden');
    $('causeSubs').innerHTML = '';
    renderCustomList();
    $('customCauseInput').focus();
  }

  function closeCustomBox() {
    $('customCauseBox').classList.add('hidden');
    $('customCauseList').innerHTML = '';
    $('customCauseInput').value = '';
    [].slice.call(document.querySelectorAll('.cause-btn.custom.open')).forEach(function (b) {
      b.classList.remove('open');
    });
    customCtx = null;
  }

  /* 每输入一个字重渲染一次：子串匹配，输入越细条目越少 */
  function renderCustomList() {
    var ul = $('customCauseList');
    var matches = ZD.customCauseMatches($('customCauseInput').value);
    ul.innerHTML = '';
    if (!matches.length) {
      var empty = document.createElement('li');
      empty.className = 'custom-empty';
      empty.textContent = $('customCauseInput').value.trim()
        ? '没有匹配的历史标签，可继续输入后点「确认这个标签」新建'
        : '还没有自定义过的标签，直接输入一个';
      ul.appendChild(empty);
      return;
    }
    matches.forEach(function (name) {
      var li = document.createElement('li');
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'custom-item';
      b.textContent = name;
      /* 不必输完：点检索结果直接选中 */
      b.addEventListener('click', function () { confirmCustom(name); });
      li.appendChild(b);
      ul.appendChild(li);
    });
  }

  function confirmCustom(raw) {
    if (!customCtx) return;
    var name = ZD.registerCustomCause(raw);
    if (!name) { toast('先写点内容'); return; }
    var det = customCtx.det;
    ZD.append('cause_tagged', { qid: det.qid, cause: 'unclear', sub: name, custom: true });
    det.cause = 'unclear'; det.sub = name; det.causeLabel = name;
    closeCustomBox();
    toast('已记录：' + name);
    applyDivision({ lecture: true });
    reflectCauseConfirmed(det);
  }

  /* 分流：概念/公式/没思路/其他 → 讲题；审题/计算 → 不讲 */
  function applyDivision(cause) {
    var actions = $('resActions');
    actions.classList.remove('hidden');
    $('btnPractice').classList.remove('hidden');
    var needLecture = cause.lecture;
    var lectureBtn = ensureLectureButton();
    lectureBtn.classList.toggle('hidden', !needLecture);
    if (!needLecture) $('btnDone').classList.remove('hidden');
  }

  function ensureLectureButton() {
    var b = $('btnLecture');
    if (!b) {
      b = document.createElement('button');
      b.id = 'btnLecture';
      b.className = 'primary-btn';
      b.type = 'button';
      b.textContent = '讲讲这道题';
      b.addEventListener('click', openLecture);
      $('resActions').insertBefore(b, $('resActions').firstChild);
    }
    return b;
  }

  function renderResultHistory(det) {
    var tl = ZD.kpTimeline(det.q.kp).filter(function (x) { return x.t < det.capturedAt; });
    if (!tl.length) { $('resHistory').classList.add('hidden'); return; }
    $('resHistory').classList.remove('hidden');
    renderTimeline($('resHistoryList'), tl);
  }

  function renderTimeline(ul, items) {
    ul.innerHTML = '';
    items.forEach(function (it) {
      var li = document.createElement('li');
      li.textContent = fmtDate(it.t) + ' · ' + it.text;
      ul.appendChild(li);
    });
  }
  function fmtDate(t) {
    var d = new Date(t);
    return (d.getMonth() + 1) + '/' + d.getDate();
  }

  /* ---------------- 讲题 ---------------- */
  var lecCtx = null; // {qid, level}

  function openLecture() {
    var qid = resCtx.qid;
    lecCtx = { qid: qid, level: 0 };
    var q = ZD.questionById(qid);
    paintStem($('lecStem'), q.stem);
    $('lecSteps').innerHTML = '';
    $('btnNextHint').classList.remove('hidden');
    if (!ZD.questionDetail(qid).lecture) ZD.append('lecture_shown', { qid: qid });
    showView('lecture', true);
  }

  function nextHint() {
    var q = ZD.questionById(lecCtx.qid);
    /* 只有第 3 级「完整解析」带原卷裁剪图：带图题以前只看文字题干，
       模型看不到图，解析只能用文字空泛描述辅助线。前两级不带图，省图片 token。 */
    var full = lecCtx.level >= 2;
    var fig = full && q.figureKey ? ZD.getFigure(q.figureKey) : '';
    M.explain(q, lecCtx.level, fig).then(function (r) {
      if (!r || !r.ok) { toast('讲题失败：' + ((r && r.error) || '未知错误')); return; }
      lecCtx.level = r.level;
      var div = document.createElement('div');
      div.className = 'lec-step';
      div.innerHTML = '<span class="step-no">提示 ' + r.level + '</span>';
      div.appendChild(document.createTextNode(r.text));
      $('lecSteps').appendChild(div);
      if (r.done) $('btnNextHint').classList.add('hidden');
    });
  }

  function lecAnswer() {
    var q = ZD.questionById(lecCtx.qid);
    var div = document.createElement('div');
    div.className = 'lec-step';
    div.innerHTML = '<span class="step-no">答案</span>';
    div.appendChild(document.createTextNode(q.answer + (q.turn ? ' —— ' + q.turn : '')));
    $('lecSteps').appendChild(div);
    $('btnNextHint').classList.add('hidden');
  }

  /* ---------------- 练习 ---------------- */
  var praCtx = null;      // {qid, fromQid}
  var practiceBusy = false; // AI 出题期间锁住入口，防止用户不知情下反复点击

  function openPractice(fromQid) {
    if (practiceBusy) return;
    var srcQ = ZD.questionById(fromQid);
    if (!srcQ) { toast('原题不存在，无法出题'); return; }
    practiceBusy = true;
    $('genModal').classList.remove('hidden');
    function finish() {
      practiceBusy = false;
      $('genModal').classList.add('hidden');
    }
    M.generateVariant(srcQ.kp, srcQ.id).then(function (r) {
      finish();
      if (!r || !r.ok) { toast('出题失败：' + ((r && r.error) || '未知错误')); return; }
      var q = r.question;
      var qid = 'P' + Date.now();
      q.id = qid;
      q.practiceOf = fromQid;
      ZD.state.questions[qid] = q;
      ZD.append('practice_started', { qid: qid, kp: q.kp });
      ZD.recordPicked(fromQid, 'practice');
      ZD.save();
      praCtx = { qid: qid, fromQid: fromQid };
      renderPractice();
      showView('practice', true);
    }).catch(function (err) {
      finish();
      toast('出题失败：' + ((err && err.message) || '未知错误'));
    });
  }

  function renderPractice() {
    var q = ZD.questionById(praCtx.qid);
    $('praLabel').textContent = '练习题（' + ZD.kpById(q.kp).name + '）';
    paintStem($('praStem'), q.stem);
    $('praOptions').classList.add('hidden'); // 练习不给选项：写关键一步
    $('praKeyPrompt').textContent = q.keyStep ? q.keyStep.prompt : '写出关键一步';
    $('praKey').value = '';
    $('praVerdict').classList.add('hidden');
    $('praVerdict').className = 'verdict hidden';
    $('btnPraDone').classList.add('hidden');
    $('btnSubmitPractice').classList.remove('hidden');
    $('praSimNote').classList.toggle('hidden', !M.isSim());
  }

  function submitPractice() {
    var q = ZD.questionById(praCtx.qid);
    var text = $('praKey').value;
    var g = ZD.gradeKeyStep(q, text);
    if (g.noRubric) {
      /* 没有判分关键词：不记事件、不误判为错，明确告诉用户，绝不让点击看起来没反应 */
      var nv = $('praVerdict');
      nv.className = 'verdict ng';
      nv.textContent = '这道题缺少可判定的关键点，暂时无法自动批改；先看解析，过几天再来。';
      nv.classList.remove('hidden');
      $('btnSubmitPractice').classList.add('hidden');
      $('btnPraDone').classList.remove('hidden');
      return;
    }
    var rec = ZD.recordPractice(praCtx.qid, g.ok, text);
    ZD.recordAnswered(praCtx.fromQid, g.ok);
    var v = $('praVerdict');
    v.className = 'verdict ' + (g.ok ? 'ok' : 'ng');
    var lines = [];
    if (g.ok) {
      lines.push('写到了关键一步（' + g.detail + '）。');
      if (rec && rec.retiredNow) {
        lines.push('这个点已经两次独立写对，当前不用再练了。');
      } else {
        lines.push('间隔 7 天以上再练一次、再写对，这个点就不用再练了。');
      }
    } else {
      lines.push('这次没写到关键一步（' + g.detail + '）。');
      lines.push('先看看解析，过几天再来。');
    }
    v.innerHTML = '';
    v.appendChild(document.createTextNode(lines.join('')));
    v.classList.remove('hidden');
    $('btnSubmitPractice').classList.add('hidden');
    $('btnPraDone').classList.remove('hidden');
  }

  /* ---------------- 错题本 ---------------- */
  var wbSubject = 'MATH';  // 顶部五科当前选中
  var FILTER_IDS = ['wbKp', 'wbCause', 'wbGrade', 'wbRepeat', 'wbStatus'];
  var FILTER_KEYS = ['kp', 'cause', 'grade', 'repeat', 'status'];

  function blankFilter() {
    return { kp: '', cause: '', grade: '', repeat: '', status: '', date: '', includePractice: false };
  }
  var wbFilter = blankFilter();  // 已应用的条件
  var wbTopic = null;            // 图表跳转带入的专题条件 {label, filter, toast}

  /* 自定义标签是自由文本，innerHTML 前必须转义 */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* 让非 button 的可点元素也支持键盘：回车与空格等价于点击，不额外触发页面滚动 */
  function bindActivate(el, fn) {
    el.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        fn();
      }
    });
  }

  function renderWbSubjects() {
    var wrap = $('wbSubjectTabs');
    wrap.innerHTML = '';
    D.SUBJECTS.forEach(function (s) {
      var b = document.createElement('button');
      b.className = 'stab' + (s.id === wbSubject ? ' active' : '');
      b.type = 'button';
      b.textContent = s.name;
      b.setAttribute('aria-label', '学科：' + s.name);
      b.setAttribute('aria-pressed', s.id === wbSubject ? 'true' : 'false');
      b.addEventListener('click', function () {
        wbSubject = s.id;
        resetWbFilters();
        renderWbSubjects();
        renderWrongbook();
      });
      wrap.appendChild(b);
    });
  }

  function syncFilterSelects() {
    FILTER_IDS.forEach(function (id, i) { $(id).value = wbFilter[FILTER_KEYS[i]] || ''; });
  }

  function initWbFilters() {
    $('wbKp').innerHTML = '<option value="">全部知识点</option>' +
      D.KNOWLEDGE.map(function (k) {
        return '<option value="' + k.id + '">' + esc(k.name) + '</option>';
      }).join('') +
      (D.KP_LEAVES || []).map(function (k) {
        return '<option value="' + k.id + '">· ' + esc(k.name) + '</option>';
      }).join('') +
      (ZD.state.knowledgeExt || []).map(function (k) {
        return '<option value="' + k.id + '">◆ ' + esc(k.name) + '</option>';
      }).join('');
    $('wbCause').innerHTML = '<option value="">全部错因</option>' +
      D.CAUSES.map(function (c) {
        return '<option value="' + c.id + '">' + esc(c.name) + '</option>';
      }).join('');
    var grades = [];
    D.KNOWLEDGE.forEach(function (k) {
      if (k.grade && grades.indexOf(k.grade) < 0) grades.push(k.grade);
    });
    $('wbGrade').innerHTML = '<option value="">全部学段</option>' +
      grades.map(function (g) { return '<option value="' + esc(g) + '">' + esc(g) + '</option>'; }).join('');
    $('wbRepeat').innerHTML = '<option value="">全部次数</option>' +
      D.REPEAT_BANDS.map(function (b) {
        return '<option value="' + b.id + '">同类错 ' + esc(b.name) + '</option>';
      }).join('');
    $('btnWbFilter').addEventListener('click', function () {
      syncFilterSelects();
      $('wbFilterModal').classList.remove('hidden');
    });
    $('wbFilterMask').addEventListener('click', function () { $('wbFilterModal').classList.add('hidden'); });
    $('btnWbReset').addEventListener('click', function () {
      FILTER_IDS.forEach(function (id) { $(id).value = ''; });
    });
    $('btnWbApply').addEventListener('click', applyWbFilter);
    $('btnWbClear').addEventListener('click', function () {
      resetWbFilters();
      renderWrongbook();
      toast('已清除筛选');
    });
  }

  function applyWbFilter() {
    var next = {};
    FILTER_IDS.forEach(function (id, i) { next[FILTER_KEYS[i]] = $(id).value || ''; });
    var changed = FILTER_KEYS.some(function (k) { return next[k] !== wbFilter[k]; });
    FILTER_KEYS.forEach(function (k) { wbFilter[k] = next[k]; });
    /* 手动改了常规维度就退出专题视图，避免「专题 + 常规」条件叠加看不懂；
       原样点确定则保留从图表带过来的专题条件 */
    if (changed) { wbFilter.date = ''; wbFilter.includePractice = false; wbTopic = null; }
    $('wbFilterModal').classList.add('hidden');
    renderWrongbook();
  }

  function resetWbFilters() {
    wbFilter = blankFilter();
    wbTopic = null;
    syncFilterSelects();
  }

  /* 从知识点分析图跳转：带上专题条件，训练题只在这个视图里临时出现 */
  function jumpToWrongbook(topic) {
    wbSubject = 'MATH';
    renderWbSubjects();
    wbFilter = blankFilter();
    Object.keys(topic.filter || {}).forEach(function (k) { wbFilter[k] = topic.filter[k]; });
    wbTopic = topic;
    syncFilterSelects();
    renderWrongbook();
    showView('wrongbook', true);
    toast(topic.toast || '已按条件筛选');
  }

  function renderWrongbook() {
    /* 排序由 core.wrongbook 保证按录入时间由近到远 */
    var items = ZD.wrongbook({
      subject: wbSubject,
      kp: wbFilter.kp, cause: wbFilter.cause, grade: wbFilter.grade,
      repeat: wbFilter.repeat, status: wbFilter.status,
      date: wbFilter.date, includePractice: wbFilter.includePractice
    });
    var ul = $('wbList');
    ul.innerHTML = '';
    $('wbEmpty').classList.toggle('hidden', items.length > 0);
    $('wbSubjectNote').classList.toggle('hidden', wbSubject === 'MATH' || items.length > 0);
    $('wbResultCount').textContent = '共 ' + items.length + ' 道';
    var n = FILTER_KEYS.filter(function (k) { return !!wbFilter[k]; }).length + (wbTopic ? 1 : 0);
    $('wbFilterCount').textContent = String(n);
    $('wbFilterCount').classList.toggle('hidden', n === 0);
    $('wbActiveBar').classList.toggle('hidden', !wbTopic);
    if (wbTopic) $('wbActiveText').textContent = wbTopic.label;
    items.forEach(function (det) {
      var li = document.createElement('li');
      li.dataset.captured = det.capturedAt;
      li.dataset.kp = det.q.kp;
      li.dataset.repeat = det.repeatCount;
      li.dataset.cause = det.cause || '';
      li.dataset.practice = det.isPractice ? '1' : '';
      var stem = document.createElement('p');
      stem.className = 'q-stem';
      stem.textContent = ZD.stripQNumber(det.q.stem);
      /* 选择题选项在列表里给一行预览（完整版在详情页），不再只剩题干 */
      var optline = document.createElement('p');
      optline.className = 'q-optline hidden';
      var optArr = (det.q.options || []).filter(Boolean);
      if (optArr.length) {
        optline.textContent = optArr.join('  ');
        optline.classList.remove('hidden');
      }
      var badges = document.createElement('p');
      badges.className = 'q-meta q-badges';
      if (det.isPractice) {
        var cls = det.practiceState === 'ok' ? 'ok' : (det.practiceState === 'ng' ? 'warn' : '');
        badges.innerHTML = '<span class="badge ' + cls + '">' + esc(det.causeLabel) + '</span>';
      } else {
        var statusBadge = det.status === 'retired' ? '<span class="badge ok">已不用再练</span>'
          : det.status === 'untagged' ? '<span class="badge warn">未选错因</span>'
          : '<span class="badge">进行中</span>';
        badges.innerHTML = statusBadge +
          (det.cause ? '<span class="badge">' + esc(det.causeLabel) + '</span>' : '');
      }
      /* 知识点/学段/同类次数/日期/题型收成一行小字，避免五六个徽标挤成三行 */
      var subline = document.createElement('p');
      subline.className = 'q-meta q-subline';
      subline.textContent = ZD.kpLabel(det.q) +
        (det.grade ? ' · ' + det.grade : '') +
        (det.isPractice ? '' : ' · 同类 ' + det.repeatCount + ' 次') +
        ' · ' + fmtDate(det.capturedAt) + (det.isPractice ? ' 生成' : '') + ' · ' + det.typeName +
        (!det.isPractice && det.practiceOk ? ' · 练对 ' + det.practiceOk + ' 次' : '');
      /* 列表直接给题图缩略图：不用点进详情就知道卷面长什么样、图有没有裁到 */
      var thumbSrc = det.q.figureKey ? ZD.getFigure(det.q.figureKey) : '';
      if (thumbSrc) {
        var thumb = document.createElement('img');
        thumb.className = 'q-thumb';
        thumb.src = thumbSrc;
        thumb.alt = '本题原卷题图';
        li.insertBefore(thumb, li.firstChild);
      }
      li.appendChild(stem);
      li.appendChild(optline);
      li.appendChild(badges);
      li.appendChild(subline);
      li.addEventListener('click', function () { openQdetail(det.qid); });
      ul.appendChild(li);
    });
  }

  /* ---------------- 错题详情：上半纸卷原貌 + 下半康奈尔三区 ---------------- */
  /* 本题提醒按错因给一句可执行的动作，不编造学科结论 */
  var CAUSE_TIPS = {
    concept: '先回到定义，确认这个结论的适用条件。',
    calc: '每一步写完回头验算一次，别跳步。',
    read: '先圈出设问里的关键词和限制条件。',
    stuck: '先把已知条件和目标各写一行，再找切口。',
    unclear: '把当时卡住的那一句写下来，下次对照。'
  };
  var qdCtx = null; // {qid}

  /* 线索栏「本题提醒 / 自测问题」：优先用 AI 圈画同通道产出的针对本题诊断
     （q.dCue / q.dSelfTest，见 ensureAnnotations），没有则退回按错因的通用文案。
     textContent 渲染、永不 innerHTML；主观题 AI 固定留空，自然落到通用兜底。 */
  function renderCue(q) {
    if (!q) return;
    var tipEl = $('qdTip'), testEl = $('qdSelfTest');
    if (!tipEl || !testEl) return;
    var tip = (q.dCue || '') || (CAUSE_TIPS[detCauseOf(q)] || '先盖住订正栏，自己重做一遍。');
    var test = (q.dSelfTest || '') || ((q.keyStep && q.keyStep.prompt)
      ? q.keyStep.prompt + '？' : '这道题的关键一步是什么？');
    tipEl.textContent = tip;
    testEl.textContent = test;
  }
  /* ---------- 详情线索栏：知识点 / 错因点文字修订（对齐小程序 detail 页）----------
     标题与内容同号、标题加粗内容不加粗；长词条按实测宽度自动缩字号保单行；
     本题提醒 / 自测问题只读，不提供修订入口。 */
  var qdEditCtx = null; // {kind:'kp'|'cause', qid}

  function fitQdFieldFont() {
    [['qdKp', '知识点'], ['qdCause', '错因']].forEach(function (pair) {
      var el = $(pair[0]);
      if (!el) return;
      el.style.fontSize = '';
      var avail = el.parentElement ? el.parentElement.clientWidth : el.clientWidth;
      if (!avail || !el.scrollWidth || el.scrollWidth <= avail - 4) return;
      var base = parseFloat(window.getComputedStyle(el).fontSize) || 13;
      var next = Math.max(10, Math.floor(base * (avail - 4) / el.scrollWidth * 10) / 10);
      el.style.fontSize = next + 'px';
    });
  }

  function renderQdFields(det) {
    var kpEl = $('qdKp'), causeEl = $('qdCause');
    if (kpEl) {
      kpEl.textContent = det.kpLabel || '未选知识点';
      kpEl.onclick = function () { openQdEdit('kp', det.qid); };
    }
    if (causeEl) {
      causeEl.textContent = det.causeLabel || '未选错因';
      causeEl.onclick = function () { openQdEdit('cause', det.qid); };
    }
    /* 等布局稳定后再量宽度缩字号；下一帧重排前 pt 保持默认字号 */
    requestAnimationFrame(fitQdFieldFont);
  }

  function openQdEdit(kind, qid) {
    var q = ZD.questionById(qid);
    if (!q) return;
    qdEditCtx = { kind: kind, qid: qid };
    var sel = $('qdEditSelect'), title = $('qdEditTitle'), note = $('qdEditNote');
    var opts, current;
    if (kind === 'kp') {
      var sid = q.subject || 'MATH';
      var kps = D.KNOWLEDGE.filter(function (k) { return k.id.indexOf(sid) === 0; });
      var leaves = (D.KP_LEAVES || []).filter(function (k) { return k.id.indexOf(sid + '.') === 0; });
      var ext = (ZD.state.knowledgeExt || []).filter(function (n) { return n.subject === sid; });
      opts = kps.concat(leaves, ext);
      current = q.kp;
      title.textContent = '修改知识点';
      note.textContent = '学科内按单元列出；选完即保存，历史记录不改写。';
    } else {
      opts = D.CAUSES.slice();
      current = detCauseOf(q);
      title.textContent = '修改错因';
      note.textContent = '事后弄明白可改；选完即保存，历史记录不改写。';
    }
    sel.innerHTML = '';
    opts.forEach(function (o) {
      var op = document.createElement('option');
      op.value = o.id; op.textContent = o.name;
      if (o.id === current) op.selected = true;
      sel.appendChild(op);
    });
    $('qdEditModal').classList.remove('hidden');
  }

  function closeQdEdit() {
    $('qdEditModal').classList.add('hidden');
    qdEditCtx = null;
  }

  function saveQdEdit() {
    if (!qdEditCtx) return;
    var qid = qdEditCtx.qid, kind = qdEditCtx.kind;
    var val = $('qdEditSelect').value;
    var q = ZD.questionById(qid);
    closeQdEdit();
    if (!q || !val) return;
    if (kind === 'cause') {
      ZD.append('cause_tagged', { qid: qid, cause: val, sub: '' });
      toast('错因已更新');
    } else {
      var oldKp = q.kp;
      q.kp = val;
      ZD.append('kp_retagged', { qid: qid, kp: val, oldKp: oldKp });
      ZD.save();
      toast('知识点已更新');
    }
    openQdetail(qid);
  }

  function detCauseOf(q) {
    /* 与详情错因回显同口径：从最近一条 cause_tagged 取，取不到返回空 */
    try {
      var evs = (ZD.state && ZD.state.events) || [];
      for (var i = evs.length - 1; i >= 0; i--)
        if (evs[i].e === 'cause_tagged' && evs[i].qid === q.id) return evs[i].cause;
    } catch (e) {}
    return '';
  }

  function setQdCovered(on) {
    $('qdNotesBody').classList.toggle('hidden', on);
    $('qdCovered').classList.toggle('hidden', !on);
    $('btnQdCover').textContent = on ? '显示订正栏' : '遮住订正栏';
  }

  /* 补拍图压缩：手机原图 2–4MB 会撑爆 localStorage，
     降采样到最长边 ≤1280px + JPEG 0.7，约 100–250KB/张。 */
  function compressPhoto(file, cb) {
    var fr = new FileReader();
    fr.onload = function () {
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, 1280 / Math.max(img.width, img.height));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.width * scale));
        c.height = Math.max(1, Math.round(img.height * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        cb(c.toDataURL('image/jpeg', 0.7));
      };
      img.onerror = function () { cb(null); };
      img.src = fr.result;
    };
    fr.onerror = function () { cb(null); };
    fr.readAsDataURL(file);
  }

  function renderQdStatsLine(qid) {
    var s = ZD.qStats(qid);
    $('qdStats').textContent = s.right + '/' + s.picked;
    var line = '被抽中 ' + s.picked + ' 次 · 答对 ' + s.right + ' 次';
    if (ZD.isPriority(qid)) line += ' · 已列入优先组题序列';
    if (!s.recent.length) line += ' · 还没有复练记录';
    $('qdStatsLine').textContent = line;
  }

  /* ---------------- AI 题干圈画（L1）：只在错题详情首次打开时按需生成 ----------------
   * 复用原来「版式结构化」那一次云端调用通道，调用次数/token 基本不变；识别阶段与结果页都不触发。
   * 状态写进题目快照（pending/done/failed），关掉页面中断后下次打开显示「上次未完成」并可重试。
   * 标注直接叠加到题干文字上，不新增独立栏位。 */
  var annoInFlight = {};

  function annoState(msg) {
    var el = $('qdAnnoState');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function renderAnnotations(q) {
    var stem = ZD.stripQNumber(q.stem);
    var st = q.annoStatus;
    var anns = (st === 'done' && Array.isArray(q.annotations)) ? q.annotations : [];
    var fig = q.figureKey ? ZD.getFigure(q.figureKey) : '';
    /* 图例只在真有标注时出现；没圈画/失败/模拟模式都不占版面。 */
    var legend = $('qdLegend');
    if (legend) legend.classList.toggle('hidden', !anns.length);
    /* 每次重绘都从原始题干重建，避免上一次的 <mark> 残留；
       标注位置是按去题号后的 stem 算的，渲染也必须用同一口径，否则会整体错位。 */
    paintStem($('qdStem'), stem, null, anns);
    if (M.isSim()) {
      annoState('模拟模式不生成题干标注');
      return;
    }
    /* 无题图：明确告知而不是永远停在「正在圈画…」 */
    if (!fig) {
      annoState('本题没有原卷题图，无法生成圈画'); return;
    }
    /* pending 且没有在途调用：上次被中断，只如实说明状态，不再给重试入口 */
    if (st === 'pending' && !annoInFlight[q.id]) {
      var age = Date.now() - (q.annoAt || 0);
      annoState(age > 90000 ? '上次圈画未完成' : '正在圈画题干关键元素…');
      return;
    }
    if (st === 'failed') {
      /* 「需要登录」给出明确出口；其余只提示不可用，不提供重标注按钮 */
      if (/需要登录|请先登录|未登录/.test(q.annoError || '')) {
        annoState('需要先登录 WorkBuddy 才能圈画题干：到「系统配置 → 登录 WorkBuddy」授权一次。');
      } else {
        annoState('AI 圈画暂不可用');
      }
      return;
    }
    if (st === 'done') {
      annoState(anns.length
        ? ('已圈画 ' + anns.length + ' 处关键元素 · ' + anns.map(function (a) { return a.kind; }).filter(function (v, i, xs) { return xs.indexOf(v) === i; }).join('/'))
        : '本次没有圈画');
      return;
    }
    annoState('正在圈画题干关键元素…');
  }

  function ensureAnnotations(qid) {
    var q = ZD.questionById(qid);
    if (!q) return;
    var fig = q.figureKey ? ZD.getFigure(q.figureKey) : '';
    if (M.isSim() || !fig || q.annoStatus === 'done' || annoInFlight[qid] ||
        q.annoStatus === 'failed' || q.annoStatus === 'pending') {
      renderAnnotations(q); return; // 无图/模拟/已有结论/上次中断：只渲染，不新发调用
    }
    annoInFlight[qid] = true;
    q.annoStatus = 'pending';
    q.annoAt = Date.now();   // 供中断/超时判断，避免 pending 永久「正在圈画」
    ZD.save();
    renderAnnotations(q);
    function settle(r) {
      delete annoInFlight[qid];
      var cur = ZD.questionById(qid); if (!cur) return;
      if (r && r.ok && Array.isArray(r.annotations)) {
        cur.annotations = r.annotations; cur.annoStatus = 'done'; cur.annoError = '';
        /* 同一通道的线索栏诊断缓存进题目快照：客观题有值、主观题空串；
           下次打开详情直接命中，不再等待云端，也不额外发调用。 */
        cur.dCue = r.cue || ''; cur.dSelfTest = r.selfTest || '';
      } else {
        cur.annoStatus = 'failed'; cur.annoError = (r && r.error) || '未知错误';
      }
      ZD.save();
      if (qdCtx && qdCtx.qid === qid) { renderAnnotations(cur); renderCue(cur); }
    }
    /* 补 catch：即使底层抛出同步/异步异常，也要落 failed 并释放在途标记，
       否则界面永远停在「正在圈画…」且重试按钮不出现。 */
    M.annotate(q, fig).then(settle, function (err) {
      settle({ ok: false, error: (err && err.message) || '调用异常' });
    });
  }


  /* 移除本题：一次点击只「上膛」，四秒内再点一次才真删，避免误触丢数据 */
  function bindQdRemove(qid) {
    var q = ZD.questionById(qid);
    var btn = $('btnQdRemove');
    var armed = false, timer = null;
    var idle = q && q.practiceOf ? '从错题本中移除这道练习题' : '从错题本中移除该题';
    function reset() {
      armed = false;
      btn.classList.remove('is-armed');
      btn.textContent = idle;
    }
    reset();
    btn.onclick = function () {
      if (!armed) {
        armed = true;
        btn.classList.add('is-armed');
        btn.textContent = '再点一次，确认移除';
        clearTimeout(timer);
        timer = setTimeout(reset, 4000);
        return;
      }
      clearTimeout(timer);
      var r = ZD.removeQuestion(qid);
      if (!r || !r.ok) { toast('移除失败，请重试'); return; }
      qdCtx = null;
      renderWrongbook();
      showView('wrongbook', true);
      toast('已从错题本移除' + (r.practice ? '（含 ' + r.practice + ' 道派生练习）' : ''));
    };
  }

  /* 错题详情底部：向学习搭子提问 / 发到任务大厅（前端演示数据） */
  function openQdTask(qid, q) {
    if (!window.ZD_SOCIAL) { toast('学习搭子功能暂不可用'); return; }
    var box = $('qdTaskBox');
    box.classList.remove('hidden');
    $('qdTaskStem').textContent = '题目：' + (q && q.stem ? String(q.stem).slice(0, 60) : qid);
    var sel = $('qdTaskTarget');
    var data = window.ZD_SOCIAL.load();
    sel.innerHTML = '<option value="hall">任务大厅（公开求助）</option>' +
      data.friends.map(function (f) {
        return '<option value="' + f.uid + '">' + f.name + (f.online ? '（在线）' : '') + '</option>';
      }).join('');
    $('qdTaskResult').textContent = '';
    $('btnQdTaskSend').onclick = function () {
      var to = sel.value;
      var note = $('qdTaskNote').value.trim();
      if (to === 'hall') {
        window.ZD_SOCIAL.publishHall(q && q.stem || qid, note);
        $('qdTaskResult').textContent = '已发布到任务大厅，等待同学认领。';
      } else {
        window.ZD_SOCIAL.askFriend(to, q && q.stem || qid, note);
        $('qdTaskResult').textContent = '已向 ' + window.ZD_SOCIAL.friendName(to) + ' 发起提问。';
      }
      toast('解题任务已发起');
    };
    $('btnQdTaskHall').onclick = function () {
      sel.value = 'hall';
      $('btnQdTaskSend').click();
    };
    box.scrollIntoView && box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function openQdetail(qid) {
    /* 专题视图里的训练题没有 captured 事件，用练习详情避免显示成「未选错因」 */
    var q0 = ZD.questionById(qid);
    var det = q0 && q0.practiceOf ? ZD.practiceDetail(qid) : ZD.questionDetail(qid);
    var q = det.q;
    qdCtx = { qid: qid };

    /* 题面原卷大图优先：图置于文字版上方，点开看大图；有整页留档时再给一个入口。
       题干只作文字版保留，不再内联同一张图，避免上下重复出现。 */
    var fig = q.figureKey ? ZD.getFigure(q.figureKey) : '';
    var page = q.pageFigureKey ? ZD.getFigure(q.pageFigureKey) : '';
    var inlined = paintStem($('qdStem'), ZD.stripQNumber(q.stem), null);
    paintOptions($('qdOptions'), q.options);
    $('qdFigure').classList.toggle('hidden', !fig || inlined);
    if (fig) $('qdFigureImg').src = fig;
    var full = $('btnQdFullPage');
    full.classList.toggle('hidden', !page);
    full.onclick = page ? function () { openLightbox(page); } : null;
    $('qdFigureImg').onclick = fig ? function () { openLightbox(fig); } : null;
    var on = ZD.isPriority(qid);
    $('btnQdStar').classList.toggle('on', on);
    $('btnQdStar').setAttribute('aria-pressed', on ? 'true' : 'false');
    $('btnQdStar').onclick = function () {
      var next = ZD.setPriority(qid, !ZD.isPriority(qid));
      $('btnQdStar').classList.toggle('on', next);
      $('btnQdStar').setAttribute('aria-pressed', next ? 'true' : 'false');
      toast(next ? '已将该题列入优先组题序列' : '已取消优先组题');
      renderQdStatsLine(qid);
    };

    /* 「我的作答」栏已按产品决策移除：不再识别/展示手写答案，原始作答看顶部可放大的题面原卷图。 */

    /* 线索栏：错因 / 本题提醒 / 自测问题。
       提醒与自测若无本题诊断（AI 圈画同通道产出）则显示通用兜底；
       ensureAnnotations 成功后会用 renderCue 原地替换成针对本题的措辞。 */
    renderQdFields(det);
    renderCue(q);

    /* 订正栏：答案 / 转折 / 解析，可遮住自测 */
    $('qdAnswer').textContent = q.answer;
    $('qdTurn').textContent = q.turn || '';
    renderAnalysis($('qdAnalysis'), q.analysis || '');
    $('qdAnalysis').classList.add('hidden');
    $('btnQdAnalysis').textContent = '展开完整解析';
    $('btnQdAnalysis').onclick = function () {
      var hidden = $('qdAnalysis').classList.toggle('hidden');
      this.textContent = hidden ? '展开完整解析' : '收起解析';
    };
    setQdCovered(false);
    $('btnQdCover').onclick = function () {
      setQdCovered($('qdCovered').classList.contains('hidden'));
    };
    $('qdCovered').onclick = function () { setQdCovered(false); };

    /* 总结栏：抽取 / 答对轨迹（只统计改版后的事件，不伪造历史） */
    renderQdStatsLine(qid);
    renderTimeline($('qdTimeline'), ZD.kpTimeline(q.kp).filter(function (x) { return x.qid === qid || x.text.indexOf('不用再练') >= 0; }));

    $('btnQdPractice').onclick = function () { openPractice(qid); };
    /* 发起解题任务：向学习搭子提问 / 发到任务大厅（前端演示） */
    $('btnQdAsk').onclick = function () { openQdTask(qid, q); };
    bindQdRemove(qid);
    showView('qdetail', true);
    /* 按需 AI 圈画：识别与结果页都不做，只在真正打开本题详情时才发起 */
    ensureAnnotations(qid);
  }

  /* ---------------- 测验 ---------------- */
  var quizCtx = null;

  function initQuizView() {
    /* 阶段自测 DOM 已迁出测验 tab（改由首页「专题自测」独立界面承载）；
       保留防御，避免旧引用报错。新界面的初始化在 features.js。 */
    if ($('quizStage')) fillSelect($('quizStage'), D.QUIZ_STAGES, 'id', 'name');
  }

  /* ============ 测验 tab 四大功能：组卷打印 / 技能柜 / 学习搭子 / 榜单 ============
   * 都在测验 view 内以子面板切换，不改变底部 4 tab 结构。
   */
  function initQuizExtras() {
    if (!window.ZD_QUIZ || !window.ZD_BRIDGE) return;
    var bridge = window.ZD_BRIDGE;
    var curPanel = null;
    var PAPERS = null, SKILLS_API = null, RANK_API = null;
    var ME = 'U-A';

    function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    /* 原测验 tab 的四大子面板已迁出：组卷→首页独立页、技能柜→设置页 AI 模式、
       搭子→搭子 tab、榜单→搭子英雄榜。各分区按自身元素是否存在独立初始化。 */

    // ---- ① 组卷打印（旧面板，若仍在则绑定；新面板由 features.js 负责）----
    if ($('btnPaperBuild')) {
      (function () {
        var qs = ZD.state.questions || {}, evs = ZD.state.events || [];
        var kps = {};
        Object.keys(qs).forEach(function (id) { if (qs[id].kp) kps[qs[id].kp] = 1; });
        var sel = $('paperKp');
        sel.innerHTML = '<option value="">全部知识点</option>' + Object.keys(kps).map(function (k) {
          var node = D.kpById ? D.kpById(k) : null;
          return '<option value="' + k + '">' + esc(node ? node.name : k) + '</option>';
        }).join('');
        $('btnPaperBuild').addEventListener('click', function () {
          PAPERS = window.ZD_QUIZ.buildPaper(qs, evs, {
            kp: sel.value || null, n: parseInt($('paperN').value, 10)
          });
          $('paperStat').textContent = '候选 ' + PAPERS.poolSize + ' 题，选入 ' + PAPERS.questions.length +
            ' 题；同源去重 ' + PAPERS.excluded.dup + '，已掌握排除 ' + PAPERS.excluded.mastered + '。';
          $('paperList').innerHTML = PAPERS.questions.map(function (q) {
            return '<div class="qitem"><div class="qstem">' + q.no + '. ' + esc(q.stem) + '</div></div>';
          }).join('') || '<p class="q-meta">没有符合条件的题。</p>';
          $('btnPaperPrint').disabled = PAPERS.questions.length === 0;
        });
        $('btnPaperPrint').addEventListener('click', function () {
          if (!PAPERS || !window.ZD_PRINTPAPER) return;
          var html = window.ZD_PRINTPAPER.renderPaper(PAPERS, { title: '知点 · 巩固练习卷', stamp: new Date().toISOString().slice(0, 10) });
          var area = $('paperPrintArea');
          area.innerHTML = html; area.classList.remove('hidden');
          var w = window.open('', '_blank');
          if (w) { w.document.write(html); w.document.close(); setTimeout(function () { w.print(); }, 300); }
          else window.print();
        });
      })();
    }

    // ---- ② AI 技能柜：复用 skills.js + bridge ----
    if ($('btnSkSubmit')) {
      (function () {
        SKILLS_API = window.ZD_SKILLS.createSkills(bridge, {});
        async function renderCab() {
          var cab = await SKILLS_API.cabinet(ME, {});
          $('skCab').innerHTML = '<p class="q-meta" style="margin-top:8px">共 ' + cab.count + ' 张 · 累计计分 ' + cab.total + '</p>' +
            cab.list.map(function (c) {
              return '<div class="card" style="margin:8px 0"><b>' + esc(c.name) + '</b> <span class="tag">' + esc(c.type) + '</span>' +
                '<p class="q-meta">采纳 ' + (c.adopt_count || 0) + ' · 有用 ' + (c.useful_count || 0) +
                ' · 引用后做对 ' + (c.effect_count || 0) + ' · 好评率 ' + c.computed.usefulRate + '% · <b>计分 ' + c.computed.score + '</b></p></div>';
            }).join('') || '<p class="q-meta">还没有技能卡，提交一张试试。</p>';
        }
        $('btnSkSubmit').addEventListener('click', async function () {
          var r = await SKILLS_API.submit(ME, {
            name: $('skName').value.trim() || '辅助线讲解', type: $('skType').value,
            scene: $('skScene').value.trim() || '初中几何', usage: '输入题目得到分步提示',
            recommend: '先给提示不给答案', ref_method: '窗口引用', source_declared: true,
            ref: $('skRef').value.trim() || '参考公开提示词规范'
          });
          if (!r.ok) toast('提交失败：' + r.reason); else toast('技能卡已上架');
          renderCab();
        });
        $('btnSkAdopt').addEventListener('click', async function () {
          var all = await bridge.getSkills(); var id = Object.keys(all)[0];
          if (!id) { toast('先提交一张卡'); return; }
          var r = await SKILLS_API.adopt(id, 'U-B', 'useful');
          toast(r.ok ? '同学已采纳（有用）' : r.reason); renderCab();
        });
        $('btnSkEffect').addEventListener('click', async function () {
          var all = await bridge.getSkills(); var id = Object.keys(all)[0];
          if (!id) { toast('先提交一张卡'); return; }
          var r = await SKILLS_API.recordEffect(id, true);
          toast(r.ok ? '已记录引用后独立做对' : r.reason); renderCab();
        });
        renderCab();
      })();
    }

    // ---- ③ 学习搭子：通讯录 / 一对一 / 群聊 / 任务大厅 ----
    if ($('socialTabs')) {
      (function () {
        var S = window.ZD_SOCIAL, seg = 'chats';
        function render() {
          var d = S.load();
          var html = '';
          if (seg === 'chats') {
            html = '<p class="q-meta">一对一消息（点好友切换）</p><div id="chatPeers">' +
              d.friends.map(function (f) { return '<button class="ghost-btn peer-btn" data-uid="' + f.uid + '" type="button">' + esc(f.name) + (f.online ? ' ●' : '') + '</button>'; }).join('') +
              '</div><div id="chatBox" class="q-meta" style="margin-top:8px"></div>' +
              '<input id="chatInput" placeholder="发消息..." style="width:100%;margin-top:6px"><button class="ghost-btn" id="btnChatSend" type="button">发送</button>';
          } else if (seg === 'friends') {
            html = d.friends.map(function (f) {
              return '<div class="card" style="margin:6px 0"><b>' + esc(f.name) + '</b> <span class="tag">' + esc(f.code) + '</span>' +
                '<p class="q-meta">' + esc(f.note) + ' · ' + (f.online ? '在线' : '离线') + '</p>' +
                '<div>' + d.groups.filter(function (g) { return g.members.indexOf(f.uid) >= 0; }).map(function (g) {
                  return '<span class="tag">' + esc(g.name) + '</span>';
                }).join('') + '</div></div>';
            }).join('') + '<p class="q-meta">我的群聊：</p>' + d.groups.map(function (g) {
              return '<div class="card" style="margin:6px 0"><b>' + esc(g.name) + '</b><p class="q-meta">' + esc(g.notice) + '</p>' +
                '<input class="grp-input" data-gid="' + g.id + '" placeholder="群内发消息..."><button class="ghost-btn grp-send" data-gid="' + g.id + '" type="button">发送</button></div>';
            }).join('');
          } else {
            html = d.hall.map(function (t) {
              return '<div class="card" style="margin:6px 0"><b>' + esc(t.stem) + '</b>' +
                '<p class="q-meta">来自 ' + esc(t.askerName) + ' · 悬赏 ' + t.reward + ' · 已认领 ' + t.helpers.length + ' 人</p>' +
                '<button class="ghost-btn help-btn" data-id="' + t.id + '" type="button">我来帮</button></div>';
            }).join('') || '<p class="q-meta">任务大厅暂无求助。</p>';
          }
          $('socialBody').innerHTML = html;
          // 绑定
          Array.prototype.forEach.call(document.querySelectorAll('.seg'), function (b) {
            b.onclick = function () {
              seg = b.getAttribute('data-seg');
              Array.prototype.forEach.call(document.querySelectorAll('.seg'), function (x) { x.classList.toggle('active', x === b); });
              render();
            };
          });
          if (seg === 'chats') {
            var currentPeer = d.friends[0].uid;
            function showChat(uid) {
              var msgs = (S.load().chats[uid] || []);
              $('chatBox').innerHTML = msgs.map(function (m) {
                return '<div><b>' + esc(S.friendName(m.from)) + '：</b>' + esc(m.text) + '</div>';
              }).join('') || '<div>暂无消息</div>';
            }
            Array.prototype.forEach.call(document.querySelectorAll('.peer-btn'), function (b) {
              b.onclick = function () { currentPeer = b.getAttribute('data-uid'); showChat(currentPeer); };
            });
            $('btnChatSend').onclick = function () {
              var v = $('chatInput').value.trim(); if (!v) return;
              S.sendChat(currentPeer, v); $('chatInput').value = ''; showChat(currentPeer);
            };
            showChat(currentPeer);
          }
          if (seg === 'friends') {
            Array.prototype.forEach.call(document.querySelectorAll('.grp-send'), function (b) {
              b.onclick = function () {
                var gid = b.getAttribute('data-gid');
                var input = document.querySelector('.grp-input[data-gid="' + gid + '"]');
                if (input && input.value.trim()) { S.sendGroupChat(gid, input.value.trim()); input.value = ''; toast('已发到群里'); render(); }
              };
            });
          }
          if (seg === 'hall') {
            Array.prototype.forEach.call(document.querySelectorAll('.help-btn'), function (b) {
              b.onclick = function () { S.helpTask(b.getAttribute('data-id')); toast('已认领该任务'); render(); };
            });
          }
        }
        render();
      })();
    }

    // ---- ④ 匿名榜单：复用 rank.js + bridge ----
    if ($('btnRankLike')) {
      (function () {
        bridge.seedRanksOnce();
        RANK_API = window.ZD_RANK.createRank(bridge, {});
        var sel = $('rankDim');
        sel.innerHTML = window.ZD_RANK.DIMENSIONS.map(function (d) {
          return '<option value="' + d.key + '">' + d.game + '</option>';
        }).join('');
        async function renderBoard() {
          var all = await bridge.getRanks();
          var rows = Object.keys(all).map(function (k) { return all[k]; });
          var ctx = $('rankCtx').value;
          var displayNames = function (list, c) {
            return list.map(function (r) {
              var remark = (ctx === 'familiar' && r.uid === 'U-B') ? '同桌小美' : null;
              return { uid: r.uid, name: remark || r.nickname, nickname: r.nickname,
                systemCode: r.system_code, viaRemark: !!remark };
            });
          };
          var likes = await bridge.getLikes();
          var board = RANK_API.leaderboard(rows, {
            dimension: sel.value, season: '2026-W49', regionLevel: 'district',
            context: ctx, topN: 10, likes: likes, displayNames: displayNames
          });
          var viewerRows = {};
          $('rankBoard').innerHTML = board.list.map(function (r) {
            viewerRows[r.uid] = r;
            var nm = r.uid === ME
              ? esc(r.name)
              : '<button type="button" class="lb-name-btn" data-uid="' + esc(r.uid) + '">' + esc(r.name) + '</button>';
            return '<div class="lbrow' + (r.top3 ? ' top' : '') + '"><b>' + r.rank + '</b> ' + nm +
              (r.viaRemark ? ' <span class="tag">备注</span>' : '') +
              ' <span class="q-meta">' + esc(r.tier) + ' · 声望 ' + r.reputation + '</span> <b>' + r.score + '</b></div>';
          }).join('') || '<p class="q-meta">该赛道暂无数据。</p>';
          // 点人名看 TA 的公开主页：数据全部来自榜单行真实公开字段，不读备注、不造私有数据
          Array.prototype.forEach.call($('rankBoard').querySelectorAll('.lb-name-btn'), function (btn) {
            btn.onclick = function () {
              var r = viewerRows[btn.getAttribute('data-uid')];
              if (!r) return;
              $('viewerInitial').textContent = (r.name || '匿').slice(0, 1);
              $('viewerName').textContent = r.name || '匿名玩家';
              $('viewerCode').textContent = '代号 ' + (r.systemCode || '（未分配）');
              var badge = $('viewerBadge');
              badge.classList.toggle('hidden', !r.top3);
              badge.textContent = '前三 · 专属装扮';
              $('viewerRank').textContent = r.rank;
              $('viewerScore').textContent = r.score;
              $('viewerRep').textContent = r.reputation;
              var dimGame = (window.ZD_RANK.DIMENSIONS.filter(function (d) { return d.key === sel.value; })[0] || {}).game || sel.value;
              $('viewerSeason').textContent = dimGame + ' · ' +
                ($('rankCtx').value === 'familiar' ? '熟人榜' : '公开榜');
              $('viewerTags').textContent = (r.tags || []).join(' · ');
              $('viewerModal').classList.remove('hidden');
            };
          });
        }
        sel.onchange = renderBoard; $('rankCtx').onchange = renderBoard;
        $('btnRankLike').onclick = async function () {
          await RANK_API.like(sel.value, '2026-W49', 'U-B', ME);
          toast('已点赞（只加声望，不改学习分）'); renderBoard();
        };
        renderBoard();
      })();
      // TA 公开主页弹层关闭
      var vb = $('btnViewerClose'), vm = $('viewerMask');
      if (vb) vb.onclick = function () { $('viewerModal').classList.add('hidden'); };
      if (vm) vm.onclick = function () { $('viewerModal').classList.add('hidden'); };
    }
  }

  function startQuiz() {
    var stage = D.QUIZ_STAGES.filter(function (s) { return s.id === $('quizStage').value; })[0];
    var n = parseInt($('quizCount').value, 10);
    var qs = ZD.pickQuiz(stage.grades, n);
    if (!qs.length) { toast('这个阶段暂时没有可用题目'); return; }
    qs.forEach(function (q) { ZD.recordPicked(q.id, 'quiz'); });
    quizCtx = { stage: stage, qs: qs, idx: 0, right: 0 };
    renderQuizQuestion();
    showView('quizrun', true);
  }

  function renderQuizQuestion() {
    var q = quizCtx.qs[quizCtx.idx];
    $('quizProgress').textContent = '第 ' + (quizCtx.idx + 1) + ' / ' + quizCtx.qs.length + ' 题 · ' + ZD.kpById(q.kp).name;
    paintStem($('quizStem'), q.stem);
    var wrap = $('quizOptions');
    wrap.innerHTML = '';
    $('quizJudge').classList.add('hidden');
    $('quizJudge').className = 'verdict hidden';
    $('btnQuizNext').classList.add('hidden');
    (q.options || []).forEach(function (opt) {
      var b = document.createElement('button');
      b.className = 'opt-btn';
      b.type = 'button';
      b.textContent = opt;
      b.addEventListener('click', function () { judgeQuiz(q, opt.charAt(0), b); });
      wrap.appendChild(b);
    });
  }

  function judgeQuiz(q, letter, btn) {
    var right = letter === q.answer.charAt(0);
    if (right) quizCtx.right++;
    ZD.recordAnswered(q.id, right);
    var j = $('quizJudge');
    j.className = 'verdict ' + (right ? 'ok' : 'ng');
    j.textContent = (right ? '✓ 答对了。' : '✗ 答错了。正确答案：' + q.answer + '。') + (q.turn ? ' ' + q.turn : '');
    j.classList.remove('hidden');
    $('quizOptions').querySelectorAll('.opt-btn').forEach(function (b) { b.disabled = true; });
    if (btn && !right) btn.style.borderColor = 'var(--danger)';
    $('btnQuizNext').classList.remove('hidden');
    $('btnQuizNext').textContent = quizCtx.idx + 1 >= quizCtx.qs.length ? '看结果' : '下一题';
  }

  function quizNext() {
    quizCtx.idx++;
    if (quizCtx.idx < quizCtx.qs.length) { renderQuizQuestion(); return; }
    ZD.append('quiz_done', { stage: quizCtx.stage.id, count: quizCtx.qs.length, right: quizCtx.right });
    var j = $('quizJudge');
    j.className = 'verdict ok';
    j.textContent = '自测完成：' + quizCtx.right + ' / ' + quizCtx.qs.length + ' 道答对。' +
      (quizCtx.right === quizCtx.qs.length ? '这个阶段状态不错。' : '错的部分去错题本看看，或回学情里找对应知识点。');
    j.classList.remove('hidden');
    $('btnQuizNext').classList.add('hidden');
    $('quizOptions').innerHTML = '';
    paintStem($('quizStem'), '');
    $('quizProgress').textContent = '';
  }

  /* ---------------- 学情：① 总览 → ② 学科知识点 → ③ 知识点分析（独立 view） ---------------- */
  var insightSubject = 'ALL'; // 'ALL' = 总览学科卡片；否则为学科 id
  var INSIGHT_BRANCH = [
    { key: 'captured', label: '录入', color: 'var(--accent-ink)' },
    { key: 'solved', label: '已解决', color: 'var(--ok)' },
    { key: 'doing', label: '进行中', color: 'var(--warn)' },
    { key: 'unsolved', label: '未解决', color: 'var(--danger)' },
    { key: 'practice', label: '练习', color: 'var(--ch-captured)' }
  ];
  function renderInsight() {
    if (insightSubject === 'ALL') renderInsightHome();
    else renderInsightSubject();
  }

  /* 紧凑横向树：根（知识点数）→ 5 分支。viewBox 196×116，
     根→主干 20px、主干→分支 26px，宽度落在卡片左半以内。 */
  function subjectTreeSVG(s, ov) {
    var W = 196, H = 116, rootX = 2, rootY = 40, rootW = 52, rootH = 36;
    var trunkX = 74, bx = 100, bw = 90, bh = 18, y0 = 14, step = 22, midY = y0 + 2 * step;
    var o = ['<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(s.name) + '学科知识点树状图">'];
    o.push('<path d="M' + (rootX + rootW) + ' ' + midY + ' L' + trunkX + ' ' + midY +
      ' M' + trunkX + ' ' + y0 + ' L' + trunkX + ' ' + (y0 + 4 * step) + '" fill="none" stroke="var(--line)" stroke-width="1.5"/>');
    INSIGHT_BRANCH.forEach(function (b, i) {
      var cy = y0 + i * step;
      o.push('<path d="M' + trunkX + ' ' + cy + ' L' + bx + ' ' + cy + '" fill="none" stroke="var(--line)" stroke-width="1.5"/>');
      o.push('<rect x="' + bx + '" y="' + (cy - bh / 2) + '" width="' + bw + '" height="' + bh +
        '" rx="2" fill="var(--card-2)" stroke="' + b.color + '" stroke-width="1"/>');
      o.push('<circle cx="' + (bx + 8) + '" cy="' + cy + '" r="2.5" fill="' + b.color + '"/>');
      o.push('<text x="' + (bx + 15) + '" y="' + (cy + 3.5) + '" font-size="10" fill="var(--text-sub)">' + b.label + '</text>');
      o.push('<text x="' + (bx + bw - 6) + '" y="' + (cy + 3.5) + '" font-size="11" font-weight="600" fill="var(--text)" text-anchor="end">' + ov[b.key] + '</text>');
    });
    o.push('<rect x="' + rootX + '" y="' + rootY + '" width="' + rootW + '" height="' + rootH +
      '" rx="2" fill="var(--card-2)" stroke="var(--accent-ink)" stroke-width="1.5"/>');
    o.push('<text x="' + (rootX + rootW / 2) + '" y="' + (rootY + 15) + '" font-size="10" fill="var(--text-sub)" text-anchor="middle">知识点</text>');
    o.push('<text x="' + (rootX + rootW / 2) + '" y="' + (rootY + 30) + '" font-size="15" font-weight="700" fill="var(--accent-ink)" text-anchor="middle">' + ov.kpCount + '</text>');
    o.push('</svg>');
    return o.join('');
  }

  /* 环饼：每段中半径处标百分比（<8% 缩到 7px），环心保留错题总数。
     颜色直接取核心层白名单 D.CAUSE_COLORS，不拼模型/自由文本。 */
  function subjectPieSVG(s, pie) {
    var R = 38, SW = 17, C = 2 * Math.PI * R, cx = 52, cy = 52, total = pie.total;
    var o = ['<svg viewBox="0 0 104 104" role="img" aria-label="' + esc(s.name) + '错因构成饼图">'];
    if (!total) {
      o.push('<circle cx="52" cy="52" r="38" fill="none" stroke="var(--line)" stroke-width="17"/>');
      o.push('<text x="52" y="56" font-size="12" fill="var(--text-sub)" text-anchor="middle">暂无记录</text></svg>');
      return o.join('');
    }
    var off = 0;
    pie.parts.forEach(function (p) {
      var len = C * p.count / total;
      o.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + R + '" fill="none" stroke="' + p.color +
        '" stroke-width="' + SW + '" stroke-dasharray="' + len.toFixed(2) + ' ' + (C - len).toFixed(2) +
        '" stroke-dashoffset="' + (-off).toFixed(2) + '" transform="rotate(-90 ' + cx + ' ' + cy + ')"/>');
      var pct = p.count / total;
      var mid = (off + len / 2) / C * 2 * Math.PI - Math.PI / 2;
      var lx = (cx + R * Math.cos(mid)).toFixed(1), ly = (cy + R * Math.sin(mid) + 2.6).toFixed(1);
      o.push('<text x="' + lx + '" y="' + ly + '" font-size="' + (pct < 0.08 ? 7 : 8) +
        '" font-weight="700" fill="var(--bg)" text-anchor="middle">' + Math.round(pct * 100) + '%</text>');
      off += len;
    });
    o.push('<text x="52" y="48" font-size="9" fill="var(--text-sub)" text-anchor="middle">错题</text>');
    o.push('<text x="52" y="63" font-size="13" font-weight="700" fill="var(--text)" text-anchor="middle">' + total + ' 道</text>');
    o.push('</svg>');
    return o.join('');
  }

  /* 学科饼图图例：整行平铺在学科卡片底部（与 SVG 分离，便于紧凑排版） */
  function subjectPieLeg(pie) {
    if (!pie.total) return '<span>暂无错因数据</span>';
    return pie.parts.map(function (p) {
      return '<span><i style="background:' + p.color + '"></i>' + esc(p.name) + ' ' + p.count + '</span>';
    }).join('');
  }

  function renderInsightHome() {
    $('insightHome').classList.remove('hidden');
    $('insightSubjectLayer').classList.add('hidden');
    renderHeatmap();
    var wrap = $('subjectCards');
    wrap.innerHTML = '';
    D.SUBJECTS.forEach(function (s) {
      var ov = ZD.subjectOverview(s.id);
      var card = document.createElement('div');
      card.className = 'subj-card';
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-label', s.name + '，' + ov.kpCount + ' 个知识点，录入 ' + ov.captured + ' 题，点按进入知识点列表');
      card.innerHTML =
        '<div class="subj-card-h"><span class="bar"></span><b>' + esc(s.name) + '</b>' +
        '<span class="cnt">' + ov.kpCount + ' 个知识点 · 录入 ' + ov.captured + ' 题</span><span class="go">›</span></div>' +
        '<div class="subj-card-b"><div class="sc-tree">' + subjectTreeSVG(s, ov) + '</div>' +
        '<div class="sc-pie">' + subjectPieSVG(s, ov.causePie) + '</div></div>' +
        '<div class="subj-leg">' + subjectPieLeg(ov.causePie) + '</div>';
      var open = function () { insightSubject = s.id; renderInsight(); };
      card.addEventListener('click', open);
      bindActivate(card, open);
      wrap.appendChild(card);
    });
  }

  /* 第②层：学科知识点列表，沿用原「选中某学科」的渲染与跳转，逻辑不变 */
  function renderInsightSubject() {
    $('insightHome').classList.add('hidden');
    $('insightSubjectLayer').classList.remove('hidden');
    var subj = D.SUBJECTS.filter(function (s) { return s.id === insightSubject; })[0];
    var status = ZD.kpStatus();
    var units = {}, n = 0;
    D.KNOWLEDGE.forEach(function (k) {
      if (k.id.indexOf(insightSubject + '.') !== 0) return;
      n++;
      if (!units[k.unit]) units[k.unit] = [];
      units[k.unit].push(k);
    });
    /* 内置细叶归入其父所在 unit，紧跟父节点之后：父在前、细叶按 id 排序。
       细叶是真知识点，点击同样进知识点分析；小字「· 」前缀表示它是上一层底下的细分。 */
    (D.KP_LEAVES || []).forEach(function (leaf) {
      if (leaf.id.indexOf(insightSubject + '.') !== 0) return;
      var parent = ZD.kpById(leaf.parent);
      var unit = (parent && parent.unit) || leaf.unit || '其他';
      if (!units[unit]) units[unit] = [];
      units[unit].push(leaf);
      n++;
    });
    Object.keys(units).forEach(function (u) {
      units[u].sort(function (a, b) {
        if (a.leaf !== b.leaf) return a.leaf ? 1 : -1;   // 非叶（父）在前
        return String(a.id).localeCompare(String(b.id));  // 同级按 id，细叶自然成组
      });
    });
    $('insightSubjectTitle').textContent = (subj ? subj.name : insightSubject) + ' · 共 ' + n + ' 个知识点';
    var wrap = $('insightKps');
    wrap.innerHTML = '';
    Object.keys(units).forEach(function (unit) {
      var g = document.createElement('div');
      g.className = 'kp-group';
      var h = document.createElement('h3');
      h.textContent = unit;
      g.appendChild(h);
      units[unit].forEach(function (k) {
        var st = status[k.id];
        var item = document.createElement('div');
        item.className = 'kp-item' + (k.sk ? ' sk' : '') + (k.leaf ? ' leaf' : '');
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        item.setAttribute('aria-label', (k.leaf ? '细分知识点 ' : '') + k.name + '，' + st.label);
        item.innerHTML = '<span class="kp-name">' + (k.leaf ? '· ' : '') + esc(k.name) + '</span>' +
          '<span class="badge' + (st.retired ? ' ok' : (st.count >= 2 ? ' warn' : '')) + '">' + st.label + '</span>';
        var openKp = function () {
          if (!st.count) { toast('这个知识点还没有错题记录'); return; }
          openKpAnalysis(k.id);
        };
        item.addEventListener('click', openKp);
        bindActivate(item, openKp);
        g.appendChild(item);
      });
      wrap.appendChild(g);
    });
    /* 自建真知识点：单独成组列出，点击同样进知识点分析（kpById 已支持 CUSTOM id）。
       该学科的 title 计数同步含自建，与学科卡片 kpCount 口径一致。 */
    var ext = (ZD.state.knowledgeExt || []).filter(function (x) { return x.subject === insightSubject; });
    if (ext.length) {
      n += ext.length;
      $('insightSubjectTitle').textContent = (subj ? subj.name : insightSubject) + ' · 共 ' + n + ' 个知识点';
      var eg = document.createElement('div');
      eg.className = 'kp-group';
      var eh = document.createElement('h3');
      eh.textContent = '我自建的知识点';
      eg.appendChild(eh);
      ext.forEach(function (k) {
        var st = status[k.id] || { count: 0, retired: false, label: '无记录' };
        var parentName = '根';
        var p = ZD.kpById(k.parent);
        if (p) parentName = p.name;
        var item = document.createElement('div');
        item.className = 'kp-item custom';
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        item.setAttribute('aria-label', k.name + '，挂在' + parentName + '下，' + st.label);
        item.innerHTML = '<span class="kp-name">◆ ' + esc(k.name) + '<span class="kp-parent">挂在 ' + esc(parentName) + '</span></span>' +
          '<span class="badge' + (st.retired ? ' ok' : (st.count >= 2 ? ' warn' : '')) + '">' + st.label + '</span>';
        var openKp = function () {
          if (!st.count) { toast('这个知识点还没有错题记录'); return; }
          openKpAnalysis(k.id);
        };
        item.addEventListener('click', openKp);
        bindActivate(item, openKp);
        eg.appendChild(item);
      });
      wrap.appendChild(eg);
    }
  }

  /* ---------------- 知识点分析（自绘 SVG，不引外部图表库） ---------------- */
  function dateLabel(key) {
    var p = String(key).split('-');
    return Number(p[1]) + ' 月 ' + Number(p[2]) + ' 日';
  }

  function openKpAnalysis(kpId) {
    var kp = ZD.kpById(kpId);
    $('kpaName').textContent = kp ? kp.name : kpId;
    renderStackedBars(kpId);
    renderPie(kpId);
    showView('kpanalysis', true);
  }

  /* 活跃热力图：GitHub 贡献图口径。每格=一天，颜色深浅=当天事件条数。
     数据来自 ZD.activityByDay + heatmapGrid + heatLevel，纯本地派生，零云端。
     周数随屏宽自适应：窄屏自动减少周数，保证一屏放下、最新日期无需横滑就能看到；
     格子尺寸保持不变，确保每一天都能准确点按。 */
  var _heatResizeBound = false;
  function renderHeatmap() {
    var wrap = $('heatmapWrap');
    if (!wrap) return;
    var byDay = ZD.activityByDay();
    var st = ZD.streakStats(byDay);
    $('heatmapStats').textContent = '当前连续 ' + st.current + ' 天 · 最长连续 ' + st.longest +
      ' 天 · 累计活跃 ' + st.activeDays + ' 天';
    var cell = 13, gap = 3, left = 22, top = 16, rightPad = 24;
    /* 视口宽在渲染时未必是可见态（tab 切换里先 render 再 showView），故不读 clientWidth，
       改用 window 视口宽减去 body max-width 560 与 #main 左右各 16px 内边距推算可用宽。
       右侧留 24px 给「12月」这类月份标签，避免跑出卡片边界（与小程序同口径）。 */
    var vw = window.innerWidth || document.documentElement.clientWidth || 390;
    var avail = Math.min(vw, 560) - 32;
    var weeks = ZD.heatmapWeeksForWidth(avail, cell, gap, left, rightPad);
    var grid = ZD.heatmapGrid(byDay, weeks);
    /* heatmapGrid 对齐整周后可能比 weeks 多一列，逐列回退直到整图不超过可用宽 */
    while (weeks > 8 && left + Math.ceil(grid.cells.length / 7) * (cell + gap) + rightPad > avail) {
      weeks--;
      grid = ZD.heatmapGrid(byDay, weeks);
    }
    var label = $('heatmapLabel');
    if (label) label.textContent = '最近 ' + weeks + ' 周 · 学习活跃';
    var cols = Math.ceil(grid.cells.length / 7);
    var W = left + cols * (cell + gap) + rightPad, H = top + 7 * (cell + gap) + rightPad;
    var s = [];
    s.push('<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H +
      '" role="img" aria-label="最近 ' + weeks + ' 周每日学习活跃热力图">');
    /* 首次渲染时挂一次 resize：学情页可见时按新屏宽重绘，横竖屏切换也能一屏放下 */
    if (!_heatResizeBound) {
      _heatResizeBound = true;
      var rt;
      window.addEventListener('resize', function () {
        var v = $('view-insight');
        if (!v || v.classList.contains('hidden')) return;
        clearTimeout(rt);
        rt = setTimeout(renderHeatmap, 120);
      });
    }
    /* 月份标签：每周第一列，遇到新月份写一次 */
    var lastMonth = -1;
    for (var c = 0; c < cols; c++) {
      var first = grid.cells[c * 7];
      if (!first) break;
      var parts = first.date.split('-'), mon = Number(parts[1]);
      if (mon !== lastMonth) {
        s.push('<text class="heat-month" x="' + (left + c * (cell + gap)) + '" y="' + (top - 4) +
          '" font-size="11" style="fill:var(--text-sub)">' + mon + '月</text>');
        lastMonth = mon;
      }
    }
    /* 星期标签只标 一/三/五，避免拥挤 */
    [[1, '一'], [3, '三'], [5, '五']].forEach(function (row) {
      s.push('<text class="heat-dow" x="' + (left - 5) + '" y="' +
        (top + row * (cell + gap) + cell - 2) + '" font-size="11" style="fill:var(--text-sub)" text-anchor="end">' +
        row[1] + '</text>');
    });
    grid.cells.forEach(function (d, i) {
      var col = Math.floor(i / 7), row = i % 7;
      var lv = ZD.heatLevel(d.total);
      var label = dateLabel(d.date) + '：' + d.total + ' 条记录（录入 ' + d.captured +
        '、答对 ' + d.ok + '、答错 ' + d.ng + '、自测 ' + d.quiz + '）';
      s.push('<rect class="heat-cell heat-lv' + lv + '" data-date="' + esc(d.date) + '" data-total="' + d.total +
        '" x="' + (left + col * (cell + gap)) + '" y="' + (top + row * (cell + gap)) +
        '" width="' + cell + '" height="' + cell + '" rx="2"' +
        ' style="fill:var(--ch-heat-' + lv + ')" role="button" tabindex="' + (d.total > 0 ? '0' : '-1') +
        '" focusable="' + (d.total > 0 ? 'true' : 'false') + '" aria-label="' + esc(label) + '"><title>' +
        esc(label) + '</title></rect>');
    });
    s.push('</svg>');
    wrap.innerHTML = s.join('');
    [].slice.call(wrap.querySelectorAll('.heat-cell')).forEach(function (el) {
      var open = function () {
        var date = el.getAttribute('data-date');
        if (Number(el.getAttribute('data-total')) <= 0) return;
        jumpToWrongbook({
          label: dateLabel(date) + ' 的学习记录',
          filter: { date: date, includePractice: true },
          toast: '已筛选 ' + dateLabel(date) + ' 的记录'
        });
      };
      el.addEventListener('click', open);
      bindActivate(el, open);
    });
  }

  function renderStackedBars(kpId) {
    var wrap = $('kpaBars');
    var series = ZD.kpDailySeries(kpId);
    wrap.innerHTML = '';
    if (!series.length) { wrap.innerHTML = '<p class="chart-empty">暂无记录</p>'; return; }
    var C = D.CHART_COLORS, barW = 40, gap = 22, left = 34, right = 12;
    var plotH = 130, baseY = 162, H = 194;
    var W = Math.max(300, left + series.length * (barW + gap) + right);
    var maxTotal = 1;
    series.forEach(function (d) { if (d.total > maxTotal) maxTotal = d.total; });
    var top = Math.max(4, Math.ceil(maxTotal / 2) * 2);
    var unit = plotH / top;
    var s = [];
    s.push('<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="按日堆叠柱状图">');
    for (var v = 0; v <= top; v += 2) {
      var gy = baseY - v * unit;
      s.push('<line x1="' + left + '" y1="' + gy + '" x2="' + (W - right) + '" y2="' + gy + '" style="stroke:var(--line)" stroke-width="1"/>');
      s.push('<text x="' + (left - 7) + '" y="' + (gy + 4) + '" font-size="13" style="fill:var(--text-sub)" text-anchor="end">' + v + '</text>');
    }
    series.forEach(function (d, i) {
      var x = left + gap / 2 + i * (barW + gap), y = baseY;
      var barLabel = dateLabel(d.date) + '：原始错题 ' + d.captured + ' 道，训练答对 ' + d.ok +
      ' 道，训练答错 ' + d.ng + ' 道，共 ' + d.total + ' 道。按回车查看当天专题';
    s.push('<g class="bar-group" data-date="' + esc(d.date) + '" role="button" tabindex="0" focusable="true" aria-label="' + esc(barLabel) + '">');
      [['captured', d.captured, C.captured], ['ok', d.ok, C.ok], ['ng', d.ng, C.ng]].forEach(function (seg) {
        if (!seg[1]) return;
        var h = seg[1] * unit;
        y -= h;
        s.push('<rect x="' + x + '" y="' + y + '" width="' + barW + '" height="' + h + '" style="fill:' + seg[2] + '"/>');
        if (h >= 15) s.push('<text x="' + (x + barW / 2) + '" y="' + (y + h / 2 + 4) + '" font-size="12" style="fill:var(--ch-on-bar)" text-anchor="middle">' + seg[1] + '</text>');
      });
      /* 透明命中区：整根柱子都好点，不只是有颜色的地方 */
      s.push('<rect class="bar-hit" x="' + x + '" y="' + (baseY - plotH - 10) + '" width="' + barW + '" height="' + (plotH + 10) + '" fill="transparent" stroke="none"/>');
      var p = d.date.split('-');
      s.push('<text class="bar-total" x="' + (x + barW / 2) + '" y="' + (baseY - plotH - 12) + '" font-size="13" style="fill:var(--text)" text-anchor="middle">' + d.total + '</text>');
      s.push('<text class="bar-date" x="' + (x + barW / 2) + '" y="' + (baseY + 18) + '" font-size="13" style="fill:var(--text-sub)" text-anchor="middle">' + Number(p[1]) + '-' + Number(p[2]) + '</text>');
      s.push('</g>');
    });
    s.push('</svg>');
    wrap.innerHTML = s.join('');
    [].slice.call(wrap.querySelectorAll('.bar-group')).forEach(function (g) {
      var openBar = function () {
        var date = g.getAttribute('data-date');
        var d = series.filter(function (x) { return x.date === date; })[0];
        if (!d) return;
        var kp = ZD.kpById(kpId);
        jumpToWrongbook({
          label: (kp ? kp.name : kpId) + ' · ' + dateLabel(date) + ' 录入与生成（含训练题，共 ' + d.total + ' 道）',
          filter: { kp: kpId, date: date, includePractice: true },
          toast: '已筛选当天 ' + d.total + ' 道题'
        });
      };
      g.addEventListener('click', openBar);
      bindActivate(g, openBar);
    });
  }

  function renderPie(kpId) {
    var wrap = $('kpaPie');
    var pie = ZD.kpCausePie(kpId);
    wrap.innerHTML = '';
    if (!pie.total) { wrap.innerHTML = '<p class="chart-empty">暂无记录</p>'; return; }
    var R = 46, SW = 24, CIRC = 2 * Math.PI * R, size = 180, c = size / 2;
    var s = ['<svg viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '" style="display:block;margin:0 auto" role="img" aria-label="错因构成饼图">'];
    var offset = 0;
    pie.parts.forEach(function (p) {
      var len = CIRC * p.count / pie.total;
      var pieLabel = p.name + '：' + p.count + ' 道，占 ' + p.percent + '。按回车查看这类错题';
      s.push('<circle class="pie-seg" data-cause="' + esc(p.id) + '" cx="' + c + '" cy="' + c + '" r="' + R + '" fill="none" style="stroke:' + p.color + '" stroke-width="' + SW + '" stroke-dasharray="' + len.toFixed(2) + ' ' + (CIRC - len).toFixed(2) + '" stroke-dashoffset="' + (-offset).toFixed(2) + '" transform="rotate(-90 ' + c + ' ' + c + ')" role="button" tabindex="0" focusable="true" aria-label="' + esc(pieLabel) + '"/>');
      offset += len;
    });
    s.push('<text x="' + c + '" y="' + (c - 4) + '" font-size="12" style="fill:var(--text-sub)" text-anchor="middle">错因</text>');
    s.push('<text x="' + c + '" y="' + (c + 15) + '" font-size="15" font-weight="600" style="fill:var(--text)" text-anchor="middle">' + pie.total + ' 道</text>');
    s.push('</svg>');
    s.push('<div class="pie-legend">');
    pie.parts.forEach(function (p) {
      s.push('<div class="pie-item" data-cause="' + esc(p.id) + '" role="button" tabindex="0" aria-label="' + esc(p.name + '，' + p.count + ' 道，占 ' + p.percent + '。按回车筛选') + '"><i style="background:' + p.color + '"></i>' + esc(p.name) + ' ' + p.percent + '%</div>');
    });
    s.push('</div>');
    wrap.innerHTML = s.join('');
    [].slice.call(wrap.querySelectorAll('[data-cause]')).forEach(function (el) {
      var openCause = function () {
        var id = el.getAttribute('data-cause');
        var p = pie.parts.filter(function (x) { return x.id === id; })[0];
        if (!p) return;
        var kp = ZD.kpById(kpId);
        jumpToWrongbook({
          label: (kp ? kp.name : kpId) + ' · ' + p.name + '（共 ' + p.count + ' 道）',
          filter: { kp: kpId, cause: id },
          toast: '已按「' + p.name + '」筛选'
        });
      };
      el.addEventListener('click', openCause);
      bindActivate(el, openCause);
    });
  }

  /* ---------------- WorkBuddy 账号授权 ----------------
     SDK 的 OAuth relay：signInWithOAuth 拿到授权地址 → 跳转 workbuddy.cn →
     回调带回 code/state/provider_id → handleOAuthCallback 换会话存本机。
     手机浏览器没有桌面宿主注入的 token，这是云端 AI 唯一可用的登录路径。 */
  var cloudLoginBusy = false;

  function updateFailLoginButtons(kind) {
    var need = (kind === 'needLogin');
    var login = $('btnFailLogin'), retry = $('btnFailRetry');
    if (login) login.classList.toggle('hidden', !need);
    if (retry) {
      retry.classList.toggle('hidden', need);
      if (!need) retry.textContent = failCtx && failCtx.recognize ? '重试识别' : '重试本题';
    }
  }

  function refreshCloudAuthStatus() {
    var el = $('cloudAuthStatus');
    if (!el) return;
    if (!window.ZD_CLOUD || M.isSim()) {
      el.textContent = '模拟模式或云端未配置，无需登录。';
      return;
    }
    el.textContent = '正在检查登录状态…';
    M.authState().then(function (s) {
      var head = s.loggedIn
        ? ('已登录 WorkBuddy' + (s.name ? '（' + s.name + '）' : '') + '，云端识别与圈画可用。')
        : '未登录：云端识别与圈画会提示「需要登录」。点上方按钮授权一次即可长期在本机使用。';
      el.textContent = head + (cloudAuthMessage ? ' ' + cloudAuthMessage : '');
    });
  }

  function startCloudLogin() {
    if (cloudLoginBusy) { toast('正在发起登录，请稍候'); return; }
    cloudLoginBusy = true;
    toast('正在前往 WorkBuddy 授权…');
    /* 回调 URL 去掉上一次可能残留的 OAuth 参数，保留 sharecode 等访问参数 */
    var u = new URL(location.href);
    ['code', 'state', 'provider_id', 'error', 'error_description'].forEach(function (k) { u.searchParams.delete(k); });
    M.authSignIn(u.toString()).then(function (r) {
      cloudLoginBusy = false;
      if (!r.ok) { toast('登录发起失败：' + r.error); return; }
      location.href = r.url;
    });
  }

  /* 登录成功后，把此前因「需要登录」而永久失败的圈画状态清掉，
     否则 ensureAnnotations 会一直跳过，用户重新打开错题仍看到失败——
     这正是「所有已录入错题都显示需要登录」在登录后仍不恢复的原因。 */
  function clearNeedLoginFailures() {
    var n = 0;
    (ZD.state.questions || []).forEach(function (q) {
      if (q.annoStatus === 'failed' && /需要登录|请先登录|未登录/.test(q.annoError || '')) {
        q.annoStatus = ''; q.annoError = ''; n++;
      }
    });
    if (n) ZD.save();
    return n;
  }

  /* 页面启动时处理 OAuth 回调。必须在 M.initCloud 之后、bind 之前。
     WorkBuddy 回调只带 code/state/provider=workbuddy，没有 provider_id——
     旧版用 provider_id 卡住导致回调整段被跳过，授权完应用毫无反应。 */
  var cloudAuthMessage = '';
  function handleCloudAuthCallback() {
    var q = new URLSearchParams(location.search);
    if (!q.get('code') || !q.get('state')) return false;
    M.authHandleCallback().then(function (r) {
      var u = new URL(location.href);
      ['code', 'state', 'provider_id', 'provider', 'error', 'error_description'].forEach(function (k) { u.searchParams.delete(k); });
      try { history.replaceState(null, '', u.toString()); } catch (e) {}
      if (!r.ok) {
        cloudAuthMessage = '登录未完成：' + r.error;
        toast(cloudAuthMessage);
        refreshCloudAuthStatus();
        return;
      }
      var n = clearNeedLoginFailures();
      cloudAuthMessage = '已登录 WorkBuddy' + (n ? '，' + n + ' 道题的圈画会在打开时自动重试' : '') + '。';
      toast(cloudAuthMessage);
      refreshCloudAuthStatus();
    });
    return true;
  }

  /* ---------------- 系统配置 ---------------- */
  function renderSettings() {
    $('setName').value = ZD.state.profile.name;
    $('setTheme').value = ZD.state.settings.theme || 'auto';
    applySkin();
    $('setMotion').value = ZD.state.settings.motion || 'auto';
    var contrastOn = !!ZD.state.settings.contrast;
    $('btnContrast').setAttribute('aria-pressed', contrastOn ? 'true' : 'false');
    $('btnContrast').textContent = '增强对比度：' + (contrastOn ? '开启' : '关闭');
    /* 下拉框反映「实际引擎」而非「意图」：SDK 未加载/初始化失败时，即便意图是 cloud，
       实际也回落到了 sim。此时把下拉框回弹到 sim 并明确说明，杜绝「显示云端、实际模拟」。 */
    var actual = M.mode();
    $('setAiMode').value = actual;
    $('setAiStatus').textContent = M.isSim()
      ? ((ZD.state.settings.aiMode === 'cloud')
          ? '你选择了云端 AI，但当前云端不可用，实际在用模拟模式（内置样例）。可重新选择「云端 AI」重试，或检查手机网络。'
          : '当前为模拟模式（内置样例，离线可用）。')
      : '已连接云端 AI（真实识别与讲题）。';
    /* 第三方 AI 平台配置回显 */
    if (window.ZD_CUSTOM_AI && $('aiPreset')) {
      var cfg = window.ZD_CUSTOM_AI.getConfig();
      $('aiPreset').value = cfg.preset || 'deepseek';
      $('aiBaseUrl').value = cfg.baseUrl || '';
      $('aiKey').value = cfg.apiKey || '';
      $('aiModel').value = cfg.model || '';
      $('aiVision').value = cfg.visionModel || '';
      $('aiConfigStatus').textContent = cfg.enabled && cfg.baseUrl && cfg.apiKey && cfg.model
        ? '已启用自带平台：' + (cfg.preset || '自定义') + '（拍题识别与讲题均走此平台）。'
        : '未启用；当前使用 WorkBuddy 云端 AI 或模拟模式。';
    }
    refreshCloudAuthStatus();
  }

  function downloadBackup() {
    var blob = new Blob([ZD.exportJSON()], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '知点备份-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
  }

  /* 诊断导出：只含版本、模式、错误类型与原始错误 message，绝不含题干/答案/图片。
     用户遇到「未能取到答案」时把这个文件发来，就能定位是传输类还是内容类。 */
  function downloadDiagnostics() {
    var d = ZD.getDraft();
    var st = ZD.state.settings || {};
    var payload = {
      app: 'zhidian', exportedAt: new Date().toISOString(),
      version: (document.querySelector('meta[name="app-version"]') || {}).content || '',
      /* 模式三口径：意图（下拉框所选）/ 实际引擎（真正干活的）/ 是否一致。
         三者分开记，才能区分「选了云端但实际回落」和「本来就选的模拟」。 */
      intentMode: (st.aiMode === 'cloud') ? 'cloud' : 'sim',
      intentExplicit: st.aiModeExplicit === true,
      actualMode: M.mode(),
      sdkLoaded: (typeof window.WorkBuddyCloud !== 'undefined'),
      cloudConfig: !!window.ZD_CLOUD,
      modeConsistent: ((st.aiMode === 'cloud') ? 'cloud' : 'sim') === M.mode(),
      aiMode: M.mode(),  // 兼容旧字段名
      usageTail: (M.getUsageTail ? M.getUsageTail(5) : []),  // 最近 5 次真实调用 token，判断是否真的调过云端
      errorLog: ZD.state.errorLog || [],
      draft: d ? { t: d.t, count: (d.questions || []).length, hasFigure: !!d.figure } : null
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '知点诊断-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 3000);
    toast('诊断信息已导出（不含题目内容）');
  }

  /* ---------------- 事件绑定 ---------------- */
  function bind() {
    /* 长提示点屏幕任意处关闭：捕获阶段先于业务按钮，避免被 stopPropagation 吃掉。
       300ms 武装期内不响应，防止触发提示的那次点击（如确认按钮）顺势把它关掉。 */
    document.addEventListener('click', hideStickyToast, true);
    document.addEventListener('touchstart', hideStickyToast, true);
    /* 导航 */
    document.querySelectorAll('.tab').forEach(function (t) {
      t.addEventListener('click', function () {
        var id = t.dataset.tab;
        if (id === 'wrongbook') {
          /* 从底部 tab 进入 = 干净入口，重置学科与全部筛选；
             从知识点分析图跳转不走这里，专题条件由 jumpToWrongbook 保留 */
          wbSubject = 'MATH';
          renderWbSubjects();
          resetWbFilters();
          renderWrongbook();
        }
        if (id === 'quiz') initQuizView();
        if (id === 'insight') { insightSubject = 'ALL'; renderInsight(); }
        if (id === 'home') renderHome();
        backStack = [];
        showView(id);
      });
    });
    $('btnBack').addEventListener('click', goBack);
    /* 学情第②层返回总览：不压栈、不回首页，仍停在学情 tab */
    $('btnInsightBack').addEventListener('click', function () {
      insightSubject = 'ALL';
      renderInsight();
    });
    bindActivate($('btnInsightBack'), function () {
      insightSubject = 'ALL';
      renderInsight();
    });
    $('btnSettings').addEventListener('click', function () { renderSettings(); showView('settings', true); });

    /* 首页 */
    $('btnDraftResume').addEventListener('click', resumeDraft);
    $('btnDraftDiscard').addEventListener('click', function () {
      ZD.clearDraft(); renderHome(); toast('已放弃这份草稿');
    });
    /* 拍照与相册选择共用同一条处理链：区别只在 input 是否带 capture 属性。
       网络/社交媒体截图只能从相册导入，没有 re-shoot 的可能。 */
    function onPickFile() {
      var f = this.files && this.files[0];
      this.value = ''; // 允许连续选同一张图（读取后再清空）
      if (f) startScan(f);
    }
    $('fileInput').addEventListener('change', onPickFile);
    $('albumInput').addEventListener('change', onPickFile);
    /* 相册入口靠 <label for="albumInput"> 触发一次即可；旧的 JS 手动 click 会和 label
       默认行为叠加成两次，导致部分 WebView 里文件选择器重复弹出/选中错乱。 */

    /* 过渡页 */
    $('btnScanAbort').addEventListener('click', abortScan);
    /* 需要登录时不重试模型（换模型无用），直接走授权 */
    if ($('btnFailLogin')) $('btnFailLogin').addEventListener('click', startCloudLogin);
    if ($('btnCloudLogin')) $('btnCloudLogin').addEventListener('click', startCloudLogin);
    /* 求解失败：留在扫描页，重试 / 重拍 / 跳过，绝不再默默回首页 */
    $('btnFailRetry').addEventListener('click', function () {
      if (!failCtx) return;
      var f = failCtx; failCtx = null;
      $('scanFail').classList.add('hidden');
      $('scanStage').classList.remove('hidden');
      resetScanView();
      /* 识别失败：同一张原图重跑识别（不重拍、不喂样例题） */
      if (f.recognize) { recognizeAndRoute(); return; }
      $('viewTitle').textContent = (batch && batch.questions.length > 1)
        ? ('第 ' + f.idx + ' / ' + f.total + ' 题') : '识别中';
      prepareAndShowAnswer(f.q, f.idx, f.total);
    });
    function failPick(inputId) {
      failCtx = null;
      backStack = [];
      var input = $(inputId);
      try { input.value = ''; } catch (e) {}
      input.click();
    }
    $('btnFailRetake').addEventListener('click', function () { failPick('fileInput'); });
    $('btnFailAlbum').addEventListener('click', function () { failPick('albumInput'); });
    $('btnFailSkip').addEventListener('click', function () {
      failCtx = null;
      $('scanFail').classList.add('hidden');
      if (batch && batch.idx < batch.questions.length - 1) advanceBatch();
      else if (batch) finishBatch();
      else { ZD.clearDraft(); renderHome(); goBack(); }
    });
    $('btnScanRecord').addEventListener('click', handleScanRecord);
    if ($('btnRefreshAnswer')) $('btnRefreshAnswer').addEventListener('click', refreshScanAnswer);
    $('btnScanCancel').addEventListener('click', function () {
      if (batch) advanceBatch(); else goBack();
    });
    $('btnScanView').addEventListener('click', function () { if (scanDupQid) openQdetail(scanDupQid); });
    $('btnScanHome').addEventListener('click', function () {
      if (batch) advanceBatch(); else goBack();
    });

    /* 拍照后切图页：两条线共用 gateCtx.range，拖动只重裁本地预览，不触发云端。
       Pointer Events 保证手指划出细线后仍收到 move；键盘上下键微调 1%。 */
    ['gateTop', 'gateBottom'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      var which = id === 'gateTop' ? 'y0' : 'y1';
      el.addEventListener('pointerdown', function (e) {
        if (!gateCtx || !gateCtx.range) return;
        e.preventDefault();
        if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (err) {} }
        var stage = $('gateStage');
        function move(ev) {
          var r = stage.getBoundingClientRect();
          if (!r.height) return;
          var v = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
          var b = gateCtx.range;
          if (which === 'y0') b.y0 = Math.max(0, Math.min(v, b.y1 - 0.06));
          else b.y1 = Math.min(1, Math.max(v, b.y0 + 0.06));
          syncGateLines();
          gatePreview();
        }
        function up() {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          gatePreview(true);
        }
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
      el.addEventListener('keydown', function (e) {
        if (!gateCtx || !gateCtx.range) return;
        var d = e.key === 'ArrowUp' ? -0.01 : (e.key === 'ArrowDown' ? 0.01 : 0);
        if (!d) return;
        e.preventDefault();
        var b = gateCtx.range;
        if (which === 'y0') b.y0 = Math.max(0, Math.min(b.y0 + d, b.y1 - 0.06));
        else b.y1 = Math.min(1, Math.max(b.y1 + d, b.y0 + 0.06));
        syncGateLines();
        gatePreview(true);
      });
    });
    $('btnGateReset').addEventListener('click', function () {
      if (!gateCtx) return;
      gateCtx.range = { y0: 0, y1: 1 };
      syncGateLines();
      gatePreview(true);
    });
    $('btnGateRotLeft').addEventListener('click', function () { rotateGate(-1); });
    $('btnGateRotRight').addEventListener('click', function () { rotateGate(1); });
    $('btnGateRecognize').addEventListener('click', confirmGate);
    $('btnGateRetake').addEventListener('click', function () {
      backStack = [];
      var input = $('fileInput');
      try { input.value = ''; } catch (e) {}
      input.click();
    });
    $('btnGateAlbum').addEventListener('click', function () {
      backStack = [];
      var input = $('albumInput');
      try { input.value = ''; } catch (e) {}
      input.click();
    });
    $('btnScanNextCrop').addEventListener('click', showCropGate);
    $('btnFailRecrop').addEventListener('click', function () {
      failCtx = null;
      showCropGate();
    });

    /* 选题页 */
    $('btnPickAll').addEventListener('click', function () {
      var allSel = pickCtx.selected.every(Boolean);
      var now = !allSel;
      pickCtx.selected = pickCtx.questions.map(function () { return now; });
      [].slice.call($('pickList').children).forEach(function (li, i) { li.classList.toggle('selected', pickCtx.selected[i]); });
      $('btnPickAll').textContent = now ? '取消全选' : '全选';
      updatePickCount();
    });
    $('btnPickConfirm').addEventListener('click', function () {
      var picked = [];
      pickCtx.selected.forEach(function (sel, i) { if (sel) picked.push(pickCtx.questions[i]); });
      if (!picked.length) { toast('请至少选一道题'); return; }
      startBatch(picked);
    });
    $('btnPickCancel').addEventListener('click', function () {
      batch = null; backStack = []; ZD.clearDraft(); renderHome(); showView('home');
    });
    $('resCauseConfirmed').addEventListener('click', function () {
      $('resCauseConfirmed').classList.add('hidden');
      $('causePrompt').classList.remove('hidden');
      $('causeBtns').classList.remove('hidden');
    });

    /* 识别确认 */
    $('capSubject').addEventListener('change', function () { fillKpSelect(this.value); });
    ['capStem', 'capOptions'].forEach(function (id) {
      $(id).addEventListener('input', function () { autoGrow(this); });
    });
    $('btnConfirmCapture').addEventListener('click', confirmCapture);
    $('btnCancelCapture').addEventListener('click', goBack);

    /* 确认页裁切线：Pointer Events 同时覆盖触摸与鼠标；键盘上下键微调 1%。
       拖动只改本地裁剪范围并重裁预览，不触发云端、不写事件流。 */
    ['capCropTop', 'capCropBottom'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      var which = id === 'capCropTop' ? 'y0' : 'y1';
      el.addEventListener('pointerdown', function (e) {
        if (!capCtx || !capCtx.cropBox) return;
        e.preventDefault();
        if (el.setPointerCapture) { try { el.setPointerCapture(e.pointerId); } catch (err) {} }
        var stage = $('capCropStage');
        function move(ev) {
          var r = stage.getBoundingClientRect();
          if (!r.height) return;
          var v = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
          var b = capCtx.cropBox;
          if (which === 'y0') b.y0 = Math.max(0, Math.min(v, b.y1 - 0.06));
          else b.y1 = Math.min(1, Math.max(v, b.y0 + 0.06));
          syncCropLines();
          recropPreview();
        }
        function up() {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          recropPreview(true);
        }
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
      el.addEventListener('keydown', function (e) {
        if (!capCtx || !capCtx.cropBox) return;
        var d = e.key === 'ArrowUp' ? -0.01 : (e.key === 'ArrowDown' ? 0.01 : 0);
        if (!d) return;
        e.preventDefault();
        var b = capCtx.cropBox;
        if (which === 'y0') b.y0 = Math.max(0, Math.min(b.y0 + d, b.y1 - 0.06));
        else b.y1 = Math.min(1, Math.max(b.y1 + d, b.y0 + 0.06));
        syncCropLines();
        recropPreview();
      });
    });
    $('btnCropReset').addEventListener('click', function () {
      if (!capCtx || !capCtx.cropInitial) return;
      capCtx.cropBox = { y0: capCtx.cropInitial.y0, y1: capCtx.cropInitial.y1 };
      syncCropLines();
      recropPreview(true);
      toast('已恢复建议切图位置');
    });

    /* 知识点树：新建悬浮窗 + 相似词条确认 */
    $('btnKpCreateOk').addEventListener('click', submitKpCreate);
    $('btnKpCreateCancel').addEventListener('click', closeKpCreate);
    $('kpCreateMask').addEventListener('click', closeKpCreate);
    $('kpCreateInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitKpCreate(); }
    });
    $('btnKpSimCancel').addEventListener('click', closeKpSim);
    $('kpSimMask').addEventListener('click', closeKpSim);
    $('btnKpSimForce').addEventListener('click', function () {
      var name = kpPendingName, ctx = kpCreateCtx;
      closeKpSim();
      if (name && ctx) doCreateKp(name, ctx.parentId);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('imgLightbox').classList.contains('hidden')) closeLightbox();
      else if (!$('kpSimModal').classList.contains('hidden')) closeKpSim();
      else if (!$('kpCreateModal').classList.contains('hidden')) closeKpCreate();
    });
    $('imgLightbox').addEventListener('click', function (e) {
      if (e.target === this) closeLightbox();
    });
    $('btnLightboxClose').addEventListener('click', closeLightbox);

    /* 结果页 */
    $('btnToggleAnalysis').addEventListener('click', function () {
      var p = $('resAnalysis');
      var hidden = p.classList.toggle('hidden');
      this.textContent = hidden ? '展开完整解析' : '收起解析';
    });
    $('btnLecAnswer').addEventListener('click', lecAnswer);
    $('btnNextHint').addEventListener('click', nextHint);
    $('customCauseInput').addEventListener('input', renderCustomList);
    $('customCauseInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); confirmCustom(this.value); }
    });
    $('btnCustomConfirm').addEventListener('click', function () {
      confirmCustom($('customCauseInput').value);
    });
    $('btnCustomCancel').addEventListener('click', closeCustomBox);
    $('btnPractice').addEventListener('click', function () { openPractice(resCtx.qid); });
    $('btnDone').addEventListener('click', function () {
      /* 多题逐题处理：还有下一道就接着处理，否则结束回首页 */
      if (batch && batch.idx < batch.questions.length - 1) {
        processBatchIndex(batch.idx + 1);
      } else {
        batch = null;
        backStack = [];
        renderHome();
        showView('home');
      }
    });

    /* 练习 */
    $('btnSubmitPractice').addEventListener('click', submitPractice);
    $('btnPraDone').addEventListener('click', function () { goBack(); });

    /* 详情线索栏点字修订弹层 */
    $('qdEditMask').addEventListener('click', closeQdEdit);
    $('btnQdEditCancel').addEventListener('click', closeQdEdit);
    $('btnQdEditOk').addEventListener('click', saveQdEdit);

    /* 错题本：五科 + 五维筛选，任一变化实时重渲染 */
    initWbFilters();
    renderWbSubjects();

    /* 阶段自测的 DOM 已迁出；若页面仍保留旧入口则绑定，否则跳过 */
    if ($('btnStartQuiz')) $('btnStartQuiz').addEventListener('click', startQuiz);
    if ($('btnQuizNext')) $('btnQuizNext').addEventListener('click', quizNext);

    /* 设置 */
    $('setName').addEventListener('change', function () {
      ZD.state.profile.name = this.value.trim() || '我';
      ZD.save();
      toast('已保存');
    });
    $('setTheme').addEventListener('change', function () {
      ZD.state.settings.theme = this.value;
      ZD.save();
      applyTheme();
    });
    /* 风格选择：即时生效 + 写入设置，刷新后保持 */
    var skinBtns = document.querySelectorAll('.skin-opt');
    for (var si = 0; si < skinBtns.length; si++) {
      skinBtns[si].addEventListener('click', function () {
        var skin = this.getAttribute('data-skin');
        ZD.state.settings.skin = skin;
        var pref = SKIN_PREFS[skin];
        if (pref) {
          ZD.state.settings.theme = pref;
          $('setTheme').value = pref;
        }
        ZD.save();
        applyTheme();
        applySkin();
        toast('界面风格：' + (SKIN_NAMES[skin] || skin));
      });
    }
    $('setMotion').addEventListener('change', function () {
      ZD.state.settings.motion = (this.value === 'auto') ? null : this.value;
      ZD.save();
      applyAccessibility();
      toast(ZD.state.settings.motion ? '动态效果设置已保存' : '动态效果已设为跟随系统');
    });
    $('btnContrast').addEventListener('click', function () {
      ZD.state.settings.contrast = !ZD.state.settings.contrast;
      ZD.save();
      applyAccessibility();
      renderSettings();
      toast(ZD.state.settings.contrast ? '增强对比度已开启' : '增强对比度已关闭');
    });
    $('setAiMode').addEventListener('change', function () {
      var want = this.value;
      M.setMode(want);
      ZD.save();
      renderSettings();
      renderHome(); // 刷新首页模拟徽标
      var actual = M.mode();
      if (actual !== want) toast('云端暂不可用，仍使用模拟模式');
      else toast(want === 'cloud' ? '已切换到云端 AI' : '已切换到模拟模式');
    });

    /* ---- 第三方 AI 平台配置（API Key）---- */
    if (window.ZD_CUSTOM_AI && $('aiPreset')) {
      var CAI = window.ZD_CUSTOM_AI;
      function fillPreset(name) {
        var p = CAI.PRESETS[name] || CAI.PRESETS.custom;
        if (!$('aiBaseUrl').value) $('aiBaseUrl').value = p.baseUrl || '';
        if (!$('aiModel').value) $('aiModel').value = p.model || '';
        if (!$('aiVision').value) $('aiVision').value = p.visionModel || '';
      }
      $('aiPreset').addEventListener('change', function () { fillPreset(this.value); });
      $('btnAiSave').addEventListener('click', function () {
        var cfg = {
          enabled: true,
          preset: $('aiPreset').value,
          baseUrl: $('aiBaseUrl').value.trim(),
          apiKey: $('aiKey').value.trim(),
          model: $('aiModel').value.trim(),
          visionModel: $('aiVision').value.trim()
        };
        if (!cfg.baseUrl || !cfg.apiKey || !cfg.model) {
          $('aiConfigStatus').textContent = '请填写 API 地址、API Key 和文本模型三项。';
          return;
        }
        CAI.saveConfig(cfg);
        var ok = CAI.install();
        renderSettings();
        renderHome();
        $('aiConfigStatus').textContent = ok
          ? '已保存并启用：' + (CAI.PRESETS[cfg.preset] || {}).name + '。拍题将走该平台。'
          : '已保存但启用失败，请检查地址/模型是否可用。';
        toast(ok ? '自带 AI 平台已启用' : '配置已保存，启用失败');
      });
      $('btnAiClear').addEventListener('click', function () {
        CAI.clearConfig();
        $('aiKey').value = '';
        if (window.ZD_CLOUD && typeof window.WorkBuddyCloud !== 'undefined') M.initCloud(window.ZD_CLOUD);
        renderSettings();
        renderHome();
        $('aiConfigStatus').textContent = '已清除自带平台配置，恢复 WorkBuddy 云端 AI。';
        toast('已清除自带 AI 平台配置');
      });
      if ($('btnDemoReset')) $('btnDemoReset').addEventListener('click', function () {
        if (!window.ZD_DEMO || !window.confirm('重置为演示数据？当前学习记录将被覆盖（建议先导出备份）。')) return;
        window.ZD_DEMO.reset();
        ZD.init();
        renderHome();
        toast('已重置为演示数据');
      });
    }

    $('btnExport').addEventListener('click', downloadBackup);
    $('btnExportDiag').addEventListener('click', downloadDiagnostics);
    $('importFile').addEventListener('change', function () {
      var f = this.files[0];
      this.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        var r = ZD.importJSON(String(reader.result));
        if (r.ok) {
          toast('导入成功：' + r.events + ' 条记录');
          renderHome();
          showView('home');
        } else { toast('导入失败：' + r.error); }
      };
      reader.readAsText(f);
    });
    $('btnReset').addEventListener('click', function () {
      if (!window.confirm('确定清空为空白起点吗？\n（会先自动下载一份备份，确认后才清空）')) return;
      downloadBackup();
      ZD.resetBlank();
      renderHome();
      showView('home');
      toast('已清空，备份已下载');
    });
  }

  /* ---------------- 启动 ---------------- */
  ZD.init();
  /* 全局异常兜底：白屏 / 未捕获 reject 也留痕，避免「自己退出了」却查不到任何线索 */
  window.addEventListener('error', function (e) {
    try { ZD.logError({ stage: 'js', kind: 'runtime', msg: String((e && e.message) || 'unknown'), src: (e && e.filename) || '' }); } catch (ignore) {}
  });
  window.addEventListener('unhandledrejection', function (e) {
    try {
      var r = e && e.reason;
      ZD.logError({ stage: 'promise', kind: 'runtime', msg: String((r && r.message) || r || 'unknown') });
    } catch (ignore) {}
  });
  /* 注入浏览器端 canvas 重编码器：核心层只在图片写盘失败时才回调它 */
  ZD.compressImage = compressDataUrl;
  M.init();
  /* 默认云端：配置就绪且用户没有明确选过「模拟」时，启动即接入真实 AI。
     旧逻辑只认 state.aiMode==='cloud'，而新数据默认是 null / 老数据可能是遗留 'sim'，
     两者都会被跳过 initCloud → 永久停在模拟题库。这里统一口径：非显式模拟就尝试接入。
     失败或 SDK 未加载会保持模拟并显式 toast，绝不静默。 */
  var explicitSim = !!(window.ZD.state.settings.aiModeExplicit &&
    window.ZD.state.settings.aiMode === 'sim');
  /* 用户自配置第三方 AI 平台优先：注入兼容客户端并接管，跳过 WorkBuddy 免密钥网关。
     这样「系统配置」里填的 DeepSeek/豆包/千问 API Key 才是实际调用方。 */
  var customOn = !!(window.ZD_CUSTOM_AI && window.ZD_CUSTOM_AI.install());
  if (customOn) {
    toast('已接入自定义 AI 平台：' + (window.ZD_CUSTOM_AI.getConfig().preset || 'OpenAI 兼容'));
  }
  if (window.ZD_CLOUD && !explicitSim) {
    // 自定义平台已接管时不再初始化 WorkBuddy 网关（保留原判断结构以兼容验收断言）
    if (!customOn) {
      if (typeof window.WorkBuddyCloud === 'undefined') {
        toast('云端 AI 所需组件未加载（可能手机网络受限），当前为模拟模式');
      } else if (M.initCloud(window.ZD_CLOUD) === 'sim') {
        toast('云端 AI 初始化失败，当前为模拟模式；可在「系统配置」重试');
      }
    }
  }
  applyTheme();
  applySkin();
  applyAccessibility();
  if (window.matchMedia) {
    var motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motionMq.addEventListener) motionMq.addEventListener('change', applyAccessibility);
    else if (motionMq.addListener) motionMq.addListener(applyAccessibility);
  }
  /* 供独立功能模块（搭子/专题自测/组卷打印）复用的导航工具。
     用 window.ZD_NAV 暴露而非复制实现，保证返回栈、标题、tab 高亮与原应用一致。 */
  window.ZD_NAV = {
    show: showView, back: goBack, toast: toast,
    paintStem: paintStem, openQdetail: openQdetail,
    esc: function (s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }
  };

  bind();
  initQuizExtras(); // 测验 tab 四大功能（组卷打印/技能柜/学习搭子/榜单）
  /* OAuth 回调优先处理：换会话成功后清掉旧的「需要登录」失败标记 */
  if (!handleCloudAuthCallback()) refreshCloudAuthStatus();
  renderHome();
  showView('home');
})();
