/* 第四阶段验证：身份/好友备注 + 同伴讲题闭环 */
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const identity = require('../src/identity.js');
const explain = require('../src/explain.js');
const redo = require('../src/redo.js');
const { LocalDataSource } = require('../src/datasource.js');

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; } else { fail++; console.log('FAIL', name, detail !== undefined ? JSON.stringify(detail) : ''); }
}
const store = () => ({ getItem: () => null, setItem: () => {}, removeItem: () => {} });

// ---------- 1. 身份与备注 ----------
const src = new LocalDataSource(store());
await src.init();
const idApi = identity.createIdentity(src, { rnd: () => 0.5 });

const bad = await idApi.register('育才中学张三', { role: 'child' });
check('昵称含可识别信息被拒', bad.ok === false && bad.reason === 'IDENTIFIABLE', bad);
const reg = await idApi.register('追风少年', { role: 'child', grade: '六年级' });
check('注册成功', reg.ok === true, reg);
check('系统代号匿名格式', /^ZD-[A-Z0-9]{4}-\d{2}$/.test(reg.profile.system_code), reg.profile.system_code);
const dup = await idApi.register('另一个名字', {});
check('重复注册被拒', dup.ok === false && dup.reason === 'ALREADY_REGISTERED');
const renamed = await idApi.rename('追风少年2', {});
check('昵称限改一次（首次成功）', renamed.ok === true, renamed);
const renameAgain = await idApi.rename('追风少年3', {});
check('昵称第二次修改被拒', renameAgain.ok === false && renameAgain.reason === 'RENAME_LOCKED');

// 添加好友 + 互设备注
await idApi.addFriend('U-B', '同桌小美');
await idApi.addFriend('U-C', '');
check('备注可设置', (await src.getFriends())['U-B'].remark === '同桌小美');
await idApi.setRemark('U-B', '小美同学');
check('备注可随时修改', (await src.getFriends())['U-B'].remark === '小美同学');

const target = { uid: 'U-B', display_name: '风一样的你', system_code: 'ZD-ABCD-12' };
const pub = await idApi.displayName(target, 'public');
check('公开榜用匿名昵称不用备注', pub.name === '风一样的你' && pub.viaRemark === false, pub);
const fam = await idApi.displayName(target, 'familiar');
check('熟人圈用备注优先', fam.name === '小美同学' && fam.viaRemark === true, fam);
const noRemark = await idApi.displayName({ uid: 'U-C', display_name: '路人', system_code: 'ZD-XXXX-99' }, 'familiar');
check('未设备注回退昵称', noRemark.name === '路人' && noRemark.viaRemark === false, noRemark);

const batch = await idApi.displayNames([target, { uid: 'U-C', display_name: '路人', system_code: 'ZD-XXXX-99' }], 'familiar');
check('批量展示名备注生效', batch[0].name === '小美同学' && batch[1].name === '路人', batch);
const batchPub = await idApi.displayNames([target], 'public');
check('批量公开榜不泄露备注', batchPub[0].name === '风一样的你' && !batchPub[0].viaRemark, batchPub);

await idApi.setPrivacy({ hideExactRegion: true, disableRegionRank: false });
const settings = (await src.getProfile()).settings || {};
check('隐私开关写入 settings', settings.hideExactRegion === true && settings.disableRegionRank === false, settings);

// ---------- 2. 讲题提示阶梯 ----------
const exApi = explain.createExplain(src, {});
const q = { id: 'Q1', kp: 'K1', figureKey: 'FIG-Q1' };
const h1 = exApi.nextHint({}, 0, q);
check('第1级提示不带图', h1.level === 1 && h1.withFigure === false && h1.done === false, h1);
const h2 = exApi.nextHint({}, 1, q);
check('第2级提示不带图', h2.level === 2 && h2.withFigure === false && h2.done === false, h2);
const h3 = exApi.nextHint({}, 2, q);
check('第3级完整思路才带图且不直接给答案', h3.level === 3 && h3.withFigure === true && h3.done === true && !/答案/.test(h3.text), h3);

