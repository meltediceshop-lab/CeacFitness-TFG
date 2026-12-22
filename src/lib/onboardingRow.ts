import type { AdvancedOnboarding, BeginnerOnboarding, UserLevel } from '@/types/user';

/**
 * Respuestas del onboarding → fila de `user_onboarding`. Los dos recorridos
 * guardan la prioridad muscular igual: la lista completa en `priority_muscles`
 * y el primero en `priority_muscle`, que es lo que leían las versiones anteriores.
 */
export function onboardingRow(level: UserLevel, onboarding: BeginnerOnboarding | AdvancedOnboarding, daysPerWeek: number): Record<string, unknown> {
  const priorities = (onboarding.priorityMuscles ?? []).filter(m => m !== 'none');
  const common = {
    level,
    days_per_week: daysPerWeek,
    training_days: onboarding.trainingDays ?? [],
    workout_duration: onboarding.workoutDuration,
    start_week_preference: onboarding.startWeekPreference,
    priority_muscles: priorities,
    priority_muscle: priorities[0] ?? 'none',
    plan_distribution: onboarding.distribution ?? null,
  };
  if (level === 'beginner') {
    const ob = onboarding as BeginnerOnboarding;
    return { ...common, experience_level: ob.experienceLevel, beginner_goal: ob.goal, main_difficulty: ob.mainDifficulty };
  }
  const ob = onboarding as AdvancedOnboarding;
  return { ...common, advanced_goal: ob.goal, availability: ob.availability };
}

/** Columnas de scripts/setup-onboarding-v2.sql. */
const V2_COLUMNS = ['priority_muscles', 'main_difficulty', 'plan_distribution'];

/**
 * Si a la base de datos le falta una migración, quita o traduce solo lo que
 * rechaza para no perder el onboarding entero. Devuelve null si el error es otro.
 */
export function rowWithoutMigration(row: Record<string, unknown>, error: { message: string }): { row: Record<string, unknown>; why: string } | null {
  const msg = error.message;
  if (V2_COLUMNS.some(c => c in row && msg.includes(c))) {
    return {
      row: Object.fromEntries(Object.entries(row).filter(([k]) => !V2_COLUMNS.includes(k))),
      why: 'falta setup-onboarding-v2.sql: se guarda solo la primera prioridad, sin la dificultad ni el reparto',
    };
  }
  // «Ganar músculo» no estaba entre los objetivos de principiante, pero sí en los avanzados.
  if (row.beginner_goal && msg.includes('beginner_goal')) {
    return {
      row: { ...row, beginner_goal: null, advanced_goal: row.beginner_goal },
      why: 'falta setup-onboarding-v2.sql: el objetivo se guarda en advanced_goal',
    };
  }
  if (row.workout_duration === '40min' && msg.includes('workout_duration')) {
    return { row: { ...row, workout_duration: '45min' }, why: 'falta setup-duracion-40.sql: se guardan 45 minutos' };
  }
  return null;
}
