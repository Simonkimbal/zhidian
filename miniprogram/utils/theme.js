// 知点小程序 · 皮肤主题（对齐网页版 6 套皮肤 + 明暗模式 token）
const store = require('./store');

// 每套皮肤：底色 / 卡片 / 主色 / 文字 / 次要文字 / 分割线 / 标签底 / 导航底
const THEMES = {
  paper:      { name: '纸卷', bg: '#f7f7f5', card: '#fffefa', primary: '#a3671c', accent: '#1b2026', text: '#1b2026', muted: '#8a8578', line: '#e8e3d6', tagBg: '#f3ede2', navBg: '#fffefa', swatch: ['#f7f7f5', '#1b2026', '#a3671c'], sub: '冷灰 · 琥珀' },
  ranked:     { name: '段位', bg: '#0e1515', card: '#162020', primary: '#2fd6a8', accent: '#e8f3f0', text: '#e8f3f0', muted: '#8fa8a0', line: '#263634', tagBg: '#1b2b28', navBg: '#162020', swatch: ['#0e1515', '#e8f3f0', '#2fd6a8'], sub: '深墨 · 荧光青' },
  specimen:   { name: '标本', bg: '#f7f8f5', card: '#ffffff', primary: '#2f6b4f', accent: '#1c2b24', text: '#1c2b24', muted: '#7d8a82', line: '#dfe7e1', tagBg: '#e8f1ea', navBg: '#ffffff', swatch: ['#f7f8f5', '#1c2b24', '#2f6b4f'], sub: '冷白 · 墨绿' },
  store:      { name: '便利店', bg: '#fbfaf6', card: '#ffffff', primary: '#d8562f', accent: '#23211c', text: '#23211c', muted: '#8b857a', line: '#ebe5d8', tagBg: '#f8ece4', navBg: '#ffffff', swatch: ['#fbfaf6', '#23211c', '#d8562f'], sub: '暖白 · 橘红' },
  nightshift: { name: '夜航', bg: '#121722', card: '#1a2230', primary: '#e3a259', accent: '#e8ecf3', text: '#e8ecf3', muted: '#93a0b4', line: '#2b3546', tagBg: '#26303f', navBg: '#1a2230', swatch: ['#121722', '#e8ecf3', '#e3a259'], sub: '蓝黑 · 暖橙' },
  sticker:    { name: '手账', bg: '#faf7f3', card: '#fffdf9', primary: '#9c3f7a', accent: '#2e2430', text: '#2e2430', muted: '#928a8e', line: '#ece2e6', tagBg: '#f5e6ef', navBg: '#fffdf9', swatch: ['#faf7f3', '#2e2430', '#9c3f7a'], sub: '奶油 · 玫紫' },
};

function current() {
  const s = store.getState();
  const key = (s.settings && s.settings.skin) || 'paper';
  return THEMES[key] || THEMES.paper;
}

// 明暗模式：dark 覆盖时反转底色与文字（跟随网页版 auto/light/dark）
function applyMode(t, mode) {
  let bg = t.bg, card = t.card, text = t.text, muted = t.muted, line = t.line, navBg = t.navBg;
  const cur = (mode === 'auto' || !mode) ? t.swatch[0] : mode;
  const darklike = cur === 'dark' || (mode === 'auto' && ['ranked', 'nightshift'].indexOf((store.getState().settings || {}).skin) >= 0);
  if (mode === 'dark' || darklike) {
    bg = '#0f141a'; card = '#1b222b'; text = '#e8ecf3'; muted = '#93a0b4'; line = '#2b3546'; navBg = '#1b222b';
  } else if (mode === 'light') {
    bg = t.bg; card = t.card; text = t.text; muted = t.muted; line = t.line; navBg = t.navBg;
  }
  return { bg, card, text, muted, line, navBg };
}

function rootStyle() {
  const s = store.getState();
  const t = current();
  const m = applyMode(t, (s.settings || {}).mode);
  return [
    '--zd-bg:' + m.bg,
    '--zd-card:' + m.card,
    '--zd-primary:' + t.primary,
    '--zd-accent:' + t.accent,
    '--zd-text:' + m.text,
    '--zd-muted:' + m.muted,
    '--zd-line:' + m.line,
    '--zd-tagbg:' + t.tagBg,
    '--zd-navbg:' + m.navBg,
  ].join(';');
}

function isDark() {
  const s = store.getState();
  const mode = (s.settings || {}).mode;
  return mode === 'dark' || ['ranked', 'nightshift'].indexOf((s.settings || {}).skin) >= 0;
}

module.exports = { THEMES, current, rootStyle, isDark };
