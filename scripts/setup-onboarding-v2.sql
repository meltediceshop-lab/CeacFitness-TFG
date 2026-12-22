-- =============================================================
-- Onboarding de entrenamiento v2
--   · hasta dos grupos musculares prioritarios en los dos recorridos
--   · dificultad principal («¿Qué te cuesta más al entrenar?»)
--   · reparto elegido (por grupos musculares / empuje, tirón y mixto)
--   · «Ganar músculo» también para quien empieza o retoma
-- No borra nada: copia el grupo que ya tuviera cada perfil a la lista nueva.
-- Se puede ejecutar más de una vez.
-- Pega este SQL en Supabase → SQL Editor → Run
-- =============================================================
ALTER TABLE user_onboarding ADD COLUMN IF NOT EXISTS priority_muscles text[];
ALTER TABLE user_onboarding ADD COLUMN IF NOT EXISTS main_difficulty text;
ALTER TABLE user_onboarding ADD COLUMN IF NOT EXISTS plan_distribution text;

ALTER TABLE user_onboarding DROP CONSTRAINT IF EXISTS user_onboarding_priority_muscles_check;
ALTER TABLE user_onboarding ADD CONSTRAINT user_onboarding_priority_muscles_check
  CHECK (cardinality(priority_muscles) <= 2
    AND priority_muscles <@ ARRAY['chest', 'back', 'shoulders', 'legs', 'arms', 'core']::text[]);

ALTER TABLE user_onboarding DROP CONSTRAINT IF EXISTS user_onboarding_main_difficulty_check;
ALTER TABLE user_onboarding ADD CONSTRAINT user_onboarding_main_difficulty_check
  CHECK (main_difficulty = ANY (ARRAY[
    'dont-know-how'::text, 'consistency'::text, 'gym-anxiety'::text, 'quit-early'::text, 'time'::text, 'nothing'::text
  ]));

ALTER TABLE user_onboarding DROP CONSTRAINT IF EXISTS user_onboarding_plan_distribution_check;
ALTER TABLE user_onboarding ADD CONSTRAINT user_onboarding_plan_distribution_check
  CHECK (plan_distribution = ANY (ARRAY['muscle-groups'::text, 'push-pull-mixed'::text]));

-- La revisión mensual puede guardar cualquiera de los objetivos en los dos niveles.
ALTER TABLE user_onboarding DROP CONSTRAINT IF EXISTS user_onboarding_beginner_goal_check;
ALTER TABLE user_onboarding ADD CONSTRAINT user_onboarding_beginner_goal_check
  CHECK (beginner_goal = ANY (ARRAY[
    'energy'::text, 'feel-better'::text, 'strength'::text, 'routine'::text, 'physique'::text,
    'performance'::text, 'maintain'::text, 'lose-weight'::text, 'lose-fat'::text, 'recomp'::text
  ]));

ALTER TABLE user_onboarding DROP CONSTRAINT IF EXISTS user_onboarding_advanced_goal_check;
ALTER TABLE user_onboarding ADD CONSTRAINT user_onboarding_advanced_goal_check
  CHECK (advanced_goal = ANY (ARRAY[
    'energy'::text, 'feel-better'::text, 'strength'::text, 'routine'::text, 'physique'::text,
    'performance'::text, 'maintain'::text, 'lose-weight'::text, 'lose-fat'::text, 'recomp'::text
  ]));

-- Perfiles existentes: su grupo guardado pasa a la lista nueva.
UPDATE user_onboarding
SET priority_muscles = CASE WHEN priority_muscle = 'none' THEN '{}'::text[] ELSE ARRAY[priority_muscle] END
WHERE priority_muscles IS NULL AND priority_muscle IS NOT NULL;

NOTIFY pgrst, 'reload schema';
