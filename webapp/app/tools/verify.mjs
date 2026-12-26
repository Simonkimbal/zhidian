/* 知点 webapp 验收：打开真实 file://index.html，用 CDP 驱动完整用户流程。
 * 检查项（对齐 Phase 1 验收清单）：
 *  1. 页面加载 0 JS 异常；首页渲染（含模拟模式徽标、小字统计）
 *  2. 拍题→识别确认→结果页全链路；错因标注；非讲题错因正确分流（不出现讲题按钮）
 *  3. 练习：写关键一步→判定→措辞检查（不说「已掌握」）
 *  4. 测验：阶段自测 3-5 题逐题判定并出总结
 *  5. 学情三层：总览学科卡片（紧凑树+环内百分比饼）→ 学科知识点 → 知识点分析
 *  6. 错题本列表 + 空态文案「暂无记录」
 *  7. 深色主题：select/option 计算样式可读（「白底白字」教训的回归检查）
 * 用法：node webapp/tools/verify.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(ROOT, '..', 'index.html');
const OUT = path.resolve(ROOT, '..', 'out', 'verify');
fs.mkdirSync(OUT, { recursive: true });

const W = 390, H = 844; // 手机视口
const PORT = 9900 + Math.floor(Math.random() * 300);
const userDir = path.join(os.tmpdir(), 'zhidian-web-verify-' + Date.now());
const fileUrl = 'file:///' + APP.replace(/\\/g, '/');
const EDGE = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
].find(x => fs.existsSync(x));
if (!EDGE) throw new Error('Edge not found');

const proc = cp.spawn(EDGE, [
  '--headless', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files',
  '--remote-debugging-port=' + PORT, '--window-size=' + W + ',' + H,
  '--hide-scrollbars', '--user-data-dir=' + userDir, fileUrl
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
let ws = null, seq = 0; const waits = new Map();
const errors = [];
async function send(method, params = {}) {
  return new Promise(res => { const id = ++seq; waits.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
}
async function evalJs(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.result && r.result.exceptionDetails) throw new Error('JS: ' + JSON.stringify(r.result.exceptionDetails).slice(0, 1200));
  return r.result && r.result.result ? r.result.result.value : null;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(r.result.data, 'base64'));
}
async function click(sel) {
  return evalJs(`(function(){var b=document.querySelector('${sel}');if(!b)return false;b.click();return true;})()`);
}
async function visible(sel) {
  return evalJs(`(function(){var b=document.querySelector('${sel}');return !!b&&!b.classList.contains('hidden');})()`);
}
async function text(sel) { return evalJs(`(function(){var b=document.querySelector('${sel}');return b?b.textContent:'';})()`); }

const report = { checks: [], errors: 0 };
function check(name, ok, detail) {
  report.checks.push({ name, ok: !!ok, detail: detail || '' });
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + name + (detail ? '  [' + detail + ']' : ''));
}

/* ---- 方案 C 纸感换肤的配色断言（WCAG 2.2）----
 * 从真实 computed style 读取 token 后按 WCAG 相对亮度公式计算，
 * 不依赖人眼判断，也不依赖设计文档里写死的建议值。
 * 文字 >=4.5:1，非文本细线与图表色 >=3:1，柱内数字（仅柱三段）>=4.5:1。 */
function toRgb(c) {
  if (Array.isArray(c)) return c;
  c = String(c || '').trim();
  if (c[0] === '#') {
    let h = c.slice(1);
    if (h.length === 3) h = h.split('').map(x => x + x).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
  }
  return [0, 0, 0, 1];
}
function over(fg, bg) {
  const f = toRgb(fg), b = toRgb(bg), a = f[3];
  return [0, 1, 2].map(i => Math.round(f[i] * a + b[i] * (1 - a)));
}
function lum(c) {
  const s = toRgb(c).slice(0, 3).map(v => {
    v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * s[0] + 0.7152 * s[1] + 0.0722 * s[2];
}
function contrast(a, b) {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
const TOKEN_NAMES = ['--bg', '--card-2', '--text', '--text-sub', '--line', '--rule',
  '--accent-ink', '--accent-fill', '--on-accent', '--accent-soft',
  '--ok', '--ok-soft', '--warn', '--warn-soft', '--danger', '--danger-soft',
  '--ch-on-bar', '--ch-captured', '--ch-ok', '--ch-ng', '--ch-concept', '--ch-calc',
  '--ch-read', '--ch-stuck', '--ch-unclear', '--ch-untagged', '--ch-formula'];
const CHART_KEYS = ['--ch-captured', '--ch-ok', '--ch-ng', '--ch-concept', '--ch-calc',
  '--ch-read', '--ch-stuck', '--ch-unclear', '--ch-untagged', '--ch-formula'];
function textPairs(t) {
  const bg = t['--bg'];
  return [
    ['正文/纸', t['--text'], bg], ['次级/纸', t['--text-sub'], bg],
    ['次级/分组', t['--text-sub'], t['--card-2']], ['强调/纸', t['--accent-ink'], bg],
    ['强调/软底', t['--accent-ink'], over(t['--accent-soft'], bg)],
    ['ok/纸', t['--ok'], bg], ['ok/软底', t['--ok'], over(t['--ok-soft'], bg)],
    ['warn/纸', t['--warn'], bg], ['warn/软底', t['--warn'], over(t['--warn-soft'], bg)],
    ['danger/纸', t['--danger'], bg], ['danger/软底', t['--danger'], over(t['--danger-soft'], bg)],
    ['徽标字/实底', t['--on-accent'], t['--accent-fill']]
  ];
}

async function ready() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return true; } catch (e) { /* wait */ }
    await sleep(250);
  }
  throw new Error('Edge CDP did not start');
}

