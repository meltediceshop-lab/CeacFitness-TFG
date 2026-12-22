'use client';

import { EXTRA_CATALOG, buildCardioSession, buildWodSession } from '@/lib/cardioCatalog';
import { loadAppearance, refreshStoredTheme, resolveDark, saveAppearance, statusBarColor, type Appearance } from '@/lib/appTheme';
import type React from 'react';
import { createContext, useContext, useState, useEffect } from 'react';
import { createClient } from '@/lib/supabase/client';
import { planSessionId, resumableWorkout } from '@/lib/activeWorkout';
import { buildMotorWorkout, buildOutdoorSession } from '@/lib/coachMotor';
import { defaultDay, planShift, planWeekStart, reassignDays, setPlanStart, weekdayIndex } from '@/lib/weekCalendar';
import { distributionOf } from '@/lib/fitkSpecV1';
import { onboardingRow } from '@/lib/onboardingRow';
import { WEEK_DAYS, prioritiesFromRow } from '@/lib/trainingOnboarding';
import { canonicalExerciseId, estimateSessionMinutes, sessionForMinutes, generatePlan, generatePlanOptions, motorCatalog, type MotorInput } from '@/lib/fitkMotor';
import type {
  WorkoutDuration,
  User,
  AppScreen,
  UserLevel,
  BeginnerOnboarding,
  AdvancedOnboarding,
  UserProfile,
  EnergyLevel,
  WorkoutSession,
  WeeklySession,
  WeekRecord,
  WorkoutMode,
  Exercise,
  ExerciseVariation,
  ExerciseLog,
  TrainingDay,
  DayOfWeek
} from '@/types/user';