// ---------- 3. 讲题状态机 ----------
const asker = 'U-A', helper = 'U-B';
const asked = await exApi.ask('Q1', asker, { now: 1000 });
check('发起提问成功', asked.ok === true && asked.explain.status === 'pending', asked);
const claimed = await exApi.claim(asked.explain.id, helper, { now: 1100 });
check('同学认领成功', claimed.ok === true && claimed.explain.status === 'claimed', claimed);
const dupClaim = await exApi.claim(asked.explain.id, helper, { now: 1150 });
check('同一人重复认领被拒', dupClaim.ok === false && dupClaim.reason === 'DUPLICATE_CLAIM', dupClaim);
const wrongStateConfirm = await exApi.confirm(asked.explain.id, asker, true, { now: 1200 });
check('未讲解不能确认讲清', wrongStateConfirm.ok === false && wrongStateConfirm.reason === 'BAD_STATE', wrongStateConfirm);
const stepped = await exApi.explainStep(asked.explain.id, '先移项再计算', { now: 1300 });
check('提交讲解进入讲解中', stepped.ok === true && stepped.explain.status === 'explaining', stepped);
const notAsker = await exApi.confirm(asked.explain.id, helper, true, { now: 1400 });
check('非提问者不能确认', notAsker.ok === false && notAsker.reason === 'NOT_ASKER', notAsker);
const needRedo = await exApi.confirm(asked.explain.id, asker, false, { now: 1500 });
check('未听懂进入需重讲', needRedo.ok === false || needRedo.explain.status === 'needs_reredo', needRedo);

// 重新讲解再确认
await exApi.explainStep(asked.explain.id, '换一种讲法：两边同时减1', { now: 1600 });
const confirmed = await exApi.confirm(asked.explain.id, asker, true, { now: 1700 });
check('听懂确认后已讲清', confirmed.ok === true && confirmed.explain.status === 'confirmed', confirmed);
const afterConfirm = await exApi.explainStep(asked.explain.id, '再补充', { now: 1800 });
check('已讲清不可再改状态', afterConfirm.ok === false && afterConfirm.reason === 'BAD_STATE', afterConfirm);

// ---------- 4. 讲后独立重做 ----------
const redoApi = redo.createRedo(src);
const qFull = { id: 'Q1', kp: 'K1', type: '选择', keyStep: { kw: ['x=1'] } };
const redoOk = await redoApi.submit(qFull, '所以 x=1', { now: 2000 });
const afterOk = await exApi.afterRedo(asked.explain.id, redoOk, { now: 2100 });
check('讲后独立重做成功留痕', afterOk.ok === true && afterOk.independentOk === true, afterOk);
check('独立重做事件写入', (await src.getEvents()).some(e => e.e === 'skill_used' && e.payload.ok === true));

// 未确认讲清不能记独立重做
const ask2 = await exApi.ask('Q2', asker, { now: 2200 });
const afterBad = await exApi.afterRedo(ask2.explain.id, redoOk, { now: 2300 });
check('未确认讲清不能记独立重做', afterBad.ok === false && afterBad.reason === 'NOT_CONFIRMED', afterBad);

// ---------- 5. 公会贡献（需确认、去重）----------
const guild = await exApi.guildScore();
check('公会统计发起数', guild.asked === 2, guild);
check('公会只算讲清的', guild.confirmed === 1, guild);
check('公会有效贡献去重', guild.effective === 1, guild);
check('公会讲清率计算', guild.rate === 50, guild);

// 讲题事件可追溯
const evs = await src.getEvents();
check('提问/认领/讲清事件齐全',
  evs.some(e => e.e === 'question_shared') &&
  evs.some(e => e.e === 'explain_claimed') &&
  evs.some(e => e.e === 'explained_ok'), evs.map(e => e.e));

console.log(`\n第四阶段：通过 ${pass} 项` + (fail ? `，失败 ${fail} 项` : '，全部通过'));
if (fail) process.exit(1);
