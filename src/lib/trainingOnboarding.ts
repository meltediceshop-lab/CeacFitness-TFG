// ─────────────────────────────────────────────────────────────────────
// Onboarding de entrenamiento: textos, orden de las pantallas y reglas.
//
// Los dos recorridos («Quiero empezar o retomar» y «Ya entreno con
// constancia») comparten pantallas; aquí se decide cuáles y en qué orden.
// Sin React para poder probarlo con scripts/verify-fitk-motor.ts.
// ─────────────────────────────────────────────────────────────────────
import type { AdvancedGoal, BeginnerGoal, DayOfWeek, MainDifficulty, MuscleGroup, UserLevel, WeeklySession } from '@/types/user';

export type OnboardingStep =
  | 'experience' | 'goal' | 'difficulty' | 'priority'
  | 'availability' | 'days-per-week' | 'week-choice' | 'day-selection' | 'duration' | 'summary';

export type PriorityMuscle = Exclude<MuscleGroup, 'none'>;

export interface GoalOption<T extends string> { id: T; label: string; description: string }

const GOAL = {
  physique: { id: 'physique', label: 'Ganar músculo', description: 'Verme más musculado.' },
  strength: { id: 'strength', label: 'Ganar fuerza', description: 'Poder levantar más peso en mis ejercicios.' },
  weight: { id: 'lose-weight', label: 'Perder peso', description: 'Hacer del entrenamiento parte de ese objetivo.' },
  recomp: { id: 'recomp', label: 'Ganar músculo y reducir grasa', description: 'Verme más musculado y reducir grasa corporal.' },
} as const;

export const BEGINNER_GOALS: GoalOption<BeginnerGoal>[] = [
  { id: 'feel-better', label: 'Sentirme mejor y coger el hábito', description: 'Moverme más y tener una rutina que pueda mantener.' },
  GOAL.physique, GOAL.strength, GOAL.weight, GOAL.recomp,
];

export const ADVANCED_GOALS: GoalOption<AdvancedGoal>[] = [
  GOAL.physique, GOAL.strength, GOAL.weight, GOAL.recomp,
  { id: 'maintain', label: 'Mantenerme en forma', description: 'Seguir entrenando con una rutina que encaje en mi semana.' },
];

export const DIFFICULTIES: { id: MainDifficulty; label: string }[] = [
  { id: 'dont-know-how', label: 'No sé qué ejercicios hacer o cómo hacerlos.' },
  { id: 'consistency', label: 'Me cuesta ser constante.' },
  { id: 'gym-anxiety', label: 'Me da corte entrenar en el gimnasio.' },
  { id: 'quit-early', label: 'Empiezo con muchas ganas y luego lo dejo.' },
  { id: 'time', label: 'Me cuesta sacar tiempo.' },
  { id: 'nothing', label: 'Nada en especial.' },
];

// ── Prioridad muscular ───────────────────────────────────────────────
export const PRIORITY_MUSCLES: { id: PriorityMuscle; label: string }[] = [
  { id: 'chest', label: 'Pecho' }, { id: 'back', label: 'Espalda' }, { id: 'shoulders', label: 'Hombros' },
  { id: 'legs', label: 'Piernas' }, { id: 'arms', label: 'Brazos' }, { id: 'core', label: 'Core' },
];

export const MAX_PRIORITY_MUSCLES = 2;

/** Marca o desmarca un grupo. Con dos elegidos, un tercero no cambia nada. */
export function togglePriority(current: readonly MuscleGroup[] | undefined, id: PriorityMuscle): MuscleGroup[] {
  const list = (current ?? []).filter(m => m !== 'none');
  if (list.includes(id)) return list.filter(m => m !== id);
  return list.length >= MAX_PRIORITY_MUSCLES ? list : [...list, id];
}

/** Lectura de la base de datos: la lista nueva o, en perfiles anteriores, su único grupo. */
export function prioritiesFromRow(ob: Record<string, unknown> | null | undefined): MuscleGroup[] | undefined {
  const known = (m: unknown): m is PriorityMuscle => PRIORITY_MUSCLES.some(o => o.id === m);
  if (Array.isArray(ob?.priority_muscles)) return ob.priority_muscles.filter(known).slice(0, MAX_PRIORITY_MUSCLES);
  if (ob?.priority_muscle === 'none') return [];
  return known(ob?.priority_muscle) ? [ob.priority_muscle] : undefined;
}