// Exercise variations with demonstration GIFs
const EXERCISE_VARIATIONS: Record<string, ExerciseVariation[]> = {
  'sentadilla': [
    { id: 'squat-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/BARBELL-SQUAT.gif' },
    { id: 'squat-goblet', name: 'Goblet (mancuerna)', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Goblet-Squat.gif' },
    { id: 'squat-machine', name: 'En máquina Smith', type: 'machine', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/09/Smith-Machine-Squat.gif' },
    { id: 'squat-bodyweight', name: 'Sin peso', type: 'bodyweight', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/06/Bodyweight-Squat.gif' },
  ],
  'press-banca': [
    { id: 'bench-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Bench-Press.gif' },
    { id: 'bench-dumbbell', name: 'Con mancuernas', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Press.gif' },
    { id: 'bench-machine', name: 'En máquina', type: 'machine', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/09/Chest-Press-Machine.gif' },
  ],
  'remo': [
    { id: 'row-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Bent-Over-Row.gif' },
    { id: 'row-dumbbell', name: 'Con mancuerna', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Row.gif' },
    { id: 'row-cable', name: 'Con cable', type: 'cable', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Seated-Cable-Row.gif' },
    { id: 'row-machine', name: 'En máquina', type: 'machine', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2022/02/Lever-T-Bar-Row.gif' },
  ],
  'press-hombro': [
    { id: 'ohp-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Shoulder-Press.gif' },
    { id: 'ohp-dumbbell', name: 'Con mancuernas', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Shoulder-Press.gif' },
    { id: 'ohp-machine', name: 'En máquina', type: 'machine', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Lever-Shoulder-Press.gif' },
  ],
  'curl-biceps': [
    { id: 'curl-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Curl.gif' },
    { id: 'curl-dumbbell', name: 'Con mancuernas', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Curl.gif' },
    { id: 'curl-cable', name: 'Con cable', type: 'cable', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Cable-Curl.gif' },
    { id: 'curl-machine', name: 'En máquina', type: 'machine', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/09/Lever-Preacher-Curl.gif' },
  ],
  'peso-muerto': [
    { id: 'dl-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Deadlift.gif' },
    { id: 'dl-dumbbell', name: 'Con mancuernas', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Deadlift.gif' },
    { id: 'dl-romanian', name: 'Rumano', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Romanian-Deadlift.gif' },
  ],
  'zancada': [
    { id: 'lunge-bodyweight', name: 'Sin peso', type: 'bodyweight', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Lunges.gif' },
    { id: 'lunge-dumbbell', name: 'Con mancuernas', type: 'dumbbells', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Lunges.gif' },
    { id: 'lunge-barbell', name: 'Con barra', type: 'barbell', imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/06/Barbell-Lunge.gif' },
  ],
};

// Sample exercises for workouts with variations
const SAMPLE_EXERCISES: Record<string, Exercise[]> = {
  'full-body': [
    {
      id: 'fb1',
      name: 'Sentadilla goblet',
      targetMuscle: 'legs',
      sets: 3,
      reps: [12, 10, 10],
      restSeconds: 90,
      alternatives: ['Sentadilla en máquina', 'Prensa de piernas'],
      instructions: 'Mantén la espalda recta y baja controlado',
      variations: EXERCISE_VARIATIONS['sentadilla'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Goblet-Squat.gif'
    },
    {
      id: 'fb2',
      name: 'Press de banca con mancuernas',
      targetMuscle: 'chest',
      sets: 3,
      reps: [12, 10, 10],
      restSeconds: 90,
      alternatives: ['Press de banca con barra', 'Press en máquina'],
      instructions: 'Baja hasta que los codos formen 90 grados',
      variations: EXERCISE_VARIATIONS['press-banca'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Press.gif'
    },
    {
      id: 'fb3',
      name: 'Remo con mancuerna',
      targetMuscle: 'back',
      sets: 3,
      reps: [12, 12, 12],
      restSeconds: 60,
      alternatives: ['Remo en máquina', 'Remo con cable'],
      instructions: 'Aprieta el omóplato arriba',
      variations: EXERCISE_VARIATIONS['remo'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Row.gif'
    },
    {
      id: 'fb4',
      name: 'Press militar sentado',
      targetMuscle: 'shoulders',
      sets: 3,
      reps: [12, 10, 10],
      restSeconds: 60,
      alternatives: ['Press militar en máquina', 'Elevaciones laterales'],
      instructions: 'No arquees la espalda',
      variations: EXERCISE_VARIATIONS['press-hombro'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Shoulder-Press.gif'
    },
    {
      id: 'fb5',
      name: 'Plancha',
      targetMuscle: 'core',
      sets: 3,
      reps: [30, 30, 30],
      restSeconds: 45,
      alternatives: ['Plancha lateral', 'Dead bug'],
      instructions: 'Mantén el core apretado, 30 segundos',
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Front-Plank.gif'
    },
  ],
  'upper-body': [
    {
      id: 'ub1',
      name: 'Press de banca',
      targetMuscle: 'chest',
      sets: 3,
      reps: [10, 10, 8],
      restSeconds: 90,
      alternatives: ['Press de banca con mancuernas', 'Press en máquina'],
      instructions: 'Baja la barra al pecho controladamente',
      variations: EXERCISE_VARIATIONS['press-banca'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Bench-Press.gif'
    },
    {
      id: 'ub2',
      name: 'Remo con barra',
      targetMuscle: 'back',
      sets: 3,
      reps: [10, 10, 10],
      restSeconds: 90,
      alternatives: ['Remo con mancuerna', 'Remo en máquina'],
      instructions: 'Mantén la espalda recta',
      variations: EXERCISE_VARIATIONS['remo'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Bent-Over-Row.gif'
    },
    {
      id: 'ub3',
      name: 'Press de hombros',
      targetMuscle: 'shoulders',
      sets: 3,
      reps: [12, 10, 10],
      restSeconds: 60,
      alternatives: ['Press Arnold', 'Elevaciones laterales'],
      instructions: 'Controla el movimiento',
      variations: EXERCISE_VARIATIONS['press-hombro'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Shoulder-Press.gif'
    },
    {
      id: 'ub4',
      name: 'Curl de bíceps',
      targetMuscle: 'arms',
      sets: 2,
      reps: [12, 12],
      restSeconds: 45,
      alternatives: ['Curl martillo', 'Curl en máquina'],
      instructions: 'No balancees el cuerpo',
      variations: EXERCISE_VARIATIONS['curl-biceps'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Curl.gif'
    },
    {
      id: 'ub5',
      name: 'Face pull',
      targetMuscle: 'shoulders',
      sets: 2,
      reps: [15, 15],
      restSeconds: 45,
      alternatives: ['Band pull apart', 'Remo al cuello'],
      instructions: 'Tira hacia la cara con los codos altos',
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Face-Pull.gif'
    },
  ],
  'lower-body': [
    {
      id: 'lb1',
      name: 'Sentadilla',
      targetMuscle: 'legs',
      sets: 3,
      reps: [10, 10, 8],
      restSeconds: 120,
      alternatives: ['Sentadilla goblet', 'Prensa de piernas'],
      instructions: 'Baja hasta que los muslos estén paralelos',
      variations: EXERCISE_VARIATIONS['sentadilla'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/BARBELL-SQUAT.gif'
    },
    {
      id: 'lb2',
      name: 'Peso muerto rumano',
      targetMuscle: 'legs',
      sets: 3,
      reps: [10, 10, 10],
      restSeconds: 90,
      alternatives: ['Peso muerto con mancuernas', 'Curl femoral'],
      instructions: 'Mantén las piernas ligeramente flexionadas',
      variations: EXERCISE_VARIATIONS['peso-muerto'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Barbell-Romanian-Deadlift.gif'
    },
    {
      id: 'lb3',
      name: 'Zancadas',
      targetMuscle: 'legs',
      sets: 3,
      reps: [10, 10, 10],
      restSeconds: 60,
      alternatives: ['Zancadas caminando', 'Step up'],
      instructions: '10 repeticiones por pierna',
      variations: EXERCISE_VARIATIONS['zancada'],
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Dumbbell-Lunges.gif'
    },
    {
      id: 'lb4',
      name: 'Extensión de cuádriceps',
      targetMuscle: 'legs',
      sets: 2,
      reps: [15, 15],
      restSeconds: 45,
      alternatives: ['Sentadilla búlgara', 'Prensa de piernas'],
      instructions: 'Extiende completamente',
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/LEG-EXTENSION.gif'
    },
    {
      id: 'lb5',
      name: 'Curl femoral',
      targetMuscle: 'legs',
      sets: 2,
      reps: [15, 15],
      restSeconds: 45,
      alternatives: ['Peso muerto rumano', 'Hip thrust'],
      instructions: 'Contrae arriba',
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Leg-Curl.gif'
    },
    {
      id: 'lb6',
      name: 'Elevación de gemelos',
      targetMuscle: 'legs',
      sets: 3,
      reps: [15, 15, 15],
      restSeconds: 30,
      alternatives: ['Gemelos en máquina', 'Gemelos sentado'],
      instructions: 'Sube hasta arriba',
      imageUrl: 'https://fitnessprogramer.com/wp-content/uploads/2021/02/Calf-Raise.gif'
    },
  ],
};

// Generate weekly sessions based on user preferences
// startFrom: global session number for the first session of the new week (enables continuous numbering)
// Distribuye N sesiones de lunes(0) a domingo(6) de forma equidistante
function distributeDays(daysPerWeek: number): number[] {
  // Distribución predefinida: prioriza lunes, miércoles, viernes, sábado...
  const PREFERRED: Record<number, number[]> = {
    1: [0],
    2: [0, 3],
    3: [0, 2, 4],
    4: [0, 1, 3, 5],
    5: [0, 1, 2, 4, 5],
    6: [0, 1, 2, 3, 4, 5],
    7: [0, 1, 2, 3, 4, 5, 6],
  };
  return PREFERRED[daysPerWeek] ?? [0, 2, 4].slice(0, daysPerWeek);
}

// Motor Fit-K: genera el plan personalizado según objetivo (incl. pérdida
// de peso/grasa/recomposición), nivel, lesiones, IMC, músculo prioritario…
function generateWeeklySessions(
  daysPerWeek: number,
  workoutDuration: string,
  startFrom = 1,
  customDays?: number[],
  personal?: Partial<MotorInput>,
): WeeklySession[] {
  const days = customDays ?? distributeDays(daysPerWeek);
  return generatePlan({
    daysPerWeek,
    workoutDuration,
    startFrom,
    customDays: days,
    ...personal,
  });
}

// Color de la barra de estado del navegador según el tema (en claro, el tono del fondo).
function setStatusBarColor(dark: boolean) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', statusBarColor(dark));
}

// Extrae los datos personales del usuario actual para el Motor
function motorInputFromUser(u: User): Partial<MotorInput> {
  const ob = u.onboarding as Partial<BeginnerOnboarding & AdvancedOnboarding>;
  return {
    goal: ob.goal,
    level: u.level ?? undefined,
    // Situación actual (Word §1): hoy solo la declara quien entra en modo principiante.
    experienceLevel: ob.experienceLevel,
    priorityMuscles: ob.priorityMuscles,
    priorityMuscle: ob.priorityMuscle,
    distribution: ob.distribution,
    injuries: u.profile?.injuries ?? [],
    excludedExercises: u.profile?.excludedExercises ?? [],
    weight: u.profile?.weight,
    height: u.profile?.height,
    biologicalProfile: u.profile?.biologicalProfile,
    otherSports: u.profile?.otherSports ?? [],
    otherSportsDays: u.profile?.otherSportsDays ?? 0,
    userId: u.id,
    // Continuidad (MOTOR-STABILITY-015): misma estructura elegida y se mantienen
    // los ejercicios que funcionan; no se rota por calendario.
    previousPlan: u.weeklySessions,
  };
}

// Check if it's a new week (Sunday or first app open of the week)
function isNewWeek(lastCheckIn?: Date): boolean {
  if (!lastCheckIn) return false;

  const now = new Date();
  const lastCheck = new Date(lastCheckIn);

  // Get Monday of current week
  const currentMonday = new Date(now);
  currentMonday.setDate(now.getDate() - now.getDay() + 1);
  currentMonday.setHours(0, 0, 0, 0);

  // Get Monday of last check-in week
  const lastMonday = new Date(lastCheck);
  lastMonday.setDate(lastCheck.getDate() - lastCheck.getDay() + 1);
  lastMonday.setHours(0, 0, 0, 0);

  return currentMonday > lastMonday;
}

interface AppContextType {
  screen: AppScreen;
  setScreen: (screen: AppScreen) => void;
  user: User | null;
  setUser: (user: User | null) => void;
  userLevel: UserLevel | null;
  setUserLevel: (level: UserLevel | null) => void;
  beginnerOnboarding: Partial<BeginnerOnboarding>;
  setBeginnerOnboarding: (data: Partial<BeginnerOnboarding>) => void;
  advancedOnboarding: Partial<AdvancedOnboarding>;
  setAdvancedOnboarding: (data: Partial<AdvancedOnboarding>) => void;
  userProfile: Partial<UserProfile>;
  setUserProfile: (data: Partial<UserProfile>) => void;
  todayEnergy: EnergyLevel | null;
  setTodayEnergy: (energy: EnergyLevel | null) => void;
  currentSession: WorkoutSession | null;
  setCurrentSession: (session: WorkoutSession | null) => void;
  selectedWeeklySession: WeeklySession | null;
  setSelectedWeeklySession: (session: WeeklySession | null) => void;
  workoutMode: WorkoutMode | null;
  setWorkoutMode: (mode: WorkoutMode | null) => void;
  includeWarmup: boolean;
  setIncludeWarmup: (include: boolean) => void;
  showWeeklyCheckIn: boolean;
  setShowWeeklyCheckIn: (show: boolean) => void;
  exerciseLogs: ExerciseLog[];
  authLoading: boolean;
  supabaseUserId: string | null;
  isDark: boolean;
  toggleDarkMode: () => void;
  /** Apariencia elegida: automática (la del teléfono), clara u oscura. */
  appearance: Appearance;
  setAppearance: (a: Appearance) => void;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  completeOnboarding: (finalProfile?: Partial<UserProfile>) => void;
  planOptions: WeeklySession[][] | null;
  choosePlanOption: (index: number) => void;
  /** El onboarding ya se completó: al volver atrás se abre por el resumen del horario. */
  resumeOnboarding: boolean;
  setResumeOnboarding: (resume: boolean) => void;
  completeWeeklySession: (sessionId: string, logs?: ExerciseLog[], sessionInstance?: Exercise[], actualMinutes?: number) => void;
  moveSession: (sessionId: string, toSessionNumber: number) => void;
  removeSession: (sessionId: string) => void;
  setSessionDay: (sessionId: string, day: number) => void;
  addSessionFromCoach: (workout: import('@/types/user').CoachWorkout) => void;
  /** Entrenamiento libre: sesión de hoy con los ejercicios que elige el usuario. */
  addFreeSession: (exercises: Exercise[], name?: string, minutes?: number, day?: number) => WeeklySession | null;
  /** Sesión de hoy preparada por el Motor: de gimnasio (por enfoque) o de calle con barras. */
  addMotorSession: (opts: { place: 'gym' | 'outdoor'; focus: string; minutes: number; day?: number }) => WeeklySession | null;
  /** Sesiones guardadas de otra semana (-1 la pasada, 1 la próxima). */
  loadWeekSessions: (offset: number) => Promise<WeeklySession[]>;
  /** Guarda ya la próxima semana; se aplica sola cuando llegue. */
  saveNextWeekPlan: (sessions: WeeklySession[]) => Promise<boolean>;
  /** Cambia el tiempo de una sesión de la semana: el Motor la rehace y se guarda. */
  changeSessionMinutes: (session: WeeklySession, minutes: number) => WeeklySession;
  handleWeeklyCheckIn: (preference: 'same' | 'change' | 'decide-later') => void;
  /** true cuando todas las sesiones de la semana están completadas y el usuario aún no ha planificado la siguiente */
  weekPlannerPending: boolean;
  /** Genera las sesiones para la próxima semana (para mostrárselas en el planificador antes de confirmar) */
  generateNextWeekPreview: (days?: number) => WeeklySession[];
  /** Rehace una sesión para otro tiempo sin guardarla (planificador de la semana). */
  rebuildSession: (session: WeeklySession, minutes: number, days?: number) => WeeklySession;
  /** Archiva la semana actual y guarda el plan editado para la nueva semana */
  startNewWeekWithPlan: (sessions: WeeklySession[]) => void;
  getExerciseHistory: (exerciseId: string) => ExerciseLog[];
  getExerciseByName: (name: string) => Exercise | undefined;
  getExerciseCatalog: () => Exercise[];
  updateSessionExercises: (sessionId: string, exercises: Exercise[]) => void;
  updateAvatar: (file: File) => Promise<boolean>;
  /** Ajustes del entrenamiento desde el perfil (se aplican desde la próxima semana). */
  updateTrainingPrefs: (prefs: { daysPerWeek?: number; workoutDuration?: WorkoutDuration }) => void;
  resetApp: () => void;
  seedDemoWeeks: () => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [screen, setScreen] = useState<AppScreen>('auth');
  const [user, setUser] = useState<User | null>(null);
  const [userLevel, setUserLevel] = useState<UserLevel | null>(null);
  const [beginnerOnboarding, setBeginnerOnboarding] = useState<Partial<BeginnerOnboarding>>({});
  const [advancedOnboarding, setAdvancedOnboarding] = useState<Partial<AdvancedOnboarding>>({});
  const [userProfile, setUserProfile] = useState<Partial<UserProfile>>({});
  const [todayEnergy, setTodayEnergy] = useState<EnergyLevel | null>(null);
  const [currentSession, setCurrentSession] = useState<WorkoutSession | null>(null);
  const [selectedWeeklySession, setSelectedWeeklySession] = useState<WeeklySession | null>(null);
  const [workoutMode, setWorkoutMode] = useState<WorkoutMode | null>(null);
  const [includeWarmup, setIncludeWarmup] = useState(false);
  const [showWeeklyCheckIn, setShowWeeklyCheckIn] = useState(false);
  const [exerciseLogs, setExerciseLogs] = useState<ExerciseLog[]>([]);
  const [authLoading, setAuthLoading] = useState(true);
  const [supabaseUserId, setSupabaseUserId] = useState<string | null>(null);
  const [isDark, setIsDark] = useState(false);
  const [appearance, setAppearanceState] = useState<Appearance>('system');
  const [resumeOnboarding, setResumeOnboarding] = useState(false);
  // Vista previa del plan: con 3 y 4 días hay dos repartos para elegir; con el resto, uno.
  const [planOptions, setPlanOptions] = useState<WeeklySession[][] | null>(null);
  const [pendingOnboarding, setPendingOnboarding] = useState<{
    onboarding: BeginnerOnboarding | AdvancedOnboarding;
    resolvedProfile: Partial<UserProfile>;
  } | null>(null);

  const supabase = createClient();

  // Si el plan empieza la próxima semana, `lastWeeklyCheckIn` es ese lunes. Se fija
  // aquí, antes de pintar las pantallas, para que todas calculen las mismas fechas.
  setPlanStart(user?.lastWeeklyCheckIn ? new Date(user.lastWeeklyCheckIn) : null);

  /** Guarda sesiones en la semana del plan: la actual o, si aún no ha empezado, la próxima. */
  const persistWeek = (sessions: WeeklySession[], shift: number = planShift()): Promise<Response> =>
    fetch(`/api/sessions/weekly${shift ? '?offset=1' : ''}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sessions),
    });

  function applyDark(dark: boolean) {
    setIsDark(dark);
    document.documentElement.classList.toggle('dark', dark);
    setStatusBarColor(dark);
  }

  // Al arrancar: la apariencia guardada (por defecto, la del teléfono).
  useEffect(() => {
    const a = loadAppearance();
    setAppearanceState(a);
    applyDark(resolveDark(a));
    refreshStoredTheme();
  }, []);

  // En automático, la app cambia sola cuando el teléfono pasa de claro a oscuro (o al revés).
  useEffect(() => {
    if (appearance !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [appearance]);

  function setAppearance(a: Appearance) {
    saveAppearance(a);
    setAppearanceState(a);
    applyDark(resolveDark(a));
  }

  /** Interruptor rápido: fija el modo contrario al que se ve ahora. */
  function toggleDarkMode() {
    setAppearance(isDark ? 'light' : 'dark');
  }

  // On mount: check Supabase session, then load user data
  useEffect(() => {
    async function initAuth() {
      const { data: { session } } = await supabase.auth.getSession();

      if (session?.user) {
        setSupabaseUserId(session.user.id);
        await loadUserFromDB(session.user.id);
      } else {
        // Fall back to localStorage for users without account yet
        const savedUser = localStorage.getItem('fitmente-user');
        const savedLogs = localStorage.getItem('fitmente-exercise-logs');

        if (savedUser) {
          try {
            const parsed = JSON.parse(savedUser);
            setUser(parsed);
            if (parsed.lastWeeklyCheckIn && isNewWeek(new Date(parsed.lastWeeklyCheckIn))) {
              setShowWeeklyCheckIn(true);
            }
            setScreen('dashboard');
          } catch { /* ignore */ }
        }

        if (savedLogs) {
          try { setExerciseLogs(JSON.parse(savedLogs)); } catch { /* ignore */ }
        }

        setScreen('auth');
      }

      setAuthLoading(false);
    }

    initAuth();

    // Listen for auth state changes (login / logout)
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (session?.user) {
        setSupabaseUserId(session.user.id);
      } else {
        setSupabaseUserId(null);
      }
    });

    return () => subscription.unsubscribe();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadUserFromDB(userId: string) {
    try {
      const [onboardingRes, profileRes, sessionsRes, logsRes, weeklyHistoryRes] = await Promise.all([
        fetch('/api/onboarding'),
        fetch('/api/profile'),
        fetch('/api/sessions/weekly'),
        fetch('/api/history'),
        fetch('/api/history/weekly'),
      ]);

      const [onboardingData, profileData, sessionsData, historyData, weeklyHistoryData] = await Promise.all([
        onboardingRes.json(),
        profileRes.json(),
        sessionsRes.json(),
        logsRes.json(),
        weeklyHistoryRes.json(),
      ]);

      if (onboardingData.data) {
        const ob = onboardingData.data;
        const profile = profileData.data ?? {};
        const sessionExerciseMap: Record<string, Exercise[]> = {
          'Full Body': SAMPLE_EXERCISES['full-body'],
          'Tren Superior': SAMPLE_EXERCISES['upper-body'],
          'Tren Inferior': SAMPLE_EXERCISES['lower-body'],
        };

        // Re-attach variations from local catalog (not stored in DB)
        const allSampleExercises = Object.values(SAMPLE_EXERCISES).flat();
        const enrichWithVariations = (exs: Exercise[]): Exercise[] =>
          exs.map(ex => {
            const ref = allSampleExercises.find(r => r.id === ex.id);
            return ref ? { ...ex, variations: ref.variations, alternatives: ref.alternatives } : ex;
          });

        const toSession = (s: Record<string, unknown>): WeeklySession => {
          const dbExercises = s.exercises as Exercise[] | null;
          const baseExercises = dbExercises && dbExercises.length > 0
            ? dbExercises
            : sessionExerciseMap[s.name as string] ?? SAMPLE_EXERCISES['full-body'];
          const exercises = enrichWithVariations(baseExercises);
          return {
            id: s.id as string,
            sessionNumber: s.session_number as number,
            name: s.name as string,
            targetMuscles: s.target_muscles as string,
            duration: s.duration as number,
            exercises,
            status: s.status as 'completed' | 'available' | 'locked',
            completedAt: s.completed_at ? new Date(s.completed_at as string) : undefined,
            dayOfWeek: typeof s.day_of_week === 'number' ? s.day_of_week : undefined,
          };
        };
        let weeklySessions: WeeklySession[] = (sessionsData.data ?? []).map(toSession);

        // Recién registrado y con el plan a partir de la próxima semana: esta
        // semana no tiene sesiones porque las suyas están guardadas en la siguiente.
        let startsAt: Date | null = null;
        const daysSinceOnboarding = (Date.now() - new Date(ob.created_at).getTime()) / 86400000;
        if (weeklySessions.length === 0 && ob.start_week_preference === 'next-week' && daysSinceOnboarding < 7) {
          const next = await fetch('/api/sessions/weekly?offset=1').then(r => r.json()).catch(() => null);
          if (next?.data?.length) {
            weeklySessions = next.data.map(toSession);
            startsAt = planWeekStart(new Date(), 1);
          }
        }

        // Si no hay sesiones para esta semana, regenerarlas automáticamente
        if (weeklySessions.length === 0) {
          const daysPerWeek = ob.days_per_week as number ?? 3;
          const workoutDuration = ob.workout_duration as string ?? '45min';
          weeklySessions = generateWeeklySessions(daysPerWeek, workoutDuration, 1, customDaysFromTrainingDays(ob.training_days as TrainingDay[] | undefined, daysPerWeek), {
            goal: (ob.beginner_goal ?? ob.advanced_goal) as string | undefined,
            level: ob.level as 'beginner' | 'advanced' | undefined,
            experienceLevel: ob.experience_level as string | undefined,
            priorityMuscles: prioritiesFromRow(ob),
            distribution: ob.plan_distribution,
            injuries: (profile.injuries as string[]) ?? [],
            excludedExercises: (profile.excluded_exercises as string[]) ?? [],
            weight: profile.weight as number | undefined,
            height: profile.height as number | undefined,
            biologicalProfile: profile.biological_profile as 'male' | 'female' | undefined,
            otherSports: (profile.other_sports as string[]) ?? [],
            otherSportsDays: (profile.other_sports_days as number) ?? 0,
          });
          persistWeek(weeklySessions).catch(() => { /* silently ignore */ });
        }

        // Extract exercise logs from history
        const allLogs: ExerciseLog[] = (historyData.data ?? []).flatMap(
          (ws: Record<string, unknown>) =>
            ((ws.exercise_logs as Record<string, unknown>[]) ?? []).map((l: Record<string, unknown>) => ({
              exerciseId: l.exercise_id as string,
              setNumber: l.set_number as number,
              weight: l.weight as number | undefined,
              reps: l.reps as number,
              timestamp: new Date(l.timestamp as string),
            }))
        );
        setExerciseLogs(allLogs);

        const preferences = {
          daysPerWeek: ob.days_per_week,
          trainingDays: ob.training_days ?? [],
          workoutDuration: ob.workout_duration ?? undefined,
          priorityMuscles: prioritiesFromRow(ob),
          startWeekPreference: ob.start_week_preference ?? undefined,
          distribution: ob.plan_distribution ?? undefined,
        };
        const restoredUser: User = {
          id: userId,
          level: ob.level,
          onboarding: ob.level === 'beginner'
            ? {
                experienceLevel: ob.experience_level,
                goal: ob.beginner_goal ?? ob.advanced_goal,
                mainDifficulty: ob.main_difficulty ?? undefined,
                gymComfort: ob.gym_comfort ?? undefined,
                ...preferences,
              } as BeginnerOnboarding
            : {
                goal: ob.advanced_goal,
                availability: ob.availability ?? undefined,
                trainingStyle: ob.training_style ?? undefined,
                appTone: ob.app_tone ?? undefined,
                ...preferences,
              } as AdvancedOnboarding,
          profile: {
            name: profile.name ?? '',
            biologicalProfile: profile.biological_profile ?? 'male',
            weight: profile.weight ?? 0,
            height: profile.height ?? 0,
            ageRange: profile.age_range ?? 'under-25',
            otherSports: profile.other_sports ?? [],
            otherSportsDays: profile.other_sports_days ?? 0,
            injuries: profile.injuries ?? [],
            excludedExercises: profile.excluded_exercises ?? [],
            measurements: profile.measurements ?? {},
            avatarUrl: profile.avatar_url ?? undefined,
          },
          sessions: [],
          weeklySessions,
          createdAt: new Date(ob.created_at),
          currentWeek: 1,
          lastWeeklyCheckIn: startsAt ?? new Date(),
          totalCompletedSessions: weeklySessions.filter(s => s.status === 'completed').length,
        };

        // Cargar historial semanal desde Supabase (con migración desde localStorage si hace falta)
        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          let weeklyHistory: any[] = (weeklyHistoryData?.data ?? []);

          // Migración única: si Supabase está vacío pero hay datos en localStorage, súbelos
          if (weeklyHistory.length === 0) {
            const lsKey = `fitmente-weekly-history-${userId}`;
            const legacyKey = `fitmente-weekly-history-${ob.id}`;
            const stored = localStorage.getItem(lsKey) ?? localStorage.getItem(legacyKey);
            if (stored) {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              weeklyHistory = JSON.parse(stored) as any[];
              // Sube el historial heredado a Supabase
              fetch('/api/history/weekly', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(weeklyHistory),
              }).catch(() => { /* ignore */ });
            }
          }

          if (weeklyHistory.length > 0) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            restoredUser.weeklyHistory = weeklyHistory.map((w: any) => ({
              ...w,
              sessions: (w.sessions ?? []).map((s: any) => ({
                ...s,
                completedAt: s.completedAt ? new Date(s.completedAt) : undefined,
              })),
            }));
            // Ajusta semana actual al número más alto
            const maxWeek = Math.max(...restoredUser.weeklyHistory!.map(w => w.weekNumber), 0);
            if (maxWeek >= restoredUser.currentWeek) restoredUser.currentWeek = maxWeek + 1;
          }
        } catch { /* ignore */ }

        setUser(restoredUser);

        // Si se cerró la app a mitad de entreno, se vuelve a él (el reloj sigue contando).
        const active = resumableWorkout(weeklySessions);
        if (active) {
          setSelectedWeeklySession(active.session);
          setWorkoutMode(active.mode);
          setIncludeWarmup(active.includeWarmup);
          setTodayEnergy(active.energy ?? null);
          setScreen('workout');
        } else {
          setScreen('dashboard');
        }
      } else {
        // User exists in auth but hasn't completed onboarding
        setScreen('welcome');
      }
    } catch {
      setScreen('welcome');
    }
  }

  // Keep localStorage in sync (fallback / offline support)
  useEffect(() => {
    if (user) {
      localStorage.setItem('fitmente-user', JSON.stringify(user));
    }
  }, [user]);

  useEffect(() => {
    if (exerciseLogs.length > 0) {
      localStorage.setItem('fitmente-exercise-logs', JSON.stringify(exerciseLogs));
    }
  }, [exerciseLogs]);

  async function login(email: string, password: string) {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Error al iniciar sesión');

    setSupabaseUserId(data.user.id);
    await loadUserFromDB(data.user.id);
  }

  async function register(email: string, password: string) {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? 'Error al crear la cuenta');

    setSupabaseUserId(data.user.id);
    setScreen('welcome');
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    resetApp();
  }

  const completeOnboarding = async (finalProfile?: Partial<UserProfile>) => {
    const onboarding = userLevel === 'beginner'
      ? beginnerOnboarding as BeginnerOnboarding
      : advancedOnboarding as AdvancedOnboarding;

    const daysPerWeek = 'daysPerWeek' in onboarding ? onboarding.daysPerWeek : 3;
    const workoutDuration = 'workoutDuration' in onboarding ? onboarding.workoutDuration : '45min';

    // Use finalProfile if provided (avoids React state batching race condition)
    const resolvedProfile = finalProfile ?? userProfile;

    const motorInput: Partial<MotorInput> = {
      goal: onboarding.goal,
      level: userLevel ?? undefined,
      experienceLevel: 'experienceLevel' in onboarding ? onboarding.experienceLevel : undefined,
      priorityMuscles: onboarding.priorityMuscles ?? [],
      injuries: resolvedProfile.injuries ?? [],
      excludedExercises: resolvedProfile.excludedExercises ?? [],
      weight: resolvedProfile.weight,
      height: resolvedProfile.height,
      biologicalProfile: resolvedProfile.biologicalProfile,
      otherSports: resolvedProfile.otherSports ?? [],
      otherSportsDays: resolvedProfile.otherSportsDays ?? 0,
      userId: supabaseUserId ?? undefined,
    };

    // Vista previa de la semana. Con 3 y 4 días hay dos repartos igual de válidos
    // y elige el usuario; con el resto se enseña el suyo y se confirma. Se genera
    // aquí cada vez, así que siempre lleva las últimas respuestas.
    setPlanOptions(generatePlanOptions({
      daysPerWeek, workoutDuration: workoutDuration || '45min', startFrom: 1,
      customDays: customDaysFromTrainingDays(onboarding.trainingDays, daysPerWeek),
      ...motorInput,
    }));
    setPendingOnboarding({ onboarding, resolvedProfile });
    setScreen('plan-choice');
  };

  // Días que el usuario marcó en el calendario del onboarding; si no cuadran con
  // el número de sesiones, se usa la distribución equidistante.
  function customDaysFromTrainingDays(trainingDays: TrainingDay[] | undefined, daysPerWeek: number): number[] | undefined {
    if (!trainingDays || trainingDays.length === 0) return undefined;
    const days = trainingDays.map(td => WEEK_DAYS.indexOf(td.day)).filter(i => i >= 0).sort((a, b) => a - b);
    return days.length === daysPerWeek ? days : undefined;
  }

  const choosePlanOption = (index: number) => {
    if (!planOptions || !pendingOnboarding) return;
    const chosen = planOptions[index] ?? planOptions[0];
    const { onboarding, resolvedProfile } = pendingOnboarding;
    // Se guarda el reparto para que las semanas siguientes lo mantengan.
    const distribution = distributionOf(chosen[0]?.motorTrace?.split);
    finalizeOnboarding({ ...onboarding, distribution }, resolvedProfile, chosen.length, chosen);
    setPlanOptions(null);
    setPendingOnboarding(null);
    setResumeOnboarding(false);
  };

  const finalizeOnboarding = (
    onboarding: BeginnerOnboarding | AdvancedOnboarding,
    resolvedProfile: Partial<UserProfile>,
    daysPerWeek: number,
    weeklySessions: WeeklySession[],
  ) => {
    // El domingo la semana en curso ya es la que empieza mañana.
    const nextWeek = onboarding.startWeekPreference === 'next-week' && weekdayIndex(new Date()) !== 6;
    const newUser: User = {
      id: supabaseUserId ?? `user-${Date.now()}`,
      level: userLevel!,
      onboarding,
      profile: resolvedProfile as UserProfile,
      sessions: [],
      weeklySessions,
      createdAt: new Date(),
      currentWeek: 1,
      lastWeeklyCheckIn: nextWeek ? planWeekStart(new Date(), 1) : new Date(),
    };
    setUser(newUser);

    // Persist to DB if authenticated
    if (supabaseUserId) {
      const payload = { ...onboardingRow(userLevel!, onboarding, daysPerWeek), profile: resolvedProfile };

      fetch('/api/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(async res => {
          if (!res.ok) console.error('[onboarding] Error al guardar:', await res.json());
          else console.log('[onboarding] Guardado correctamente en DB');
        })
        .catch(err => console.error('[onboarding] Fetch fallido:', err));

      persistWeek(weeklySessions, nextWeek ? 1 : 0)
        .then(async res => {
          if (!res.ok) console.error('[sessions] Error al guardar:', await res.json());
          else console.log('[sessions] Sesiones guardadas en DB');
        })
        .catch(err => console.error('[sessions] Fetch fallido:', err));
    }

    setScreen('check-in');
  };

  const completeWeeklySession = async (sessionId: string, logs?: ExerciseLog[], sessionInstance?: Exercise[], actualMinutes?: number) => {
    if (!user) return;

    // Si se entrena otro día del previsto, las sesiones se reordenan (la hecha
    // se queda hoy y la de hoy pasa al día que queda libre).
    // Lo entrenado de verdad (parcial o adaptado por energía), para las tarjetas de compartir.
    const doneInstance = sessionInstance
      ?? (selectedWeeklySession && planSessionId(selectedWeeklySession) === sessionId ? selectedWeeklySession.exercises : undefined);
    const daysBefore = new Map(user.weeklySessions.map(s => [s.id, s.dayOfWeek]));
    const updatedSessions = reassignDays(user.weeklySessions, sessionId).map(session =>
      session.id === sessionId
        ? { ...session, status: 'completed' as const, completedAt: new Date(), doneExercises: doneInstance, actualMinutes }
        : session
    );
    const daysChanged = updatedSessions.some(s => s.id !== sessionId && daysBefore.get(s.id) !== s.dayOfWeek);

    const currentTotal = user.totalCompletedSessions || 0;

    setUser({
      ...user,
      weeklySessions: updatedSessions,
      totalCompletedSessions: currentTotal + 1,
    });

    if (logs && logs.length > 0) {
      setExerciseLogs(prev => [...prev, ...logs]);
    }

    // Persist to DB if authenticated
    if (supabaseUserId) {
      // Mark session as completed
      if (daysChanged) {
        persistWeek(updatedSessions).catch(() => { /* silently ignore */ });
      }
      fetch(`/api/sessions/${sessionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed', completedAt: new Date().toISOString() }),
      }).catch(() => { /* silently ignore */ });

      // Create workout session record + logs (también sin pesos si se indica
      // qué ejercicios se hicieron: entreno parcial del modo simple).
      if ((logs && logs.length > 0) || sessionInstance) {
        fetch('/api/workouts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            weeklySessionId: sessionId,
            date: new Date().toISOString(),
            energyLevel: todayEnergy,
            completed: true,
            mode: workoutMode,
            // Ejercicios realmente presentados hoy (Session Instance ya
            // adaptada por energía en EnergyCheckScreen, si aplicó).
            sessionInstance: sessionInstance ?? (selectedWeeklySession && planSessionId(selectedWeeklySession) === sessionId ? selectedWeeklySession.exercises : undefined),
          }),
        })
          .then(res => res.json())
          .then(data => {
            if (data.data?.id && logs && logs.length > 0) {
              fetch(`/api/workouts/${data.data.id}/logs`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(logs),
              }).catch(() => { /* silently ignore */ });
            }
          })
          .catch(() => { /* silently ignore */ });
      }
    }
  };

  const moveSession = (sessionId: string, toSessionNumber: number) => {
    if (!user) return;

    const sessionToMove = user.weeklySessions.find(s => s.id === sessionId);
    if (!sessionToMove) return;

    // Reorder sessions
    const otherSessions = user.weeklySessions.filter(s => s.id !== sessionId);
    const newSessions = [...otherSessions];
    newSessions.splice(toSessionNumber - 1, 0, sessionToMove);

    // Update session numbers
    const updatedSessions = newSessions.map((s, i) => ({
      ...s,
      sessionNumber: i + 1,
    }));

    setUser({
      ...user,
      weeklySessions: updatedSessions,
    });
  };

  const removeSession = (sessionId: string) => {
    if (!user) return;

    const updatedSessions = user.weeklySessions
      .filter(s => s.id !== sessionId)
      .map((s, i) => ({ ...s, sessionNumber: i + 1 }));

    setUser({
      ...user,
      weeklySessions: updatedSessions,
    });
    if (supabaseUserId) {
      fetch(`/api/sessions/${sessionId}`, { method: 'DELETE' }).catch(() => {});
    }
  };

  // Mover una sesión a otro día (0 = lunes); si ese día había otra pendiente, se intercambian.
  const setSessionDay = (sessionId: string, day: number) => {
    if (!user) return;
    const list = user.weeklySessions.map((s, i) => ({ ...s, dayOfWeek: s.dayOfWeek ?? defaultDay(i, user.weeklySessions.length) }));
    const moving = list.find(s => s.id === sessionId);
    if (!moving) return;
    const occupant = list.find(s => s.id !== sessionId && s.status !== 'completed' && s.dayOfWeek === day);
    const updatedSessions = list.map(s =>
      s.id === sessionId ? { ...s, dayOfWeek: day } : occupant && s.id === occupant.id ? { ...s, dayOfWeek: moving.dayOfWeek } : s);
    setUser({ ...user, weeklySessions: updatedSessions });
    if (supabaseUserId) {
      persistWeek(updatedSessions).catch(() => {});
    }
  };

  // El tiempo del onboarding solo crea la primera semana: cada sesión puede
  // cambiar de tiempo cuando se quiera y el Motor la rehace con ese techo.
  const changeSessionMinutes = (session: WeeklySession, minutes: number): WeeklySession => {
    if (!user || session.status === 'completed' || minutes === session.duration) return session;
    const ob = user.onboarding as Partial<BeginnerOnboarding & AdvancedOnboarding>;
    const rebuilt = sessionForMinutes(session, {
      daysPerWeek: ob.daysPerWeek || 3,
      workoutDuration: ob.workoutDuration || '45min',
      startFrom: 1,
      ...motorInputFromUser(user),
    } as MotorInput, minutes);
    const updated: WeeklySession = { ...rebuilt, id: session.id, baseSessionId: session.baseSessionId };
    const updatedSessions = user.weeklySessions.map(s => (s.id === session.id ? updated : s));
    setUser({ ...user, weeklySessions: updatedSessions });
    if (supabaseUserId) {
      persistWeek(updatedSessions).catch(() => {});
    }
    return updated;
  };

  const loadWeekSessions = async (offset: number): Promise<WeeklySession[]> => {
    if (!supabaseUserId) {
      // Sin cuenta: las semanas pasadas salen del historial guardado en el dispositivo.
      const history = [...(user?.weeklyHistory ?? [])].sort((a, b) => a.weekNumber - b.weekNumber);
      return offset < 0 ? history[history.length + offset]?.sessions ?? [] : [];
    }
    try {
      const res = await fetch(`/api/sessions/weekly?offset=${offset + planShift()}`);
      const json = await res.json();
      return ((json.data ?? []) as Record<string, unknown>[]).map(s => ({
        id: s.id as string,
        sessionNumber: s.session_number as number,
        name: s.name as string,
        targetMuscles: s.target_muscles as string,
        duration: s.duration as number,
        exercises: (s.exercises as Exercise[] | null) ?? [],
        status: s.status as 'completed' | 'available' | 'locked',
        completedAt: s.completed_at ? new Date(s.completed_at as string) : undefined,
        dayOfWeek: typeof s.day_of_week === 'number' ? s.day_of_week : undefined,
      }));
    } catch {
      return [];
    }
  };

  const saveNextWeekPlan = async (sessions: WeeklySession[]): Promise<boolean> => {
    if (!supabaseUserId) return false;
    try {
      const res = await fetch(`/api/sessions/weekly?offset=${1 + planShift()}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sessions),
      });
      return res.ok;
    } catch {
      return false;
    }
  };

  const addFreeSession = (exercises: Exercise[], name = 'Entrenamiento libre', minutes?: number, day?: number): WeeklySession | null => {
    if (!user || exercises.length === 0) return null;
    const labels: Record<string, string> = { chest: 'Pecho', back: 'Espalda', shoulders: 'Hombros', legs: 'Pierna', arms: 'Brazos', core: 'Core' };
    const muscles = [...new Set(exercises.map(e => labels[e.targetMuscle]).filter(Boolean))];
    const session: WeeklySession = {
      id: crypto.randomUUID(),
      sessionNumber: user.weeklySessions.length + 1,
      name,
      targetMuscles: muscles.join(', ') || 'Libre',
      duration: 0,
      exercises,
      status: 'available',
      dayOfWeek: day ?? (new Date().getDay() + 6) % 7,
    };
    // Si se eligió un tiempo, se muestra ese; si no, la estimación.
    session.duration = minutes ?? estimateSessionMinutes(session);
    const updatedSessions = [...user.weeklySessions, session];
    setUser({ ...user, weeklySessions: updatedSessions });
    if (supabaseUserId) {
      persistWeek(updatedSessions).catch(() => {});
    }
    return session;
  };

  const addMotorSession = (opts: { place: 'gym' | 'outdoor'; focus: string; minutes: number; day?: number }): WeeklySession | null => {
    if (!user) return null;
    const ob = user.onboarding as Partial<BeginnerOnboarding & AdvancedOnboarding>;
    const base = { daysPerWeek: ob.daysPerWeek || 3, workoutDuration: ob.workoutDuration || '45min', startFrom: 1, ...motorInputFromUser(user) } as MotorInput;
    if (opts.place === 'outdoor') return addFreeSession(buildOutdoorSession(base, opts.minutes), 'Calle y barras', opts.minutes, opts.day);
    if (opts.focus === 'cardio') { const c = buildCardioSession({ place: 'gym', minutes: opts.minutes, style: 'mixto' }); return addFreeSession(c.exercises, c.name, opts.minutes, opts.day); }
    if (opts.focus === 'crossfit') { const w = buildWodSession({ minutes: opts.minutes, advanced: base.level === 'advanced' }); return addFreeSession(w.exercises, w.name, opts.minutes, opts.day); }
    const session = buildMotorWorkout(base, { focus: opts.focus, minutes: opts.minutes }).workout?.session;
    return session ? addFreeSession(session.exercises, session.name, opts.minutes, opts.day) : null;
  };

  const addSessionFromCoach = (workout: import('@/types/user').CoachWorkout) => {
    if (!user) return;

    // Sesión del Motor (Coach v1.8): se conserva tal cual con todos sus datos.
    // Sin templateKey para no alterar la continuidad del plan semanal.
    const motorSession: WeeklySession | null = workout.session
      ? { ...workout.session, id: crypto.randomUUID(), sessionNumber: user.weeklySessions.length + 1, status: 'available', templateKey: undefined, dayOfWeek: undefined }
      : null;
    const newSession: WeeklySession = motorSession ?? {
      id: crypto.randomUUID(),
      sessionNumber: user.weeklySessions.length + 1,
      name: workout.name,
      targetMuscles: workout.targetMuscles,
      duration: workout.duration,
      exercises: workout.exercises.map((ex, i) => ({
        id: `coach-${Date.now()}-${i}`,
        name: ex.name,
        targetMuscle: 'none' as const,
        sets: ex.sets,
        reps: ex.reps,
        restSeconds: ex.restSeconds,
        instructions: ex.instructions,
        alternatives: [],
        variations: [],
      })),
      status: 'available',
    };

    const updatedSessions = [...user.weeklySessions, newSession];
    setUser({ ...user, weeklySessions: updatedSessions });

    if (supabaseUserId) {
      persistWeek(updatedSessions).catch(() => {});
    }

    setScreen('dashboard');
  };

  const HISTORY_LS_KEY = supabaseUserId ? `fitmente-weekly-history-${supabaseUserId}` : null;

  // Persiste el historial semanal: Supabase (fuente de verdad) + localStorage (respaldo offline)
  const saveHistoryToLS = (history: WeekRecord[]) => {
    if (HISTORY_LS_KEY) {
      try { localStorage.setItem(HISTORY_LS_KEY, JSON.stringify(history)); } catch { /* ignore */ }
    }
    if (supabaseUserId && history.length > 0) {
      fetch('/api/history/weekly', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(history),
      }).catch(() => { /* ignore */ });
    }
  };

  const handleWeeklyCheckIn = (preference: 'same' | 'change' | 'decide-later') => {
    if (!user) return;

    const onboarding = user.onboarding as BeginnerOnboarding;
    const daysPerWeek = onboarding.daysPerWeek || 3;
    const workoutDuration = onboarding.workoutDuration || '45min';

    // Archive the current week before rolling over
    const weekRecord: WeekRecord = {
      weekNumber: user.currentWeek,
      sessions: user.weeklySessions.map(s => ({
        ...s,
        completedAt: s.completedAt ? new Date(s.completedAt) : undefined,
      })),
      startedAt: user.lastWeeklyCheckIn?.toISOString() || new Date().toISOString(),
      closedAt: new Date().toISOString(),
    };
    const updatedHistory = [...(user.weeklyHistory || []), weekRecord];
    saveHistoryToLS(updatedHistory);

    // Calculate starting session number for new week (continuous numbering)
    const lastSessionNum = user.weeklySessions.reduce((max, s) => Math.max(max, s.sessionNumber), 0);
    const nextStartFrom = lastSessionNum + 1;

    if (preference === 'same') {
      const newSessions = generateWeeklySessions(daysPerWeek, workoutDuration, nextStartFrom, undefined, motorInputFromUser(user));
      setUser({
        ...user,
        weeklySessions: newSessions,
        weeklyHistory: updatedHistory,
        currentWeek: user.currentWeek + 1,
        lastWeeklyCheckIn: new Date(),
      });
    } else if (preference === 'decide-later') {
      setUser({
        ...user,
        weeklyHistory: updatedHistory,
        currentWeek: user.currentWeek + 1,
        lastWeeklyCheckIn: new Date(),
      });
    }

    setShowWeeklyCheckIn(false);
  };

  // ── Planificador semanal ──────────────────────────────────────────────────────

  // true cuando TODAS las sesiones de la semana actual están completadas
  const weekPlannerPending = !!(
    user &&
    user.weeklySessions.length > 0 &&
    user.weeklySessions.every(s => s.status === 'completed')
  );

  // Genera una preview de las sesiones de la próxima semana (sin archivar nada)
  const rebuildSession = (session: WeeklySession, minutes: number, days?: number): WeeklySession => {
    if (!user || minutes === session.duration) return session;
    const ob = user.onboarding as Partial<BeginnerOnboarding & AdvancedOnboarding>;
    const rebuilt = sessionForMinutes(session, {
      daysPerWeek: days ?? (ob.daysPerWeek || 3),
      workoutDuration: ob.workoutDuration || '45min',
      startFrom: 1,
      ...motorInputFromUser(user),
    } as MotorInput, minutes);
    return { ...rebuilt, id: session.id, baseSessionId: session.baseSessionId, dayOfWeek: session.dayOfWeek };
  };

  const generateNextWeekPreview = (days?: number): WeeklySession[] => {
    if (!user) return [];
    const onboarding = user.onboarding as BeginnerOnboarding;
    // El número de días del onboarding es el de partida; cada semana se puede cambiar.
    const daysPerWeek = days ?? (onboarding.daysPerWeek || 3);
    const workoutDuration = onboarding.workoutDuration || '45min';
    const lastSessionNum = user.weeklySessions.reduce((max, s) => Math.max(max, s.sessionNumber), 0);
    return generateWeeklySessions(daysPerWeek, workoutDuration, lastSessionNum + 1, undefined, motorInputFromUser(user));
  };

  // Archiva la semana actual y guarda el plan confirmado por el usuario
  const startNewWeekWithPlan = (sessions: WeeklySession[]) => {
    if (!user) return;

    const weekRecord: WeekRecord = {
      weekNumber: user.currentWeek,
      sessions: user.weeklySessions.map(s => ({
        ...s,
        completedAt: s.completedAt ? new Date(s.completedAt) : undefined,
      })),
      startedAt: user.lastWeeklyCheckIn?.toISOString() || new Date().toISOString(),
      closedAt: new Date().toISOString(),
    };
    const updatedHistory = [...(user.weeklyHistory || []), weekRecord];
    saveHistoryToLS(updatedHistory);

    // Primera sesión disponible, resto bloqueadas
    const readySessions = sessions.map((s, i) => ({
      ...s,
      status: (i === 0 ? 'available' : 'locked') as import('@/types/user').SessionStatus,
    }));

    setUser({
      ...user,
      weeklySessions: readySessions,
      weeklyHistory: updatedHistory,
      currentWeek: user.currentWeek + 1,
      lastWeeklyCheckIn: new Date(),
    });

    // Persiste en BD
    if (supabaseUserId) {
      persistWeek(readySessions).catch(() => {});
    }

    setShowWeeklyCheckIn(false);
  };

  // Siembra 3 semanas de entrenos de demo para comprobar el historial
  const seedDemoWeeks = () => {
    if (!user) return;
    const now = new Date();
    const daysAgo = (d: number) => { const dt = new Date(now); dt.setDate(dt.getDate() - d); return dt; };

    const makeSession = (num: number, name: string, targetMuscles: string, daysBack: number): WeeklySession => ({
      id: crypto.randomUUID(),
      sessionNumber: num,
      name,
      targetMuscles,
      duration: 45,
      exercises: SAMPLE_EXERCISES['full-body'],
      status: 'completed',
      completedAt: daysAgo(daysBack),
    });

    const fakeWeeks: WeekRecord[] = [
      {
        weekNumber: 1,
        startedAt: daysAgo(28).toISOString(),
        closedAt:  daysAgo(21).toISOString(),
        sessions: [
          makeSession(1, 'Full Body', 'Todo el cuerpo', 27),
          makeSession(2, 'Tren Superior', 'Pecho, espalda, hombros', 25),
          makeSession(3, 'Tren Inferior', 'Piernas y core', 23),
        ],
      },
      {
        weekNumber: 2,
        startedAt: daysAgo(21).toISOString(),
        closedAt:  daysAgo(14).toISOString(),
        sessions: [
          makeSession(4, 'Full Body', 'Todo el cuerpo', 20),
          makeSession(5, 'Tren Superior', 'Pecho, espalda, hombros', 18),
          makeSession(6, 'Tren Inferior', 'Piernas y core', 16),
        ],
      },
      {
        weekNumber: 3,
        startedAt: daysAgo(14).toISOString(),
        closedAt:  daysAgo(7).toISOString(),
        sessions: [
          makeSession(7, 'Full Body', 'Todo el cuerpo', 13),
          makeSession(8, 'Tren Superior', 'Pecho, espalda, hombros', 11),
          makeSession(9, 'Tren Inferior', 'Piernas y core', 9),
        ],
      },
    ];

    const updatedHistory = [...fakeWeeks, ...(user.weeklyHistory || [])];
    saveHistoryToLS(updatedHistory);
    setUser({
      ...user,
      weeklyHistory: updatedHistory,
      currentWeek: Math.max(user.currentWeek, 4),
      totalCompletedSessions: (user.totalCompletedSessions || 0) + 9,
    });
  };

  const getExerciseHistory = (exerciseId: string): ExerciseLog[] => {
    // Los registros antiguos pueden llevar el ID de una versión previa de la Biblioteca.
    const id = canonicalExerciseId(exerciseId);
    return exerciseLogs.filter(log => canonicalExerciseId(log.exerciseId) === id);
  };

  const getExerciseByName = (name: string): Exercise | undefined => {
    const allExercisesFlat = [...motorCatalog(), ...EXTRA_CATALOG, ...Object.values(SAMPLE_EXERCISES).flat()];
    return allExercisesFlat.find(ex => ex.name === name);
  };

  // Catálogo único de ejercicios (para añadir/cambiar en una sesión) —
  // primero la lista oficial BOE-FK, después los legacy de muestra
  const getExerciseCatalog = (): Exercise[] => {
    const flat = [...motorCatalog(), ...EXTRA_CATALOG, ...Object.values(SAMPLE_EXERCISES).flat()];
    const seen = new Set<string>();
    return flat.filter(ex => {
      if (seen.has(ex.name)) return false;
      seen.add(ex.name);
      return true;
    });
  };

  // Reemplaza los ejercicios de una sesión y persiste
  const updateSessionExercises = (sessionId: string, exercises: Exercise[]) => {
    if (!user) return;
    const updatedSessions = user.weeklySessions.map(s =>
      s.id === sessionId ? { ...s, exercises } : s
    );
    setUser({ ...user, weeklySessions: updatedSessions });
    if (selectedWeeklySession?.id === sessionId) {
      setSelectedWeeklySession({ ...selectedWeeklySession, exercises });
    }
    if (supabaseUserId) {
      persistWeek(updatedSessions).catch(() => {});
    }
  };

  const resetApp = () => {
    localStorage.removeItem('fitmente-user');
    localStorage.removeItem('fitmente-exercise-logs');
    setUser(null);
    setSupabaseUserId(null);
    setUserLevel(null);
    setBeginnerOnboarding({});
    setAdvancedOnboarding({});
    setUserProfile({});
    setPlanOptions(null);
    setPendingOnboarding(null);
    setResumeOnboarding(false);
    setTodayEnergy(null);
    setCurrentSession(null);
    setSelectedWeeklySession(null);
    setWorkoutMode(null);
    setExerciseLogs([]);
    setShowWeeklyCheckIn(false);
    setScreen('auth');
  };

  async function updateAvatar(file: File): Promise<boolean> {
    if (!user) return false;
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/profile/avatar', { method: 'POST', body: formData });
      const data = await res.json();
      if (!data.url) return false;
      setUser({ ...user, profile: { ...user.profile, avatarUrl: data.url } });
      return true;
    } catch {
      return false;
    }
  }

  function updateTrainingPrefs(prefs: { daysPerWeek?: number; workoutDuration?: WorkoutDuration }) {
    if (!user) return;
    setUser({ ...user, onboarding: { ...user.onboarding, ...prefs } as User['onboarding'] });
    if (supabaseUserId) {
      fetch('/api/onboarding', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days_per_week: prefs.daysPerWeek, workout_duration: prefs.workoutDuration }),
      }).catch(() => {});
    }
  }

  return (
    <AppContext.Provider
      value={{
        screen,
        setScreen,
        user,
        setUser,
        userLevel,
        setUserLevel,
        beginnerOnboarding,
        setBeginnerOnboarding,
        advancedOnboarding,
        setAdvancedOnboarding,
        userProfile,
        setUserProfile,
        todayEnergy,
        setTodayEnergy,
        currentSession,
        setCurrentSession,
        selectedWeeklySession,
        setSelectedWeeklySession,
        workoutMode,
        setWorkoutMode,
        includeWarmup,
        setIncludeWarmup,
        showWeeklyCheckIn,
        setShowWeeklyCheckIn,
        exerciseLogs,
        authLoading,
        supabaseUserId,
        isDark,
        toggleDarkMode,
        appearance,
        setAppearance,
        login,
        register,
        logout,
        completeOnboarding,
        planOptions,
        choosePlanOption,
        resumeOnboarding,
        setResumeOnboarding,
        completeWeeklySession,
        moveSession,
        removeSession,
        setSessionDay,
        addSessionFromCoach,
        addFreeSession,
        addMotorSession,
        changeSessionMinutes,
        loadWeekSessions,
        saveNextWeekPlan,
        handleWeeklyCheckIn,
        weekPlannerPending,
        generateNextWeekPreview,
        rebuildSession,
        startNewWeekWithPlan,
        getExerciseHistory,
        getExerciseByName,
        getExerciseCatalog,
        updateSessionExercises,
        updateAvatar,
        updateTrainingPrefs,
        resetApp,
        seedDemoWeeks,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
