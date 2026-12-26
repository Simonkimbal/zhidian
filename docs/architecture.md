# 架构与数据模型

## 1. 分层

```
端（小程序 / Web）
  │  业务页面只调用 store / datasource 的统一接口
  ▼
数据源适配层（同接口双实现）
  ├─ LocalDataSource    localStorage / wx.storage（无存储时内存兜底）
  └─ CloudDataSource    云数据库（supabase-js 风格），前端不传 owner_id
  ▼
派生层（纯函数，无副作用）
  ├─ 学情：subjectOverview / questionDetail / wrongbook / kpDailySeries
  │        streakStats / kpCausePie / kpStatus / homeStats / masteredKps
  └─ 榜单：rankSources（五赛道全部由事件流直接算出）
  ▼
AI 引擎（双通道）
  ├─ 自带 API Key（OpenAI 兼容，非流式）
  └─ WorkBuddy 免密钥网关（需登录）
  识别链 / 求解链 / 圈画链，逐级降级，单模型 15 s 超时
```

**关键取舍**

- **云端为准 + 本地缓存 + 一键导出**：清缓存不丢数据，断网还能改。
- **不重写派生算法**：Web 的 `core.js` 纯函数被 `webapp/src/derived.js` 原样调用，只换数据源；小程序端按同一口径移植。所以同一份事件流在两端会得到同样的热力图、掌握度与榜单。
- **事件流 append-only**：`zd_events` 在数据库层只建 SELECT / INSERT 权限，不允许 UPDATE / DELETE。所有「改错因、改知识点、重做、讲题」都是追加一条事件，派生层再重算。

## 2. 九张表

| 表 | 角色 | 要点 |
| --- | --- | --- |
| `zd_profile` | 档案与偏好 | `display_name`（昵称，限改一次）+ `system_code`（代号，不可改）+ 四级区域 + 年级 + `role`（child/parent）+ `guardian_consent`（监护人同意）+ `settings`（主题/无障碍）+ `custom_causes`（自定义错因，上限 100） |
| `zd_questions` | 题目 | 题干 / 选项 / 答案 / 关键转折 / 解析 / `hints` / `key_step{prompt,kw[]}` / `key_points` / `annotations`（圈画白名单结果）/ `diagnosis{cue,selfTest}` / `figure_key` / `page_figure_key` / `q_type`（wrong / good）/ 来源平台与角色 |
| `zd_events` | 事件流 | `t` 用服务端 `now()`；`e` 为事件类型；`confirm_latency` 记录回流确认耗时（>10 s 视为交互失败）；`payload` 存扩展字段；**只增不改** |
| `zd_media` | 媒体 | `key`（FIG-… / PAGE-…）、`kind`（figure / page / answer）、`storage_path`、`compress_level` |
| `zd_knowledge` | 知识点树 | 内置节点 `owner_id` 为 null（全局只读），自建节点 `id` 形如 `<学科>.CUSTOM.<n>`；`parent` / `unit` / `grade` / `leaf` / `pre[]`（先修） |
| `zd_friends` | 好友关系与备注 | 备注是**单向**的：我给的备注只有我看得见 |
| `zd_explain` | 讲题会话 | 状态机字段 + 提问者/讲解者 + 是否讲清 + 讲后是否独立做对 |
| `zd_rank` | 榜单快照 | 按赛道 / 区域 / 周期聚合的结果 |
| `zd_skills` | AI 技能柜 | 卡片字段 + 审核状态 + 三级计分计数 + `offline` 标记 |

DDL 见 `webapp/schema/01-tables.sql`，行级安全策略见 `webapp/schema/02-rls.sql`。

## 3. 行级安全（RLS）

- 私有表（profile / questions / events / media / friends / explain）：四类策略，读写都限定 `owner_id = auth.uid()`。
- `zd_events`：只建 SELECT 与 INSERT，**数据库层锁死 append-only**。
- `zd_knowledge`：内置节点全局可读；自建节点仅本人可读。
- `zd_friends`：备注只能被写入者本人读到；对方看不到我给他的备注。
- `zd_explain`：讲题问答仅双方可见。
- 前端**永远不传 owner_id**：由 `DEFAULT auth.uid()` + RLS 保证隔离，避免越权读写。

## 4. 回流契约（外部 AI → 知点）

```
外部平台回答（粘贴 / 截图）
   │
   ▼  LLM 固定模板规整（带图时强制「以图为准」）
extractJson → normalizeQuestion / normalizeDetected
   │
   ▼  白名单闸门
   ├─ 类别枚举校验
   ├─ 圈画 text 必须在题干原文 indexOf 命中，否则丢弃
   ├─ 重叠丢弃、长度夹紧
   └─ 主观题 cue / selfTest 留空；识别模式 answer / turn / analysis 留空
   │
   ▼
结构化预览 → 选错因 → 一键确认 → 追加事件 → 入库
```

**判分**用确定性关键词规则（`gradeKeyStep`），不交给 AI；`key_step.kw` 缺失时兜底为空数组并给出 `NO_RUBRIC` 告警，绝不让一次提交无响应。

## 5. 掌握度与计分

- 掌握：**连续三次答对**，答错清零（`MASTER_TIMES = 3`）。由事件流按时间遍历计算，不是字段覆盖。
- 赛道计分：`量 × 质`，各赛道各自的质因子见 `docs/features.md` 第 7 节。
- 技能柜：1 / 3 / 5 三级，Jaccard ≥ 0.8 去重。

## 6. 隐私边界（设计上就断掉的路）

1. **公开榜只读昵称 + 代号**：`displayName()` 在榜单上下文里根本不查备注表。
2. **备注单向**：写入方是自己时才能读；别人的备注不会显形。
3. **昵称合规**：含真名、学校、班级等可识别信息的昵称直接拒收；昵称限改一次、代号不可改，防身份 churn 刷榜。
4. **区域最小粒度到「区」+ 年级**，可隐藏精确区域、可关闭区域榜。
5. **密钥不进云**：自带 API Key 只存本机独立键（`zd_custom_ai_v1`），云同步负载前强制剔除 `settings.customAi`。

## 7. 双端一致性

- 小程序是主载体（微信内分享入口），Web 是深度工作台；两端共用同一套 9 表模型与事件语义。
- 小程序端不支持的 WXSS 表达式（`.slice()/.indexOf()/?.`）一律在 JS 里预计算；输入项统一 88rpx 高、`box-sizing: border-box`。
- 展示层同口径：热力图右侧预留 24px 给月份标签、图例两列、线索栏标题与内容同号。
