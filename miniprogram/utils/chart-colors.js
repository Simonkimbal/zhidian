// 网页版 data.js 里图表色写成 CSS 变量（var(--ch-xxx)），小程序 canvas 与内联 style 不认。
// 这里按网页版 styles.css 的浅色主题字面值解析，保证两端图表配色一致。
const MAP = {
  'captured': '#694d22', 'ok': '#7e7140', 'ng': '#8f4e44', 'on-bar': '#ffffff',
  'concept': '#6b4b24', 'calc': '#907649', 'read': '#784c26',
  'stuck': '#ab7055', 'unclear': '#645328', 'untagged': '#8b734e', 'formula': '#715435',
};
const DARK = {
  'captured': '#c7a475', 'ok': '#ddce96', 'ng': '#f2a89b', 'on-bar': '#191d24',
  'concept': '#c39d71', 'calc': '#f2d39f', 'read': '#d39e74',
  'stuck': '#f4c5b1', 'unclear': '#bba570', 'untagged': '#eecfa1', 'formula': '#cca67e',
};

function resolve(v, dark) {
  if (typeof v !== 'string') return '#9aa5b1';
  const m = v.match(/^var\(--ch-([a-z-]+)\)$/);
  if (!m) return v;
  const table = dark ? DARK : MAP;
  return table[m[1]] || '#9aa5b1';
}

module.exports = { resolve, MAP, DARK };
