/* 知点 · 学习搭子（通讯录 / 一对一 / 群聊 / 任务大厅）——前端演示数据
 * 数据存 localStorage key='zd_social_v1'，与题目数据隔离，不进事件流。
 * 供错题详情「发起解题任务」与测验 tab「学习搭子」共用。
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.ZD_SOCIAL = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var KEY = 'zd_social_v1';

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

  function seed() {
    var now = Date.now();
    return {
      me: { uid: 'U-A', name: '追风少年', code: 'ZD-AAAA-01' },
      friends: [
        { uid: 'U-B', name: '同桌小美', code: 'ZD-BBBB-02', online: true, note: '同桌' },
        { uid: 'U-C', name: '夜航星', code: 'ZD-CCCC-03', online: true, note: '同班' },
        { uid: 'U-D', name: '刷题机器', code: 'ZD-DDDD-04', online: false, note: '学长' },
        { uid: 'U-E', name: '小满', code: 'ZD-EEEE-05', online: true, note: '邻居' }
      ],
      groups: [
        { id: 'G1', name: '高一数学互助群', members: ['U-A', 'U-B', 'U-C', 'U-D'],
          notice: '今晚 8 点讲函数最值，欢迎提问' },
        { id: 'G2', name: '周末刷题小队', members: ['U-A', 'U-E', 'U-C'],
          notice: '本周目标：各做 20 道错题重做' }
      ],
      // 一对一会话：uid -> [{from,text,t,type}]
      chats: {
        'U-B': [
          { from: 'U-B', text: '这道二次函数最值我也卡过，用配方法就行', t: now - 3600000 },
          { from: 'U-A', text: '谢谢！我试试', t: now - 3500000 }
        ],
        'U-C': [{ from: 'U-C', text: '昨天那道三角函数你会了吗？', t: now - 7200000 }]
      },
      groupChats: {
        'G1': [
          { from: 'U-D', text: '函数最值的三种方法整理好了，晚点发群里', t: now - 1800000 },
          { from: 'U-B', text: '太好了，我正需要', t: now - 1700000 }
        ]
      },
      // 任务大厅：公开解题求助
      hall: [
        { id: 'T1', asker: 'U-C', askerName: '夜航星', stem: '正弦定理这道题，已知两边和其中一边的对角，怎么判断解的个数？',
          note: '我画了图但还是不确定', reward: 5, helpers: ['U-D'], status: 'open', t: now - 2000000 },
        { id: 'T2', asker: 'U-E', askerName: '小满', stem: '复数除法为什么要乘共轭？',
          note: '', reward: 3, helpers: [], status: 'open', t: now - 1000000 }
      ],
      // 我发起的任务
      myTasks: []
    };
  }

  function load() {
    var raw = storage.getItem(KEY);
    if (!raw) { var s = seed(); storage.setItem(KEY, JSON.stringify(s)); return s; }
    try { return JSON.parse(raw); } catch (e) { var s2 = seed(); storage.setItem(KEY, JSON.stringify(s2)); return s2; }
  }
  function save(data) { storage.setItem(KEY, JSON.stringify(data)); return data; }
  function reset() { storage.removeItem(KEY); return load(); }

  function sendChat(peerUid, text) {
    var d = load();
    (d.chats[peerUid] = d.chats[peerUid] || []).push({ from: d.me.uid, text: String(text || ''), t: Date.now() });
    // 演示：对方自动回一句
    (d.chats[peerUid]).push({ from: peerUid, text: '收到，我看看这道题～', t: Date.now() + 1 });
    save(d); return d.chats[peerUid];
  }
  function sendGroupChat(groupId, text) {
    var d = load();
    (d.groupChats[groupId] = d.groupChats[groupId] || []).push({ from: d.me.uid, text: String(text || ''), t: Date.now() });
    save(d); return d.groupChats[groupId];
  }
  function askFriend(friendUid, question, note) {
    var d = load();
    var task = { id: 'Q' + Date.now(), to: friendUid, question: question, note: note || '',
      status: 'pending', t: Date.now() };
    d.myTasks.push(task);
    (d.chats[friendUid] = d.chats[friendUid] || []).push({
      from: d.me.uid, text: '[解题任务] ' + question + (note ? '\n' + note : ''), t: Date.now(), type: 'task' });
    save(d); return task;
  }
  function publishHall(question, note) {
    var d = load();
    var task = { id: 'H' + Date.now(), asker: d.me.uid, askerName: d.me.name, stem: question,
      note: note || '', reward: 0, helpers: [], status: 'open', t: Date.now() };
    d.hall.unshift(task);
    d.myTasks.push({ id: task.id, to: 'hall', question: question, note: note || '', status: 'pending', t: Date.now() });
    save(d); return task;
  }
  function helpTask(id) {
    var d = load();
    var t = d.hall.filter(function (x) { return x.id === id; })[0];
    if (!t) return null;
    if (t.helpers.indexOf(d.me.uid) < 0) t.helpers.push(d.me.uid);
    save(d); return t;
  }
  function friendName(uid) {
    var d = load();
    if (uid === d.me.uid) return d.me.name;
    var f = d.friends.filter(function (x) { return x.uid === uid; })[0];
    return f ? f.name : '匿名同学';
  }

  return { KEY: KEY, seed: seed, load: load, save: save, reset: reset,
    sendChat: sendChat, sendGroupChat: sendGroupChat, askFriend: askFriend,
    publishHall: publishHall, helpTask: helpTask, friendName: friendName };
});