/** «pecho y espalda», o null si el plan es equilibrado. */
export function priorityText(list: readonly MuscleGroup[] | undefined): string | null {
  const names = (list ?? []).map(m => PRIORITY_MUSCLES.find(o => o.id === m)?.label.toLowerCase()).filter(Boolean);
  return names.length ? names.join(' y ') : null;
}

// ── Vista previa ─────────────────────────────────────────────────────
export const WEEKDAY_NAMES = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];

const FUNCTION_MUSCLE: Record<string, string> = {
  empuje_horizontal: 'Pecho', empuje_inclinado: 'Pecho', empuje_declinado: 'Pecho', aduccion_pecho: 'Pecho',
  tiron_vertical: 'Espalda', tiron_horizontal: 'Espalda', pullover: 'Espalda', trapecio: 'Trapecio',
  empuje_vertical: 'Hombro', deltoide_lateral: 'Hombro', deltoide_posterior: 'Hombro', deltoide_anterior: 'Hombro', manguito: 'Hombro',
  biceps: 'Bíceps', triceps: 'Tríceps', triceps_compuesto: 'Tríceps', antebrazo: 'Antebrazo',
  dominante_rodilla: 'Cuádriceps', unilateral_rodilla: 'Cuádriceps', extension_rodilla: 'Cuádriceps',
  bisagra: 'Isquios', flexion_rodilla: 'Isquios', extension_cadera: 'Glúteo', abduccion_cadera: 'Glúteo',
  aduccion_cadera: 'Aductores', flexores_cadera: 'Flexores de cadera', gemelo: 'Gemelos', tibial: 'Tibial', core: 'Core',
};

/**
 * Lo que se trabaja de verdad en una sesión, en orden. Sale de sus ejercicios y
 * no de la plantilla: el tiempo o la prioridad pueden quitar o añadir trabajo.
 */
export const workedMuscles = (session: WeeklySession): string[] =>
  [...new Set(session.exercises.map(e => FUNCTION_MUSCLE[e.slotFunction ?? '']).filter(Boolean))];

/** «Pecho, tríceps y hombro». */
export function workedText(session: WeeklySession): string {
  const list = workedMuscles(session).map((m, i) => (i ? m.toLowerCase() : m));
  return list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list[list.length - 1]}` : list[0] ?? '';
}

// ── Calendario ───────────────────────────────────────────────────────
export const WEEK_DAYS: DayOfWeek[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** Días que quedan de esta semana, hoy incluido. */
export const remainingWeekDays = (today = new Date()): DayOfWeek[] => WEEK_DAYS.slice((today.getDay() + 6) % 7);

/**
 * Cuándo puede empezar el plan. Se eligen tantos días como sesiones, así que:
 * si no caben en lo que queda de semana, empieza la próxima; si caben justos,
 * se pregunta; y si hay margen, empieza esta.
 */
export function startWeekRule(daysPerWeek: number, today = new Date()): 'this-week' | 'ask' | 'next-week' {
  const left = remainingWeekDays(today).length;
  if (left < daysPerWeek) return 'next-week';
  return left < 7 && left < daysPerWeek + 2 ? 'ask' : 'this-week';
}

// ── Orden de las pantallas ───────────────────────────────────────────
export function onboardingSteps(level: UserLevel, daysPerWeek: number, today = new Date()): OnboardingStep[] {
  const weekChoice: OnboardingStep[] = startWeekRule(daysPerWeek, today) === 'ask' ? ['week-choice'] : [];
  return level === 'beginner'
    ? ['experience', 'goal', 'difficulty', 'priority', 'days-per-week', ...weekChoice, 'day-selection', 'duration', 'summary']
    : ['goal', 'priority', 'availability', 'days-per-week', ...weekChoice, 'day-selection', 'duration', 'summary'];
}
