const QUESTIONS_KEY = 'zd_demo_questions_v1';
const SHARES_KEY = 'zd_demo_shares_v1';
const USER_KEY = 'zd_demo_user_v1';

const SEED_QUESTIONS = [
  {
    id: 'q1',
    grade: '高一',
    subject: '数学',
    type: '单选题',
    kp: '一次函数的图像与性质',
    kpId: 'MATH.H1.FUNC.001',
    cause: '概念混淆',
    stem: '已知一次函数 y=kx+b 的图像经过点 (1,3) 和 (2,5)，则 k 的值是？',
    myAnswer: '1',
    answer: '2',
    idea: '我直接把 y=kx 用了，漏掉了 b。',
    analysis: '由两点求斜率：k=(5-3)/(2-1)=2。一次函数中的 b 不影响斜率。',
  },
  {
    id: 'q2',
    grade: '高一',
    subject: '数学',
    type: '单选题',
    kp: '集合的运算',
    kpId: 'MATH.H1.SET.001',
    cause: '审题不清',
    stem: '已知集合 A={1,2,3}，B={2,3,4}，则 A∩B 等于？',
    myAnswer: '{1,2,3,4}',
    answer: '{2,3}',
    idea: '我误以为是并集，把两个集合合在一起了。',
    analysis: '交集取两集合的公共元素，因此 A∩B={2,3}。',
  },
];

function read(key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    return value || fallback;
  } catch (e) {
    return fallback;
  }
}

function write(key, value) {
  try {
    wx.setStorageSync(key, value);
    return true;
  } catch (e) {
    return false;
  }
}

function randomId(prefix) {
  return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function ensureSeed() {
  const questions = read(QUESTIONS_KEY, null);
  if (!questions || !questions.length) {
    write(QUESTIONS_KEY, SEED_QUESTIONS);
    return SEED_QUESTIONS;
  }
  return questions;
}

function listQuestions() {
  return ensureSeed();
}

function getQuestion(id) {
  const found = ensureSeed().filter(function (item) { return item.id === id; });
  return found.length ? found[0] : null;
}

function createShare(questionId) {
  const question = getQuestion(questionId);
  if (!question) return null;
  const share = {
    shareId: randomId('s'),
    token: randomId('t'),
    questionId: questionId,
    createdAt: Date.now(),
  };
  const all = read(SHARES_KEY, {});
  all[share.shareId] = share;
  write(SHARES_KEY, all);
  return share;
}

function getShare(shareId, token) {
  if (!shareId) return null;
  const all = read(SHARES_KEY, {});
  const share = all[shareId];
  if (!share) return null;
  if (token && share.token !== token) return null;
  const question = getQuestion(share.questionId);
  if (!question) return null;
  const result = {};
  Object.keys(question).forEach(function (key) { result[key] = question[key]; });
  result.shareId = share.shareId;
  result.token = share.token;
  return result;
}

function getUser() {
  return read(USER_KEY, null);
}

function ensureUser(openidHint) {
  const existing = getUser();
  if (existing) return existing;
  const openid = openidHint || randomId('demo_openid');
  const suffix = openid.slice(-4).toUpperCase();
  const user = {
    openid: openid,
    defaultNickname: '知点同学·' + suffix,
    nickname: '',
    avatarUrl: '',
    createdAt: Date.now(),
  };
  write(USER_KEY, user);
  return user;
}

function updateUser(patch) {
  const current = ensureUser();
  const next = {};
  Object.keys(current).forEach(function (key) { next[key] = current[key]; });
  Object.keys(patch || {}).forEach(function (key) { next[key] = patch[key]; });
  write(USER_KEY, next);
  return next;
}

module.exports = {
  listQuestions: listQuestions,
  getQuestion: getQuestion,
  createShare: createShare,
  getShare: getShare,
  getUser: getUser,
  ensureUser: ensureUser,
  updateUser: updateUser,
};
