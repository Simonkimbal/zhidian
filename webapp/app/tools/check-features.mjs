/* 本轮界面改造验证：搭子微信式界面 / 对话 / 错题卡 / 专题自测 / 组卷打印 / 设置页技能柜 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';
const WebSocket = globalThis.WebSocket;
// 需本机安装 Edge（无头 CDP 模式）；非 Windows 或无 Edge 时此脚本会直接跳过
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'index.html');
const PORT = 9979;
const userDir = path.join(os.tmpdir(), 'zd-feat-check-' + Date.now());
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(x => fs.existsSync(x));
const proc = cp.spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + PORT, '--user-data-dir=' + userDir,
  '--window-size=390,844', 'file:///' + APP.replace(/\\/g, '/')
], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function ready() { for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return; } catch (e) {} await sleep(200); } throw new Error('CDP fail'); }
const waits = new Map(); let seq = 0, ws; const errors = [];
await ready();
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const page = targets.find(t => t.type === 'page');
ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && waits.has(m.id)) { waits.get(m.id)(m); waits.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push((m.params.exceptionDetails.text || '').slice(0, 120)); };
function send(method, params = {}) { return new Promise(res => { const id = ++seq; waits.set(id, res); ws.send(JSON.stringify({ id, method, params })); }); }
async function js(expr) { const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }); if (r.result && r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.text); return r.result && r.result.result && r.result.result.value; }
await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.reload');
for (let i = 0; i < 50; i++) { if (await js('document.readyState') === 'complete') break; await sleep(150); }
await sleep(700);

let pass = 0, fail = 0;
const check = (n, c, d) => { if (c) { pass++; console.log('PASS', n); } else { fail++; console.log('FAIL', n, d !== undefined ? JSON.stringify(d) : ''); } };

// 0. 种子 + 首页两个新入口
const seed = await js(`(function(){var s=JSON.parse(localStorage.getItem('zhidian_v1')||'{}');return {q:Object.keys(s.questions||{}).length,ev:(s.events||[]).length};})()`);
check('演示种子已注入', seed.q >= 5 && seed.ev >= 15, seed);
check('首页两个工具入口就位', await js(`!!document.getElementById('btnHomeTopic') && !!document.getElementById('btnHomePaper')`));
check('底部仍是四个 tab', await js(`document.querySelectorAll('#tabbar .tab').length === 4`));

// 1. 搭子 tab：微信式，默认联系人，底栏四项
await js(`document.querySelector('[data-tab=quiz]').click()`); await sleep(300);
check('测验 tab 文案改为搭子', (await js(`document.querySelector('[data-tab=quiz] span').textContent`)) === '搭子');
check('搭子底栏四项', await js(`document.querySelectorAll('#partnerTabbar .ptab').length === 4`));
check('默认显示联系人页', await js(`!document.getElementById('partnerContacts').classList.contains('hidden')`));
const contacts = await js(`document.querySelectorAll('#contactList .contact-item').length`);
check('联系人列表有好友', contacts >= 4, contacts);
check('备注优先显示', (await js(`document.querySelector('#contactList .ci-main b').textContent`)) === '同桌', await js(`document.querySelector('#contactList .ci-main b').textContent`));
// 群组/圈子空置：点了没反应（页面切换但内容空）
await js(`document.querySelector('[data-ptab=groups]').click()`); await sleep(150);
check('群组页空置', (await js(`document.getElementById('partnerGroups').textContent`)).includes('筹备中'));
// 英雄榜
await js(`document.querySelector('[data-ptab=rank]').click()`); await sleep(400);
check('英雄榜有榜单数据', await js(`document.querySelectorAll('#rankBoard .lbrow').length >= 3`));
// 回联系人，进入对话
await js(`document.querySelector('[data-ptab=contacts]').click()`); await sleep(150);
await js(`document.querySelector('#contactList .contact-item').click()`); await sleep(300);
check('进入对话界面', await js(`!document.getElementById('view-chat').classList.contains('hidden')`));
check('对话四人工具就位', await js(`['btnChatVoice','btnChatImage','btnChatWrongcard','btnChatSend'].every(function(id){return !!document.getElementById(id);})`));
const before = await js(`document.querySelectorAll('#chatMsgs .chat-row').length`);
await js(`document.getElementById('chatInput').value='你好呀'; document.getElementById('btnChatSend').click()`); await sleep(200);
check('发送文字消息', await js(`document.querySelectorAll('#chatMsgs .chat-row').length`) > before);
await js(`document.getElementById('btnChatVoice').click()`); await sleep(150);
check('发送语音消息', (await js(`document.querySelectorAll('#chatMsgs .chat-voice').length`)) >= 1);
// 错题卡：选择题 → 发送
await js(`document.getElementById('btnChatWrongcard').click()`); await sleep(200);
check('错题卡选题悬浮层打开', await js(`!document.getElementById('wcPickModal').classList.contains('hidden')`));
check('错题卡列表有题', await js(`document.querySelectorAll('#wcPickList .wc-pick-item').length >= 5`));
await js(`document.querySelector('#wcPickList .wc-pick-item').click(); document.getElementById('btnWcPickDone').click()`); await sleep(200);
check('错题卡发送成功', await js(`document.querySelectorAll('#chatMsgs .chat-card').length >= 1`));
await js(`document.querySelector('#chatMsgs .chat-card').click()`); await sleep(200);
check('错题卡查看悬浮层打开', await js(`!document.getElementById('wcViewModal').classList.contains('hidden')`));
check('错题卡展示题干', (await js(`document.getElementById('wcViewStem').textContent`)).length > 3);
await js(`document.getElementById('wcViewMask').click()`); await sleep(150);
check('点空白返回对话', await js(`document.getElementById('wcViewModal').classList.contains('hidden')`));

// 2. 专题自测：从首页进入
await js(`document.querySelector('[data-tab=home]').click()`); await sleep(150);
await js(`document.getElementById('btnHomeTopic').click()`); await sleep(300);
check('专题自测界面打开', await js(`!document.getElementById('view-topic').classList.contains('hidden')`));
check('题量档位含1/3/5/10/20', await js(`document.querySelectorAll('#tpCount option').length === 5`));
check('题型含单选多选', await js(`document.querySelectorAll('#tpTypes input').length === 2`));
// 默认条件组3题
await js(`document.getElementById('btnTopicStart').click()`); await sleep(300);
const trQ = await js(`document.getElementById('trProgress').textContent`);
check('进入答题界面', (await js(`!document.getElementById('view-topicrun').classList.contains('hidden')`)), trQ);
check('题目1/3', trQ.includes('1 / 3'), trQ);
// 作答3题
for (let i = 0; i < 3; i++) {
  await js(`(function(){var b=document.querySelector('#trOptions .opt-btn');if(b)b.click();document.getElementById('btnTrSubmit').click();})()`); await sleep(120);
  await js(`document.getElementById('btnTrNext').click()`); await sleep(180);
}
check('进入测评结果', await js(`!document.getElementById('view-topicresult').classList.contains('hidden')`));
check('结果含正确率', (await js(`document.getElementById('trSummary').textContent`)).includes('正确率'));
check('结果含主要知识点与错因', (await js(`document.getElementById('trSummary').textContent`)).includes('错题主要知识点'));
check('逐题回顾有3题', await js(`document.querySelectorAll('#trReviewList .review-item').length === 3`));
check('错题已录入错题本', await js(`(function(){var s=JSON.parse(localStorage.getItem('zhidian_v1'));return Object.keys(s.questions).some(function(k){return (s.questions[k].source||'').indexOf('专题自测')>=0;});})()`));

// 3. 组卷打印
await js(`document.querySelector('[data-tab=home]').click()`); await sleep(150);
await js(`document.getElementById('btnHomePaper').click()`); await sleep(300);
check('组卷界面打开', await js(`!document.getElementById('view-paper').classList.contains('hidden')`));
check('三种逐层展开', await js(`document.querySelectorAll('.cascade-head').length === 3`));
check('四种题型步进器', await js(`document.querySelectorAll('#paperTypeRows .type-row').length === 4`));
await js(`document.getElementById('btnPaperBuild2').click()`); await sleep(300);
check('生成试卷文件卡片', await js(`!!document.getElementById('btnPaperView') && !!document.getElementById('btnPaperDownload') && !!document.getElementById('btnPaperPrint2')`));
check('试卷有题量说明', (await js(`document.getElementById('paperStat2').textContent`)).includes('已生成'));

// 4. 设置页：AI 模式上移 + 技能柜子目录
await js(`document.querySelector('[data-tab=home]').click()`); await sleep(150);
await js(`document.getElementById('btnSettings').click()`); await sleep(250);
check('AI 模式在界面风格之前', await js(`(function(){var a=document.getElementById('aiModeCard');var skins=[].slice.call(document.querySelectorAll('#view-settings .card')).filter(function(c){return (c.querySelector('.card-label')||{}).textContent==='界面风格';})[0];return !!a && !!skins && (a.compareDocumentPosition(skins)&Node.DOCUMENT_POSITION_FOLLOWING)>0;})()`));
check('技能柜归属 AI 模式子目录', await js(`!!document.querySelector('#aiModeCard #skBody')`));
await js(`document.getElementById('btnSkToggle').click()`); await sleep(150);
check('技能柜可展开', await js(`!document.getElementById('skBody').classList.contains('hidden')`));

check('全程无 JS 异常', errors.length === 0, errors);
console.log(`\n本轮改造验证：通过 ${pass} 项` + (fail ? `，失败 ${fail} 项` : '，全部通过'));
try { ws.close(); } catch (e) {}
try { proc.kill(); } catch (e) {}
if (fail) process.exit(1);
