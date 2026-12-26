/* 知点 · 页面共享存储
 * 五个演示页共用同一份 localStorage 数据（key 与 datasource.STORE_KEY 一致），
 * 首次打开注入 seed.js 的种子数据；提供重置演示数据入口。
 * 纯浏览器模块，不参与 Node 测试（test-ui.mjs 自带 localStorage mock）。
 */
(function (root) {
  'use strict';
  var SEED = root.ZD_SEED;
  var KEY = (SEED && SEED.KEY) || 'zhidian_source_v1';

  function ls() {
    try {
      if (typeof localStorage !== 'undefined') {
        var t = '__zd_probe__';
        localStorage.setItem(t, '1');
        localStorage.removeItem(t);
        return localStorage;
      }
    } catch (e) {}
    // 无 localStorage（非浏览器）时用内存兜底，保证模块不报错
    var m = {};
    return {
      getItem: function (k) { return k in m ? m[k] : null; },
      setItem: function (k, v) { m[k] = String(v); },
      removeItem: function (k) { delete m[k]; }
    };
  }

  var storage = ls();

  // 返回一个符合 LocalDataSource 构造参数的 store 对象
  function get() { return storage; }

  // 若当前 key 为空，注入种子数据；已存在则不覆盖（保留用户操作）
  function ensureSeed() {
    var raw = storage.getItem(KEY);
    if (!raw) {
      if (!SEED) return false;
      storage.setItem(KEY, JSON.stringify(SEED.build()));
      return true;
    }
    return false;
  }

  // 重置：清空后重新注入种子，返回新快照
  function reset() {
    storage.removeItem(KEY);
    if (SEED) storage.setItem(KEY, JSON.stringify(SEED.build()));
    return SEED ? JSON.parse(storage.getItem(KEY)) : null;
  }

  function snapshot() {
    var raw = storage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  }

  root.ZD_SHARED_STORE = { get: get, ensureSeed: ensureSeed, reset: reset, snapshot: snapshot, KEY: KEY };
})(typeof globalThis !== 'undefined' ? globalThis : this);
