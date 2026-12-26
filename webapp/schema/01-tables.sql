-- 知点 · 云数据库表结构 v1
-- 基于前期 phase2-plan 的 4 表草稿扩展为 9 表
-- 约定：owner_id TEXT DEFAULT auth.uid()，前端一律不传 owner；RLS 是安全边界
-- 注意：auth.uid() 返回 text，列类型必须 TEXT

-- 1. 用户资料与设置（前期 zd_profile 扩展匿名身份、区域、年级）
CREATE TABLE IF NOT EXISTS zd_profile (
  owner_id TEXT PRIMARY KEY DEFAULT auth.uid(),
  display_name TEXT,                 -- 注册时自主命名昵称（公开榜显示）
  name_changed BOOLEAN DEFAULT false, -- 昵称限改一次（防身份 churn 刷榜）
  system_code TEXT,                  -- 系统唯一代号，不关联学校/真名
  code_changed BOOLEAN DEFAULT false, -- 代号限改一次
  region_country TEXT,
  region_province TEXT,
  region_city TEXT,
  region_district TEXT,              -- 四级区域，默认展示区级
  grade TEXT,                        -- 年级（榜单分层）
  role TEXT DEFAULT 'child',         -- child / parent
  guardian_consent BOOLEAN DEFAULT false, -- 未成年人监护人同意
  settings JSONB DEFAULT '{}',       -- theme/skin/motion/contrast（去掉 aiMode）
  custom_causes JSONB DEFAULT '[]',  -- 最近优先、去重、上限100
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- 2. 题目快照（前期 zd_questions + source_platform）
CREATE TABLE IF NOT EXISTS zd_questions (
  id TEXT PRIMARY KEY,               -- qid
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  kp TEXT,                           -- 知识点 id（内置/自建兼容）
  subject TEXT,
  grade TEXT,
  type TEXT,                         -- 选择/多选/填空/解答/证明
  diff TEXT,
  stem TEXT NOT NULL,
  options JSONB,
  answer TEXT,
  turn TEXT,                         -- 关键转折
  analysis TEXT,
  hints JSONB DEFAULT '[]',
  key_step JSONB,                    -- {prompt, kw[]}；kw 缺失要有兜底
  key_points JSONB,                  -- [{k,kw[]}] 或 null
  annotations JSONB DEFAULT '[]',    -- 圈画白名单结果（原文命中校验后）
  diagnosis JSONB DEFAULT '{"cue":"","selfTest":""}', -- 线索栏（主观题留空）
  figure_key TEXT,                   -- FIG-<qid> 单题图
  page_figure_key TEXT,              -- PAGE-<qid> 整页留档
  practice_of TEXT,                  -- 变式题来源
  q_type TEXT DEFAULT 'wrong',       -- wrong 错题 / good 好题
  source_role TEXT,                  -- child 自主 / parent 补位
  source_platform TEXT,              -- 来自哪个外部 AI 平台
  captured_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 3. append-only 事件流（前期 zd_events + 新字段）
-- 只建 SELECT/INSERT，不建 UPDATE/DELETE，从数据库层锁死不可改写
CREATE TABLE IF NOT EXISTS zd_events (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  t TIMESTAMPTZ DEFAULT now(),       -- 服务端时间戳，前端 Date.now() 不可信
  e TEXT NOT NULL,                   -- 事件类型
  qid TEXT,
  kp TEXT,
  cause TEXT,
  sub TEXT,
  ok BOOLEAN,
  text TEXT,
  source_platform TEXT,              -- 来源平台
  source_role TEXT,                  -- 录入角色
  confirm_latency INT,               -- 回流确认耗时(ms)，>10000 视为交互失败
  payload JSONB DEFAULT '{}',        -- 扩展字段
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_zd_events_owner_t ON zd_events(owner_id, t DESC);
CREATE INDEX IF NOT EXISTS idx_zd_events_owner_e ON zd_events(owner_id, e);

-- 4. 图片/媒体引用（前期 zd_media；对象存储路径，不存 dataURL）
CREATE TABLE IF NOT EXISTS zd_media (
  key TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  qid TEXT,
  kind TEXT,                         -- figure / page / answer
  storage_path TEXT NOT NULL,        -- 对象存储路径
  compress_level INT,                -- 压缩级别（1600/1280/1024/800）
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 5. 知识点（前期 KNOWLEDGE + KP_LEAVES + knowledgeExt 合并）
CREATE TABLE IF NOT EXISTS zd_knowledge (
  id TEXT PRIMARY KEY,               -- 内置 id 或 <学科>.CUSTOM.<n>
  owner_id TEXT,                     -- 内置节点 owner 为 null（全局共享）；自建为具体用户
  name TEXT NOT NULL,
  parent TEXT,
  grade TEXT,
  subject TEXT,
  diff INT,
  pre JSONB DEFAULT '[]',            -- 前置知识点 id 数组
  unit TEXT,
  leaf BOOLEAN DEFAULT false,
  custom BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- 6. 好友关系（新建：备注仅自己可见）
CREATE TABLE IF NOT EXISTS zd_friends (
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  friend_uid TEXT NOT NULL,
  my_remark TEXT,                    -- 我给对方的备注，仅自己可见、可随时改
  created_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (owner_id, friend_uid)
);

-- 7. 讲题留痕（新建：同伴费曼闭环）
CREATE TABLE IF NOT EXISTS zd_explain (
  id TEXT PRIMARY KEY,
  qid TEXT NOT NULL,
  asker_uid TEXT NOT NULL,
  explainer_uid TEXT,
  status TEXT DEFAULT 'pending',     -- pending/claimed/explaining/confirmed/needs_reredo
  content TEXT,                      -- 讲解内容（第一版文字，不做录音）
  confirmed_ok BOOLEAN,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_zd_explain_qid ON zd_explain(qid, status);

-- 8. 榜单结算（新建：五维独立赛道）
CREATE TABLE IF NOT EXISTS zd_rank (
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  season TEXT NOT NULL,              -- 赛季标识
  dimension TEXT NOT NULL,           -- 战力/装备/伙伴/公会/副本
  score NUMERIC DEFAULT 0,           -- 有效行为量 × 质量系数
  rank INT,
  region_level TEXT DEFAULT 'district', -- district/city/province/national
  reward JSONB DEFAULT '{}',         -- 头像/框/称号/主页
  settled_at TIMESTAMPTZ,
  PRIMARY KEY (owner_id, season, dimension, region_level)
);

-- 9. 技能柜（新建：AI 工具/skill 沉淀）
CREATE TABLE IF NOT EXISTS zd_skills (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT auth.uid(),
  type TEXT,                         -- 工具/提示词/自蒸馏skill
  scene TEXT,                        -- 适用场景
  usage TEXT,                        -- 使用说明
  effect TEXT,                       -- 效果分析
  recommend TEXT,                    -- 推荐语
  ref_method TEXT,                   -- 引用方式
  source_declared BOOLEAN DEFAULT false, -- 是否标注来源
  status TEXT DEFAULT 'pending',     -- pending/approved/rejected/offline
  adopt_count INT DEFAULT 0,
  call_count INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);
