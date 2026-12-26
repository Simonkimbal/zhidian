/* 知点 · 本轮界面改造功能层
 * 依赖：core.js(ZD) / data.js(D) / social.js(ZD_SOCIAL) / rank.js / skills.js /
 *       printpaper.js / quiz.js / app.js(ZD_NAV)。
 * 负责三块：① 搭子 tab（微信式联系人 / 对话 / 错题卡悬浮层 / 英雄榜）
 *          ② 首页「专题测试」→ 多维组题自测 → AI 判定 → 测评结果 → 错题录入
 *          ③ 首页「组卷打印」→ 逐层展开 → 四题型数量 → 试卷文件卡片（查看/下载/打印）
 * 出题/判题均留接口：走自带 AI 平台（custom-ai）若可用，否则用内置演示题库。
 */
(function () {
  'use strict';
  var ZD = window.ZD, D = ZD && ZD.D, NAV = window.ZD_NAV, S = window.ZD_SOCIAL;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  };
  if (!ZD || !NAV || !S) return;

  var ME = 'U-A';

  /* ============ 通用：题干着色复用 app 的 paintStem，缺失则纯文本 ============ */
  function paint(el, text) {
    if (NAV.paintStem) NAV.paintStem(el, text);
    else el.textContent = text;
  }

  /* ============ ① 搭子：微信式界面 ============ */
  var partnerTab = 'contacts';   // 默认第一项
  var partnerPeer = null;        // 当前对话的好友 uid

  function friendDisplayName(f) {
    /* 名称优先展示备注，其次展示对方昵称 */
    return (f && f.note) ? f.note : (f ? f.name : '匿名同学');
  }

  function renderContacts() {
    var d = S.load();
    var box = $('contactList');
    if (!box) return;
    var count = $('contactCount');
    if (count) count.textContent = d.friends.length + ' 位';
    box.innerHTML = d.friends.map(function (f) {
      var last = (d.chats[f.uid] || []).slice(-1)[0];
      var preview = last ? (last.text || (last.type === 'card' ? '[错题卡]' : '[消息]')) : '还没聊过';
      return '<button class="contact-item" data-uid="' + esc(f.uid) + '" type="button">' +
        '<span class="ci-avatar">' + esc((friendDisplayName(f) || '?').charAt(0)) + '</span>' +
        '<span class="ci-main"><b>' + esc(friendDisplayName(f)) + '</b>' +
        '<small>' + esc(preview) + '</small></span>' +
        (f.online ? '<span class="ci-online" title="在线"></span>' : '') +
        '<span class="ci-arrow">›</span></button>';
    }).join('');
    Array.prototype.forEach.call(box.querySelectorAll('.contact-item'), function (btn) {
      btn.onclick = function () { openChat(btn.getAttribute('data-uid')); };
    });
  }

  function setPartnerTab(tab) {
    partnerTab = tab;
    var pages = { contacts: 'partnerContacts', groups: 'partnerGroups', circles: 'partnerCircles', rank: 'partnerRank' };
    Object.keys(pages).forEach(function (k) {
      var el = $(pages[k]);
      if (el) el.classList.toggle('hidden', k !== tab);
    });
    Array.prototype.forEach.call(document.querySelectorAll('#partnerTabbar .ptab'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-ptab') === tab);
    });
    if (tab === 'contacts') renderContacts();
    if (tab === 'rank') initHeroBoard();
  }

  function openChat(uid) {
    var d = S.load();
    var f = d.friends.filter(function (x) { return x.uid === uid; })[0];
    partnerPeer = uid;
    $('chatPeerName').textContent = f ? friendDisplayName(f) : '对话';
    $('chatPeerCode').textContent = f ? f.code : '';
    renderChat();
    NAV.show('chat', true);
  }

  function renderChat() {
    if (!partnerPeer || !$('chatMsgs')) return;
    var d = S.load();
    var msgs = d.chats[partnerPeer] || [];
    $('chatMsgs').innerHTML = msgs.map(function (m) {
      var mine = m.from === ME;
      var who = mine ? '我' : friendDisplayName(d.friends.filter(function (x) { return x.uid === m.from; })[0]);
      var bubble;
      if (m.type === 'card') {
        bubble = '<button class="chat-card" data-qid="' + esc(m.qid) + '" type="button">' +
          '<span class="cc-ic">▤</span><span class="cc-txt"><b>错题卡</b><small>' + esc(m.stem || '') + '</small></span>' +
          '<span class="cc-open">点开 ›</span></button>';
      } else if (m.type === 'image') {
        bubble = '<img class="chat-img" src="' + esc(m.src) + '" alt="图片消息">';
      } else if (m.type === 'voice') {
        bubble = '<span class="chat-voice">🎤 语音消息（' + (m.sec || 2) + '″）</span>';
      } else {
        bubble = '<span class="chat-text">' + esc(m.text || '') + '</span>';
      }
      return '<div class="chat-row ' + (mine ? 'mine' : 'theirs') + '">' +
        (!mine ? '<span class="ch-who">' + esc(who) + '</span>' : '') +
        '<div class="chat-bubble">' + bubble + '</div></div>';
    }).join('');
    Array.prototype.forEach.call($('chatMsgs').querySelectorAll('.chat-card'), function (b) {
      b.onclick = function () { openWrongcardView(b.getAttribute('data-qid'), friendDisplayName(
        d.friends.filter(function (x) { return x.uid === partnerPeer; })[0])); };
    });
    var wrap = $('chatMsgs');
    wrap.scrollTop = wrap.scrollHeight;
  }

  function pushMsg(type, extra) {
    if (!partnerPeer) return;
    var d = S.load();
    var m = { from: ME, t: Date.now(), type: type };
    for (var k in (extra || {})) m[k] = extra[k];
    (d.chats[partnerPeer] = d.chats[partnerPeer] || []).push(m);
    S.save(d);
    renderChat();
  }

  /* ---- 错题卡：发送时选题悬浮层 ---- */
  var wcSelectedQid = null;
  function openWrongcardPick() {
    if (!partnerPeer) return;
    wcSelectedQid = null;
    /* 填充筛选下拉 */
    var subj = $('wcSubject'), kp = $('wcKp');
    var subjOpts = { MATH: '数学', PHYS: '物理', CHEM: '化学', GEO: '地理', ENGL: '英语' };
    var qs = ZD.state.questions || {};
    var subjSet = {}, kpSet = {};
    Object.keys(qs).forEach(function (id) {
      var q = qs[id];
      if (q.subject) subjSet[q.subject] = 1;
      if (q.kp) kpSet[q.kp] = 1;
    });
    subj.innerHTML = '<option value="">全部学科</option>' + Object.keys(subjSet).map(function (s) {
      return '<option value="' + esc(s) + '">' + esc(subjOpts[s] || s) + '</option>';
    }).join('');
    kp.innerHTML = '<option value="">全部知识点</option>' + Object.keys(kpSet).map(function (k) {
      var node = ZD.kpById(k);
      return '<option value="' + esc(k) + '">' + esc(node ? node.name : k) + '</option>';
    }).join('');
    renderWcPickList();
    $('wcPickModal').classList.remove('hidden');
  }
  function renderWcPickList() {
    var qs = ZD.state.questions || {};
    var sf = $('wcSubject').value, kf = $('wcKp').value;
    var list = Object.keys(qs).filter(function (id) {
      var q = qs[id];
      return (!sf || q.subject === sf) && (!kf || q.kp === kf);
    });
    $('wcPickList').innerHTML = list.map(function (id) {
      var q = qs[id];
      var node = q.kp ? ZD.kpById(q.kp) : null;
      return '<button class="wc-pick-item' + (wcSelectedQid === id ? ' sel' : '') +
        '" data-qid="' + esc(id) + '" type="button">' +
        '<span class="wc-pick-stem">' + esc(q.stem || '') + '</span>' +
        '<small>' + esc(node ? node.name : (q.subject || '')) + '</small></button>';
    }).join('') || '<p class="q-meta">这个范围内没有错题，换个筛选试试。</p>';
    Array.prototype.forEach.call($('wcPickList').querySelectorAll('.wc-pick-item'), function (b) {
      b.onclick = function () {
        wcSelectedQid = b.getAttribute('data-qid');
        renderWcPickList();
      };
    });
  }
  function sendSelectedWrongcard() {
    if (!wcSelectedQid) { NAV.toast('先选一道题'); return; }
    var q = ZD.questionById(wcSelectedQid);
    if (!q) return;
    pushMsg('card', { qid: wcSelectedQid, stem: q.stem || '', kp: q.kp || '' });
    $('wcPickModal').classList.add('hidden');
    NAV.toast('错题卡已发送');
  }

  /* ---- 错题卡：接收查看悬浮层（图片可缩放，点空白返回） ---- */
  var wcZoom = false;
  function openWrongcardView(qid, fromName) {
    var q = ZD.questionById(qid);
    if (!q) { NAV.toast('这道题已不在错题本'); return; }
    $('wcViewFrom').textContent = fromName ? ('来自 ' + fromName) : '';
    var img = $('wcViewImg');
    var src = ZD.getAnswerPhoto ? ZD.getAnswerPhoto(qid) : '';
    if (src) { img.src = src; img.classList.remove('hidden'); }
    else { img.removeAttribute('src'); img.classList.add('hidden'); }
    wcZoom = false;
    img.classList.remove('zoom');
    paint($('wcViewStem'), q.stem || '');
    $('wcViewModal').classList.remove('hidden');
  }
  function closeWrongcardView() { $('wcViewModal').classList.add('hidden'); }

  /* ---- 英雄榜（复用 rank.js + bridge） ---- */
  var heroReady = false;
  function initHeroBoard() {
    if (heroReady || !window.ZD_RANK || !window.ZD_BRIDGE) return;
    heroReady = true;
    var bridge = window.ZD_BRIDGE, api = window.ZD_RANK.createRank(bridge, {});
    var sel = $('rankDim');
    if (sel) sel.innerHTML = window.ZD_RANK.DIMENSIONS.map(function (d) {
      return '<option value="' + d.key + '">' + d.game + '</option>';
    }).join('');
    async function renderBoard() {
      var all = await bridge.getRanks();
      var rows = Object.keys(all).map(function (k) { return all[k]; });
      var ctx = $('rankCtx') ? $('rankCtx').value : 'public';
      var likes = await bridge.getLikes();
      var displayNames = function (list) {
        return list.map(function (r) {
          var remark = (ctx === 'familiar' && r.uid === 'U-B') ? '同桌小美' : null;
          return { uid: r.uid, name: remark || r.nickname, nickname: r.nickname,
            systemCode: r.system_code, viaRemark: !!remark };
        });
      };
      var board = api.leaderboard(rows, {
        dimension: sel.value, season: '2026-W49', regionLevel: 'district',
        context: ctx, topN: 10, likes: likes, displayNames: displayNames
      });
      $('rankBoard').innerHTML = board.list.map(function (r) {
        return '<div class="lbrow' + (r.top3 ? ' top' : '') + '"><b>' + r.rank + '</b> ' + esc(r.name) +
          (r.viaRemark ? ' <span class="tag">备注</span>' : '') +
          ' <span class="q-meta">' + esc(r.tier) + ' · 声望 ' + r.reputation + '</span> <b>' + r.score + '</b></div>';
      }).join('') || '<p class="q-meta">该赛道暂无数据。</p>';
    }
    if (sel) sel.onchange = renderBoard;
    if ($('rankCtx')) $('rankCtx').onchange = renderBoard;
    if ($('btnRankLike')) $('btnRankLike').onclick = async function () {
      await api.like(sel.value, '2026-W49', 'U-B', ME);
      NAV.toast('已点赞（只加声望，不改学习分）'); renderBoard();
    };
    bridge.seedRanksOnce();
    renderBoard();
  }

  /* ---- 搭子底栏 + 对话发送 + 错题卡悬浮 绑定 ---- */
  function initPartner() {
    var bar = $('partnerTabbar');
    if (bar) {
      Array.prototype.forEach.call(bar.querySelectorAll('.ptab'), function (b) {
        b.onclick = function () { setPartnerTab(b.getAttribute('data-ptab')); };
      });
    }
    if ($('btnChatBack')) $('btnChatBack').onclick = function () { NAV.back(); };
    if ($('btnChatSend')) $('btnChatSend').onclick = function () {
      var v = $('chatInput').value.trim();
      if (!v) return;
      pushMsg('text', { text: v });
      $('chatInput').value = '';
      /* 演示：对方自动回一句 */
      var d = S.load();
      (d.chats[partnerPeer] = d.chats[partnerPeer] || []).push({
        from: partnerPeer, t: Date.now() + 1, type: 'text', text: '收到，我看看～' });
      S.save(d); renderChat();
    };
    if ($('chatInput')) {
      $('chatInput').addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); $('btnChatSend').click(); }
      });
    }
    if ($('btnChatVoice')) $('btnChatVoice').onclick = function () {
      pushMsg('voice', { sec: 2 }); NAV.toast('已发送一条语音消息（演示）');
    };
    if ($('btnChatImage')) $('btnChatImage').onclick = function () { $('chatImageInput').click(); };
    if ($('chatImageInput')) $('chatImageInput').onchange = function () {
      var f = this.files && this.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function (e) { pushMsg('image', { src: String(e.target.result) }); };
      reader.readAsDataURL(f);
      this.value = '';
    };
    if ($('btnChatWrongcard')) $('btnChatWrongcard').onclick = openWrongcardPick;
    if ($('btnWcPickClose')) $('btnWcPickClose').onclick = function () { $('wcPickModal').classList.add('hidden'); };
    if ($('wcPickMask')) $('wcPickMask').onclick = function () { $('wcPickModal').classList.add('hidden'); };
    if ($('wcSubject')) $('wcSubject').onchange = renderWcPickList;
    if ($('wcKp')) $('wcKp').onchange = renderWcPickList;
    if ($('btnWcPickDone')) $('btnWcPickDone').onclick = sendSelectedWrongcard;
    if ($('btnWcViewClose')) $('btnWcViewClose').onclick = closeWrongcardView;
    if ($('wcViewMask')) $('wcViewMask').onclick = closeWrongcardView;
    if ($('wcViewImg')) $('wcViewImg').onclick = function () {
      wcZoom = !wcZoom; this.classList.toggle('zoom', wcZoom);
    };
    /* 首页入口：专题测试 / 组卷打印 */
    if ($('btnHomeTopic')) $('btnHomeTopic').onclick = function () {
      if (window.ZD_TOPIC) window.ZD_TOPIC.init();
      NAV.show('topic', true);
    };
    if ($('btnHomePaper')) $('btnHomePaper').onclick = function () {
      if (window.ZD_PAPER) window.ZD_PAPER.init();
      NAV.show('paper', true);
    };
    if ($('btnTopicStart')) $('btnTopicStart').onclick = function () { window.ZD_TOPIC.start(); };
    if ($('btnTrSubmit')) $('btnTrSubmit').onclick = function () { window.ZD_TOPIC.submit(); };
    if ($('btnTrNext')) $('btnTrNext').onclick = function () { window.ZD_TOPIC.next(); };
    if ($('btnPaperBuild2')) $('btnPaperBuild2').onclick = function () { window.ZD_PAPER.build(); };
    /* 设置页技能柜折叠 */
    if ($('btnSkToggle')) $('btnSkToggle').onclick = function () {
      var body = $('skBody');
      var hidden = body.classList.toggle('hidden');
      this.setAttribute('aria-expanded', hidden ? 'false' : 'true');
    };
    setPartnerTab('contacts');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPartner);
  } else {
    initPartner();
  }
})();