async function main() {
  await ready();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = targets.find(t => t.type === 'page') || targets[0];
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); }
    if (m.method === 'Runtime.exceptionThrown') {
      errors.push(((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text || '').slice(0, 200));
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true });
  /* 测试固定跑模拟模式：发布版默认云端，但验收只验证 UI 全流程，
     避免在测试浏览器里真实调用 LLM（消耗额度且不稳定）。 */
  /* 测试固定跑模拟模式：验收脚本用干净的固定测试数据，
     整份替换 zhidian_v1（演示种子数据在真实打开的页面里生效，不参与本验收）。 */
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('zhidian_v1', JSON.stringify({settings:{aiMode:'sim', aiModeExplicit:true}}));}catch(e){}` });
  await send('Page.reload');
  for (let i = 0; i < 50; i++) { if (await evalJs('document.readyState') === 'complete') break; await sleep(150); }
  await sleep(500);

  /* 1. 首页渲染 */
  check('首页统计渲染', (await text('#homeStats')).includes('本月错题'), await text('#homeStats'));
  check('模拟模式徽标可见', await visible('#simBadge'));
  const ver = await evalJs(`(function(){
    var m=document.querySelector('meta[name="app-version"]');
    var v=m?m.getAttribute('content'):'';
    var urls=[].slice.call(document.querySelectorAll('link[rel="stylesheet"],script[src]'))
      .map(function(e){return e.getAttribute('href')||e.getAttribute('src')});
    return {v:v,urls:urls,noCache:!!document.querySelector('meta[http-equiv="Cache-Control"][content*="no-cache"]')};
  })()`);
  var localUrls = ver.urls.filter(function (u) {
    return !/^https?:\/\/(?:cdn\.jsdelivr\.net|www\.workbuddy\.cn)/.test(u);
  });
  var hasLocalSdk = ver.urls.some(function (u) { return /(^|\/)cloud-sdk\.js(\?|$)/.test(u); });
  var usesCdn = ver.urls.some(function (u) { return /^https?:\/\/cdn\.jsdelivr\.net/.test(u); });
  check('云端 SDK 同源打包(无外部 CDN)', hasLocalSdk && !usesCdn, ver.urls.join(','));
  check('静态资源带统一版本号', !!ver.v && localUrls.length >= 6 &&
    localUrls.every(function (u) { return u.indexOf('?v=' + ver.v) > 0; }), ver.v + ' / ' + localUrls.join(','));
  check('页面声明禁缓存', ver.noCache);
  const capShape = await evalJs(`(function(){
    var b=document.querySelector('.capture-btn'),s=getComputedStyle(b),r=b.getBoundingClientRect();
    var p=b.parentElement.getBoundingClientRect();
    var ic=b.querySelector('svg.capture-icon'),t=b.querySelector('.capture-title'),sub=b.querySelector('.capture-sub');
    var probe=document.createElement('span');probe.style.color='var(--accent-ink)';
    document.body.appendChild(probe);var want=getComputedStyle(probe).color;probe.remove();
    return {w:r.width,pw:p.width,minH:parseFloat(s.minHeight)||0,svg:!!ic,
      iconColor:ic?getComputedStyle(ic).color:'',want:want,
      title:t?t.textContent:'',sub:sub?sub.textContent:'',emoji:b.textContent.indexOf('📷')>=0};
  })()`);
  check('首页按钮为 C 方案通栏细线方框', capShape.svg && !capShape.emoji &&
    capShape.title === '拍一道错题' && capShape.sub.indexOf('一次拍一页') === 0 &&
    capShape.w >= capShape.pw * 0.9 && capShape.minH >= 44 &&
    capShape.iconColor === capShape.want, JSON.stringify(capShape));
  const homeHead = await evalJs(`(function(){
    return {title:document.getElementById('viewTitle').textContent,
      slogan:document.querySelector('.app-slogan').textContent};
  })()`);
  check('首页顶栏标题为支点', homeHead.title === '支点', homeHead.title);
  check('首页标语已更新为支点双关', homeHead.slogan.indexOf('断点') >= 0 && homeHead.slogan.indexOf('支点') >= 0, homeHead.slogan);
  await shot('01-home');

  /* 2. 拍题全链路：注入一张真实可解码的图触发 change → 过渡页先给答案 → 录入 → 识别确认。
     x 版起 readAndPrepare 拿到空图会明确提示并拦截（修相册导入静默换模拟题），
     所以验收图必须是能被 new Image() 解码的真图，旧的 File(['x']) 假文件不再适用。 */
  await evalJs(`(function(){
    window.__feedReal = function(inputId){
      var c=document.createElement('canvas'); c.width=600; c.height=900;
      var x=c.getContext('2d'); x.fillStyle='#fffdf6'; x.fillRect(0,0,600,900);
      x.fillStyle='#222'; x.font='22px sans-serif';
      /* 密集文字保证降噪后拉普拉斯方差 ≥ 60，过本地质检（稀疏图会被判「偏糊」而弹重拍卡） */
      var lines=['1. 计算 (2+3i)+(1-i) 的结果是（ ）','A. 3+2i   B. 1+4i   C. 3+4i   D. 1+2i',
        '2. 已知 f(x)=x^2-2x，求 f(3) 的值。','3. 设集合 A={1,2,3}，B={2,3,4}，求 A∩B。',
        '4. 函数 y=ln(x-1) 的定义域是（ ）','A. x>0   B. x>1   C. x≥1   D. x≠1',
        '5. 等差数列 an 中 a1=2，d=3，求 a10。','6. 已知 sinθ=3/5，θ 为锐角，求 cosθ。',
        '7. 过点 (1,2) 且与直线 y=2x+1 平行的直线方程。','8. 若复数 z=1+i，求 |z| 与 z^2。'];
      for(var i=0;i<lines.length;i++) x.fillText(lines[i],24,50+i*64);
      for(var k=0;k<6;k++){ x.strokeStyle='#333'; x.lineWidth=1; x.strokeRect(24,60+k*64,552,48); }
      var dataUrl=c.toDataURL('image/jpeg',0.85);
      var arr=dataUrl.split(','), mime=arr[0].match(/:(.*?);/)[1];
      var bstr=atob(arr[1]), n=bstr.length, u8=new Uint8Array(n);
      while(n--) u8[n]=bstr.charCodeAt(n);
      var dt=new DataTransfer(); dt.items.add(new File([u8],'photo.jpg',{type:mime}));
      var input=document.getElementById(inputId||'fileInput');
      input.files=dt.files; input.dispatchEvent(new Event('change'));
      return dataUrl.length;
    };
    return window.__feedReal('fileInput');
  })()`);
  for (let i = 0; i < 30; i++) { if (await visible('#view-crop')) break; await sleep(150); }
  check('拍照后先进入切图页（识别之前）', await visible('#view-crop'));
  /* 拍后质检排在切图之前：能走到切图页，就说明质检没有误拦这道 */
  check('拍后质检不误拦、不阻断切图流程', !(await visible('#scanQa')));
  const gateShape = await evalJs(`(function(){
    var stage=document.getElementById('gateStage'), top=document.getElementById('gateTop'),
      bot=document.getElementById('gateBottom'), prev=document.getElementById('gatePreview');
    return {stage:!!stage, lines:!!top&&!!bot, preview:!!prev,
      topPos:parseFloat(top.style.top)||0, botPos:parseFloat(bot.style.top)||100,
      previewSrc:(prev.getAttribute('src')||'').slice(0,22),
      tip:(document.querySelector('.crop-gate-tip')||{}).textContent||''};
  })()`);
  check('切图页：双线默认整页 + 本地题面预览已生成', gateShape.stage && gateShape.lines &&
    gateShape.preview && gateShape.topPos === 0 && gateShape.botPos === 100 &&
    /^data:image\/jpeg/.test(gateShape.previewSrc) && /省 token/.test(gateShape.tip),
    JSON.stringify(gateShape));
  /* 上下边界可独立微调，预览随范围重算；全程不触发云端识别 */
  const gateDrag = await evalJs(`(function(){
    var top=document.getElementById('gateTop'), bot=document.getElementById('gateBottom');
    top.focus(); top.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    bot.focus(); bot.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));
    return {top:parseFloat(top.style.top), bot:parseFloat(bot.style.top),
      noPick:!document.querySelector('#view-pick:not(.hidden)')};
  })()`);
  check('切图页：上下边界可独立调整，且不再经过选题页',
    gateDrag.top > 0 && gateDrag.bot < 100 && gateDrag.noPick, JSON.stringify(gateDrag));
  /* 横拍照片方向兜底：旋转图标悬浮在屏幕两侧（fixed 半透明纯图标、44px 触控）、点击后切线重置 */
  const rotBtn = await evalJs(`(function(){
    var l=document.getElementById('btnGateRotLeft'), r=document.getElementById('btnGateRotRight');
    function info(el){if(!el)return null;var c=getComputedStyle(el),b=el.getBoundingClientRect();
      return {pos:c.position, h:Math.round(b.height), x:Math.round(b.left), y:Math.round(b.top),
        bg:c.backgroundColor, radius:c.borderRadius,
        hasSvg:!!el.querySelector('svg'), text:(el.textContent||'').trim(), label:el.getAttribute('aria-label')};}
    return {left:info(l), right:info(r), vw:window.innerWidth, vh:window.innerHeight};
  })()`);
  var L = rotBtn.left, R = rotBtn.right;
  check('切图页旋转图标 fixed 悬浮、纯图标无文字、贴屏幕两侧垂直居中',
    L && R && L.pos === 'fixed' && R.pos === 'fixed' &&
    L.h >= 44 && R.h >= 44 && L.hasSvg && R.hasSvg && L.text === '' && R.text === '' &&
    L.x < 40 && R.x > rotBtn.vw - 80 &&
    Math.abs((L.y + L.h/2) - rotBtn.vh/2) < 40 && Math.abs((R.y + R.h/2) - rotBtn.vh/2) < 40 &&
    /rgba?\(/.test(L.bg) && /%/.test(L.radius) &&
    /逆时针/.test(L.label) && /顺时针/.test(R.label), JSON.stringify(rotBtn));
  const rotEffect = await evalJs(`(function(){
    document.getElementById('btnGateRotRight').click();
    var top=document.getElementById('gateTop'), bot=document.getElementById('gateBottom');
    var img=document.getElementById('gateImg'), prev=document.getElementById('gatePreview');
    return {top:parseFloat(top.style.top)||0, bot:parseFloat(bot.style.top)||100,
      imgSrc:(img.getAttribute('src')||'').slice(0,22),
      prevSrc:(prev.getAttribute('src')||'').slice(0,22)};
  })()`);
  check('旋转后切线重置整页且显示/预览同为正向图',
    rotEffect.top === 0 && rotEffect.bot === 100 &&
    /^data:image\/jpeg/.test(rotEffect.imgSrc) && /^data:image\/jpeg/.test(rotEffect.prevSrc),
    JSON.stringify(rotEffect));
  check('切图页主按钮就位', (await text('#btnGateRecognize')).trim() === '识别这一道');
  await click('#btnGateRecognize');
  for (let i = 0; i < 30; i++) { if ((await text('#scanAnswer')).trim().length > 0) break; await sleep(150); }
  check('过渡页先给答案', (await text('#scanAnswer')).trim().length > 0);
  /* 答案字号与同页正文一致，不再用特大号字顶开版面 */
  const scanFont = await evalJs(`(function(){var a=getComputedStyle(document.getElementById('scanAnswer')),s=getComputedStyle(document.getElementById('scanStem'));return a.fontSize+'|'+s.fontSize;})()`);
  check('过渡页答案字号与题干相同（≤16px）',
    scanFont.split('|')[0] === scanFont.split('|')[1] && parseFloat(scanFont) <= 16, scanFont);
  const scanOpt = await text('#scanOptions');
  check('过渡页展示原题选项（不再只有题干）', scanOpt.trim().length > 0 &&
    (await evalJs(`!document.getElementById('scanOptions').classList.contains('hidden')`)),
    scanOpt.slice(0, 40));
  await shot('02-scan');
  await click('#btnScanRecord');
  for (let i = 0; i < 20; i++) { if (await visible('#view-capture')) break; await sleep(150); }
  check('录入跳到识别确认页', await visible('#view-capture'));
  const typeOpts = await evalJs(`(function(){return [].slice.call(document.getElementById('capType').options).map(function(o){return o.value+'|'+o.textContent});})()`);
  check('题型 5 项显示名与内部值', JSON.stringify(typeOpts) === JSON.stringify([
    '选择|单项选择', '多选|多项选择', '填空|填空', '解答|解答', '证明|证明'
  ]), typeOpts.join(', '));
  const capCauseOpts = await evalJs(`(function(){return [].slice.call(document.getElementById('capCause').options).map(function(o){return o.value+'|'+o.textContent});})()`);
  check('确认页含错因预选字段', capCauseOpts.length === 5 &&
    capCauseOpts.map(o => o.split('|')[1]).join('|') === '概念混淆|计算失误|审题偏差|没有思路|其他（自定义）', capCauseOpts.join(', '));
  const causeVal = await evalJs(`document.getElementById('capCause').value`);
  check('错因已按 AI 建议预选', !!causeVal, causeVal);
  const stemLen = (await evalJs(`document.getElementById('capStem').value.length`));
  check('题干已填充', stemLen > 10, 'len=' + stemLen);
  const capStemText = await evalJs(`document.getElementById('capStem').value`);
  check('确认页题干已去掉原卷题号', !/^\s*[（(]?\d{1,3}[ \t]*[.、．)）]/.test(capStemText),
    capStemText.slice(0, 30));
  /* 甲方案 B1/B4：选项可改、学科跟随识别结果、知识点下拉与该学科一致、题干高度自适应 */
  const capExtra = await evalJs(`(function(){
    var s=document.getElementById('capSubject'),k=document.getElementById('capKp');
    return {subject:s.value, kp:k.value,
      kpOpts:[].slice.call(k.options).map(function(o){return o.value}),
      opts:document.getElementById('capOptions').value,
      stemH:document.getElementById('capStem').style.height,
      figHidden:document.getElementById('capFigureWrap').classList.contains('hidden')};
  })()`);
  check('确认页：学科随识别 + 选项可改 + 题干自适应', capExtra.subject === 'MATH' &&
    capExtra.kpOpts.indexOf(capExtra.kp) >= 0 && capExtra.opts.trim().length > 0 &&
    !!capExtra.stemH, JSON.stringify(capExtra));
  /* p2 版：置顶「用自己的说法」框已移除（功能与末层自建重复），入口统一到分层树 */
  check('置顶自定义说法框已移除', await evalJs(`!document.getElementById('capKpCustom') &&
    !document.getElementById('kpCustomList') &&
    !document.querySelector('.kp-alias')`));
  check('知识点菜单字号保持 14px',
    (await evalJs(`getComputedStyle(document.getElementById('capKp')).fontSize`)) === '14px');

  /* 自建真知识点：分层树渲染 + 末层【＋】新建 + 载体/树同步。
     测完把选中值恢复为原内置 kp，主流程断言不受影响。 */
  const treeInit = await evalJs(`(function(){
    var wrap=document.getElementById('capKpTree');
    return {exists:!!wrap, groups:wrap.querySelectorAll('.kp-tree-group').length,
      nodes:wrap.querySelectorAll('.kp-node').length,
      adds:wrap.querySelectorAll('.kp-node-add').length,
      valueSel:document.getElementById('capKp').tagName,
      selected:wrap.querySelectorAll('.kp-node.selected').length};
  })()`);
  check('确认页知识点分层树已渲染（unit 分组 + 节点 + ＋按钮）',
    treeInit.exists && treeInit.groups > 0 && treeInit.nodes > 0 &&
    treeInit.adds === treeInit.nodes && treeInit.selected === 1, JSON.stringify(treeInit));
  check('capKp 值载体仍为 select（确认/回填口径不变）', treeInit.valueSel === 'SELECT');
  /* 默认收起：只展开选中项所在路径，其余分组与子节点不铺开 */
  const collapseInit = await evalJs(`(function(){
    var groups=[].slice.call(document.querySelectorAll('#capKpTree .kp-group-children'));
    var openGroups=groups.filter(function(g){return !g.classList.contains('hidden')});
    var nodes=[].slice.call(document.querySelectorAll('#capKpTree .kp-node'));
    var visible=nodes.filter(function(n){return !n.closest('.hidden')});
    return {groups:groups.length, openGroups:openGroups.length,
      nodes:nodes.length, visible:visible.length};
  })()`);
  check('知识点树初始只显示一级目录：全部分组收起、不自动展开二级',
    collapseInit.groups >= 3 && collapseInit.openGroups === 0 && collapseInit.visible === 0,
    JSON.stringify(collapseInit));
  /* 点收起的分组标题 → 展开该组；箭头随之变为 ▾ */
  const expandGroup = await evalJs(`(function(){
    var hs=[].slice.call(document.querySelectorAll('#capKpTree .kp-tree-group'));
    var closed=hs.filter(function(h){return h.getAttribute('aria-expanded')==='false'})[0];
    if(!closed) return {ok:false};
    var box=closed.nextElementSibling, before=box.classList.contains('hidden');
    closed.click();
    return {ok:before && !box.classList.contains('hidden') &&
      closed.getAttribute('aria-expanded')==='true' &&
      closed.querySelector('.kp-group-arrow').textContent==='▾'};
  })()`);
  check('点分组标题逐层展开该组节点', expandGroup.ok, JSON.stringify(expandGroup));
  /* 点收起的节点箭头 → 展开其细分知识点，且不改变选中值 */
  const expandNode = await evalJs(`(function(){
    var t=[].slice.call(document.querySelectorAll('#capKpTree .kp-node-toggle'))
      .filter(function(b){return b.textContent==='▸'})[0];
    if(!t) return {ok:false};
    var row=t.closest('.kp-node'), box=row.nextElementSibling;
    var before=box && box.classList.contains('hidden');
    var selBefore=document.getElementById('capKp').value;
    t.click();
    return {ok:!!before && !box.classList.contains('hidden') &&
      t.textContent==='▾' && row.getAttribute('aria-expanded')==='true' &&
      document.getElementById('capKp').value===selBefore};
  })()`);
  check('点节点箭头逐层展开细分知识点且不误选中', expandNode.ok, JSON.stringify(expandNode));
  /* 点「词条行本身」即展开下级并选中——不必只点小三角（本轮新习惯） */
  const expandRow = await evalJs(`(function(){
    var t=[].slice.call(document.querySelectorAll('#capKpTree .kp-node-toggle'))
      .filter(function(b){return b.textContent==='▸'})[0];
    if(!t) return {ok:false};
    var row=t.closest('.kp-node'), box=row.nextElementSibling;
    var before=box && box.classList.contains('hidden');
    var id=row.getAttribute('data-kp-id');
    row.querySelector('.kp-node-name').click();
    return {ok:!!before && !box.classList.contains('hidden') &&
      t.textContent==='▾' && row.getAttribute('aria-expanded')==='true' &&
      row.classList.contains('selected') && document.getElementById('capKp').value===id};
  })()`);
  check('点词条行本身即展开下级并选中（不必点小三角）', expandRow.ok, JSON.stringify(expandRow));
  const originalKp = await evalJs(`document.getElementById('capKp').value`);
  /* 点【＋】→ 弹悬浮窗录入，不再就地展开输入条 */
  const beforeExt = await evalJs(`ZD.state.knowledgeExt.length`);
  await evalJs(`document.querySelector('#capKpTree .kp-node-add').click()`);
  await sleep(100);
  check('点【＋】弹出新建悬浮窗（不再就地展开输入条）', await evalJs(`(function(){
    var m=document.getElementById('kpCreateModal');
    return !m.classList.contains('hidden') && !document.querySelector('#capKpTree .kp-create-row');
  })()`));
  const popLayout = await evalJs(`(function(){
    var m=document.getElementById('kpCreateModal'), card=m.querySelector('.pop-card');
    var i=document.getElementById('kpCreateInput'), ok=document.getElementById('btnKpCreateOk');
    return {pos:getComputedStyle(m).position, top:Math.round(card.getBoundingClientRect().top),
      inputH:Math.round(i.getBoundingClientRect().height), okH:Math.round(ok.getBoundingClientRect().height)};
  })()`);
  check('新建悬浮窗固定定位、输入框位于屏幕上半屏（避让软键盘）',
    popLayout.pos==='fixed' && popLayout.top < 300 && popLayout.inputH>=44 && popLayout.okH>=44, JSON.stringify(popLayout));
  await shot('02b-kpcreate');
  await evalJs(`(function(){
    document.getElementById('kpCreateInput').value='端到端自建点';
    document.getElementById('btnKpCreateOk').click();
  })()`);
  await sleep(150);
  const afterCreate = await evalJs(`(function(){
    var z=ZD.state.knowledgeExt;
    return {len:z.length, id:z.length?z[z.length-1].id:'', name:z.length?z[z.length-1].name:'',
      inCarrier:[].slice.call(document.getElementById('capKp').options).some(function(o){return o.value===z[z.length-1].id}),
      treeHas:[].slice.call(document.querySelectorAll('#capKpTree .kp-node-name')).some(function(n){return n.textContent.indexOf('端到端自建点')>=0}),
      selectedId:document.getElementById('capKp').value,
      modalHidden:document.getElementById('kpCreateModal').classList.contains('hidden')};
  })()`);
  check('悬浮窗新建生成 CUSTOM id 并进 state/载体/树，弹窗关闭且新节点高亮',
    afterCreate.len === beforeExt + 1 && /\.CUSTOM\.\d{3}$/.test(afterCreate.id) &&
    afterCreate.name === '端到端自建点' && afterCreate.inCarrier && afterCreate.treeHas &&
    afterCreate.selectedId === afterCreate.id && afterCreate.modalHidden, JSON.stringify(afterCreate));

  /* 相似度 >50%：输入与已有词条高度相似 → 弹确认、列出已有词条 */
  await evalJs(`(function(){
    document.querySelector('#capKpTree .kp-node-add').click();
    document.getElementById('kpCreateInput').value='函数的概念';
    document.getElementById('btnKpCreateOk').click();
  })()`);
  await sleep(120);
  const simState = await evalJs(`(function(){
    var m=document.getElementById('kpSimModal');
    return {shown:!m.classList.contains('hidden'),
      n:document.querySelectorAll('#kpSimList .sim-item').length,
      first:document.querySelector('#kpSimList .sim-name')?document.querySelector('#kpSimList .sim-name').textContent:'',
      createHidden:document.getElementById('kpCreateModal').classList.contains('hidden')};
  })()`);
  check('相似度>50%弹确认、列出已有词条且暂不新建',
    simState.shown && simState.n >= 1 && simState.first.indexOf('函数的概念') >= 0 && simState.createHidden,
    JSON.stringify(simState));
  await shot('02c-kpsim');
  const beforeSimilar = await evalJs(`ZD.state.knowledgeExt.length`);
  await evalJs(`document.querySelector('#kpSimList .sim-item').click()`);
  await sleep(100);
  const simPicked = await evalJs(`(function(){
    return {len:ZD.state.knowledgeExt.length, sel:document.getElementById('capKp').value,
      hidden:document.getElementById('kpSimModal').classList.contains('hidden')};
  })()`);
  check('选已有相似词条：不新建、选中该已有节点、关闭弹窗',
    simPicked.len === beforeSimilar && simPicked.hidden &&
    simPicked.sel.indexOf('MATH.H1.FUN.001') === 0, JSON.stringify(simPicked));
  /* 相似但坚持新建：仍可创建 */
  await evalJs(`(function(){
    document.querySelector('#capKpTree .kp-node-add').click();
    document.getElementById('kpCreateInput').value='函数的概念新解';
    document.getElementById('btnKpCreateOk').click();
  })()`);
  await sleep(100);
  const forceShown = await evalJs(`!document.getElementById('kpSimModal').classList.contains('hidden')`);
  await evalJs(`document.getElementById('btnKpSimForce').click()`);
  await sleep(150);
  check('相似度确认中点「坚持新建」仍可创建',
    forceShown && (await evalJs(`ZD.state.knowledgeExt.length`)) === beforeSimilar + 1);

  /* p2 版：内置细叶（菁优同颗粒度）出现在树里 */
  const leafTree = await evalJs(`(function(){
    var names=[].slice.call(document.querySelectorAll('#capKpTree .kp-node-name'));
    var leafNames=names.filter(function(n){return n.classList.contains('leaf')});
    return {leaves:leafNames.length,
      hasDefineDomain:names.some(function(n){return n.textContent.indexOf('函数的定义域')>=0}),
      hasSameFunction:names.some(function(n){return n.textContent.indexOf('判断两个函数是否为同一函数')>=0}),
      leafIndent:getComputedStyle(leafNames[0]||names[0]).fontSize};
  })()`);
  check('确认页树含内置细叶（函数的定义域等菁优同档叶子）',
    leafTree.leaves > 0 && leafTree.hasDefineDomain, JSON.stringify(leafTree));

  /* 恢复主流程选中值（保留自建节点供后续导出测试） */
  await evalJs(`(function(){document.getElementById('capKp').value=${JSON.stringify(originalKp)}})()`);
  check('恢复原内置 kp 后主流程不受影响',
    (await evalJs(`document.getElementById('capKp').value`)) === originalKp);
  await shot('02-capture');
  await click('#btnConfirmCapture');
  for (let i = 0; i < 20; i++) { if (await visible('#view-result')) break; await sleep(150); }
  check('结果页出现', await visible('#view-result'));
  check('结果页以「已选错因」形态展示', (await text('#resCauseConfirmed')).indexOf('已选错因') >= 0 && !(await visible('#causeBtns')));
  /* 卡片标签已写「答案」，正文只放答案本身；断言改为非空且不重复标签 */
  const ansText = await text('#resAnswer');
  check('答案已给', ansText.trim().length > 0 && !ansText.includes('答案：'), ansText);
  const resFont = await evalJs(`(function(){var a=getComputedStyle(document.getElementById('resAnswer')),s=getComputedStyle(document.getElementById('resStem')),t=getComputedStyle(document.getElementById('resTurn'));return a.fontSize+'|'+s.fontSize+'|'+t.fontSize;})()`);
  check('结果页答案与题干／转折同字号（16px）',
    resFont === '16px|16px|16px', resFont);
  check('关键转折已给', (await text('#resTurn')).length > 4);
  const resOpt = await text('#resOptions');
  check('结果页展示原题选项', resOpt.trim().length > 0 &&
    (await evalJs(`!document.getElementById('resOptions').classList.contains('hidden')`)),
    resOpt.slice(0, 40));
  const resStemText = await text('#resStem');
  check('结果页题干不带原卷题号', !/^\s*[（(]?\d{1,3}[ \t]*[.、．)）]/.test(resStemText),
    resStemText.slice(0, 30));
  const resFig = await evalJs(`(function(){var b=document.getElementById('resFigure'),i=document.getElementById('resFigureImg');return {box:!!b,img:!!i,hidden:b?b.classList.contains('hidden'):null,src:(i&&i.getAttribute('src')||'').slice(0,30)};})()`);
  /* x 版起验收注入真图（相册导入修复），本题原图存在时图形容器应显示且有图源；
     旧假图解码失败走的是「无图隐藏」分支，那已是过去式。 */
  check('结果页「本题图形」容器按图源正确显示',
    resFig.box && resFig.img && resFig.hidden === false && resFig.src.length > 0, JSON.stringify(resFig));

  /* 3. 错因分流：结果题是「选择」型，前置推荐里第 4 个（审题偏差）不讲题。
        直接点「计算失误」按钮（不讲题分流）。 */
  /* 结果页错因已在确认页预选、以「已选错因」形态展示；展开按钮后再校验布局 */
  if (await visible('#resCauseConfirmed')) { await click('#resCauseConfirmed'); await sleep(120); }
  const causeBtns = await evalJs(`document.querySelectorAll('#causeBtns .cause-btn').length`);
  check('错因按钮 5 个（公式项已移除）', causeBtns === 5, String(causeBtns));
  const causeOrder = await evalJs(`[].slice.call(document.querySelectorAll('#causeBtns .cause-btn')).map(function(b){return b.textContent})`);
  const CAUSE_LINE = '概念混淆|计算失误|审题偏差|没有思路|其他（自定义）';
  check('错因顺序与名称', causeOrder.join('|') === CAUSE_LINE, causeOrder.join(' / '));
  const causeLayout = await evalJs(`(function(){
    var w=document.getElementById('causeBtns'), s=getComputedStyle(w);
    return {display:s.display,dir:s.flexDirection,
      texts:[].slice.call(w.querySelectorAll('.cause-btn')).map(function(b){return b.textContent})};
  })()`);
  check('错因区单列自上而下', causeLayout.display === 'flex' && causeLayout.dir === 'column',
    causeLayout.display + '/' + causeLayout.dir);
  check('标签文字纯净（无后缀）', causeLayout.texts.join('|') === CAUSE_LINE, causeLayout.texts.join(' / '));
  check('结果页不再出现「公式定理用错」', !(await text('#view-result')).includes('公式定理用错'));
  const presetN = await evalJs(`document.querySelectorAll('#causeBtns .cause-btn.preset').length`);
  check('高频只用描边细条标记', presetN === 3, String(presetN));
  const boxPos = await evalJs(`(function(){
    var kids=[].slice.call(document.getElementById('causeBtns').children);
    var i=kids.findIndex(function(k){return k.classList.contains('custom')});
    return {i:i,nextIsBox:i>=0 && !!kids[i+1] && kids[i+1].id==='customCauseBox'};
  })()`);
  check('自定义下拉就地位于「其他」行下方', boxPos.nextIsBox, JSON.stringify(boxPos));
  await evalJs(`(function(){
    var btns=[].slice.call(document.querySelectorAll('#causeBtns .cause-btn'));
    var target=btns.find(function(b){return b.textContent.indexOf('计算失误')>=0});
    target.click(); return 1;
  })()`);
  await sleep(250);
  check('计算失误不出现讲题按钮', !(await visible('#btnLecture')));
  check('出现「练习相似题」', (await visible('#btnPractice')) && (await text('#btnPractice')) === '练习相似题', await text('#btnPractice'));
  await shot('03-result');
  const subFold = await evalJs(`(function(){
    var w=document.getElementById('causeSubs'), l=w.querySelector('.sub-list');
    return {link:!!w.querySelector('.link-btn'),hidden:!!l&&l.classList.contains('hidden'),
      n:l?l.querySelectorAll('.sub-btn').length:0};
  })()`);
  check('二级细化默认折叠', subFold.link && subFold.hidden && subFold.n > 0, JSON.stringify(subFold));
  await evalJs(`document.querySelector('#causeSubs .link-btn').click(); 1`);
  check('点「更细一步」才展开', await evalJs(`!document.querySelector('#causeSubs .sub-list').classList.contains('hidden')`));
  await evalJs(`document.querySelector('#causeSubs .link-btn').click(); 1`);

  /* 4. 练习：写关键一步 → 判定 */
  await click('#btnPractice');
  const genShown = await evalJs(`(function(){
    var m=document.getElementById('genModal');
    return {shown:!m.classList.contains('hidden'), text:m.textContent.replace(/\\s+/g,' '),
      mask:!!m.querySelector('.modal-mask')};
  })()`);
  check('AI 出题点击后弹出「试题生成中」浮窗',
    genShown.shown && genShown.text.indexOf('试题生成中') >= 0 && genShown.mask, JSON.stringify(genShown));
  await shot('05-gen');
  const evBeforeGen = await evalJs(`ZD.state.events.filter(function(e){return e.e==='practice_started'}).length`);
  await click('#btnPractice');
  check('生成中重复点击不会再次触发出题',
    (await evalJs(`ZD.state.events.filter(function(e){return e.e==='practice_started'}).length`)) === evBeforeGen);
  for (let i = 0; i < 20; i++) { if (await visible('#view-practice')) break; await sleep(150); }
  check('练习页出现', await visible('#view-practice'));
  check('试题呈现后「生成中」浮窗自动关闭',
    await evalJs(`document.getElementById('genModal').classList.contains('hidden')`));
  const prompt1 = await text('#praKeyPrompt');
  check('练习不给选项', !(await visible('#praOptions')) || (await evalJs(`document.querySelectorAll('#praOptions .opt-btn').length`)) === 0);
  /* 真机回归：云端题 keyStep 只有 prompt（缺 kw）时，点提交必须有明确反馈，不能静默无反应 */
  const noRubric = await evalJs(`(function(){
    var ev=ZD.state.events.filter(function(e){return e.e==='practice_started'})[0];
    var q=ZD.questionById(ev.qid);
    var saved=q.keyStep;
    q.keyStep={prompt:saved.prompt};
    document.getElementById('praKey').value='随便写点什么';
    document.getElementById('btnSubmitPractice').click();
    var v=document.getElementById('praVerdict');
    var ok=!v.classList.contains('hidden') && v.textContent.indexOf('缺少可判定的关键点')>=0 &&
      document.getElementById('btnSubmitPractice').classList.contains('hidden') &&
      !document.getElementById('btnPraDone').classList.contains('hidden');
    q.keyStep=saved;
    v.classList.add('hidden');
    document.getElementById('btnSubmitPractice').classList.remove('hidden');
    document.getElementById('btnPraDone').classList.add('hidden');
    return ok;
  })()`);
  check('云端题缺判分关键词时点提交有明确反馈（不静默无反应）', noRubric);
  await evalJs(`document.getElementById('praKey').value='按得分点写的关键一步：'+document.getElementById('praKeyPrompt').textContent; 1`);
  /* 用命中策略：直接取判分关键词之一填入，保证可判定 */
  await evalJs(`(function(){
    var kws=window.ZD.state.events.filter(function(e){return e.e==='practice_started'})[0];
    var q=ZD.questionById(kws.qid);
    document.getElementById('praKey').value=q.keyStep.kw.join('、');
    return 1;
  })()`);
  await click('#btnSubmitPractice');
  await sleep(200);
  const verdict = await text('#praVerdict');
  check('判定出现', verdict.length > 4, verdict.slice(0, 40));
  check('措辞不含「已掌握」', !verdict.includes('已掌握'));
  await shot('04-practice');
  await click('#btnPraDone');

  /* 5. 错题本：1 条、状态正确 */
  await click('.tab[data-tab="wrongbook"]');
  await sleep(250);
  const wbCount = await evalJs(`document.querySelectorAll('#wbList li').length`);
  check('错题本 1 条', wbCount === 1, String(wbCount));
  check('状态「进行中」', (await text('#wbList')).includes('进行中'));
  check('错题本列表给出选项预览（不再只有题干）', (await evalJs(
    `(function(){var p=document.querySelector('#wbList .q-optline');` +
    `return p && !p.classList.contains('hidden') ? p.textContent.length : 0;})()`
  )) > 0);
  const wbStem = await evalJs(`(function(){var p=document.querySelector('#wbList li .q-stem');return p?p.textContent:'';})()`);
  check('错题本题库素材不带原卷题号', !/^\s*[（(]?\d{1,3}[ \t]*[.、．)）]/.test(wbStem),
    wbStem.slice(0, 30));
  /* p2 版：置顶说法框移除后，列表知识点名取自 kpById(kp)，统计主键仍是 kp */
  const wbKpLine = await evalJs(`(function(){
    var d=ZD.wrongbook({subject:'MATH'})[0], q=d&&d.q;
    var line=document.querySelector('#wbList li .q-subline');
    var kpObj=q&&ZD.kpById(q.kp);
    return {kp:q?q.kp:'', label:kpObj?kpObj.name:'', line:line?line.textContent:''};
  })()`);
  check('错题列表知识点名来自 kp 且统计走 kp 主键',
    /^MATH\./.test(wbKpLine.kp) && wbKpLine.label.length > 0 &&
    wbKpLine.line.indexOf(wbKpLine.label) >= 0, JSON.stringify(wbKpLine));
  await shot('05-wrongbook');
  /* 详情可达 */
  await evalJs(`document.querySelector('#wbList li').click(); 1`);
  await sleep(250);
  check('详情页可达', await visible('#view-qdetail'));
  const qdAns = (await text('#qdAnswer')).trim();
  const qdAna = (await text('#qdAnalysis')).trim();
  check('详情含解析', qdAns.length > 0 && qdAna.length > 0, qdAns.slice(0, 20) + ' | ' + qdAna.slice(0, 20));
  const qdFont = await evalJs(`(function(){var a=getComputedStyle(document.getElementById('qdAnswer')),t=getComputedStyle(document.getElementById('qdTurn')),x=getComputedStyle(document.getElementById('qdAnalysis'));return a.fontSize+'|'+t.fontSize+'|'+x.fontSize;})()`);
  check('详情订正栏答案与转折／解析同字号（15px）',
    qdFont === '15px|15px|15px', qdFont);
  await shot('06-qdetail');

  /* 5b. 详情页专项：康奈尔三区 / 星星与 *／* / 题干圈画 / 抽题优先 */
  const qdShape = await evalJs(`(function(){
    var g=function(id){return document.getElementById(id)};
    return {
      cue:!!document.querySelector('.qd-cue'), notes:!!document.querySelector('.qd-notes'),
      summary:!!document.querySelector('.qd-summary'), meta:!!g('qdMeta'),
      options:g('qdOptions').textContent,
      noMyAnswer:!document.querySelector('.qd-my-answer') && !g('qdMyAnswerText') && !g('qdPhotoInput'),
      noMetaRow:!document.querySelector('.qd-meta-row'),
      starInHead:!!document.querySelector('.qd-text-head > #btnQdStar'),
      starAligned:(function(){var s=g('btnQdStar'),t=document.querySelector('.qd-text-head .card-label');
        if(!s||!t)return false;var a=s.getBoundingClientRect(),b=t.getBoundingClientRect();
        return Math.abs((a.top+a.height/2)-(b.top+b.height/2))<2;})(),
      statsInHead:!!document.querySelector('.qd-text-head > #qdStats'),
      statsAligned:(function(){var s=g('qdStats'),t=document.querySelector('.qd-text-head .card-label'),b=g('btnQdStar');
        if(!s||!t||!b)return false;var a=s.getBoundingClientRect(),c=t.getBoundingClientRect(),d=b.getBoundingClientRect();
        return Math.abs((a.top+a.height/2)-(c.top+c.height/2))<2 && a.right<=d.left+1;})(),
      stemFont:parseFloat(getComputedStyle(g('qdStem')).fontSize),
      stemGap:(function(){var h=document.querySelector('.qd-text-head'),s=g('qdStem');
        if(!h||!s)return -1;return Math.round(s.getBoundingClientRect().top-h.getBoundingClientRect().bottom);})(),
      legendNode:!!g('qdLegend'), legendHidden:g('qdLegend').classList.contains('hidden'),
      restemBtn:!!g('btnQdRestem'),
      restemInText:(function(){var b=g('btnQdRestem'),o=g('qdOptions'),l=g('qdLegend');
        if(!b||!o||!l)return false;
        return !!(o.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING) &&
               !!(l.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_PRECEDING);})(),
      restemStyle:(function(){var b=g('btnQdRestem');if(!b)return '';
        var cs=getComputedStyle(b);
        return cs.fontWeight+'|'+cs.textDecorationLine;})(),
      removeBtn:!!g('btnQdRemove'),
      removeAfterActions:(function(){var b=g('btnQdRemove'),a=document.querySelector('.qd-actions');
        if(!b||!a)return false;
        return !!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);})(),
      figureGap:(function(){var f=g('qdFigure'),h=document.querySelector('.qd-head');
        if(!f||!h||f.classList.contains('hidden'))return -1;
        return Math.round(h.getBoundingClientRect().top-f.getBoundingClientRect().bottom);})(),
      starOn:g('btnQdStar').classList.contains('on'), stats:g('qdStats').textContent,
      cause:g('qdCause').textContent, tip:g('qdTip').textContent, self:g('qdSelfTest').textContent,
      answer:g('qdAnswer').textContent, turn:g('qdTurn').textContent,
      actions:[].slice.call(document.querySelectorAll('.qd-actions button')).map(function(b){return b.textContent})
    };
  })()`);
  check('详情页为康奈尔三区且标签串已移除',
    qdShape.cue && qdShape.notes && qdShape.summary && !qdShape.meta, JSON.stringify(qdShape));
  check('「我的作答」栏与补拍入口已移除（原始作答看题面原卷图）',
    qdShape.noMyAnswer, JSON.stringify(qdShape));
  check('星标与出题/答对统计同处标题行，题干另起一行',
    qdShape.starInHead && qdShape.starAligned && qdShape.statsInHead && qdShape.statsAligned &&
    qdShape.noMetaRow && qdShape.legendNode, JSON.stringify(qdShape));
  check('详情页题干降一档字号并与标题行留出间距',
    qdShape.stemFont <= 15 && qdShape.stemFont >= 14 &&
    qdShape.stemGap >= 8 && qdShape.stemGap <= 16,
    'font=' + qdShape.stemFont + ' gap=' + qdShape.stemGap);
  check('文字版下方有「重新识别题干」：加粗下划线且位于选项之后、图例之前',
    qdShape.restemBtn && qdShape.restemInText &&
    /underline/.test(qdShape.restemStyle) && parseInt(qdShape.restemStyle, 10) >= 700,
    JSON.stringify({ in: qdShape.restemInText, style: qdShape.restemStyle }));
  check('详情页最下方有移除入口，原卷图与文字版间距不少于两行',
    qdShape.removeBtn && qdShape.removeAfterActions && qdShape.figureGap >= 40,
    JSON.stringify({ remove: qdShape.removeBtn, after: qdShape.removeAfterActions, gap: qdShape.figureGap }));
  check('纸卷原貌：题干与选项齐全', qdShape.options.length > 0, qdShape.options.slice(0, 20));
  check('线索栏 / 订正栏内容齐全',
    !!qdShape.cause && !!qdShape.tip && !!qdShape.self && !!qdShape.answer && !!qdShape.turn);
  check('星星默认不亮 + *／* 格式',
    !qdShape.starOn && /^\d+\/\d+$/.test(qdShape.stats), qdShape.stats);
  check('底部并排双按钮', /^练习相似题型\|(分享该题|向学习搭子提问)$/.test(qdShape.actions.join('|')), qdShape.actions.join('|'));

  await click('#btnQdStar');
  await sleep(120);
  check('点亮星星提示「已将该题列入优先组题序列」', await evalJs(
    `document.getElementById('btnQdStar').classList.contains('on') && document.getElementById('toast').textContent === '已将该题列入优先组题序列'`));
  await click('#btnQdCover');
  check('可遮住订正栏自测', await evalJs(
    `document.getElementById('qdNotesBody').classList.contains('hidden') && !document.getElementById('qdCovered').classList.contains('hidden')`));
  await shot('06c-qdetail-covered');
  await click('#qdCovered');
  check('可恢复订正栏', await evalJs(`!document.getElementById('qdNotesBody').classList.contains('hidden')`));
  await click('#btnQdAnalysis');
  check('完整解析可展开', await evalJs(`!document.getElementById('qdAnalysis').classList.contains('hidden')`));
  await click('#btnQdAnalysis');
  // 新功能：原「分享该题」占位升级为「向学习搭子提问」——打开解题任务面板
  var askBtn = await evalJs(`!!document.getElementById('btnQdAsk')`);
  if (askBtn) {
    await click('#btnQdAsk');
    check('发起解题任务面板打开', await evalJs(`!document.getElementById('qdTaskBox').classList.contains('hidden')`), await text('#qdTaskStem'));
  } else {
    await click('#btnQdShare');
    check('分享按钮为预留（暂未开放）', (await text('#toast')) === '分享功能暂未开放');
  }

  /* AI 题干圈画（模拟模式）：注入一份过白名单的标注，验证题干文字被 <mark> 精确包裹、
     重叠/不匹配的丢弃，且模拟模式明示不联网生成。 */
  const annoDom = await evalJs(`(function(){
    var qid=ZD.wrongbook({subject:'MATH'})[0].qid;
    var q=ZD.state.questions[qid], stem=ZD.stripQNumber(q.stem);
    var probe='已';
    var list=ZD.sanitizeAnnotations({annotations:[
      {text:probe,kind:'已知条件',note:'起点'},
      {text:'这句话题干里没有',kind:'考点词',note:'编造'}
    ]},stem);
    q.annotations=list; q.annoStatus='done'; ZD.save();
    /* 直接走内部重绘：模拟模式不会触发云端，手工重开详情即可看到标注 */
    return {n:list.length, stemHasProbe:stem.indexOf(probe)>=0};
  })()`);
  check('圈画白名单在题干里只留下可精确匹配的片段',
    annoDom.stemHasProbe && annoDom.n === 1, JSON.stringify(annoDom));
  await click('.tab[data-tab="wrongbook"]');
  await sleep(200);
  await evalJs(`(function(){var li=document.querySelector('#wbList li');if(li)li.click();return !!li;})()`);
  await sleep(220);
  await shot('06b-qdetail-anno');
  const legendDom = await evalJs(`(function(){
    var l=document.getElementById('qdLegend');
    var labels=[].slice.call(document.querySelectorAll('#qdLegend .qd-lg-label')).map(function(x){return x.textContent});
    var rows=document.querySelectorAll('#qdLegend .qd-legend-row').length;
    return {hidden:l.classList.contains('hidden'),rows:rows,labels:labels.join('|'),
      swatches:document.querySelectorAll('#qdLegend .qd-swatch').length};
  })()`);
  check('圈画图例在标注生成后显示，五类与题干 mark 一一对应',
    !legendDom.hidden && legendDom.rows === 5 && legendDom.swatches === 5 &&
    legendDom.labels === '已知条件|所求目标|关键数值|隐含条件|考点词', JSON.stringify(legendDom));

  /* 图形选项转录失败：选项只剩 "A." "B." 空壳时，整块不渲染、不占地方；
     但真实文字选项仍照常显示。用真实错题走一遍，测完恢复原值。 */
  const optShell = await evalJs(`(function(){
    var qid=ZD.wrongbook({subject:'MATH'})[0].qid, q=ZD.state.questions[qid];
    var original=q.options;
    q.options=['A.','B','C、','（D）']; ZD.save();
    document.querySelector('#wbList li').click();
    var emptyHidden=document.getElementById('qdOptions').classList.contains('hidden');
    var emptyText=document.getElementById('qdOptions').textContent;
    var btnAlive=!!document.getElementById('btnQdRestem');
    q.options=['A. 3+2i','B. 1+4i']; ZD.save();
    document.querySelector('#wbList li').click();
    var fullShown=!document.getElementById('qdOptions').classList.contains('hidden');
    var fullText=document.getElementById('qdOptions').textContent;
    q.options=original; ZD.save();
    document.querySelector('#wbList li').click();
    return {emptyHidden:emptyHidden,emptyText:emptyText,btnAlive:btnAlive,
      fullShown:fullShown,fullText:fullText};
  })()`);
  check('图形选项转录失败只剩空壳标号时不渲染，真选项仍显示',
    optShell.emptyHidden && optShell.emptyText === '' && optShell.btnAlive &&
    optShell.fullShown && optShell.fullText.indexOf('3+2i') >= 0, JSON.stringify(optShell));

  const statsTest = await evalJs(`(function(){
    var qid='VS'+Date.now();
    ZD.recordPicked(qid,'quiz');ZD.recordPicked(qid,'practice');
    ZD.recordAnswered(qid,true);ZD.recordAnswered(qid,false);
    var s=ZD.qStats(qid);
    return {picked:s.picked,right:s.right,recent:s.recent.length};
  })()`);
  check('*／* 按事件流聚合（分母抽取 / 分子答对）',
    statsTest.picked === 2 && statsTest.right === 1 && statsTest.recent === 2, JSON.stringify(statsTest));
  const prioPick = await evalJs(`(function(){
    var grades=ZD.D.QUIZ_STAGES[0].grades;
    var q0=ZD.D.QUESTIONS.filter(function(q){var kp=ZD.kpById(q.kp);
      return (q.type==='选择'||q.type==='多选')&&kp&&grades.indexOf(kp.grade)>=0;})[0];
    if(!q0)return {skip:true};
    var qid='VZ'+Date.now(),copy=JSON.parse(JSON.stringify(q0));copy.id=qid;
    ZD.state.questions[qid]=copy;ZD.setPriority(qid,true);
    var qs=ZD.pickQuiz(grades,5);
    return {hit:qs.some(function(q){return q.id===qid}),n:qs.length,star:ZD.isPriority(qid)};
  })()`);
  check('带星题优先进入自测且不独占整场',
    prioPick.skip || (prioPick.hit && prioPick.star && prioPick.n >= 3), JSON.stringify(prioPick));

  /* 6. 搭子 tab（原测验 tab 已整体改版）+ 首页专题自测全流程 */
  await click('.tab[data-tab="quiz"]');
  await sleep(250);
  // 原「测验」改为微信式「搭子」：底栏四项，默认联系人，英雄榜承载排名
  check('搭子 tab 微信式四项就位', await evalJs(`(function(){
    return document.querySelectorAll('#partnerTabbar .ptab').length===4 &&
      ['partnerContacts','partnerGroups','partnerCircles','partnerRank'].every(function(id){return !!document.getElementById(id);}) &&
      !!document.getElementById('rankBoard') && !!document.getElementById('btnRankLike');
  })()`));
  check('搭子默认显示联系人', await evalJs(`!document.getElementById('partnerContacts').classList.contains('hidden')`));
  // 首页两个工具入口（专题测试 / 组卷打印）
  await click('.tab[data-tab="home"]');
  await sleep(150);
  check('首页专题测试与组卷打印入口就位', await evalJs(`!!document.getElementById('btnHomeTopic') && !!document.getElementById('btnHomePaper')`));
  await click('#btnHomeTopic');
  for (let i = 0; i < 20; i++) { if (await visible('#view-topic')) break; await sleep(150); }
  check('专题自测配置页打开', await visible('#view-topic'));
  await click('#btnTopicStart');
  for (let i = 0; i < 20; i++) { if (await visible('#view-topicrun')) break; await sleep(150); }
  const tq = await evalJs(`(function(){var m=(document.getElementById('trProgress').textContent||'').match(/(\\d+)\\s*\\/\\s*(\\d+)/);return m?parseInt(m[2],10):0;})()`);
  check('专题自测题数可选范围', tq >= 1 && tq <= 20, String(tq));
  for (let i = 0; i < tq; i++) {
    await evalJs(`(function(){var b=document.querySelector('#trOptions .opt-btn');if(b)b.click();document.getElementById('btnTrSubmit').click();})(); 1`);
    await sleep(180);
    if (!(await visible('#trJudge'))) { check('逐题判定出现@' + i, false); break; }
    await click('#btnTrNext');
    await sleep(200);
  }
  const trSummary = await text('#trSummary');
  check('专题测评总结出现（正确率）', trSummary.includes('正确率'), trSummary.slice(0, 40));
  await shot('07-topic-done');

  /* 7. 学情三层：① 总览学科卡片（树+饼） → ② 学科知识点列表 → ③ 知识点分析 */
  await click('.tab[data-tab="insight"]');
  await sleep(250);
  check('底部导航标记当前页', await evalJs(`(function(){
    var a=document.querySelector('.tab.active');
    return !!a && a.dataset.tab==='insight' && a.getAttribute('aria-current')==='page';
  })()`));
  const homeState = await evalJs(`(function(){
    var cards=[].slice.call(document.querySelectorAll('#subjectCards .subj-card'));
    return {
      n:cards.length,
      names:cards.map(function(c){return c.querySelector('.subj-card-h b').textContent}),
      trees:document.querySelectorAll('#subjectCards .sc-tree svg').length,
      pies:document.querySelectorAll('#subjectCards .sc-pie svg').length,
      pct:document.querySelectorAll('#subjectCards .sc-pie text').length,
      kbd:cards.filter(function(c){return c.getAttribute('tabindex')==='0'&&c.getAttribute('role')==='button'}).length,
      subjLayerHidden:document.getElementById('insightSubjectLayer').classList.contains('hidden'),
      noTabs:!document.getElementById('insightTabs')
    };
  })()`);
  check('学情首屏＝五科学科卡片且无标签行', homeState.n === 5 && homeState.noTabs && homeState.subjLayerHidden &&
    homeState.names.join('|') === '数学|物理|化学|地理|英语', JSON.stringify(homeState));
  check('每卡左树右饼、环内百分比、键盘可达', homeState.trees === 5 && homeState.pies === 5 &&
    homeState.pct >= 5 && homeState.kbd === 5, JSON.stringify(homeState));
  /* 活跃热力图：按屏宽自适应周数 / 5 档色阶 / 有记录的格子可点、键盘可达 / 无未来日期 /
     整图一屏放下（SVG 宽 <= 可用宽，无需横滑就能看到最新日期） */
  const heat = await evalJs(`(function(){
    var w=document.getElementById('heatmapWrap');
    var cells=w?w.querySelectorAll('.heat-cell'):[];
    var stats=document.getElementById('heatmapStats');
    var svg=w?w.querySelector('svg'):null;
    var active=[].slice.call(cells).filter(function(c){return +c.getAttribute('data-total')>0});
    var kbd=active.filter(function(c){return c.getAttribute('tabindex')==='0'});
    var today=ZD.heatmapGrid(ZD.activityByDay(),26).today;
    function ms(k){var p=k.split('-').map(Number);return new Date(p[0],p[1]-1,p[2]).getTime();}
    var future=[].slice.call(cells).filter(function(c){return ms(c.getAttribute('data-date'))>ms(today)});
    var avail=Math.min(window.innerWidth,560)-32;
    var svgW=svg?+svg.getAttribute('width'):0;
    return {n:cells.length,active:active.length,kbd:kbd.length,future:future.length,
      stats:stats?stats.textContent:'',legend:!!document.querySelector('.heatmap-legend'),
      svgW:svgW,avail:avail,aria:svg?svg.getAttribute('aria-label'):'',
      label:document.getElementById('heatmapLabel')?document.getElementById('heatmapLabel').textContent:''};
  })()`);
  var heatWeeks = /最近\s*(\d+)\s*周/.exec(heat.label || heat.aria);
  heatWeeks = heatWeeks ? +heatWeeks[1] : 0;
  check('学情总览顶部有自适应周数活跃热力图', heatWeeks >= 8 && heatWeeks <= 26 &&
    heat.n >= heatWeeks*7 && heat.n <= (heatWeeks+1)*7 && heat.active >= 1 &&
    heat.kbd === heat.active && heat.future === 0 && heat.legend && /连续|活跃/.test(heat.stats),
    JSON.stringify(heat));
  check('热力图整图一屏放下（无需横滑看最新）', heat.svgW > 0 && heat.svgW <= heat.avail &&
    /最近\s*\d+\s*周/.test(heat.label || ''), JSON.stringify(heat));
  check('全部学科已开放（无灰置下拉）', await evalJs(`(function(){
    var s=document.createElement('select');
    var wrap=document.getElementById('insightHome');
    return ZD_DATA.SUBJECTS.every(function(x){return x.active!==false});
  })()`));
  /* 树图连线短、宽度不超过卡片一半（viewBox 196×116、两栏均分） */
  check('学科卡片树图紧凑', await evalJs(`(function(){
    var svg=document.querySelector('#subjectCards .sc-tree svg');
    var box=document.querySelector('#subjectCards .subj-card-b');
    var cols=getComputedStyle(box).gridTemplateColumns.trim().split(/\\s+/).map(parseFloat);
    return !!svg && svg.getAttribute('viewBox')==='0 0 196 116' &&
      cols.length===2 && Math.abs(cols[0]-cols[1])<=2;
  })()`));
  await shot('08-insight');
  /* 点「物理」卡片 → 第②层：只显示物理知识点 */
  await evalJs(`(function(){
    var c=[].slice.call(document.querySelectorAll('#subjectCards .subj-card'))
      .filter(function(x){return x.textContent.indexOf('物理')>=0})[0];
    if(c) c.click(); return 1;
  })()`);
  await sleep(200);
  const physN = await evalJs(`document.querySelectorAll('#insightKps .kp-item').length`);
  const physTotal = await evalJs(`ZD_DATA.KNOWLEDGE.filter(function(k){return k.id.indexOf('PHYS.')===0}).length`);
  check('点学科卡片进第②层只看该科知识点', physN === physTotal && physTotal > 0 &&
    !(await evalJs(`document.getElementById('insightHome').classList.contains('hidden') === false`)), physN + '/' + physTotal);
  check('学科层返回条出现且总览隐藏', await evalJs(`(function(){
    return document.getElementById('insightSubjectLayer').classList.contains('hidden')===false &&
      document.getElementById('insightHome').classList.contains('hidden') &&
      document.getElementById('insightSubjectTitle').textContent.indexOf('物理')>=0;
  })()`));
  /* 点有记录的知识点 → 第③层「知识点分析」新页。
     造数都落在数学 kp，故先返回总览再点数学卡，避免物理层没有「错过」项。 */
  await click('#btnInsightBack');
  await sleep(150);
  await evalJs(`(function(){
    var c=[].slice.call(document.querySelectorAll('#subjectCards .subj-card'))
      .filter(function(x){return x.textContent.indexOf('数学')>=0})[0];
    if(c) c.click(); return 1;
  })()`);
  await sleep(180);
  const filtered = await evalJs(`(function(){
    var items=[].slice.call(document.querySelectorAll('#insightKps .kp-item'));
    var target=items.find(function(i){return i.textContent.indexOf('错过')>=0});
    if(!target) return false;
    target.click(); return true;
  })()`);
  await sleep(250);
  check('知识点打开分析新页', filtered && (await visible('#view-kpanalysis')) && !(await visible('#view-wrongbook')));
  check('分析页两图已渲染', await evalJs(`!!document.querySelector('#kpaBars svg') && document.querySelectorAll('#kpaPie [data-cause]').length>0`));
  await shot('12-kpanalysis');
  /* 从分析页返回 → 仍停在学科层，再点返回条回总览 */
  await click('#btnBack');
  await sleep(200);
  check('分析页返回仍停在学科知识点层', (await visible('#view-insight')) &&
    !(await evalJs(`document.getElementById('insightSubjectLayer').classList.contains('hidden')`)));
  await click('#btnInsightBack');
  await sleep(200);
  check('返回条回到学情总览', await evalJs(`(function(){
    return document.getElementById('insightHome').classList.contains('hidden')===false &&
      document.getElementById('insightSubjectLayer').classList.contains('hidden');
  })()`));
  await click('.tab[data-tab="home"]');
  await sleep(200);

  /* 8. 深色主题：原生 select/option 可读性（白底白字教训回归） */
  await click('#btnSettings');
  await sleep(200);
  await evalJs(`(function(){var s=document.getElementById('setTheme');s.value='dark';s.dispatchEvent(new Event('change'));return 1;})()`);
  await sleep(200);
  await click('#btnWbFilter');   /* 五个筛选下拉现在在浮层里，打开后再测原生控件配色 */
  await sleep(150);
  const darkCheck = await evalJs(`(function(){
    var theme=document.documentElement.getAttribute('data-theme');
    var cs=getComputedStyle(document.documentElement);
    var sel=document.querySelector('#wbStatus');
    var opt=sel.options[1];
    var sc=getComputedStyle(sel), oc=getComputedStyle(opt);
    return {theme:theme, selectColor:sc.color, optionColor:oc.color, optionBg:oc.backgroundColor, colorScheme:cs.colorScheme};
  })()`);
  check('深色主题已切换', darkCheck.theme === 'dark' && darkCheck.colorScheme === 'dark', JSON.stringify(darkCheck));
  const darkCard = await evalJs(`getComputedStyle(document.body).getPropertyValue('background-color')`);
  /* option 的显式背景必须与 --card 同源（不是 transparent），文字不是透明 */
  const optReadable = darkCheck.optionBg !== 'rgba(0, 0, 0, 0)' && darkCheck.optionColor !== 'rgba(0, 0, 0, 0)';
  check('深色下 option 有显式配色（白底白字教训）', optReadable, JSON.stringify(darkCheck));
  await shot('09-settings-dark');
  await click('#btnWbApply');
  await evalJs(`(function(){var s=document.getElementById('setTheme');s.value='light';s.dispatchEvent(new Event('change'));return 1;})()`);
  await sleep(150);

  /* 8b. P2：减弱动效 + 增强对比度开关（真实 UI 操作，读写状态与根属性） */
  await evalJs(`(function(){
    var m=document.getElementById('setMotion'); m.value='reduce'; m.dispatchEvent(new Event('change'));
    document.getElementById('btnContrast').click(); return 1;
  })()`);
  await sleep(180);
  const a11yState = await evalJs(`(function(){
    var r=document.documentElement;
    return {motion:r.getAttribute('data-motion'), contrast:r.getAttribute('data-contrast'),
      pressed:document.getElementById('btnContrast').getAttribute('aria-pressed'),
      label:document.getElementById('btnContrast').textContent,
      stateMotion:window.ZD.state.settings.motion,
      stateContrast:window.ZD.state.settings.contrast};
  })()`);
  check('P2 无障碍开关写入状态与根属性',
    a11yState.motion === 'reduce' && a11yState.contrast === 'high' &&
    a11yState.pressed === 'true' && a11yState.stateMotion === 'reduce' &&
    a11yState.stateContrast === true && a11yState.label.includes('开启'), JSON.stringify(a11yState));
  const readHcTokens = async () => evalJs(`(function(){var s=getComputedStyle(document.documentElement),o={};
    ${JSON.stringify(TOKEN_NAMES)}.forEach(function(n){o[n]=s.getPropertyValue(n).trim()});return o;})()`);
  const hcLight = await readHcTokens();
  const hcTextMin = Math.min(...textPairs(hcLight).map(p => contrast(p[1], p[2])));
  const hcLineMin = Math.min(contrast(hcLight['--line'], hcLight['--bg']), contrast(hcLight['--rule'], hcLight['--bg']));
  const hcChartMin = Math.min(...CHART_KEYS.map(k => contrast(hcLight[k], hcLight['--bg'])));
  check('增强对比度（浅）文字 >=7:1 且细线/图表 >=3:1',
    hcTextMin >= 7 && hcLineMin >= 7 && hcChartMin >= 3,
    'text=' + hcTextMin.toFixed(2) + ' line=' + hcLineMin.toFixed(2) + ' chart=' + hcChartMin.toFixed(2));
  await shot('09a-accessibility-light');
  await evalJs(`(function(){document.documentElement.setAttribute('data-theme','dark');return 1;})()`);
  await sleep(150);
  const hcDark = await readHcTokens();
  const hcDarkTextMin = Math.min(...textPairs(hcDark).map(p => contrast(p[1], p[2])));
  const hcDarkChartMin = Math.min(...CHART_KEYS.map(k => contrast(hcDark[k], hcDark['--bg'])));
  check('增强对比度（深）文字 >=7:1 且图表 >=3:1',
    hcDarkTextMin >= 7 && hcDarkChartMin >= 3,
    'text=' + hcDarkTextMin.toFixed(2) + ' chart=' + hcDarkChartMin.toFixed(2));
  await shot('09b-accessibility-dark');
  await evalJs(`(function(){
    document.documentElement.setAttribute('data-theme','light');
    var s=document.getElementById('setMotion'); s.value='auto'; s.dispatchEvent(new Event('change'));
    document.getElementById('btnContrast').click(); return 1;
  })()`);
  await sleep(150);

  /* 9. 导出往返（直接调核心层，等价于按钮逻辑） */
  const roundtrip = await evalJs(`(function(){
    var json=window.ZD.exportJSON();
    var n=window.ZD.state.events.length;
    window.ZD.importJSON(json);
    return {ok:window.ZD.state.events.length===n, events:n};
  })()`);
  check('导出导入往返', roundtrip.ok, JSON.stringify(roundtrip));

  /* ============ 10. 第一阶段优化专项 ============ */
  check('详情页按钮「练习相似题型」', (await text('#btnQdPractice')) === '练习相似题型');

  /* 拍照后：切图页点「识别这一道」→ 直接过渡页答案（选题页已退出主路径） */
  async function handlePick() {
    for (let i = 0; i < 30; i++) { if (await visible('#view-crop')) break; await sleep(150); }
    if (await visible('#view-crop')) await click('#btnGateRecognize');
    for (let i = 0; i < 30; i++) { if ((await text('#scanAnswer')).trim().length > 0) break; await sleep(150); }
  }
  async function captureOnce() {
    await click('.tab[data-tab="home"]');
    await sleep(150);
    await evalJs(`window.__feedReal('fileInput')`);
    await handlePick();
    await click('#btnScanRecord');
    for (let i = 0; i < 20; i++) { if (await visible('#view-capture')) break; await sleep(150); }
    await click('#btnConfirmCapture');
    for (let i = 0; i < 20; i++) { if (await visible('#view-result')) break; await sleep(150); }
    await sleep(120);
  }
  const pickCustom = () => evalJs(`(function(){
    var chip=document.getElementById('resCauseConfirmed');
    if(!chip.classList.contains('hidden')) chip.click();
    var b=[].slice.call(document.querySelectorAll('#causeBtns .cause-btn'))
      .find(function(x){return x.textContent.indexOf('其他（自定义）')>=0});if(b)b.click();return !!b;})()`);
  const typeCustom = v => evalJs(`(function(){var i=document.getElementById('customCauseInput');
    i.value=${JSON.stringify(v)};i.dispatchEvent(new Event('input'));
    return document.querySelectorAll('#customCauseList .custom-item').length;})()`);
  /* 五维筛选已收进浮层：设值后必须点「确定」才应用并实时重排 */
  const setFilter = (id, v) => evalJs(`(function(){var s=document.getElementById(${JSON.stringify(id)});
    s.value=${JSON.stringify(v)};document.getElementById('btnWbApply').click();
    return document.querySelectorAll('#wbList li').length;})()`);

  /* 10.1 自定义标签：新建并落库 */
  await captureOnce();
  check('点「其他（自定义）」展开浮层', (await pickCustom()) && (await visible('#customCauseBox')));
  check('空输入列出提示', (await text('#customCauseList')).includes('还没有自定义'));
  check('首次输入无历史匹配', (await typeCustom('单位换算总错')) === 0 && (await text('#customCauseList')).includes('没有匹配'));
  await click('#btnCustomConfirm');
  check('确认后浮层收起', !(await visible('#customCauseBox')));
  const customEv = await evalJs(`(function(){var e=ZD.state.events.filter(function(x){return x.e==='cause_tagged'});
    var l=e[e.length-1];return {cause:l.cause,sub:l.sub,custom:l.custom};})()`);
  check('落库为「其他」下自由文本', customEv.cause === 'unclear' && customEv.sub === '单位换算总错' && customEv.custom === true, JSON.stringify(customEv));
  check('标签库已记录', await evalJs(`ZD.state.customCauses.indexOf('单位换算总错')>=0`));

  /* 10.2 实时检索渐缩 + 未输完点选 */
  await captureOnce();
  await pickCustom();
  check('输入「单位」命中 1 条', (await typeCustom('单位')) === 1);
  check('输入更细仍命中', (await typeCustom('单位换算')) === 1);
  check('不匹配时列表渐缩为 0', (await typeCustom('完全无关')) === 0);
  await typeCustom('单');
  await sleep(2300);            // 等上一步 toast 消失，截图不被瞬时提示压住
  await shot('11-custom-box');
  await evalJs(`document.querySelector('#customCauseList .custom-item').click(); 1`);
  await sleep(150);
  const pickedEv = await evalJs(`(function(){var e=ZD.state.events.filter(function(x){return x.e==='cause_tagged'});
    var l=e[e.length-1];return {sub:l.sub,n:ZD.state.customCauses.length};})()`);
  check('未输完可点选历史标签（去重）', pickedEv.sub === '单位换算总错' && pickedEv.n === 1, JSON.stringify(pickedEv));

  /* 10.3 五科切换 */
  await click('.tab[data-tab="wrongbook"]');
  await sleep(200);
  check('错题本顶部五科按钮', (await evalJs(`document.querySelectorAll('#wbSubjectTabs .stab').length`)) === 5);
  const pickSubject = n => evalJs(`(function(){var b=[].slice.call(document.querySelectorAll('#wbSubjectTabs .stab'))
    .find(function(x){return x.textContent===${JSON.stringify(n)}});if(b)b.click();return !!b;})()`);
  await pickSubject('物理');
  check('切到物理为真实空态',
    (await evalJs(`document.querySelectorAll('#wbList li').length`)) === 0 &&
    (await visible('#wbEmpty')) && (await visible('#wbSubjectNote')));
  await pickSubject('数学');
  check('切回数学恢复列表', (await evalJs(`document.querySelectorAll('#wbList li').length`)) > 0);

  /* 10.4 造 5 条数据，验证五维筛选实时性与时间倒序 */
  await evalJs(`(function(){
    var DAY=86400000, now=Date.now();
    /* 同日第二条固定放在当天 13:00，避免 23 点后 +1h 跨零点多算一天 */
    function noon(t){var d=new Date(t);d.setHours(12,0,0,0);return d.getTime();}
    function add(id,kp,type,ts,cause){
      ZD.state.questions[id]={id:id,kp:kp,type:type,stem:'测试题干 '+id,answer:'A',
        turn:'关键是测试',keyStep:{prompt:'写关键一步',kw:['关键']}};
      ZD.state.events.push({t:ts,e:'captured',qid:id,kp:kp,subject:'MATH'});
      if(cause) ZD.state.events.push({t:ts+1,e:'cause_tagged',qid:id,cause:cause});
    }
    add('S1','MATH.H1.ALG.004','选择',now-4*DAY,'calc');
    add('S2','MATH.H1.ALG.004','选择',now-3*DAY,'calc');
    add('S3','MATH.H1.ALG.004','选择',now-2*DAY,'calc');
    add('S4','MATH.H1.ALG.004','选择',noon(now-2*DAY)+3600000,'calc');
    add('S5','MATH.H1.ALG.001','填空',now-1*DAY,'read');
    ZD.save();
    document.getElementById('btnWbApply').click();
    return 1;
  })()`);
  const ordered = await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).map(function(li){return Number(li.dataset.captured)})`);
  check('列表按录入时间由近到远', ordered.length > 5 && ordered.every(function (x, i) { return i === 0 || ordered[i - 1] >= x; }), String(ordered.length));

  const kpOnly = await setFilter('wbKp', 'MATH.H1.ALG.001');
  check('按知识点筛选实时生效', kpOnly > 0 && (await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).every(function(li){return li.dataset.kp==='MATH.H1.ALG.001'})`)), String(kpOnly));
  await setFilter('wbKp', '');
  const gradeOnly = await setFilter('wbGrade', '高一上');
  check('按学段筛选实时生效', gradeOnly > 0 && (await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).every(function(li){return li.dataset.kp!=='MATH.H1.ALG.004'})`)), String(gradeOnly));
  await setFilter('wbGrade', '');
  const repeatOnly = await setFilter('wbRepeat', '2-4');
  check('按同类次数 2–4 次筛选（自然日去重，落在档内）', repeatOnly > 0 && (await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).every(function(li){var n=Number(li.dataset.repeat);return n>=2&&n<=4})`)), String(repeatOnly));
  check('同类次数 5 次以上无匹配', (await setFilter('wbRepeat', '5+')) === 0 && (await visible('#wbEmpty')));
  await setFilter('wbRepeat', '');
  const causeOnly = await setFilter('wbCause', 'unclear');
  check('按错因筛选（自定义归入「其他」）', causeOnly > 0 && (await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).every(function(li){return li.dataset.cause==='unclear'})`)), String(causeOnly));
  await setFilter('wbCause', '');
  const activeOnly = await setFilter('wbStatus', 'active');
  check('按状态筛选实时生效', activeOnly > 0 && !(await text('#wbList')).includes('未选错因'), String(activeOnly));
  await sleep(2300);
  await shot('10-wrongbook-filters');

  /* 10.5 自定义标签是自由文本，必须转义后再进 innerHTML */
  const injected = await evalJs(`(function(){
    ['wbKp','wbCause','wbGrade','wbRepeat','wbStatus'].forEach(function(id){document.getElementById(id).value='';});
    var qid=ZD.state.events.filter(function(e){return e.e==='captured'})[0].qid;
    ZD.registerCustomCause('<img src=x>');
    ZD.append('cause_tagged',{qid:qid,cause:'unclear',sub:'<img src=x>',custom:true});
    document.getElementById('btnWbApply').click();
    /* 只数注入的 <img src=x>，不数题目缩略图（u 版起列表带 .q-thumb 原图缩略图） */
    return document.querySelectorAll('#wbList img[src="x"], #wbList img:not([src])').length;
  })()`);
  check('自定义标签转义，不注入 DOM', injected === 0 && (await text('#wbList')).includes('<img src=x>'), 'injected=' + injected);

  /* ============ 11. 第二阶段优化专项 ============ */
  /* 11.1 五科一排 + 五维筛选收进浮层，点确定才应用 */
  check('错题本五科并列一排', await evalJs(`(function(){
    var s=getComputedStyle(document.getElementById('wbSubjectTabs'));
    return s.display==='grid' && s.gridTemplateColumns.trim().split(' ').filter(Boolean).length===5;
  })()`));
  await click('#btnWbFilter');
  check('点筛选图标打开顶层浮层', await visible('#wbFilterModal'));
  const fLabels = await evalJs(`[].slice.call(document.querySelectorAll('#wbFilterModal .filter-row label')).map(function(l){return l.textContent}).join('|')`);
  check('五维名称为知识点/错因/学段/次数/状态', fLabels === '知识点|错因|学段|次数|状态', fLabels);
  await sleep(350);   // 等浮层入场动画结束，避免截到中间态
  await shot('15-wb-filter-modal');
  const beforeApply = await evalJs(`document.querySelectorAll('#wbList li').length`);
  await evalJs(`(function(){document.getElementById('wbKp').value='MATH.H1.ALG.001';return 1;})()`);
  check('未点确定时列表不重排', (await evalJs(`document.querySelectorAll('#wbList li').length`)) === beforeApply);
  await click('#btnWbApply');
  check('点确定后按维度重排', !(await visible('#wbFilterModal')) &&
    (await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).every(function(li){return li.dataset.kp==='MATH.H1.ALG.001'})`)));
  check('筛选按钮显示已筛选角标', await visible('#wbFilterCount'));
  await click('#btnWbFilter');
  await click('#btnWbReset');
  await click('#btnWbApply');
  check('重置恢复全部', (await evalJs(`document.querySelectorAll('#wbList li').length`)) === beforeApply);

  /* 11.2 造「2 道录入 + 5 道训练（2 对 3 错）」同一天，复现需求里的 7 段柱 */
  await evalJs(`(function(){
    var KP='MATH.H1.TRI.001', d=new Date();
    var base=new Date(d.getFullYear(),d.getMonth(),d.getDate(),10,0,0).getTime();
    function mk(id, pra){
      ZD.state.questions[id]={id:id,kp:KP,type:'选择',stem:'图表测试题 '+id,answer:'A',
        turn:'关键是测试',keyStep:{prompt:'写关键一步',kw:['关键']}};
      if(pra) ZD.state.questions[id].practiceOf='G1';
    }
    mk('G1'); mk('G2');
    ZD.state.events.push({t:base+1000,e:'captured',qid:'G1',kp:KP,subject:'MATH'});
    ZD.state.events.push({t:base+2000,e:'captured',qid:'G2',kp:KP,subject:'MATH'});
    ZD.state.events.push({t:base+3000,e:'cause_tagged',qid:'G1',cause:'concept'});
    ZD.state.events.push({t:base+4000,e:'cause_tagged',qid:'G2',cause:'calc'});
    for(var i=1;i<=5;i++){
      var id='GP'+i; mk(id,true);
      ZD.state.events.push({t:base+5000+i*100,e:'practice_started',qid:id,kp:KP});
      ZD.state.events.push({t:base+6000+i*100,e:'practice_done',qid:id,kp:KP,ok:(i<=2)});
    }
    ZD.save(); return 1;
  })()`);

  /* 11.3 学情 → 点数学卡 → 知识点分析新页：堆叠柱 + 错因饼图 */
  await click('.tab[data-tab="insight"]');
  await sleep(250);
  await evalJs(`(function(){
    var c=[].slice.call(document.querySelectorAll('#subjectCards .subj-card'))
      .filter(function(x){return x.textContent.indexOf('数学')>=0})[0];
    if(c) c.click(); return 1;
  })()`);
  await sleep(200);
  const mathLeaves = await evalJs(`(function(){
    var items=[].slice.call(document.querySelectorAll('#insightKps .kp-item'));
    var leaves=items.filter(function(i){return i.classList.contains('leaf')});
    return {leaves:leaves.length,
      hasDomain:leaves.some(function(i){return i.textContent.indexOf('函数的定义域')>=0}),
      title:document.getElementById('insightSubjectTitle').textContent};
  })()`);
  check('学情第②层显示内置细叶且标题计数含细叶',
    mathLeaves.leaves > 0 && mathLeaves.hasDomain && /共 \d+ 个知识点/.test(mathLeaves.title),
    JSON.stringify(mathLeaves));
  const opened = await evalJs(`(function(){
    var t=[].slice.call(document.querySelectorAll('#insightKps .kp-item'))
      .find(function(i){return i.textContent.indexOf('任意角与弧度制')>=0});
    if(!t) return false; t.click(); return true;
  })()`);
  await sleep(250);
  check('有记录的知识点打开分析页', opened && (await visible('#view-kpanalysis')));
  const barInfo = await evalJs(`(function(){
    var gs=[].slice.call(document.querySelectorAll('#kpaBars .bar-group'));
    var g=gs[gs.length-1]; if(!g) return null;
    var rects=[].slice.call(g.querySelectorAll('rect')).filter(function(r){return r.getAttribute('fill')!=='transparent'});
    /* C 版柱色走 CSS 变量（主题可切换），断言改读真实渲染色并与 token 比对，
       不写死 hex——既能防回归，也不会在换主题/换色板时误报。 */
    var cs=getComputedStyle(document.documentElement);
    function rgbOf(hex){var n=parseInt(hex.trim().slice(1),16);
      return 'rgb('+((n>>16)&255)+', '+((n>>8)&255)+', '+(n&255)+')';}
    var want=['--ch-captured','--ch-ok','--ch-ng'].map(function(k){return rgbOf(cs.getPropertyValue(k))});
    return {groups:gs.length, n:rects.length,
      colors:rects.map(function(r){return getComputedStyle(r).fill}), want:want,
      total:g.querySelector('.bar-total')?g.querySelector('.bar-total').textContent:'',
      date:g.getAttribute('data-date')};
  })()`);
  check('柱状图为单日三段堆叠（2 录入 / 2 答对 / 3 答错 = 7）',
    barInfo && barInfo.n === 3 && barInfo.total === '7' &&
    barInfo.colors.join('|') === barInfo.want.join('|'), JSON.stringify(barInfo));
  const pieInfo = await evalJs(`(function(){
    var segs=[].slice.call(document.querySelectorAll('#kpaPie .pie-seg'));
    return {n:segs.length, causes:segs.map(function(x){return x.getAttribute('data-cause')})};
  })()`);
  check('饼图按错因分块（该知识点 2 类）', pieInfo.n === 2 &&
    pieInfo.causes.indexOf('concept') >= 0 && pieInfo.causes.indexOf('calc') >= 0, JSON.stringify(pieInfo));
  await shot('13-kpanalysis-charts');

  /* 11.3b P1：图表键盘可达（Tab 聚焦 + 回车/空格等价于点击） */
  const chartA11y = await evalJs(`(function(){
    var g=document.querySelector('#kpaBars .bar-group');
    var seg=document.querySelector('#kpaPie .pie-seg');
    var leg=document.querySelector('#kpaPie .pie-item');
    var kp=document.querySelector('#insightKps .kp-item');
    return {bar:g?{tab:g.getAttribute('tabindex'),role:g.getAttribute('role'),label:!!g.getAttribute('aria-label'),focusable:g.getAttribute('focusable')}:null,
      pie:seg?{tab:seg.getAttribute('tabindex'),role:seg.getAttribute('role'),label:!!seg.getAttribute('aria-label')}:null,
      legend:leg?{tab:leg.getAttribute('tabindex'),role:leg.getAttribute('role')}:null,
      kp:kp?{tab:kp.getAttribute('tabindex'),role:kp.getAttribute('role')}:null,
      nav:document.getElementById('tabbar').getAttribute('role')};
  })()`);
  check('图表与知识点支持键盘聚焦并有等价描述',
    chartA11y.bar && chartA11y.bar.tab === '0' && chartA11y.bar.role === 'button' &&
    chartA11y.bar.label && chartA11y.bar.focusable === 'true' &&
    chartA11y.pie && chartA11y.pie.tab === '0' && chartA11y.pie.label &&
    chartA11y.legend && chartA11y.legend.tab === '0' &&
    chartA11y.kp && chartA11y.kp.tab === '0', JSON.stringify(chartA11y));
  check('底部导航有语义', chartA11y.nav === 'navigation', JSON.stringify({ nav: chartA11y.nav }));
  await evalJs(`(function(){document.querySelector('#kpaBars .bar-group').focus();return 1;})()`);
  await sleep(120);
  await shot('13a-kpanalysis-keyboard');
  await evalJs(`(function(){var g=document.querySelector('#kpaBars .bar-group');
    g.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));return 1;})()`);
  await sleep(250);
  check('回车键可打开柱子专题（与点击等价）', await visible('#view-wrongbook'));
  await click('#btnBack');
  await sleep(220);
  check('键盘跳转后仍回到分析页', await visible('#view-kpanalysis'));

  /* 11.4 点柱子 → 错题本专题视图，含当天生成的 5 道训练题 */
  await evalJs(`(function(){var gs=document.querySelectorAll('#kpaBars .bar-group');
    gs[gs.length-1].dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1;})()`);
  await sleep(250);
  check('点柱子跳错题本', await visible('#view-wrongbook'));
  const topic = await evalJs(`(function(){
    var li=[].slice.call(document.querySelectorAll('#wbList li'));
    return {n:li.length, practice:li.filter(function(x){return x.dataset.practice==='1'}).length,
      kpOk:li.every(function(x){return x.dataset.kp==='MATH.H1.TRI.001'}),
      bar:!document.getElementById('wbActiveBar').classList.contains('hidden'),
      text:document.getElementById('wbActiveText').textContent};
  })()`);
  check('专题视图列出当天 7 道题（含 5 道训练题）',
    topic.n === 7 && topic.practice === 5 && topic.kpOk && topic.bar, JSON.stringify(topic));
  check('条件条写明含训练题', topic.text.includes('含训练题'), topic.text);
  await shot('14-wrongbook-topic');
  await click('#btnWbClear');
  check('清除后训练题退出主列表',
    (await evalJs(`[].slice.call(document.querySelectorAll('#wbList li')).filter(function(x){return x.dataset.practice==='1'}).length`)) === 0 &&
    !(await visible('#wbActiveBar')));

  /* 11.5 点饼图扇区 → 按知识点 + 错因筛选，时间由近到远 */
  await click('#btnBack');
  await sleep(200);
  check('返回知识点分析页', await visible('#view-kpanalysis'));
  await evalJs(`(function(){var s=document.querySelector('#kpaPie .pie-seg[data-cause="concept"]');
    if(s)s.dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1;})()`);
  await sleep(250);
  const byCause = await evalJs(`(function(){
    var li=[].slice.call(document.querySelectorAll('#wbList li'));
    return {n:li.length, cause:li.map(function(x){return x.dataset.cause}),
      practice:li.filter(function(x){return x.dataset.practice==='1'}).length,
      ts:li.map(function(x){return Number(x.dataset.captured)})};
  })()`);
  check('点扇区按知识点 + 错因筛选', byCause.n === 1 && byCause.cause[0] === 'concept' &&
    byCause.practice === 0, JSON.stringify(byCause));
  check('筛选结果按时间由近到远', byCause.ts.every(function (x, i) { return i === 0 || byCause.ts[i - 1] >= x; }));

  /* 10. 方案 C 纸感：配色 / 触控 / 视觉特征回归 */
  const readTokens = async (theme) => {
    await evalJs(`(function(){document.documentElement.setAttribute('data-theme','${theme}');return 1;})()`);
    await sleep(120);
    return evalJs(`(function(){var s=getComputedStyle(document.documentElement),o={};
      ${JSON.stringify(TOKEN_NAMES)}.forEach(function(n){o[n]=s.getPropertyValue(n).trim()});return o;})()`);
  };
  for (const theme of ['light', 'dark']) {
    const t = await readTokens(theme);
    const pairs = textPairs(t);
    const minText = Math.min(...pairs.map(p => contrast(p[1], p[2])));
    const worst = pairs.reduce((a, b) => contrast(a[1], a[2]) <= contrast(b[1], b[2]) ? a : b)[0];
    check(theme + ' 文字配色 12 组全部 >=4.5:1', minText >= 4.5,
      'min=' + minText.toFixed(2) + ' @' + worst);
    const minLine = Math.min(contrast(t['--line'], t['--bg']), contrast(t['--rule'], t['--bg']));
    const minChartBg = Math.min(...CHART_KEYS.map(k => contrast(t[k], t['--bg'])));
    /* 柱内 12px 数字只压在 captured/ok/ng 三段上；饼环扇区与图例色块上没有文字，
       按 WCAG 1.4.11 只需非文本 3:1（由 minChartBg 覆盖），不套用文字 4.5:1。
       旧断言把 10 个图表色全算成「柱内字底色」，A 色板浅色下误报 4.05:1。 */
    const BAR_KEYS = ['--ch-captured', '--ch-ok', '--ch-ng'];
    const minChartText = Math.min(...BAR_KEYS.map(k => contrast(t['--ch-on-bar'], t[k])));
    check(theme + ' 细线/图表色 >=3:1 且柱内字 >=4.5:1',
      minLine >= 3 && minChartBg >= 3 && minChartText >= 4.5,
      'line=' + minLine.toFixed(2) + ' chartBg=' + minChartBg.toFixed(2) +
      ' barText=' + minChartText.toFixed(2));
    /* 原生选中项高亮由系统绘制（作者 CSS 无法覆盖），单独实测其可读性，
       防止日后换主题/换浏览器再次出现「白底白字」。 */
    const selHi = await evalJs(`(function(){
      var s=document.getElementById('wbStatus'); if(!s)return null;
      s.setAttribute('size','4'); void s.offsetHeight;
      var o=s.querySelector('option:checked')||s.options[0];
      var c=getComputedStyle(o), r={bg:c.backgroundColor,fg:c.color};
      s.removeAttribute('size'); return r;
    })()`);
    const selCr = selHi ? contrast(selHi.fg, selHi.bg) : 0;
    check(theme + ' 原生选中项高亮 >=4.5:1', selCr >= 4.5,
      selCr.toFixed(2) + ' ' + JSON.stringify(selHi));
  }
  await evalJs(`(function(){document.documentElement.setAttribute('data-theme','light');return 1;})()`);
  await sleep(120);

  const touch = await evalJs(`(function(){
    var sels=['#btnPractice','#causeBtns .cause-btn','.tab','#btnWbFilter','#wbKp','#capType','#customCauseInput','#btnDone','#wbSubjectTabs .stab','#subjectCards .subj-card'];
    var out=[];sels.forEach(function(s){var e=document.querySelector(s);
      if(e)out.push({s:s,mh:parseFloat(getComputedStyle(e).minHeight)||0});});
    return out;
  })()`);
  check('关键控件最小触控 44px', touch.length >= 8 && touch.every(x => x.mh >= 44),
    touch.map(x => x.s + ':' + x.mh).join(' '));

  const cStyle = await evalJs(`(function(){
    var top=getComputedStyle(document.getElementById('topbar'));
    var cap=getComputedStyle(document.querySelector('.capture-btn'));
    var name=getComputedStyle(document.querySelector('.app-name'));
    var card=getComputedStyle(document.querySelector('.card'));
    var cz=document.querySelector('#causeBtns .cause-btn');
    return {blur:top.backdropFilter||top.webkitBackdropFilter||'none',
      shadow:cap.boxShadow, grad:name.backgroundImage, radius:cap.borderRadius,
      cardShadow:card.boxShadow, cardRadius:card.borderRadius,
      before:cz?getComputedStyle(cz,'::before').content:'none'};
  })()`);
  check('C 纸感：无毛玻璃/渐变/阴影 + 编号列表',
    cStyle.blur === 'none' && cStyle.shadow === 'none' && cStyle.grad === 'none' &&
    cStyle.cardShadow === 'none' && cStyle.cardRadius === '0px' &&
    parseFloat(cStyle.radius) <= 2 && cStyle.before !== 'none' && cStyle.before !== 'normal',
    JSON.stringify(cStyle));

  /* 11. 甲方案专项回归：长题干排版 / 取消与进度 / 云端数据真实性 */
  const longStemLen = await evalJs(`(function(){
    var long='在探究加速度与力、质量的关系实验中，先调节木板倾角以平衡摩擦力。'.repeat(10);
    var id='LONGTEST1';
    ZD.state.questions[id]={id:id,kp:'MATH.H1.ALG.001',type:'解答',stem:long,
      options:null,answer:'见解析',turn:'关键是控制变量',analysis:'略',source:'test',
      keyStep:{prompt:'写出关键一步'},hints:['a','b','c']};
    ZD.state.events.push({t:Date.now()+99999,e:'captured',qid:id,kp:'MATH.H1.ALG.001',subject:'MATH'});
    ZD.save(); return long.length;})()`);
  await click('.tab[data-tab="wrongbook"]');
  await sleep(220);
  await evalJs(`(function(){var li=document.querySelector('#wbList li');if(li)li.click();return 1;})()`);
  await sleep(220);
  const stemStyle = await evalJs(`(function(){
    var e=document.getElementById('qdStem'),more=document.querySelector('.qd-head-main .stem-more');
    var cs=getComputedStyle(e);
    return {isLong:e.classList.contains('is-long'),hasMore:!!more,
      shown:e.textContent.length,wrap:cs.overflowWrap,lh:parseFloat(cs.lineHeight),
      fontSize:parseFloat(cs.fontSize)};})()`);
  check('长题干：降字号 + 自动换行 + 超长折叠', longStemLen > 260 &&
    stemStyle.isLong && stemStyle.hasMore && stemStyle.shown <= 262 &&
    stemStyle.wrap === 'anywhere' && stemStyle.lh > 20 && stemStyle.fontSize <= 15,
    JSON.stringify(stemStyle));
  await click('.qd-head-main .stem-more');
  const expanded = await evalJs(`(function(){
    return {len:document.getElementById('qdStem').textContent.length,
      btn:document.querySelector('.qd-head-main .stem-more').textContent};})()`);
  check('长题干可展开全文', expanded.len > stemStyle.shown && expanded.btn === '收起',
    JSON.stringify(expanded));

  check('识别进度与取消控件就位', await evalJs(
    `!!document.getElementById('scanHint') && !!document.getElementById('btnScanAbort')` +
    ` && typeof ZD_MODEL.abort === 'function'`));

  /* 云端专属分支无法在 sim 隔离验收里端到端跑，用源码级断言锁住关键不变量 */
  const srcApp = fs.readFileSync(path.resolve(ROOT, '..', 'app.js'), 'utf8');
  const srcModel = fs.readFileSync(path.resolve(ROOT, '..', 'model.js'), 'utf8');
  const srcCore = fs.readFileSync(path.resolve(ROOT, '..', 'core.js'), 'utf8');
  const srcHtml = fs.readFileSync(APP, 'utf8');
  const srcCss = fs.readFileSync(path.resolve(ROOT, '..', 'styles.css'), 'utf8');
  check('答案字号与正文同级（无 31px/26px 特大号）',
    /\.q-answer\s*\{[^}]*font-size:\s*16px/.test(srcCss) &&
    /\.qd-notes \.q-answer\s*\{[^}]*font-size:\s*15px/.test(srcCss) &&
    !/font-size:\s*(?:31|26)px/.test(srcCss));
  check('云端模式不编造「我的作答」', /myAnswer:\s*M\.isSim\(\)\s*\?/.test(srcApp) &&
    /var ma = M\.isSim\(\)\s*\?/.test(srcApp) && !/myAnswer:\s*simulatedMyAnswer\(q\)/.test(srcApp));
  check('识别改为两阶段 + 学科透传', /stage:\s*'detect'/.test(srcModel) &&
    /subject:\s*mapSubject\(o\.subject\)/.test(srcModel) &&
    !/只识别最清晰、最完整的一道/.test(srcModel));
  check('题图通道（每题一份 + 写盘失败压缩重试）',
    /getFigure:\s*function/.test(srcCore) && /setFigure:\s*function/.test(srcCore) &&
    /if \(this\.save\(\)\) return true;/.test(srcCore) &&
    /ZD\.saveImageResilient\('figure', figureKey, figure\)/.test(srcApp));

  /* 本轮「答案正确率」修复：云端分支在 sim 隔离验收里跑不到，用源码级断言锁住实现不变量 */
  check('阶段①只转录切好的单题、不再输出题位', /function normBox\(o\)/.test(srcModel) &&
    /这是一道从高中试卷上单独切出来的题/.test(srcModel) &&
    !/"y0":数字,"y1":数字/.test(srcModel));
  check('阶段②带单题图求解、以图为准', /answer:\s*function \(q, image\)/.test(srcModel) &&
    /_answerOnce:\s*function \(q, image\)/.test(srcModel) &&
    /type:\s*'image_url'/.test(srcModel) && /以图片为准|以图中内容为准/.test(srcModel));
  check('阶段②自检 uncertain + 跨模型失败明确返回', /uncertain:\s*o\.uncertain === true/.test(srcModel) &&
    /uncertain:true/.test(srcModel) &&
    /return self\._answerOnce\(q, image\)\.catch/.test(srcModel) &&
    /不再叠加多轮重试/.test(srcModel) &&
    /kind === 'cancelled'/.test(srcModel));
  check('本地按题号裁剪（带余量 + 等分回退）', /function cropFigure\(box, idx, total\)/.test(srcApp) &&
    /function cropRange\(box, idx, total\)/.test(srcApp) &&
    /box\.y1 > box\.y0/.test(srcApp) && /box\.y0 \/ 100/.test(srcApp) &&
    /0\.22/.test(srcApp) && /i \/ n/.test(srcApp) &&
    /toDataURL\('image\/jpeg', 0\.88\)/.test(srcApp));
  check('答案兜底：不确定不展示 + 重切题图提示 + sim 流程不变',
    /function isUncertainAnswer\(r\)/.test(srcApp) && /function isBadChoiceAnswer\(q, ans\)/.test(srcApp) &&
    /重新切题图/.test(srcApp) && /if \(M\.isSim\(\)\)/.test(srcApp) &&
    /var img = q\._crop \|\| scanCtx\.figure \|\| ''/.test(srcApp) &&
    /M\.answer\(q, img\)/.test(srcApp));
  check('门面透传题图且 SimModel 签名不变', /this\._active\.answer\(q, image\)/.test(srcModel) &&
    /answer:\s*function \(q\) \{/.test(srcModel));

  /* 本轮「去原卷题号 + 单题裁剪图」修复：云端分支 sim 隔离跑不到，用源码级断言锁住不变量 */
  check('核心层统一去题号，归一化判重复用同一口径',
    /stripQNumber:\s*function/.test(srcCore) &&
    /return this\.stripQNumber\(s\)/.test(srcCore));
  check('录入链路五处统一去号（确认页/存库/结果页/详情/列表）',
    srcApp.indexOf("ZD.stripQNumber($('capStem').value.trim()") >= 0 &&
    srcApp.indexOf("$('capStem').value = ZD.stripQNumber(q.stem)") >= 0 &&
    /paintStem\(\$\('resStem'\), ZD\.stripQNumber\(q\.stem\), (?:fig|null)\)/.test(srcApp) &&
    /paintStem\(\$\('qdStem'\), ZD\.stripQNumber\(q\.stem\), (?:fig|null)\)/.test(srcApp) &&
    srcApp.indexOf("stem.textContent = ZD.stripQNumber(det.q.stem)") >= 0);
  check('切图页结果直接作为单题图缓存，录入后即删不写进题库',
    srcApp.indexOf('q._crop = img;') >= 0 &&
    srcApp.indexOf('delete q._crop;') >= 0 &&
    srcApp.indexOf("var figure = q._crop || scanCtx.figure || '';") >= 0 &&
    /function confirmGate\(\)/.test(srcApp));
  check('题图每题独立 key，裁剪失败才回退整页原图',
    srcApp.indexOf("var figureKey = q._crop ? ('FIG-' + qid) : scanCtx.figureKey;") >= 0 &&
    srcApp.indexOf('if (figure && figureKey)') >= 0);
  check('结果页补齐本题图形并按需渲染（题干内联后不重复显示）',
    srcApp.indexOf("classList.toggle('hidden', !fig || inlined)") >= 0 &&
    srcApp.indexOf("$('resFigureImg').src = fig") >= 0 &&
    srcApp.indexOf('return true;   // 已内联') >= 0 &&
    /id="resFigure"/.test(srcHtml) && /id="resFigureImg"/.test(srcHtml) &&
    /id="qdFigure"/.test(srcHtml));

  /* 本轮「拍后本地质检」：质检逻辑与阈值在 core.js/单测里跑，这里锁住「不碰拍照入口、
     不改压缩参数、不联网、不阻断清晰照片」四条不变量 */
  check('质检判据只保留清晰度与亮度两项',
    /qaSharpness:\s*function/.test(srcCore) && /qaDenoise:\s*function/.test(srcCore) &&
    /qaMetrics:\s*function/.test(srcCore) && /qaJudge:\s*function/.test(srcCore) &&
    !/over:\s*n \?/.test(srcCore) && !/spread/.test(srcCore));
  check('质检前先降噪（真机噪点不漏检）',
    /var sm = this\.qaDenoise\(gray, w, h\)/.test(srcCore) &&
    /sharp: Math\.round\(this\.qaSharpness\(sm, w, h\)\)/.test(srcCore));
  check('一次读图同时产出压缩图、质检结论与原图引用',
    /function readAndPrepare\(file, maxSide\)/.test(srcApp) &&
    /rawImg: upright, rawW: upright\.width, rawH: upright\.height/.test(srcApp) &&
    /readAndPrepare\(file, 2048\)/.test(srcApp));
  check('拍照后按 EXIF 把方向烘进像素（横拍不再竖排）',
    /exifInfo\(fr\.result\)/.test(srcApp) &&
    /createImageBitmap\(file, \{ imageOrientation: 'none' \}\)/.test(srcApp) &&
    /uprightSpec\(info\.orientation, w, h\)/.test(srcApp) &&
    /setTransform\.apply\(ctx, spec\.m\)/.test(srcApp) &&
    /browserAppliedExif/.test(srcApp) &&
    /exifInfo: function/.test(srcCore) && /uprightSpec: function/.test(srcCore) &&
    /uprightUrl: dataUrl/.test(srcApp) &&
    /scanUrl = prep\.uprightUrl \|\| prep\.dataUrl/.test(srcApp));
  check('切图从原图裁、切完才送识别（端侧前置不变量）',
    /function cropFromRaw\(range, maxSide, quality\)/.test(srcApp) &&
    /rawCtx = \{ img: prep\.rawImg \|\| null, url: scanUrl \}/.test(srcApp) &&
    /cropFromRaw\(range, 2048, 0\.8\)/.test(srcApp) &&
    /showCropGate\(\);\s*return null;/.test(srcApp) &&
    /id="view-crop"/.test(srcHtml) && /id="btnGateRecognize"/.test(srcHtml));
  check('拍坏时先给重拍机会、仍可坚持识别',
    /function askRetake\(qa\)/.test(srcApp) &&
    srcApp.indexOf("if (qa && qa.level === 'bad')") >= 0 &&
    srcApp.indexOf("$('btnQaGoOn').onclick = function () { close(); resolve('go'); }") >= 0 &&
    srcApp.indexOf("$('btnQaRetake').onclick = function ()") >= 0);
  check('质检卡与软提示就位，重拍要点含关键四条',
    /id="scanQa"/.test(srcHtml) && /id="scanQaList"/.test(srcHtml) &&
    /id="btnQaRetake"/.test(srcHtml) && /id="btnQaGoOn"/.test(srcHtml) &&
    /id="scanQaNote"/.test(srcHtml) &&
    /整页入画/.test(srcHtml) && /不倾斜/.test(srcHtml) && /反光/.test(srcHtml) && /对焦/.test(srcHtml));
  check('拍照入口与压缩参数未变（质检不改拍摄方式）',
    /capture="environment"/.test(srcHtml) && /readAndPrepare\(file, 2048\)/.test(srcApp) &&
    !/getUserMedia/.test(srcApp));
  check('质检卡展开时收窄缩略图，按钮不被推出首屏',
    /qa-open/.test(srcApp) && /\.scan-stage\.qa-open \.scan-thumb/.test(srcCss));

  /* ---- 版式结构化（第 0 批零成本 + 第 1 批按需） ---- */
  check('确认页改挂单题裁剪图，零额外云端调用',
    srcApp.indexOf('var capFig = q._crop || scanCtx.figure;') >= 0 &&
    /id="capFigureLabel"/.test(srcHtml));
  check('题干「（见图）」就地内联原卷图，用 DOM 构建不注入 HTML',
    /var FIG_PLACE =/.test(srcApp) && /q-inline-figure/.test(srcApp) &&
    /document\.createElement\('img'\)/.test(srcApp) &&
    !/innerHTML\s*=/.test(srcApp.slice(srcApp.indexOf('function paintStem'), srcApp.indexOf('function cropBbox'))));
  check('解析按子问分段渲染，结果页与详情共用同一口径',
    /function renderAnalysis/.test(srcApp) &&
    srcApp.indexOf("renderAnalysis($('resAnalysis'), q.analysis || '')") >= 0 &&
    srcApp.indexOf("renderAnalysis($('qdAnalysis'), q.analysis || '')") >= 0 &&
    /ana-seg/.test(srcCss));
  check('讲题只有第 3 级完整解析带原卷图，前两级不烧图片 token',
    /var full = lecCtx\.level >= 2;/.test(srcApp) &&
    /M\.explain\(q, lecCtx\.level, fig\)/.test(srcApp) &&
    /if \(last && image\)/.test(srcModel));
  check('AI 题干圈画只在错题详情首次打开时触发，识别与结果页都不发起',
    /function ensureAnnotations/.test(srcApp) &&
    srcApp.indexOf('ensureAnnotations(qid);') > srcApp.indexOf('function openQdetail(qid)') &&
    !/M\.annotate/.test(srcApp.slice(srcApp.indexOf('function startScan'), srcApp.indexOf('function openResult'))) &&
    /id="qdAnnoState"/.test(srcHtml) && !/id="qdStructured"/.test(srcHtml));
  check('圈画结果走白名单校验（原文精确匹配+类别枚举），界面只用本地 DOM',
    /sanitizeAnnotations:\s*function/.test(srcCore) &&
    /src\.indexOf\(text\)/.test(srcCore) &&
    /window\.ZD\.sanitizeAnnotations\(o, stem\)/.test(srcModel) &&
    /function paintAnnotatedText/.test(srcApp) &&
    /document\.createElement\('mark'\)/.test(srcApp) &&
    !/(innerHTML|outerHTML)\s*=/.test(srcApp.slice(srcApp.indexOf('function paintAnnotatedText'), srcApp.indexOf('function paintStem'))));
  check('模拟模式不伪造圈画、不联网；失败可重试',
    /模拟模式不生成题干标注/.test(srcApp) && /模拟模式不生成题干标注/.test(srcModel) &&
    /id="btnAnnoRetry"/.test(srcHtml) &&
    /btnAnnoRetry'\)\.addEventListener/.test(srcApp));
  check('结果页不展示圈画（按拆段约定），我的作答栏整栏移除',
    !/paintAnnotatedText/.test(srcApp.slice(srcApp.indexOf('function openResult'), srcApp.indexOf('function renderCauseButtons'))) &&
    !/id="qdMyAnswerText"/.test(srcHtml) && !/id="qdPhotoInput"/.test(srcHtml) &&
    /id="resFigure"/.test(srcHtml));
  check('圈画复用原结构化那一次云端调用通道，需要原卷图且不解题',
    /annotate:\s*function \(q, image\)/.test(srcModel) &&
    /if \(!image\) return Promise\.resolve/.test(srcModel) &&
    /不要解题/.test(srcModel) &&
    /text 必须是上面题目转录里一字不差/.test(srcModel));
  check('线索栏诊断复用圈画同通道（零新增调用）+ 白名单 + 缓存回显',
    /sanitizeDiagnosis:\s*function/.test(srcCore) &&
    /type === '选择' \|\| type === '多选' \|\| type === '填空'/.test(srcCore) &&
    /window\.ZD\.sanitizeDiagnosis\(o, q\)/.test(srcModel) &&
    /"cue":"可能原因/.test(srcModel) && /selfTest/.test(srcModel) &&
    /不要解题、不要给答案/.test(srcModel) &&
    /function renderCue/.test(srcApp) && /renderCue\(q\)/.test(srcApp) &&
    /cur\.dCue = r\.cue/.test(srcApp) && /renderCue\(cur\)/.test(srcApp));

  /* 本轮「图片过大不跳过 + 星号缩小上移」：源码级断言锁住实现不变量 */
  check('题图写盘失败先本地压缩重试，不直接跳过',
    /saveImageResilient:\s*function/.test(srcCore) &&
    /FIGURE_STEPS:\s*\[/.test(srcCore) &&
    /side:\s*1600/.test(srcCore) && /side:\s*800/.test(srcCore) &&
    /shrinkStoredImages:\s*function/.test(srcCore) &&
    /function compressDataUrl/.test(srcApp) &&
    /ZD\.compressImage = compressDataUrl/.test(srcApp) &&
    /ZD\.saveImageResilient\('figure', figureKey, figure\)/.test(srcApp) &&
    !/if \(!ZD\.setFigure/.test(srcApp));
  check('录入文字与事件先落库，题图压缩失败才明确提示',
    srcApp.indexOf("ZD.append('captured'") < srcApp.indexOf("ZD.saveImageResilient('figure'") &&
    /题图已自动压缩后保存/.test(srcApp) &&
    /题图已自动压缩仍放不下/.test(srcApp) &&
    /capSaving/.test(srcApp));
  check('补拍数据层兼容保留（老数据不丢），但 UI 不再提供入口',
    /getAnswerPhoto:\s*function/.test(srcCore) &&
    /removeAnswerPhoto:\s*function/.test(srcCore) &&
    !/id="qdPhotoInput"/.test(srcHtml) && !/qdPhotoInput'\)\.addEventListener/.test(srcApp));
  check('星标与统计同行、44px 触控保留，圈画图例压至 25px 行高',
    /\.qd-text-head\s*\{[^}]*display:\s*flex/.test(srcCss) &&
    /\.qd-text-head\s*\{[^}]*align-items:\s*center/.test(srcCss) &&
    /\.qd-head-stats\s*\{[^}]*font-size:\s*10\.5px/.test(srcCss) &&
    !/\.qd-meta-row/.test(srcCss) && !/class="qd-meta-row"/.test(srcHtml) &&
    /#qdStem\s*\{[^}]*font-size:\s*15px/.test(srcCss) &&
    /#qdStem\.is-long\s*\{[^}]*font-size:\s*14px/.test(srcCss) &&
    /\.qd-legend-row\s*\{[^}]*min-height:\s*25px/.test(srcCss) &&
    /\.qd-lg-desc\s*\{[^}]*font-size:\s*10\.5px/.test(srcCss) &&
    /<div class="qd-text-head">/.test(srcHtml) &&
    /id="btnQdStar"/.test(srcHtml) &&
    /\.star-btn\s*\{[^}]*width:\s*30px[^}]*height:\s*30px/.test(srcCss) &&
    /\.star-btn::after\s*\{[^}]*width:\s*44px/.test(srcCss) &&
    /id="qdLegend"/.test(srcHtml) &&
    /id="qdLegend"[^>]*class="qd-legend hidden"/.test(srcHtml) &&
    /\.q-mark-关键数值\s*\{[^}]*warn-soft/.test(srcCss) &&
    /\.q-mark-隐含条件\s*\{[^}]*dashed/.test(srcCss) &&
    /\.q-mark-考点词\s*\{[^}]*dotted/.test(srcCss) &&
    /legend\.classList\.toggle\('hidden', !anns\.length\)/.test(srcApp));

  check('选题自救：重识别入口·移除入口·原卷与文字版两行间距',
    /\.qd-figure\s*\+\s*\.qd-head\s*\{[^}]*margin-top:\s*44px/.test(srcCss) &&
    /\.restem-btn\s*\{[^}]*font-weight:\s*700/.test(srcCss) &&
    /\.restem-btn\s*\{[^}]*text-decoration:\s*underline/.test(srcCss) &&
    /\.qd-remove-btn\s*\{[^}]*min-height:\s*44px/.test(srcCss) &&
    /id="btnQdRestem"/.test(srcHtml) && /id="btnQdRemove"/.test(srcHtml) &&
    /removeQuestion:\s*function/.test(srcCore) &&
    /ZD\.removeQuestion\(qid\)/.test(srcApp) &&
    /function reRecognizeStem/.test(srcApp) &&
    /cur\.annotations = \[\]; cur\.annoStatus = ''/.test(srcApp));

  /* l 版：失败不跳走 / 可恢复 / 可追溯 / 分类重试 */
  check('求解失败留在扫描页，提供重试·重拍·跳过而非跳首页',
    /function showScanFailure/.test(srcApp) &&
    /showScanFailure\(err, q, idx, total, seq\)/.test(srcApp) &&
    !/toast\('未能取到答案/.test(srcApp) &&
    /id="scanFail"/.test(srcHtml) && /id="btnFailRetry"/.test(srcHtml) &&
    /id="btnFailRetake"/.test(srcHtml) && /id="btnFailSkip"/.test(srcHtml) &&
    /btnFailRetry'\)\.addEventListener/.test(srcApp) &&
    /\.scan-fail\s*\{/.test(srcCss));
  check('多模型候选链：跨模型切换·15 秒超时·内容类不喂样例',
    /function errorKind/.test(srcModel) &&
    /errorKind: errorKind/.test(srcModel) &&
    /var MODEL_CHAIN = \[/.test(srcModel) &&
    /var ANNOTATE_CHAIN = \[/.test(srcModel) &&
    /var CHAT_TIMEOUT = 15000/.test(srcModel) &&
    /_chatOnce: function/.test(srcModel) &&
    /chain: 'annotate'/.test(srcModel) &&
    /opts\.validate/.test(srcModel) &&
    /function fail\(err\)/.test(srcModel) &&
    /allFailed = true/.test(srcModel) &&
    /timedOut = true/.test(srcModel) &&
    /err\.kind = 'timeout'/.test(srcModel) &&
    /hadTimeout/.test(srcModel) &&
    /e\.kind = hadTimeout \? 'timeout' : 'network'/.test(srcModel) &&
    /if \(\/响应超时\|超时\|timed/.test(srcModel));

  /* e2 版：手机浏览器无 WorkBuddy 会话 → SDK OAuth 登录入口 + needLogin 短路 */
  check('需要登录独立分类，命中即短路不再试满整链',
    /needLogin：云端要求/.test(srcModel) &&
    /if \(\/需要登录\|请先登录\|未登录/.test(srcModel) &&
    /err\.kind === 'unauthenticated'/.test(srcModel) &&
    /needLogin = true/.test(srcModel) &&
    /if \(needLogin\) throw new Error/.test(srcModel) &&
    /le\.kind = 'needLogin'/.test(srcModel));
  check('SDK 自带 WorkBuddy OAuth 授权入口可用',
    /authState: function/.test(srcModel) &&
    /authSignIn: function/.test(srcModel) &&
    /authHandleCallback: function/.test(srcModel) &&
    /provider: 'workbuddy'/.test(srcModel) &&
    /signInWithOAuth/.test(srcModel) &&
    /handleOAuthCallback/.test(srcModel) &&
    /oauthRelayBaseUrl/.test(srcHtml));
  check('登录回调只认 code/state：WorkBuddy 不带 provider_id；两套 SDK 回调正确分流',
    /handleWorkBuddyCallback/.test(srcModel) &&
    /typeof auth\[name\] !== 'function'/.test(srcModel) &&
    /provider_id=custom-oauth\/\.test\(search\)/.test(srcModel) &&
    /generic \? 'handleOAuthCallback' : 'handleWorkBuddyCallback'/.test(srcModel) &&
    /function judge\(res\)/.test(srcModel) &&
    /if \(res\.data\) return \{ ok: true \}/.test(srcModel) &&
    /if \(!q\.get\('code'\) \|\| !q\.get\('state'\)\) return false/.test(srcApp) &&
    !/provider_id'\) !== 'custom-oauth'/.test(srcApp) &&
    /'provider', 'error', 'error_description'/.test(srcApp) &&
    /cloudAuthMessage = '登录未完成：'/.test(srcApp) &&
    /\(cloudAuthMessage \? ' ' \+ cloudAuthMessage : ''\)/.test(srcApp));
  check('登录入口与回调恢复：失败卡·设置页·旧失败态清理',
    /id="btnFailLogin"/.test(srcHtml) && /id="btnCloudLogin"/.test(srcHtml) &&
    /function updateFailLoginButtons/.test(srcApp) &&
    /function startCloudLogin/.test(srcApp) &&
    /function handleCloudAuthCallback/.test(srcApp) &&
    /function clearNeedLoginFailures/.test(srcApp) &&
    /q\.annoStatus = ''; q\.annoError = ''; n\+\+/.test(srcApp) &&
    /handleCloudAuthCallback\(\)\)/.test(srcApp) &&
    /需要先登录 WorkBuddy 才能圈画题干/.test(srcApp));
  check('扫描草稿与错误日志可恢复、可导出',
    /setDraft:\s*function/.test(srcCore) && /clearDraft:\s*function/.test(srcCore) &&
    /logError:\s*function/.test(srcCore) && /errorLog: \[\]/.test(srcCore) &&
    /draft: null/.test(srcCore) &&
    /id="draftCard"/.test(srcHtml) && /id="btnDraftResume"/.test(srcHtml) &&
    /id="btnExportDiag"/.test(srcHtml) &&
    /function downloadDiagnostics/.test(srcApp) && /function resumeDraft/.test(srcApp) &&
    /window\.addEventListener\('unhandledrejection'/.test(srcApp));
  check('裁剪异常与大图上传前降质不再直接判失败',
    /logScanError\('crop'/.test(srcApp) &&
    /img\.length > 1200000/.test(srcApp) &&
    /ZD\.compressImage\(img, 1280, 0\.66\)/.test(srcApp));

  /* m 版：P1 无障碍 + P2 两项开关 */
  check('P1 全站语义与键盘激活不依赖鼠标',
    /role="navigation" aria-label="主导航"/.test(srcHtml) &&
    /aria-modal="true"/.test(srcHtml) &&
    /setAttribute\('aria-current', 'page'\)/.test(srcApp) &&
    /function bindActivate/.test(srcApp) &&
    /bindActivate\(g, openBar\)/.test(srcApp) &&
    /bindActivate\(el, openCause\)/.test(srcApp) &&
    /bindActivate\(item, openKp\)/.test(srcApp) &&
    /aria-pressed', s\.id === wbSubject/.test(srcApp));
  check('五科 tab 触控目标 >=44px', /\.subject-tabs \.stab\s*\{[^}]*min-height:\s*44px/.test(srcCss));
  check('学情分层：学科总览卡片 + 紧凑树 + 环内百分比 + 全学科开放',
    /id="subjectCards"/.test(srcHtml) && /id="insightSubjectLayer"/.test(srcHtml) &&
    /id="btnInsightBack"/.test(srcHtml) && !/id="insightTabs"/.test(srcHtml) &&
    /subjectOverview: function/.test(srcCore) && /_causePieFromQids/.test(srcCore) &&
    /function subjectTreeSVG/.test(srcApp) && /function subjectPieSVG/.test(srcApp) &&
    /var W = 196, H = 116/.test(srcApp) && /viewBox="0 0 ' \+ W/.test(srcApp) &&
    /Math\.round\(pct \* 100\)/.test(srcApp) &&
    !/Phase 1 未开放/.test(srcApp) && /\.subj-card-b \{ display: grid/.test(srcCss));
  check('P2 两项开关：系统偏好可继承、用户可覆盖',
    /id="setMotion"/.test(srcHtml) && /id="btnContrast"/.test(srcHtml) &&
    /function applyAccessibility/.test(srcApp) &&
    /prefers-reduced-motion: reduce/.test(srcApp) &&
    /data-motion/.test(srcApp) && /data-contrast/.test(srcApp) &&
    /\[data-motion="reduce"\]/.test(srcCss) &&
    /:root\[data-contrast="high"\]/.test(srcCss) &&
    /\[data-theme="dark"\]\[data-contrast="high"\]/.test(srcCss) &&
    /settings\.motion/.test(srcCore) && /settings\.contrast/.test(srcCore));

  /* 本轮端侧能力（2026-11-19）：整页留档 / 可拖动切图 / 题面图优先。
     sim 隔离跑不到云端录入链路，用源码级断言锁住不变量，DOM 断言锁住结构。 */
  check('整页原卷留档：PAGE key + pageFigureKey 随备份往返，失败只放弃留档',
    srcApp.indexOf("var pageKey = 'PAGE-' + qid;") >= 0 &&
    srcApp.indexOf('q.pageFigureKey = pageKey;') >= 0 &&
    srcApp.indexOf('ZD.compressImage(pageSrc, 1280, 0.55)') >= 0 &&
    srcApp.indexOf("var page = q.pageFigureKey ? ZD.getFigure(q.pageFigureKey) : '';") >= 0 &&
    /PAGE-<qid>/.test(srcCore));
  check('确认页裁切线：两条可拖动线 + 本地重裁预览 + 键盘微调',
    /id="capCropTop"/.test(srcHtml) && /id="capCropBottom"/.test(srcHtml) &&
    /id="capCropBand"/.test(srcHtml) && /id="capCropPreview"/.test(srcHtml) &&
    /id="btnCropReset"/.test(srcHtml) &&
    /function cropRange/.test(srcApp) && /function cropByRange/.test(srcApp) &&
    /function recropPreview/.test(srcApp) && /function syncCropLines/.test(srcApp) &&
    /setPointerCapture/.test(srcApp) && /ArrowUp/.test(srcApp) &&
    /crop-stage\.crop-disabled/.test(srcCss) && /touch-action: none/.test(srcCss));
  check('题面原卷优先：图在题干上方 + 全屏查看 + 列表缩略图',
    /id="resFigure" class="qd-figure paper-lead/.test(srcHtml) &&
    /id="qdFigure" class="qd-figure paper-lead/.test(srcHtml) &&
    /id="btnResFullPage"/.test(srcHtml) && /id="btnQdFullPage"/.test(srcHtml) &&
    /id="imgLightbox"/.test(srcHtml) &&
    /function openLightbox/.test(srcApp) && /function closeLightbox/.test(srcApp) &&
    /thumb\.className = 'q-thumb'/.test(srcApp) &&
    /paintStem\(\$\('resStem'\), ZD\.stripQNumber\(q\.stem\), null\)/.test(srcApp) &&
    /paintStem\(\$\('qdStem'\), ZD\.stripQNumber\(q\.stem\), null\)/.test(srcApp) &&
    /\.q-list \.q-thumb/.test(srcCss) && /\.img-lightbox/.test(srcCss));
  const domEdge = await evalJs(`(function(){return {
    crop: !!(document.getElementById('capCropTop') && document.getElementById('capCropBottom') &&
             document.getElementById('capCropPreview') && document.getElementById('btnCropReset')),
    full: !!(document.getElementById('btnResFullPage') && document.getElementById('btnQdFullPage')),
    lb: !!document.getElementById('imgLightbox') && document.getElementById('imgLightbox').classList.contains('hidden')
  };})()`);
  check('运行期 DOM：裁切线 / 整页入口 / 全屏层就位且默认隐藏',
    domEdge && domEdge.crop && domEdge.full && domEdge.lb, JSON.stringify(domEdge));

  /* 本轮：默认云端自愈 + 圈画不静默 + 相册导入入口 */
  check('默认云端自愈：null 状态写回 state + 启动按非显式模拟判断',
    /if \(!explicit && !saved && window\.ZD_CLOUD\)/.test(srcModel) &&
    /window\.ZD\.state\.settings\.aiMode = 'cloud'/.test(srcModel) &&
    /var explicitSim = !!\(window\.ZD\.state\.settings\.aiModeExplicit/.test(srcApp) &&
    /if \(window\.ZD_CLOUD && !explicitSim\)/.test(srcApp));
  check('圈画不静默：无图/空结果都有明确文案 + 补 catch + interrupt 超时',
    /本题没有原卷题图，无法生成圈画/.test(srcApp) &&
    /AI 未找到与题干精确对应的关键片段/.test(srcApp) &&
    /q\.annoAt = Date\.now\(\)/.test(srcApp) &&
    /M\.annotate\(q, fig\)\.then\(settle, function \(err\)/.test(srcApp));
  check('相册导入：首页双入口 + 失败页换图 + 共用处理链',
    /id="albumInput" accept="image\/\*"/.test(srcHtml) &&
    /id="btnAlbumPick"/.test(srcHtml) && /id="btnFailAlbum"/.test(srcHtml) &&
    /\$\('albumInput'\)\.addEventListener\('change', onPickFile\)/.test(srcApp) &&
    /function failPick\(inputId\)/.test(srcApp) &&
    /\.capture-album\s*\{/.test(srcCss));
  const domPick = await evalJs(`(function(){return {
    cam:!!document.getElementById('fileInput'),
    album:!!document.getElementById('albumInput'),
    albumLabel:!!document.getElementById('btnAlbumPick'),
    noCaptureOnAlbum:!document.getElementById('albumInput').hasAttribute('capture')
  };})()`);
  check('运行期 DOM：拍照与相册两个入口并存，相册 input 无 capture 属性',
    domPick && domPick.cam && domPick.album && domPick.albumLabel && domPick.noCaptureOnAlbum,
    JSON.stringify(domPick));

  report.errors = errors.length;
  if (errors.length) report.errorDetails = errors;
  check('全程 0 JS 异常', errors.length === 0, errors.join(' | ').slice(0, 200));

  fs.writeFileSync(path.join(OUT, 'verify-report.json'), JSON.stringify(report, null, 2));
  const pass = report.checks.filter(c => c.ok).length;
  console.log('\n=== webapp 验收: ' + pass + '/' + report.checks.length + ' 通过, JS异常 ' + errors.length + ' ===');
  proc.kill();
  process.exit(report.checks.every(c => c.ok) && errors.length === 0 ? 0 : 1);
}

main().catch(e => { console.error('VERIFY ERROR:', e.message); proc.kill(); process.exit(1); });
