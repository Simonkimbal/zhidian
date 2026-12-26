/* 测试环境：用 vm 加载核心纯函数 core.js + data.js（不经修改），
 * 提供 window.ZD_DATA / window.ZD / localStorage。
 * 目的：验证换源后调用的仍是同一套纯函数实现。 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

// 纯函数本体就在 webapp/app/ 下，与主应用共用同一份文件
const CORE_DIR = path.resolve(__dirname, '..', 'app');

function makeMemoryStorage() {
  const m = {};
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: (k) => { delete m[k]; },
    _raw: m
  };
}

function loadCore(storage) {
  const win = {};
  const sandbox = {
    window: win,
    localStorage: storage || makeMemoryStorage(),
    console,
    Date,
    Math,
    JSON,
    setTimeout,
    clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  // 先加载 data.js（挂 window.ZD_DATA），再加载 core.js（挂 window.ZD）
  const dataSrc = fs.readFileSync(path.join(CORE_DIR, 'data.js'), 'utf8');
  vm.runInContext(dataSrc, sandbox, { filename: 'data.js' });
  const coreSrc = fs.readFileSync(path.join(CORE_DIR, 'core.js'), 'utf8');
  vm.runInContext(coreSrc, sandbox, { filename: 'core.js' });

  return { win, ZD: win.ZD, DATA: win.ZD_DATA, sandbox };
}

module.exports = { loadCore, makeMemoryStorage };
