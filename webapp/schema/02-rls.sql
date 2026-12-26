-- 知点 · 行级安全（RLS）策略
-- 范式源自前期 phase2-plan：owner_id = auth.uid()，前端不传 owner
-- 执行顺序：先 DROP POLICY IF EXISTS，再 CREATE；auth.uid() 返回 text，列类型 TEXT

-- ============ 私有表：profile / questions / media / skills / rank ============
-- 这四张表用户只能读写自己的数据

-- zd_profile
ALTER TABLE zd_profile ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_profile TO authenticated, anon;
DROP POLICY IF EXISTS zd_profile_read ON zd_profile;
CREATE POLICY zd_profile_read ON zd_profile FOR SELECT TO authenticated, anon USING (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_profile_ins ON zd_profile;
CREATE POLICY zd_profile_ins ON zd_profile FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_profile_upd ON zd_profile;
CREATE POLICY zd_profile_upd ON zd_profile FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_profile_del ON zd_profile;
CREATE POLICY zd_profile_del ON zd_profile FOR DELETE TO authenticated, anon USING (owner_id = auth.uid());

-- zd_questions
ALTER TABLE zd_questions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_questions TO authenticated, anon;
DROP POLICY IF EXISTS zd_questions_read ON zd_questions;
CREATE POLICY zd_questions_read ON zd_questions FOR SELECT TO authenticated, anon USING (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_questions_ins ON zd_questions;
CREATE POLICY zd_questions_ins ON zd_questions FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_questions_upd ON zd_questions;
CREATE POLICY zd_questions_upd ON zd_questions FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_questions_del ON zd_questions;
CREATE POLICY zd_questions_del ON zd_questions FOR DELETE TO authenticated, anon USING (owner_id = auth.uid());

-- zd_media
ALTER TABLE zd_media ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_media TO authenticated, anon;
DROP POLICY IF EXISTS zd_media_read ON zd_media;
CREATE POLICY zd_media_read ON zd_media FOR SELECT TO authenticated, anon USING (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_media_ins ON zd_media;
CREATE POLICY zd_media_ins ON zd_media FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_media_upd ON zd_media;
CREATE POLICY zd_media_upd ON zd_media FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_media_del ON zd_media;
CREATE POLICY zd_media_del ON zd_media FOR DELETE TO authenticated, anon USING (owner_id = auth.uid());

-- zd_skills：技能卡属个人，但已上架的可被他人读取（参考技能柜需求）
ALTER TABLE zd_skills ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_skills TO authenticated, anon;
DROP POLICY IF EXISTS zd_skills_read ON zd_skills;
CREATE POLICY zd_skills_read ON zd_skills FOR SELECT TO authenticated, anon
  USING (owner_id = auth.uid() OR status = 'approved');
DROP POLICY IF EXISTS zd_skills_ins ON zd_skills;
CREATE POLICY zd_skills_ins ON zd_skills FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_skills_upd ON zd_skills;
CREATE POLICY zd_skills_upd ON zd_skills FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_skills_del ON zd_skills;
CREATE POLICY zd_skills_del ON zd_skills FOR DELETE TO authenticated, anon USING (owner_id = auth.uid());

-- zd_rank：自己的战绩可读写，榜单聚合由服务端视图提供
ALTER TABLE zd_rank ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_rank TO authenticated, anon;
DROP POLICY IF EXISTS zd_rank_read ON zd_rank;
CREATE POLICY zd_rank_read ON zd_rank FOR SELECT TO authenticated, anon USING (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_rank_ins ON zd_rank;
CREATE POLICY zd_rank_ins ON zd_rank FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_rank_upd ON zd_rank;
CREATE POLICY zd_rank_upd ON zd_rank FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());

-- ============ append-only 事件流：只 SELECT + INSERT，数据库层锁死不可改写 ============
ALTER TABLE zd_events ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON TABLE public.zd_events TO authenticated, anon;
-- 刻意不 GRANT UPDATE/DELETE，也没有对应 POLICY
DROP POLICY IF EXISTS zd_events_read ON zd_events;
CREATE POLICY zd_events_read ON zd_events FOR SELECT TO authenticated, anon USING (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_events_ins ON zd_events;
CREATE POLICY zd_events_ins ON zd_events FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());

-- ============ 知识点：内置节点全局可读，自建节点仅本人读写 ============
ALTER TABLE zd_knowledge ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_knowledge TO authenticated, anon;
DROP POLICY IF EXISTS zd_kp_read ON zd_knowledge;
CREATE POLICY zd_kp_read ON zd_knowledge FOR SELECT TO authenticated, anon
  USING (custom = false OR owner_id = auth.uid());
DROP POLICY IF EXISTS zd_kp_ins ON zd_knowledge;
CREATE POLICY zd_kp_ins ON zd_knowledge FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid() AND custom = true);
DROP POLICY IF EXISTS zd_kp_upd ON zd_knowledge;
CREATE POLICY zd_kp_upd ON zd_knowledge FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid() AND custom = true) WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_kp_del ON zd_knowledge;
CREATE POLICY zd_kp_del ON zd_knowledge FOR DELETE TO authenticated, anon USING (owner_id = auth.uid() AND custom = true);

-- ============ 好友：关系双方可见，备注仅设置者自己可见 ============
ALTER TABLE zd_friends ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.zd_friends TO authenticated, anon;
DROP POLICY IF EXISTS zd_friends_read ON zd_friends;
CREATE POLICY zd_friends_read ON zd_friends FOR SELECT TO authenticated, anon
  USING (owner_id = auth.uid());  -- 只读自己的备注；对方的备注由对方自己的行维护
DROP POLICY IF EXISTS zd_friends_ins ON zd_friends;
CREATE POLICY zd_friends_ins ON zd_friends FOR INSERT TO authenticated, anon WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_friends_upd ON zd_friends;
CREATE POLICY zd_friends_upd ON zd_friends FOR UPDATE TO authenticated, anon USING (owner_id = auth.uid()) WITH CHECK (owner_id = auth.uid());
DROP POLICY IF EXISTS zd_friends_del ON zd_friends;
CREATE POLICY zd_friends_del ON zd_friends FOR DELETE TO authenticated, anon USING (owner_id = auth.uid());

-- ============ 讲题：问答双方可见，其他人不可见 ============
ALTER TABLE zd_explain ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE ON TABLE public.zd_explain TO authenticated, anon;
DROP POLICY IF EXISTS zd_explain_read ON zd_explain;
CREATE POLICY zd_explain_read ON zd_explain FOR SELECT TO authenticated, anon
  USING (asker_uid = auth.uid() OR explainer_uid = auth.uid());
DROP POLICY IF EXISTS zd_explain_ins ON zd_explain;
CREATE POLICY zd_explain_ins ON zd_explain FOR INSERT TO authenticated, anon WITH CHECK (asker_uid = auth.uid());
DROP POLICY IF EXISTS zd_explain_upd ON zd_explain;
CREATE POLICY zd_explain_upd ON zd_explain FOR UPDATE TO authenticated, anon
  USING (asker_uid = auth.uid() OR explainer_uid = auth.uid());

-- ============ 注意 ============
-- 1. 榜单公开视图需单独建，不能用 zd_rank 表直接对外（只暴露匿名代号 + 分数，不暴露 owner_id）
-- 2. 跨用户写返回空数组时前端要显式提示（前期教训），不能静默当作成功
-- 3. 未成年人数据：云同步需在监护人同意后启用，profile.guardian_consent 作为开关
