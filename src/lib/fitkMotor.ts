// ─────────────────────────────────────────────────────────────────────
// Motor Fit-K — Biblioteca v2.17
//
// Implementa FIT-K_Instrucciones.docx + hoja "Flujo Motor" de la
// Biblioteca v2.17 (Matriz muscular P/S/C/E, fichas V2 por bloque). Regla central: primero se decide qué necesita la semana
// y cada sesión (estructura → slots funcionales); la elección del ejercicio
// concreto es una fase tardía. El scoring ordena candidatos válidos, no
// manda sobre Safety, Hard Filters ni la estabilidad de lo que funciona.
//
// Flujo (hoja Flujo Motor):
//   1 contexto → 2 Hard Filters/Safety → 3 estructura semanal → 4 rol de
//   sesión → 5 necesidades/dosis → 6 slots → 7 candidatos → 8 scoring +
//   historial + preferencias → 9 redundancia/indirecto → 10 tiempo →
//   11 validación semanal → 12 adaptación (Ajuste → Sustitución → Reprog.)
//
// Determinista: misma entrada y mismo estado → mismas decisiones (sec. 19).
// Los pesos numéricos son parámetros de producto V1 (🟡), no fisiología.
// ─────────────────────────────────────────────────────────────────────
import { defaultDay } from '@/lib/weekCalendar';
import type {
  Exercise, ExerciseMotorTrace, ExerciseVariation, ExerciseVariationType,
  EnergyLevel, MuscleGroup, SessionMotorTrace, WeeklySession,
} from '@/types/user';
import { LIBRARY, libraryById, muscleByCode, resolveLibraryId, variantsFor, type LibraryExercise } from '@/lib/fitkLibrary';
import { KEEP_STATES, type ProgressState } from '@/lib/fitkProgression';
import {
  GROUP_LABEL, ONLY_BY_PREFERENCE, PRIORITY_EXTRA_FN, PRIORITY_GROUPS, REST_SECONDS, SETS, SITUATION_LABEL, SPECIAL_STATIONS, TIME_MODEL,
  V1_STRUCTURES, VOLUME_REFERENCE, VOL_GROUPS, matrixOf, situationOf,
  type PlanDistribution, type Situation, type V1Structure, type VolGroup,
} from '@/lib/fitkSpecV1';
import { distributeIdeal, fitWeek, sessionSeconds as v1SessionSeconds, weekCoverage, type V1Item, type V1Variant } from '@/lib/fitkWeekV1';

export const MOTOR_VERSION = '2.17';

// ── Utilidades ───────────────────────────────────────────────────────
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function fnv1a(str: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const roundTo = (n: number, step: number) => Math.round(n / step) * step;

const LEVEL_MAP: Record<string, number> = {
  'Mínimo': 0, 'Bajo': 0, 'Baja': 0,
  'Bajo-Medio': 0.25, 'Baja-Media': 0.25, 'Medio-Bajo': 0.25, 'Media-Baja': 0.25, 'No prioritario': 0.25,
  'Medio': 0.5, 'Media': 0.5, 'Variable': 0.5,
  'Medio-Alto': 0.75, 'Media-Alta': 0.75,
  'Alto': 1, 'Alta': 1, 'Muy alto': 1, 'Muy alta': 1,
};
const level = (raw: string | undefined) => (raw ? LEVEL_MAP[raw.trim()] ?? 0.5 : 0.5);

const BLOCK_TO_MUSCLE: Record<string, MuscleGroup> = {
  'Pecho': 'chest', 'Espalda': 'back', 'Trapecio': 'back', 'Hombro': 'shoulders',
  'Bíceps': 'arms', 'Tríceps': 'arms', 'Antebrazo': 'arms',
  'Pierna': 'legs', 'Isquios': 'legs', 'Glúteos': 'legs', 'Gemelos': 'legs', 'Aductores': 'legs',
  'Tibial anterior': 'legs', 'Flexores de cadera': 'legs',
  'Core': 'core',
};

// Grupo del Diccionario muscular → grupo de prioridad. Mismo código muscular
// en trabajo directo e indirecto (MOTOR-MATRIX-CROSSBLOCK-104).
const DICTIONARY_GROUP_TO_PRIORITY: Record<string, PriorityGroup> = {
  'Pecho': 'chest',
  'Tríceps': 'arms', 'Bíceps': 'arms', 'Bíceps/brazo': 'arms', 'Antebrazo': 'arms',
  'Hombros': 'shoulders', 'Manguito rotador': 'shoulders',
  'Espalda': 'back', 'Espalda alta': 'back', 'Trapecio': 'back',
  'Core': 'core', 'Core/espalda': 'core',
  'Pierna': 'legs', 'Glúteos': 'legs', 'Isquios': 'legs', 'Aductores': 'legs', 'Gemelos': 'legs',
  'Cadera': 'legs', 'Pierna inferior': 'legs', 'Flexores de cadera': 'legs',
};
const priorityGroupOfMuscle = (code: string): PriorityGroup =>
  DICTIONARY_GROUP_TO_PRIORITY[muscleByCode.get(code)?.group ?? ''] ?? 'other';

// ── Equipamiento (Hard Filter) ───────────────────────────────────────
export const ALL_EQUIPMENT = [
  'barra', 'mancuernas', 'maquina', 'polea', 'smith', 'prensa', 'banco',
  'rack', 'dominadas', 'paralelas', 'banda', 'ghd', 'suspension',
] as const;
export type EquipmentCategory = typeof ALL_EQUIPMENT[number];

function equipmentAvailable(ex: LibraryExercise, available?: readonly string[]): boolean {
  if (!available) return true; // sin perfil de equipo = gimnasio completo
  const set = new Set(available);
  return ex.equipmentOptions.some(opt => opt.every(item => set.has(item)));
}

/** ID de ejercicio de la app ("fk-<ficha>") con la ficha traducida a su ID actual. */
export const canonicalExerciseId = (id: string): string =>
  id.startsWith('fk-') ? `fk-${resolveLibraryId(id.slice(3))}` : id;

// ── Funciones de slot (MOTOR-SLOT-031 / MOTOR-FUNCTION-012) ──────────
// Un slot expresa una necesidad funcional, no un nombre de ejercicio.
export type SlotFn =
  | 'empuje_horizontal' | 'empuje_inclinado' | 'empuje_declinado' | 'aduccion_pecho' | 'empuje_vertical'
  | 'deltoide_lateral' | 'deltoide_posterior' | 'deltoide_anterior' | 'manguito'
  | 'tiron_vertical' | 'tiron_horizontal'
  | 'pullover' | 'biceps' | 'triceps' | 'triceps_compuesto' | 'trapecio'
  | 'dominante_rodilla' | 'unilateral_rodilla' | 'extension_rodilla' | 'bisagra'
  | 'flexion_rodilla' | 'extension_cadera' | 'abduccion_cadera' | 'aduccion_cadera'
  | 'gemelo' | 'tibial' | 'flexores_cadera' | 'core' | 'antebrazo' | 'cuello';

export type SlotRole = 'principal' | 'secundario' | 'complementario';
type PriorityGroup = 'chest' | 'back' | 'shoulders' | 'arms' | 'legs' | 'core' | 'other';

const inFamily = (e: LibraryExercise, ...families: string[]) => families.includes(e.family);

// Las funciones se leen de la Familia de la Biblioteca v2.17 (función antes
// que etiqueta, MOTOR-LOWER-FUNCTION-079 / MOTOR-HIERARCHY-031). Cada ficha
// cae en exactamente una función; scripts/verify-fitk-motor.ts lo comprueba.
const FUNCTIONS: Record<SlotFn, { label: string; group: PriorityGroup; zone: 'superior' | 'inferior' | 'core'; matches: (e: LibraryExercise) => boolean }> = {
  empuje_horizontal: { label: 'Empuje horizontal', group: 'chest', zone: 'superior', matches: e => e.block === 'Pecho' && inFamily(e, 'Press horizontal') },
  empuje_inclinado: { label: 'Empuje inclinado', group: 'chest', zone: 'superior', matches: e => e.block === 'Pecho' && inFamily(e, 'Press inclinado') },
  empuje_declinado: { label: 'Empuje declinado', group: 'chest', zone: 'superior', matches: e => e.block === 'Pecho' && inFamily(e, 'Press declinado') },
  aduccion_pecho: { label: 'Aducción de pecho', group: 'chest', zone: 'superior', matches: e => inFamily(e, 'Aducción horizontal') },
  empuje_vertical: { label: 'Empuje vertical', group: 'shoulders', zone: 'superior', matches: e => e.block === 'Hombro' && inFamily(e, 'Press vertical', 'Press diagonal') },
  deltoide_lateral: { label: 'Deltoide lateral', group: 'shoulders', zone: 'superior', matches: e => e.block === 'Hombro' && inFamily(e, 'Abducción', 'Elevación gran recorrido', 'Abducción + elevación escapular') },
  // MOTOR-COMPLEMENT-018: deltoide posterior NO cuenta como tirón principal de espalda.
  deltoide_posterior: { label: 'Deltoide posterior / escapular', group: 'shoulders', zone: 'superior', matches: e => inFamily(e, 'Deltoide posterior', 'Deltoide posterior / tirón horizontal', 'Tirón alto / escapular', 'Elevación escapular funcional') },
  // MOTOR-SHOULDER-INDIRECT-059: el deltoide anterior ya recibe trabajo de los presses; directo solo a petición.
  deltoide_anterior: { label: 'Deltoide anterior', group: 'shoulders', zone: 'superior', matches: e => inFamily(e, 'Flexión hombro') },
  manguito: { label: 'Rotación externa / manguito', group: 'shoulders', zone: 'superior', matches: e => inFamily(e, 'Manguito rotador') },
  tiron_vertical: { label: 'Tirón vertical', group: 'back', zone: 'superior', matches: e => e.block === 'Espalda' && inFamily(e, 'Tirón vertical') },
  tiron_horizontal: { label: 'Remo / tirón horizontal', group: 'back', zone: 'superior', matches: e => e.block === 'Espalda' && inFamily(e, 'Tirón horizontal', 'Tirón diagonal') },
  pullover: { label: 'Segundo patrón de espalda (pullover)', group: 'back', zone: 'superior', matches: e => inFamily(e, 'Extensión hombro') },
  biceps: { label: 'Bíceps directo', group: 'arms', zone: 'superior', matches: e => e.block === 'Bíceps' },
  triceps: { label: 'Tríceps directo', group: 'arms', zone: 'superior', matches: e => e.block === 'Tríceps' && e.movementPattern === 'Extensión codo' },
  triceps_compuesto: { label: 'Tríceps compuesto', group: 'arms', zone: 'superior', matches: e => e.block === 'Tríceps' && e.movementPattern !== 'Extensión codo' },
  trapecio: { label: 'Trapecio', group: 'other', zone: 'superior', matches: e => e.block === 'Trapecio' },
  dominante_rodilla: { label: 'Dominante de rodilla', group: 'legs', zone: 'inferior', matches: e => e.block === 'Pierna' && inFamily(e, 'Sentadilla', 'Sentadilla guiada', 'Prensa') },
  unilateral_rodilla: { label: 'Unilateral de rodilla', group: 'legs', zone: 'inferior', matches: e => e.block === 'Pierna' && inFamily(e, 'Unilateral', 'Zancada') },
  extension_rodilla: { label: 'Extensión de rodilla', group: 'legs', zone: 'inferior', matches: e => e.block === 'Pierna' && inFamily(e, 'Extensión de rodilla') },
  bisagra: { label: 'Bisagra de cadera', group: 'legs', zone: 'inferior', matches: e => inFamily(e, 'Bisagra de cadera', 'Bisagra unilateral', 'Peso muerto') || (e.block === 'Isquios' && inFamily(e, 'Extensión de cadera')) },
  flexion_rodilla: { label: 'Flexión de rodilla (femoral)', group: 'legs', zone: 'inferior', matches: e => e.block === 'Isquios' && inFamily(e, 'Flexión de rodilla') },
  extension_cadera: { label: 'Extensión de cadera (glúteo)', group: 'legs', zone: 'inferior', matches: e => e.block === 'Glúteos' && inFamily(e, 'Extensión horizontal de cadera', 'Extensión unilateral de cadera') },
  abduccion_cadera: { label: 'Abducción de cadera', group: 'legs', zone: 'inferior', matches: e => inFamily(e, 'Abducción de cadera') },
  aduccion_cadera: { label: 'Aducción de cadera', group: 'legs', zone: 'inferior', matches: e => e.block === 'Aductores' },
  gemelo: { label: 'Gemelo', group: 'legs', zone: 'inferior', matches: e => e.block === 'Gemelos' },
  // MOTOR-DORSIFLEX-092 / MOTOR-HIPFLEX-093: disponibles, no obligatorios en toda rutina.
  tibial: { label: 'Tibial anterior (dorsiflexión)', group: 'legs', zone: 'inferior', matches: e => e.block === 'Tibial anterior' },
  flexores_cadera: { label: 'Flexores de cadera', group: 'legs', zone: 'inferior', matches: e => e.block === 'Flexores de cadera' },
  core: { label: 'Core', group: 'core', zone: 'core', matches: e => e.block === 'Core' },
  antebrazo: { label: 'Antebrazo / agarre', group: 'other', zone: 'superior', matches: e => e.block === 'Antebrazo' },
  // MOTOR-NECK-OPTIN-094: solo si el usuario lo pide expresamente.
  cuello: { label: 'Cuello', group: 'other', zone: 'superior', matches: e => e.block === 'Cuello' },
};

/**
 * Funciones que las plantillas no programan por defecto y que el Coach
 * añade solo cuando el usuario las pide (reglas 059, 092, 093, 094).
 */
export const EXTRA_FUNCTIONS: Partial<Record<SlotFn, string>> = {
  empuje_declinado: 'press declinado de pecho',
  deltoide_anterior: 'deltoide anterior directo (elevación frontal)',
  manguito: 'rotación externa / manguito rotador',
  tibial: 'tibial anterior',
  flexores_cadera: 'flexores de cadera',
  cuello: 'cuello (solo si lo pide expresamente)',
  antebrazo: 'antebrazo / agarre',
  trapecio: 'trapecio',
  aduccion_cadera: 'aductores',
  abduccion_cadera: 'abducción de cadera',
};

/** Todas las funciones que casan con una ficha (debe ser exactamente una). */
export function slotFunctionsOf(ex: LibraryExercise): SlotFn[] {
  return (Object.keys(FUNCTIONS) as SlotFn[]).filter(fn => FUNCTIONS[fn].matches(ex));
}

function functionOf(ex: LibraryExercise): SlotFn {
  return (Object.keys(FUNCTIONS) as SlotFn[]).find(fn => FUNCTIONS[fn].matches(ex)) ?? 'core';
}

function roleFits(ex: LibraryExercise, role: SlotRole): boolean {
  if (role === 'principal') return ex.compatibleRoles.includes('Principal');
  if (role === 'secundario') return ex.compatibleRoles.includes('Principal') || ex.compatibleRoles.includes('Complementario');
  return true;
}

// ── Plantillas de sesión (sec. 4 de Instrucciones) ───────────────────
// Los slots opcionales no son checklist: solo se llenan si la necesidad
// semanal lo justifica y el tiempo lo permite.
interface SlotDef {
  fn: SlotFn;
  /** Motor V1: funciones que resuelven el slot (el ejercicio elegido fija `fn`). */
  accept?: SlotFn[];
  /** Motor V1: condición extra del candidato (trabajo directo del grupo del slot). */
  filter?: (ex: LibraryExercise) => boolean;
  role: SlotRole;
  optional: boolean;
  /** Cubre la prioridad del usuario (orden, scoring, dosis). */
  priority?: boolean;
  /** Parte protegida de la prioridad: no se recorta por tiempo y es esencial. */
  priorityCore?: boolean;
  /** Pedido expresamente por el usuario al Coach: no se recorta por tiempo. */
  requested?: boolean;
  added?: string;
}
type Zone = 'superior' | 'inferior' | 'completo';
interface SessionTemplate { key: string; name: string; targetMuscles: string; zone: Zone; slots: SlotDef[] }

const S = (fn: SlotFn, role: SlotRole, optional = false): SlotDef => ({ fn, role, optional });

const TEMPLATES: Record<string, SessionTemplate> = {
  fullA: { key: 'fullA', name: 'Full Body A', targetMuscles: 'Todo el cuerpo', zone: 'completo', slots: [
    S('dominante_rodilla', 'principal'), S('empuje_horizontal', 'principal'), S('tiron_horizontal', 'principal'),
    S('bisagra', 'secundario'), S('deltoide_lateral', 'complementario', true), S('core', 'complementario', true)] },
  fullB: { key: 'fullB', name: 'Full Body B', targetMuscles: 'Todo el cuerpo', zone: 'completo', slots: [
    S('bisagra', 'principal'), S('tiron_vertical', 'principal'), S('empuje_inclinado', 'principal'),
    S('unilateral_rodilla', 'secundario'), S('empuje_vertical', 'secundario', true),
    S('biceps', 'complementario', true), S('triceps', 'complementario', true)] },
  pechoTriceps: { key: 'pechoTriceps', name: 'Pecho y tríceps', targetMuscles: 'Pecho, tríceps', zone: 'superior', slots: [
    S('empuje_horizontal', 'principal'), S('empuje_inclinado', 'secundario'), S('aduccion_pecho', 'complementario', true),
    S('triceps', 'complementario'), S('triceps', 'complementario', true),
    S('triceps_compuesto', 'complementario', true), S('empuje_declinado', 'complementario', true)] },
  espaldaBiceps: { key: 'espaldaBiceps', name: 'Espalda y bíceps', targetMuscles: 'Espalda, bíceps', zone: 'superior', slots: [
    S('tiron_vertical', 'principal'), S('tiron_horizontal', 'secundario'), S('pullover', 'complementario', true),
    S('deltoide_posterior', 'complementario', true), S('biceps', 'complementario'), S('biceps', 'complementario', true),
    S('trapecio', 'complementario', true), S('antebrazo', 'complementario', true)] },
  piernaHombro: { key: 'piernaHombro', name: 'Pierna y hombro', targetMuscles: 'Piernas, hombros', zone: 'completo', slots: [
    S('dominante_rodilla', 'principal'), S('empuje_vertical', 'secundario'), S('bisagra', 'secundario'),
    S('deltoide_lateral', 'complementario'), S('flexion_rodilla', 'complementario', true),
    S('extension_rodilla', 'complementario', true), S('gemelo', 'complementario', true)] },
  push: { key: 'push', name: 'Empuje', targetMuscles: 'Pecho, hombros, tríceps', zone: 'superior', slots: [
    S('empuje_horizontal', 'principal'), S('empuje_vertical', 'secundario'), S('empuje_inclinado', 'secundario', true),
    S('deltoide_lateral', 'complementario'), S('triceps', 'complementario'), S('aduccion_pecho', 'complementario', true),
    S('triceps_compuesto', 'complementario', true), S('deltoide_anterior', 'complementario', true)] },
  pull: { key: 'pull', name: 'Tirón', targetMuscles: 'Espalda, bíceps, deltoide posterior', zone: 'superior', slots: [
    S('tiron_vertical', 'principal'), S('tiron_horizontal', 'secundario'), S('deltoide_posterior', 'complementario'),
    S('biceps', 'complementario'), S('pullover', 'complementario', true), S('biceps', 'complementario', true),
    S('trapecio', 'complementario', true), S('manguito', 'complementario', true), S('antebrazo', 'complementario', true)] },
  legs: { key: 'legs', name: 'Pierna', targetMuscles: 'Cuádriceps, isquios, glúteo', zone: 'inferior', slots: [
    S('dominante_rodilla', 'principal'), S('bisagra', 'secundario'), S('unilateral_rodilla', 'secundario', true),
    S('flexion_rodilla', 'complementario'), S('extension_cadera', 'complementario', true),
    S('gemelo', 'complementario', true), S('core', 'complementario', true),
    S('aduccion_cadera', 'complementario', true), S('flexores_cadera', 'complementario', true)] },
  torsoA: { key: 'torsoA', name: 'Torso A', targetMuscles: 'Pecho, espalda, hombros', zone: 'superior', slots: [
    S('empuje_horizontal', 'principal'), S('tiron_horizontal', 'principal'), S('empuje_vertical', 'secundario'),
    S('tiron_vertical', 'secundario'), S('deltoide_lateral', 'complementario', true),
    S('biceps', 'complementario', true), S('triceps', 'complementario', true)] },
  torsoB: { key: 'torsoB', name: 'Torso B', targetMuscles: 'Espalda, pecho, brazos', zone: 'superior', slots: [
    S('tiron_vertical', 'principal'), S('empuje_inclinado', 'principal'), S('tiron_horizontal', 'secundario'),
    S('aduccion_pecho', 'complementario', true), S('deltoide_posterior', 'complementario', true),
    S('triceps', 'complementario', true), S('biceps', 'complementario', true)] },
  piernaA: { key: 'piernaA', name: 'Pierna A (rodilla)', targetMuscles: 'Cuádriceps, isquios', zone: 'inferior', slots: [
    S('dominante_rodilla', 'principal'), S('bisagra', 'secundario'), S('extension_rodilla', 'complementario'),
    S('flexion_rodilla', 'complementario', true), S('gemelo', 'complementario', true), S('core', 'complementario', true),
    S('tibial', 'complementario', true), S('aduccion_cadera', 'complementario', true)] },
  piernaB: { key: 'piernaB', name: 'Pierna B (cadera)', targetMuscles: 'Glúteo, isquios, cuádriceps', zone: 'inferior', slots: [
    S('bisagra', 'principal'), S('unilateral_rodilla', 'secundario'), S('extension_cadera', 'secundario'),
    S('flexion_rodilla', 'complementario'), S('abduccion_cadera', 'complementario', true),
    S('gemelo', 'complementario', true), S('core', 'complementario', true),
    S('flexores_cadera', 'complementario', true), S('tibial', 'complementario', true)] },
};

// ── Política de splits (MOTOR-SPLIT-037, sec. 3) ─────────────────────
interface SplitDef { name: string; reason: string; sessions: string[]; /** Estructura del Motor V1 (Word del 20/11/2026). */ v1?: V1Structure }

const v1Split = (st: V1Structure): SplitDef => ({ name: st.name, reason: st.reason, sessions: st.sessions.map(t => t.key), v1: st });

// Reparto de 4 días anterior a la V1. No se ofrece: solo sirve para rehacer las
// sesiones de una semana que ya estaba en marcha con él.
const LEGACY_4_DAYS: SplitDef[] = [
  { name: 'Torso / Pierna x2', reason: '4 días: cada zona 2x/semana', sessions: ['torsoA', 'piernaA', 'torsoB', 'piernaB'] },
  { name: 'Empuje / Tirón / Pierna / Torso', reason: '4 días híbrido: PPL + torso', sessions: ['push', 'pull', 'legs', 'torsoA'] },
  { name: 'Pierna / Empuje / Pierna / Tirón', reason: '4 días híbrido: prioridad de pierna', sessions: ['legs', 'push', 'piernaB', 'pull'] },
];

function splitOptions(days: number): SplitDef[] {
  switch (days) {
    case 1: return [{ name: 'Full Body', reason: '1 día: una sesión completa', sessions: ['fullA'] }];
    // 2, 3 y 4 días: Motor V1. 5 y 6 días siguen con las plantillas anteriores.
    case 2:
    case 3:
    case 4: return V1_STRUCTURES[days].map(v1Split);
    case 5: return [{ name: 'Torso / Pierna + Empuje / Tirón / Pierna', reason: '5 días: híbrido según prioridad y contexto (no PPL + 2 días al azar)', sessions: ['torsoA', 'piernaA', 'push', 'pull', 'piernaB'] }];
    case 6: return [{ name: 'PPL x2', reason: '6 días: PPL x2 es candidato, no obligación', sessions: ['push', 'pull', 'legs', 'push', 'pull', 'legs'] }];
    default: return [{ name: 'PPL x2 + Full Body', reason: '7 días: PPL x2 y una sesión completa', sessions: ['push', 'pull', 'legs', 'push', 'pull', 'legs', 'fullB'] }];
  }
}

export function planOptionCount(daysPerWeek: number): number {
  return splitOptions(clampDays(daysPerWeek)).length;
}

const clampDays = (d: number) => Math.min(Math.max(d || 3, 1), 7);

// ── Hard Filters / Safety (MOTOR-HARD-001, SAFE-001) ─────────────────
// Fondos libres/asistidos/en banco: extensión de hombro cargada.
const DIPS = ['triceps_dip', 'triceps_dip_assisted', 'triceps_bench_dip'];
const INJURY_RULES: { keywords: string[]; excludes: (ex: LibraryExercise) => boolean; label: string }[] = [
  { label: 'rodilla', keywords: ['rodilla', 'knee', 'menisco', 'ligamento'],
    excludes: ex => ex.block === 'Pierna' && level(ex.stability) < 1 },
  { label: 'hombro', keywords: ['hombro', 'shoulder', 'manguito'],
    excludes: ex => (ex.block === 'Hombro' && inFamily(ex, 'Press vertical', 'Press diagonal', 'Elevación gran recorrido', 'Abducción + elevación escapular'))
      || ex.movementPattern === 'Empuje inclinado' || DIPS.includes(ex.id) },
  { label: 'espalda', keywords: ['espalda', 'lumbar', 'lumbago', 'hernia', 'ciatica'],
    excludes: ex => inFamily(ex, 'Bisagra de cadera', 'Bisagra unilateral', 'Peso muerto')
      || ['hamstrings_good_morning', 'back_barbell_row', 'back_tbar_row', 'legs_barbell_squat', 'legs_front_squat'].includes(ex.id) },
  { label: 'muñeca/codo', keywords: ['muneca', 'wrist', 'codo', 'epicondilitis'],
    excludes: ex => ex.block === 'Antebrazo' || ex.family === 'Extensión tumbada/intermedia' || DIPS.includes(ex.id) },
  { label: 'cadera', keywords: ['cadera', 'hip'],
    excludes: ex => ex.family === 'Abducción de cadera' || ['hamstrings_good_morning', 'legs_bulgarian_split_squat'].includes(ex.id) },
  // MOTOR-NECK-SAFETY-095: con síntomas o antecedentes cervicales no hay trabajo directo de cuello.
  { label: 'cuello', keywords: ['cuello', 'cervical', 'neck', 'mareo', 'hormigueo'],
    excludes: ex => ex.block === 'Cuello' },
];

/** Exclusiones y preferencias guardadas pueden traer IDs de versiones anteriores. */
const refersTo = (ex: LibraryExercise, x: string) =>
  x === ex.id || resolveLibraryId(x) === ex.id || normalize(ex.name) === normalize(x);

function hardFilterReason(ex: LibraryExercise, input: MotorInput, temporaryUnavailable: string[] = []): string | null {
  const injuryText = normalize((input.injuries ?? []).join(' '));
  for (const rule of INJURY_RULES) {
    if (rule.keywords.some(k => injuryText.includes(k)) && rule.excludes(ex)) return `SAFETY_${rule.label}`;
  }
  if (ex.optIn && !(input.optInBlocks ?? []).includes(ex.block)) return 'OPT_IN_NO_SOLICITADO';
  const excluded = (input.excludedExercises ?? []).map(normalize).filter(Boolean);
  if (excluded.some(x => x === ex.id || resolveLibraryId(x) === ex.id || normalize(ex.name).includes(x))) return 'EXCLUIDO_USUARIO';
  if (!equipmentAvailable(ex, input.availableEquipment)) return 'EQUIPO_NO_DISPONIBLE';
  if (temporaryUnavailable.includes(ex.id)) return 'EQUIPO_OCUPADO';
  return null;
}

// ── Entrada del Motor ────────────────────────────────────────────────
export interface MotorInput {
  daysPerWeek: number;
  workoutDuration: string;             // '30min' | '40min' | '45min' | '1hour' | 'depends'
  goal?: string;
  level?: 'beginner' | 'advanced';
  /** Situación actual (Word §1). Sin definir se deduce del modo y de `experienceLevel`. */
  situation?: Situation;
  /** Respuesta del onboarding de principiante: 'never' | 'inconsistent'. */
  experienceLevel?: string;
  /** Hasta dos grupos prioritarios, los dos con el mismo peso. */
  priorityMuscles?: MuscleGroup[];
  /** Formato anterior (un solo grupo). Solo se lee si no llega `priorityMuscles`. */
  priorityMuscle?: MuscleGroup;
  injuries?: string[];
  excludedExercises?: string[];
  weight?: number;
  height?: number;
  biologicalProfile?: 'male' | 'female';
  otherSports?: string[];
  otherSportsDays?: number;
  /** Equipamiento permanente del gimnasio. Sin definir = gimnasio completo. */
  availableEquipment?: readonly string[];
  /** Bloques opt-in pedidos expresamente por el usuario, p. ej. ['Cuello'] (MOTOR-NECK-OPTIN-094). */
  optInBlocks?: string[];
  /** Preferencias por id o nombre de ejercicio (MOTOR-PREFERENCE-047). */
  preferences?: { liked?: string[]; disliked?: string[] };
  /** Estado de progresión por libraryId (fitkProgression.evaluateProgression). */
  exerciseHistory?: Record<string, ProgressState>;
  startFrom?: number;
  customDays?: number[];
  userId?: string;
  planVersion?: number;
  /** Semana anterior: continuidad de split y de ejercicios que funcionan. */
  previousPlan?: WeeklySession[];
  /** 3-4 días: opción elegida. Sin definir, se hereda del plan anterior. */
  planOption?: number;
  /** Reparto que eligió el usuario; se usa cuando la semana anterior no deja reconocerlo. */
  distribution?: PlanDistribution | null;
}

// ── Otros deportes (MOTOR-RECOVERY-033) ──────────────────────────────
// Carga contextual, NO series equivalentes. Sin fórmulas tipo "-4 series".
const LEG_SPORTS = ['futbol', 'running', 'correr', 'ciclismo', 'bici', 'kick', 'boxeo', 'padel', 'tenis', 'baloncesto',
  'basket', 'crossfit', 'atletismo', 'rugby', 'montana', 'senderismo', 'trail', 'hockey', 'esqui', 'voley', 'balonmano', 'escalada'];

function legSportLoad(input: MotorInput): 'ninguna' | 'media' | 'alta' {
  const sports = normalize((input.otherSports ?? []).join(' '));
  if (!sports || !LEG_SPORTS.some(k => sports.includes(k))) return 'ninguna';
  return (input.otherSportsDays ?? 1) >= 2 ? 'alta' : 'media';
}

// ── Prioridad muscular (MOTOR-PRIORITY-029 / ORDER-038) ──────────────
// Cambia frecuencia, orden, dosis y selección; no se resuelve añadiendo un
// aislamiento. No depende del sexo y nunca se infiere.
const FREQUENCY_FN: Record<Exclude<PriorityGroup, 'other'>, SlotFn[]> = {
  chest: ['empuje_inclinado'], back: ['tiron_horizontal'], shoulders: ['deltoide_lateral'],
  arms: ['biceps', 'triceps'], legs: ['unilateral_rodilla'], core: ['core'],
};

export const MAX_PRIORITIES = 2;

/** Prioridades del usuario (0, 1 o 2), sin repetir y sin "ninguna". */
export function prioritiesOf(input: Pick<MotorInput, 'priorityMuscles' | 'priorityMuscle'>): Exclude<MuscleGroup, 'none'>[] {
  const list = input.priorityMuscles ?? (input.priorityMuscle ? [input.priorityMuscle] : []);
  return [...new Set(list)].filter((m): m is Exclude<MuscleGroup, 'none'> => !!m && m !== 'none').slice(0, MAX_PRIORITIES);
}

function applyPriority(sessions: SlotDef[][], templates: SessionTemplate[], group: Exclude<PriorityGroup, 'other'>, notes: string[]): void {
  const isPri = (fn: SlotFn) => FUNCTIONS[fn].group === group;
  // La prioridad protege lo importante (compuestos y el primer trabajo directo
  // de cada función), no convierte cada accesorio en obligatorio.
  const coreFn = (s: SlotDef, firstOfFn: boolean) =>
    s.role !== 'complementario' || (group === 'arms' && firstOfFn) || (group === 'shoulders' && s.fn === 'deltoide_lateral' && firstOfFn);
  for (const slots of sessions) {
    const seen = new Set<SlotFn>();
    for (const s of slots) {
      if (!isPri(s.fn)) continue;
      const first = !seen.has(s.fn);
      seen.add(s.fn);
      s.priority = true;
      s.priorityCore = coreFn(s, first);
      if (s.priorityCore) s.optional = false;
      if (s.role === 'secundario' && !slots.some(o => o.priority && o.role === 'principal')) s.role = 'principal';
    }
  }
  // Frecuencia: cada función prioritaria al menos en 2 sesiones si hay ≥3 días.
  if (sessions.length >= 3) {
    for (const fn of FREQUENCY_FN[group]) {
      const count = sessions.filter(sl => sl.some(s => s.fn === fn || (group !== 'arms' && isPri(s.fn)))).length;
      if (count >= 2) continue;
      const zone = FUNCTIONS[fn].zone;
      const candidates = sessions
        .map((sl, i) => ({ sl, i }))
        .filter(({ sl }) => !sl.some(s => s.fn === fn))
        .sort((a, b) => {
          const za = templates[a.i].zone === zone || templates[a.i].zone === 'completo' ? 0 : 1;
          const zb = templates[b.i].zone === zone || templates[b.i].zone === 'completo' ? 0 : 1;
          return za - zb || a.sl.length - b.sl.length || a.i - b.i;
        });
      const target = candidates[0];
      if (!target) continue;
      const role: SlotRole = ['biceps', 'triceps', 'deltoide_lateral', 'core'].includes(fn) ? 'complementario' : 'secundario';
      target.sl.push({ fn, role, optional: false, priority: true, priorityCore: true, added: 'frecuencia de prioridad' });
      notes.push(`Prioridad: añadida ${FUNCTIONS[fn].label} en ${templates[target.i].name} para 2 exposiciones semanales`);
    }
  }
  // Orden: dentro de cada nivel de rol, lo prioritario primero.
  const rank: Record<SlotRole, number> = { principal: 0, secundario: 1, complementario: 2 };
  for (const slots of sessions) {
    const indexed = slots.map((s, i) => ({ s, i }));
    indexed.sort((a, b) => rank[a.s.role] - rank[b.s.role] || Number(!!b.s.priority) - Number(!!a.s.priority) || a.i - b.i);
    slots.splice(0, slots.length, ...indexed.map(x => x.s));
  }
}

// ── Scoring contextual ───────────────────────────────────────────────
interface Context {
  input: MotorInput;
  userLevel: 'beginner' | 'advanced';
  sportLoad: 'ninguna' | 'media' | 'alta';
  sessionPicks: LibraryExercise[];
  weekPicks: LibraryExercise[];
  previousIds: Set<string>;
  /** Sesiones de ≤30 min: la eficiencia temporal pasa a puntuar. */
  timePressure: boolean;
  /** Motor V1: no elegir por defecto fichas que piden una estación poco habitual. */
  avoidSpecial?: boolean;
  /** Motor V1 con el tiempo justo: entre candidatos equivalentes, el que menos tiempo cuesta. */
  efficiencyFirst?: boolean;
}

const matchesPref = (ex: LibraryExercise, list?: string[]) => !!list?.some(x => refersTo(ex, x));

interface Scored { ex: LibraryExercise; score: number; redundancy: string }

function scoreCandidate(ex: LibraryExercise, slot: SlotDef, ctx: Context): Scored {
  const factors: { weight: number; value: number | null }[] = [];
  const beginner = ctx.userLevel === 'beginner';

  // 1) Adecuación (30). Experiencia pondera; no crea listas cerradas (MOTOR-CAPACITY-016).
  const acc = level(ex.accessibility);
  const strengthReq = level(ex.strengthRequirement);
  // MOTOR-BICEPS-023: en bíceps la estabilidad no debe dar ventaja automática.
  const stab = ex.block === 'Bíceps' ? 0.5 : level(ex.stability);
  const scal = level(ex.scalability);
  const prog = level(ex.progressionSuitability);
  // Con experiencia, la estabilidad deja de puntuar: máquina ≠ "mejor" por
  // defecto (barra libre no es "solo avanzada" ni máquina "solo principiante").
  let fit = beginner
    ? 0.3 * acc + 0.2 * stab + 0.15 * scal + 0.15 * prog + 0.2 * (1 - strengthReq)
    : 0.15 * acc + 0.3 * scal + 0.55 * prog;
  const legZone = FUNCTIONS[slot.fn].zone === 'inferior';
  if (legZone && ctx.sportLoad === 'alta') fit *= 1 - 0.4 * level(ex.systemicDemand);
  const bmi = ctx.input.weight && ctx.input.height ? ctx.input.weight / Math.pow(ctx.input.height / 100, 2) : null;
  if (legZone && bmi && bmi >= 32) fit = 0.5 * fit + 0.5 * level(ex.stability); // preferencia, no filtro
  factors.push({ weight: 30, value: clamp01(fit) });

  // 2) Complementariedad / redundancia (25): por función, familia, patrón y
  // lateralidad, no solo por nombre (MOTOR-REDUNDANCY-014 / DIVERSITY-013).
  let comp = 1;
  const notes: string[] = [];
  if (ctx.sessionPicks.some(p => p.family === ex.family)) { comp *= 0.2; notes.push('misma familia en sesión'); }
  else if (ctx.sessionPicks.some(p => p.movementPattern === ex.movementPattern && p.laterality === ex.laterality)) { comp *= 0.6; notes.push('mismo patrón y lateralidad en sesión'); }
  if (ctx.weekPicks.some(p => p.id === ex.id)) { comp *= 0.6; notes.push('ya usado esta semana'); }
  else if (ctx.weekPicks.some(p => p.family === ex.family)) { comp *= 0.85; }
  // Característica de carga (máquina / libre / polea / corporal) también es
  // redundancia: evita sesiones enteras del mismo tipo de equipo.
  const sameLoad = ctx.sessionPicks.filter(p => equipmentType(p) === equipmentType(ex)).length;
  if (sameLoad >= 1) {
    comp *= Math.max(0.55, 1 - 0.12 * sameLoad);
    if (sameLoad >= 2) notes.push(`${sameLoad} ejercicios con el mismo tipo de carga`);
  }
  factors.push({ weight: 25, value: comp });

  // 3) Preferencias (15): ausencia de dato ≠ preferencia negativa.
  const liked = matchesPref(ex, ctx.input.preferences?.liked);
  factors.push({ weight: 15, value: liked ? 1 : null });

  // 4) Prioridad (15): solo si hay prioridad declarada.
  const pgs: PriorityGroup[] = prioritiesOf(ctx.input);
  if (pgs.length) {
    const primary = pgs.some(pg => BLOCK_TO_MUSCLE[ex.block] === pg);
    // Solo S cuenta como aporte secundario; C/E no (MOTOR-MATRIX-CONSERVATIVE-103).
    const secondary = ex.muscles.some(c => c.level === 'S' && pgs.includes(priorityGroupOfMuscle(c.code)));
    factors.push({ weight: 15, value: primary ? 1 : secondary ? 0.5 : 0 });
  } else {
    factors.push({ weight: 15, value: null });
  }

  // 5) Logística / eficiencia temporal (10): solo aplica con tiempo justo.
  // Si puntuara siempre sería un bonus universal para máquinas; fuera de la
  // presión de tiempo la eficiencia queda como desempate (MOTOR-TIE-049).
  factors.push({
    weight: 10,
    value: ctx.timePressure ? clamp01(1 - (0.5 * level(ex.setupCost) + 0.5 * level(ex.executionTimeCost))) : null,
  });

  let raw = 0;
  let avail = 0;
  for (const f of factors) {
    if (f.value === null) continue;
    raw += f.weight * f.value;
    avail += f.weight;
  }
  return { ex, score: avail ? (raw / avail) * 100 : 50, redundancy: notes.length ? notes.join('; ') : 'aceptable' };
}

// ── Selección para un slot ───────────────────────────────────────────
interface Selection {
  ex: LibraryExercise;
  slot: SlotDef;
  score: number;
  alternative: string | null;
  redundancy: string;
  history: string;
  reason: string;
}

function selectForSlot(slot: SlotDef, ctx: Context, previousForSlot: string | undefined, seed: string): Selection | null {
  const usedIds = new Set(ctx.sessionPicks.map(p => p.id));
  const solves = (e: LibraryExercise) => (slot.accept ?? [slot.fn]).some(fn => FUNCTIONS[fn].matches(e)) && (!slot.filter || slot.filter(e));
  const fnPool = LIBRARY.filter(e => solves(e) && !usedIds.has(e.id));
  let pool = fnPool.filter(e => roleFits(e, slot.role) && hardFilterReason(e, ctx.input) === null);
  if (pool.length === 0) {
    // Sin candidato con ese rol: se relaja el rol (nunca Safety/Hard Filters).
    pool = fnPool.filter(e => hardFilterReason(e, ctx.input) === null);
  }
  const disliked = pool.filter(e => matchesPref(e, ctx.input.preferences?.disliked));
  if (disliked.length && disliked.length < pool.length) pool = pool.filter(e => !disliked.includes(e));
  if (ctx.avoidSpecial) {
    const common = pool.filter(e => !SPECIAL_STATIONS.includes(e.id) || e.id === previousForSlot || matchesPref(e, ctx.input.preferences?.liked));
    if (common.length) pool = common;
  }
  if (pool.length === 0) return null;

  const scored = pool.map(e => scoreCandidate(e, slot, ctx)).sort((a, b) => b.score - a.score);
  const top = scored[0].score;

  // Estabilidad (MOTOR-STABILITY-015): lo que funciona se mantiene frente a
  // alternativas solo marginalmente mejores (~+8). Si progresa, se mantiene.
  if (previousForSlot) {
    const prev = scored.find(s => s.ex.id === previousForSlot);
    const state = ctx.input.exerciseHistory?.[previousForSlot];
    if (prev && !matchesPref(prev.ex, ctx.input.preferences?.disliked)) {
      const progressing = state !== undefined && KEEP_STATES.includes(state);
      if (state !== 'plateau' && (progressing || top - prev.score < 8)) {
        const alt = scored.find(s => s.ex.id !== prev.ex.id);
        return {
          ex: prev.ex, slot, score: prev.score, alternative: alt?.ex.name ?? null, redundancy: prev.redundancy,
          history: state ? `estado ${state}` : 'continuidad semana anterior',
          reason: progressing ? 'Se mantiene: el ejercicio progresa (MOTOR-STABILITY-015)' : 'Se mantiene: ninguna alternativa es claramente mejor (histéresis +8)',
        };
      }
    }
  }

  // Banda equivalente (top−5) + desempate MOTOR-TIE-049:
  // historial positivo → preferencia → continuidad → progresabilidad → eficiencia temporal → setup.
  const band = scored.filter(s => s.score >= top - 5);
  const history = ctx.input.exerciseHistory ?? {};
  // Paso 9 (redundancia por característica de carga): entre equivalentes,
  // menos repetición del mismo tipo de equipo en la sesión y, para esta
  // misma función, en la semana. Va antes de la eficiencia temporal para
  // que el desempate no convierta toda la rutina en máquinas.
  const loadRedundancy = (e: LibraryExercise) =>
    ctx.sessionPicks.filter(p => equipmentType(p) === equipmentType(e)).length
    + 0.5 * ctx.weekPicks.filter(p => solves(p) && equipmentType(p) === equipmentType(e)).length;
  const key = (s: Scored): number[] => [
    history[s.ex.id] && KEEP_STATES.includes(history[s.ex.id]) ? 1 : 0,
    matchesPref(s.ex, ctx.input.preferences?.liked) ? 1 : 0,
    ctx.previousIds.has(s.ex.id) ? 1 : 0,
    // Motor V1: entre equivalentes, el que ya tiene fila en la matriz del Word
    // (la asignación del resto de fichas está pendiente, Word §12).
    ctx.avoidSpecial && matrixOf(s.ex).source === 'word' ? 1 : 0,
    level(s.ex.progressionSuitability),
    // "Elegir ejercicios eficientes" (Word §5 punto 4) antes que variar el tipo de equipo.
    ctx.efficiencyFirst ? -v1TimeCost(s.ex, slot.role) : 0,
    -loadRedundancy(s.ex),
    -level(s.ex.executionTimeCost),
    -level(s.ex.setupCost),
    s.score,
    fnv1a(`${seed}|${s.ex.id}`) / 0xffffffff, // empate total: hash estable, no aleatorio
  ];
  band.sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i];
    return 0;
  });
  const chosen = band[0];
  const alt = scored.find(s => s.ex.id !== chosen.ex.id);
  return {
    ex: chosen.ex, slot, score: chosen.score, alternative: alt?.ex.name ?? null, redundancy: chosen.redundancy,
    history: history[chosen.ex.id] ? `estado ${history[chosen.ex.id]}` : 'sin datos',
    reason: band.length > 1
      ? `Mayor encaje contextual entre ${band.length} candidatos equivalentes; no por superioridad universal`
      : 'Mejor encaje contextual para este slot',
  };
}

// ── Prescripción (dosis inicial conservadora, MOTOR-VOLUME-032) ──────
interface Prescription {
  sets: number;
  repRange: [number, number];
  target: number;
  rirTarget: [number, number];
  restSeconds: number;
  unit: 'reps' | 'seconds' | 'steps';
  perSide: boolean;
}

const REP_BANDS: Record<SlotRole | 'fuerza', [number, number][]> = {
  fuerza: [[5, 8], [6, 10], [8, 12]],
  principal: [[6, 10], [8, 12], [5, 8], [10, 15]],
  secundario: [[8, 12], [10, 15], [6, 10]],
  complementario: [[12, 20], [10, 15], [15, 25], [8, 12]],
};

/** Máximo de ejercicios por sesión: "sin exceso de ejercicios" (sec. 18). 🟡 */
const MAX_EXERCISES = { beginner: 6, advanced: 8 };
/** Por debajo de esta fracción del presupuesto, la dosis se completa con prudencia. */
const MIN_FILL = 0.8;

/** Rango de repeticiones del slot, siempre dentro del rango de la ficha. */
function repTarget(ex: LibraryExercise, role: SlotRole, beginner: boolean, goal?: string): { repRange: [number, number]; target: number } {
  const spec = ex.repSpec;
  let repRange: [number, number];
  if (spec.byCapacity || spec.min === null || spec.max === null) {
    repRange = beginner ? [5, 10] : [6, 12]; // "según capacidad": base o regresión (MOTOR-PROGRESSION-017)
  } else if (spec.unit !== 'reps') {
    repRange = [spec.min, spec.max];
  } else {
    // Bandas habituales y comprensibles, siempre dentro del rango de la Biblioteca.
    const prefs = REP_BANDS[role === 'principal' && goal === 'strength' ? 'fuerza' : role];
    const min = spec.min, max = spec.max;
    repRange = prefs.find(([lo, hi]) => lo >= min && hi <= max) ?? [min, Math.min(max, min + 8)];
  }
  // Doble progresión: se empieza en la zona baja/media del rango.
  const target = spec.unit === 'reps' ? Math.round(repRange[0] + (repRange[1] - repRange[0]) * 0.4) : repRange[0];
  return { repRange, target };
}

function prescribe(ex: LibraryExercise, slot: SlotDef, userLevel: 'beginner' | 'advanced', goal?: string): Prescription {
  const beginner = userLevel === 'beginner';
  let sets = slot.role === 'principal' ? (beginner ? 3 : 4) : slot.role === 'secundario' ? 3 : (beginner ? 2 : 3);
  if (slot.priorityCore) sets = Math.min(5, sets + 1);

  const spec = ex.repSpec;
  const { repRange, target } = repTarget(ex, slot.role, beginner, goal);

  const nearFailure = level(ex.nearFailureSuitability);
  const rirTarget: [number, number] = beginner || nearFailure <= 0.25
    ? [2, 3]
    : slot.role === 'principal' ? [1, 3] : [1, 2];

  const rMin = ex.restSpec.min ?? 60;
  const rMax = ex.restSpec.max ?? rMin;
  const restSeconds = Math.round(
    slot.role === 'principal' ? rMin + (rMax - rMin) * 0.75 : slot.role === 'secundario' ? (rMin + rMax) / 2 : rMin + (rMax - rMin) * 0.25,
  );
  return { sets, repRange, target, rirTarget, restSeconds, unit: spec.unit, perSide: spec.perSide };
}

// ── Estimador de duración (MOTOR-TIME-034) ───────────────────────────
// Series + descansos + ejecución + unilateralidad + setup + transiciones.
const EXEC_SECONDS = { corta: 25, normal: 35, larga: 45 };
const SETUP_SECONDS = { minimo: 10, bajo: 20, medio: 45, alto: 90 };
const TRANSITION_SECONDS = { mismaZona: 25, normal: 55, costosa: 85 };
const BUFFER = 1.12;
const BUDGET_SHARE = 0.95; // planificar ~90-95 % del tiempo disponible

interface TimedItem { ex: LibraryExercise; sets: number; restSeconds: number; perSide: boolean; unit: string; target: number }

function exerciseSeconds(it: TimedItem): number {
  const execLevel = level(it.ex.executionTimeCost);
  let exec = execLevel <= 0.25 ? EXEC_SECONDS.corta : execLevel <= 0.6 ? EXEC_SECONDS.normal : EXEC_SECONDS.larga;
  if (it.unit === 'seconds') exec = it.target;
  const sides = it.perSide ? 2 : 1;
  const setupRaw = it.ex.setupCost;
  const setup = setupRaw === 'Mínimo' ? SETUP_SECONDS.minimo : level(setupRaw) <= 0.25 ? SETUP_SECONDS.bajo : level(setupRaw) <= 0.6 ? SETUP_SECONDS.medio : SETUP_SECONDS.alto;
  // No se cuenta descanso completo tras la última serie (pasa a transición).
  return setup + it.sets * exec * sides + (it.perSide ? it.sets * 10 : 0) + Math.max(0, it.sets - 1) * it.restSeconds;
}

function sessionSeconds(items: TimedItem[]): number {
  let total = 0;
  items.forEach((it, i) => {
    total += exerciseSeconds(it);
    if (i > 0) {
      const sameZone = it.ex.block === items[i - 1].ex.block;
      total += sameZone ? TRANSITION_SECONDS.mismaZona : level(it.ex.setupCost) >= 1 ? TRANSITION_SECONDS.costosa : TRANSITION_SECONDS.normal;
    }
  });
  return total * BUFFER;
}

// ── Carga inicial estimada ───────────────────────────────────────────
// 🟡 "Carga inicial: no inventarla sin datos; calibrar primera ejecución".
// Por petición de producto se ofrece una ESTIMACIÓN editable (nunca se
// registra sola) a partir de peso/altura/nivel. Peso corporal: sin número.
// Fracción del peso corporal efectivo por Familia de la Biblioteca v2.17.
// 0 = sin estimación (peso corporal, isométricos, cuello).
const FAMILY_LOAD_FACTOR: Record<string, number> = {
  // Pecho
  'Press horizontal': 0.35, 'Press inclinado': 0.3, 'Press declinado': 0.35, 'Aducción horizontal': 0.4,
  // Espalda
  'Tirón vertical': 0.35, 'Tirón horizontal': 0.35, 'Tirón diagonal': 0.35, 'Extensión hombro': 0.35,
  'Tirón alto / escapular': 0.2,
  // Hombro
  'Press vertical': 0.2, 'Press diagonal': 0.2, 'Abducción': 0.15, 'Elevación gran recorrido': 0.1,
  'Abducción + elevación escapular': 0.2, 'Deltoide posterior': 0.3, 'Deltoide posterior / tirón horizontal': 0.25,
  'Flexión hombro': 0.12, 'Manguito rotador': 0.06, 'Elevación escapular funcional': 0.08,
  // Trapecio
  'Elevación escapular': 0.35, 'Elevación escapular guiada': 0.35, 'Retracción escapular': 0.25,
  // Bíceps
  'Curl general · brazo neutro': 0.3, 'Curl general · guiado': 0.3, 'Curl neutro · brazo neutro': 0.3,
  'Brazo retrasado': 0.25, 'Brazo adelantado/apoyado': 0.3, 'Brazo adelantado/torso apoyado': 0.25,
  // Tríceps
  'Extensión · brazo junto al torso': 0.3, 'Extensión · brazo elevado': 0.3, 'Extensión tumbada/intermedia': 0.3,
  'Extensión · brazo retrasado': 0.15, 'Extensión guiada': 0.3, 'Press dominante tríceps': 0.35, 'Empuje guiado': 0.3,
  'Empuje · peso corporal': 0, 'Empuje · asistido': 0, 'Empuje · hombro extendido': 0,
  // Pierna
  'Sentadilla': 0.5, 'Sentadilla guiada': 0.55, 'Prensa': 0.9, 'Unilateral': 0.25, 'Zancada': 0.25,
  'Extensión de rodilla': 0.5,
  'Bisagra de cadera': 0.6, 'Bisagra unilateral': 0.3, 'Peso muerto': 0.7, 'Extensión de cadera': 0.55,
  'Flexión de rodilla': 0.45, 'Extensión horizontal de cadera': 0.5, 'Extensión unilateral de cadera': 0.2,
  'Abducción de cadera': 0.4, 'Aducción de cadera': 0.4,
  'Flexión plantar rodilla extendida': 0.8, 'Flexión plantar rodilla flexionada': 0.5,
  'Dorsiflexión': 0, 'Flexión de cadera': 0.1,
  // Antebrazo
  'Flexión codo pronada': 0.2, 'Flexión muñeca': 0.12, 'Extensión muñeca': 0.08, 'Rotación antebrazo': 0.05,
  // Core
  'Flexión tronco': 0.3, 'Rotación/diagonal activa': 0.15, 'Anti-rotación': 0,
  'Anti-extensión': 0, 'Anti-extensión dinámica': 0, 'Anti-flexión lateral': 0,
  'Control pélvico': 0, 'Control pélvico/elevación': 0,
  // Cuello: sin carga inventada (MOTOR-NECK-SAFETY-095)
  'Flexión cervical': 0, 'Extensión cervical': 0, 'Flexión lateral cervical': 0,
};
// Excepciones dentro de una familia: en polea la carga de la bisagra es mucho menor.
const EXERCISE_LOAD_FACTOR: Record<string, number> = { glutes_cable_pull_through: 0.4 };
const ROLE_LOAD_FACTOR: Record<SlotRole, number> = { principal: 1, secundario: 0.8, complementario: 0.6 };

interface LoadProfile { weight?: number; height?: number; biologicalProfile?: 'male' | 'female' }

function estimateStartingLoad(ex: LibraryExercise, role: SlotRole, userLevel: 'beginner' | 'advanced', profile: LoadProfile):
  { kg: number; unit: 'total' | 'per-dumbbell' } | null {
  if (ex.loadSource !== 'Externa' || !profile.weight) return null;
  const factor = EXERCISE_LOAD_FACTOR[ex.id] ?? FAMILY_LOAD_FACTOR[ex.family] ?? 0.2;
  if (factor === 0) return null;
  const heightM = profile.height ? profile.height / 100 : null;
  const bmi = heightM ? profile.weight / (heightM * heightM) : null;
  let effectiveBw = profile.weight;
  if (bmi && heightM && bmi > 27) {
    const ref = 24 * heightM * heightM; // el exceso no es masa funcional para estimar fuerza
    effectiveBw = ref + (profile.weight - ref) * 0.4;
  }
  const raw = effectiveBw * factor * (userLevel === 'advanced' ? 1.4 : 1)
    * (profile.biologicalProfile === 'female' ? 0.75 : 1) * ROLE_LOAD_FACTOR[role];
  const opts = ex.equipmentOptions;
  const first = opts[0] ?? [];
  if (first.includes('mancuernas')) return { kg: Math.max(1, roundTo(raw / 2, 1)), unit: 'per-dumbbell' };
  if (first.includes('barra')) return { kg: Math.max(ex.block === 'Bíceps' || ex.block === 'Tríceps' ? 10 : 20, roundTo(raw, 2.5)), unit: 'total' };
  return { kg: Math.max(5, roundTo(raw, 2.5)), unit: 'total' };
}

// ── Variantes y alternativas ─────────────────────────────────────────
function equipmentType(ex: LibraryExercise): ExerciseVariationType {
  const first = ex.equipmentOptions[0] ?? [];
  if (first.includes('mancuernas')) return 'dumbbells';
  if (first.includes('polea')) return 'cable';
  if (first.includes('maquina') || first.includes('smith') || first.includes('prensa')) return 'machine';
  if (first.includes('barra')) return 'barbell';
  return 'bodyweight';
}

/** Otras fichas del mismo movimiento (máquina / mancuernas / polea / libre). */
function variationsFor(ex: LibraryExercise): ExerciseVariation[] {
  return LIBRARY.filter(o => o.family === ex.family && o.id !== ex.id)
    .map(o => ({ id: `fk-${o.id}`, name: o.name, type: equipmentType(o) }));
}

/** Alternativas funcionales: misma familia → misma familia de sustitución → misma función. */
function alternativesFor(ex: LibraryExercise, count = 3): string[] {
  const fn = functionOf(ex);
  const seen = new Set([ex.id]);
  const out: string[] = [];
  for (const tier of [
    LIBRARY.filter(o => o.family === ex.family),
    LIBRARY.filter(o => o.substitutionFamily === ex.substitutionFamily),
    LIBRARY.filter(o => FUNCTIONS[fn].matches(o)),
  ]) {
    for (const o of tier) {
      if (seen.has(o.id)) continue;
      seen.add(o.id);
      out.push(o.name);
    }
  }
  return out.slice(0, count);
}

// ── Construcción de Exercise ─────────────────────────────────────────
function buildExercise(sel: Selection, p: Prescription, input: MotorInput, userLevel: 'beginner' | 'advanced',
  timeBudget: string, essential: boolean, equipmentNote: string): Exercise {
  const { ex, slot } = sel;
  const load = estimateStartingLoad(ex, slot.role, userLevel, input);
  const trace: ExerciseMotorTrace = {
    slot: `${FUNCTIONS[slot.fn].label} (${slot.role}${slot.priority ? ', prioridad' : ''}${slot.added ? `, ${slot.added}` : ''})`,
    hardFilters: 'OK',
    equipment: equipmentNote,
    priority: slot.priority ? 'prioridad del usuario' : prioritiesOf(input).length ? 'compatible' : 'sin prioridad declarada',
    redundancy: sel.redundancy,
    timeBudget,
    history: sel.history,
    alternative: sel.alternative,
    score: Math.round(sel.score),
    reason: sel.reason,
  };
  return {
    id: `fk-${ex.id}`,
    name: ex.name,
    targetMuscle: BLOCK_TO_MUSCLE[ex.block] ?? 'none',
    sets: p.sets,
    reps: Array(p.sets).fill(p.target),
    restSeconds: p.restSeconds,
    instructions: [ex.family, ex.motorNotes].filter(Boolean).join('. '),
    alternatives: alternativesFor(ex),
    variations: variationsFor(ex),
    configurations: variantsFor(ex.id).map(v => v.name),
    libraryId: ex.id,
    movementPattern: ex.movementPattern,
    equipmentCode: ex.equipment,
    repRange: p.repRange,
    repUnit: p.unit,
    perSide: p.perSide,
    rirTarget: p.rirTarget,
    slotFunction: slot.fn,
    slotRole: slot.role,
    essential,
    priority: !!slot.priority,
    reasonCodes: [`SLOT_${slot.fn.toUpperCase()}`, slot.priorityCore ? "PRIORITY_PROTECTED" : slot.priority ? "PRIORITY_FAVOURED" : null, sel.history.startsWith('continuidad') || sel.history.startsWith('estado') ? 'STABILITY_KEEP' : 'CONTEXTUAL_SELECTION'].filter(Boolean) as string[],
    suggestedWeightKg: load?.kg,
    suggestedWeightUnit: load?.unit,
    motorTrace: trace,
  };
}

// ── Planificación semanal ────────────────────────────────────────────
export interface PlanResult {
  sessions: WeeklySession[];
  split: string;
  splitReason: string;
  warnings: string[];
  /** Motor V1: series semanales por grupo frente a la referencia del Word. */
  coverage?: PlanCoverage[];
  /** Motor V1: situación con la que se ha leído la tabla de volumen. */
  situation?: Situation;
}

export interface PlanCoverage {
  group: VolGroup;
  label: string;
  /** Series en las que el grupo es protagonista. */
  direct: number;
  /** Series equivalentes contando el trabajo indirecto de la matriz. */
  equivalent: number;
  reference: [number, number];
  priority: boolean;
}

function durationMinutes(d: string): number {
  const exact = /^(\d+)min$/.exec(d);
  if (exact) return Number(exact[1]);
  return d === '1hour' ? 60 : 45;
}

const splitSessionNames = (o: SplitDef) => (o.v1 ? o.v1.sessions.map(t => t.name) : o.sessions.map(k => TEMPLATES[k]?.name ?? k));

function resolveOption(days: number, input: MotorInput, options: SplitDef[]): number {
  if (input.planOption !== undefined) return Math.min(Math.max(0, input.planOption), options.length - 1);
  // Continuidad: hereda la estructura de la semana anterior si coincide.
  const prevKeys = input.previousPlan?.map(s => s.templateKey).filter(Boolean);
  if (prevKeys?.length) {
    const idx = options.findIndex(o => o.sessions.join() === prevKeys.join());
    if (idx >= 0) return idx;
  }
  // La plantilla no siempre se conserva al recargar: se reconoce por los nombres de sesión.
  const prevNames = (input.previousPlan ?? []).map(s => s.name);
  if (prevNames.length) {
    const idx = options.findIndex(o => { const names = splitSessionNames(o); return names.length === prevNames.length && names.every(n => prevNames.includes(n)); });
    if (idx >= 0) return idx;
    // Semanas de 3 días anteriores a la V1: "Empuje / Tirón / Pierna" era la segunda opción.
    if (days === 3 && options.length > 1 && prevNames.some(n => n === 'Empuje' || n === 'Tirón')) return 1;
  }
  // Semana anterior con otro número de días, con sesiones sueltas o sin cargar:
  // vale el reparto que el usuario eligió.
  if (input.distribution) {
    const idx = options.findIndex(o => o.v1?.distribution === input.distribution);
    if (idx >= 0) return idx;
  }
  // Semanas de 4 días anteriores a la V1: trabajaban cada zona dos veces, como la segunda opción.
  if (days === 4 && LEGACY_4_DAYS.some(o => { const names = splitSessionNames(o); return names.every(n => prevNames.includes(n)); })) return 1;
  return 0;
}

export function generatePlanWithTrace(input: MotorInput): PlanResult {
  const days = clampDays(input.daysPerWeek);
  const options = splitOptions(days);
  return buildPlan(input, options[resolveOption(days, input, options)], true);
}

function buildPlan(rawInput: MotorInput, split: SplitDef, validate: boolean, extraSlots: SlotFn[] = []): PlanResult {
  if (split.v1) return buildPlanV1(rawInput, split.v1, validate);
  // Historial guardado con IDs de versiones anteriores de la Biblioteca.
  const input: MotorInput = rawInput.exerciseHistory
    ? { ...rawInput, exerciseHistory: Object.fromEntries(Object.entries(rawInput.exerciseHistory).map(([id, st]) => [resolveLibraryId(id), st])) }
    : rawInput;
  const days = clampDays(input.daysPerWeek);
  const minutes = durationMinutes(input.workoutDuration);
  const budget = minutes * 60 * BUDGET_SHARE;
  const userLevel = input.level ?? 'beginner';
  const priorities = prioritiesOf(input);
  const sportLoad = legSportLoad(input);
  const warnings: string[] = [];

  // 3) Estructura semanal
  const templates = split.sessions.map(k => TEMPLATES[k]);

  // 4-6) Roles de sesión y slots (copias: las plantillas no se mutan)
  const slotsBySession = templates.map(t => t.slots.map(s => ({ ...s })));
  const planNotes: string[] = [];
  for (const group of priorities) applyPriority(slotsBySession, templates, group, planNotes);
  for (const fn of extraSlots) {
    const slots = slotsBySession[0];
    const existing = slots.find(sl => sl.fn === fn);
    if (existing) Object.assign(existing, { optional: false, requested: true, added: 'pedido por el usuario' });
    else slots.push({ fn, role: 'complementario', optional: false, requested: true, added: 'pedido por el usuario' });
  }
  const seenTemplates = new Set<string>();
  const roles = templates.map(t => {
    const role: SessionMotorTrace['sessionRole'] = seenTemplates.has(t.key) ? 'desarrollo' : 'principal';
    seenTemplates.add(t.key);
    if (sportLoad === 'alta' && t.zone === 'inferior') return 'moderada' as const;
    return role;
  });
  if (sportLoad !== 'ninguna') {
    planNotes.push(`Otros deportes con carga de piernas (${sportLoad}): se modera la demanda sistémica en pierna, sin restar series fijas`);
  }

  const weekPicks: LibraryExercise[] = [];
  const allPreviousIds = new Set((input.previousPlan ?? []).flatMap(s => s.exercises.map(e => e.libraryId).filter(Boolean).map(id => resolveLibraryId(id as string))));
  const sessions: WeeklySession[] = [];
  const startFrom = input.startFrom ?? 1;
  const equipmentNote = input.availableEquipment ? 'disponible en tu gimnasio' : 'gimnasio completo (sin perfil de equipo)';

  templates.forEach((t, i) => {
    const slots = slotsBySession[i];
    const notes: string[] = [];
    const ctx: Context = { input, userLevel, sportLoad, sessionPicks: [], weekPicks, previousIds: allPreviousIds, timePressure: minutes <= 30 };
    // Continuidad: la n-ésima sesión de esta plantilla se compara con la
    // n-ésima de la semana anterior (en PPL x2 hay dos "Empuje" distintos).
    const occurrence = templates.slice(0, i).filter(x => x.key === t.key).length;
    const prevSession = input.previousPlan?.filter(s => s.templateKey === t.key)[occurrence]
      ?? (input.previousPlan?.some(s => s.templateKey) ? undefined : input.previousPlan?.[i]);
    const prevByFn = new Map<string, string[]>();
    for (const e of prevSession?.exercises ?? []) {
      const lib = e.libraryId ? libraryById.get(e.libraryId) : undefined;
      if (!lib) continue;
      const fn = e.slotFunction ?? functionOf(lib);
      prevByFn.set(fn, [...(prevByFn.get(fn) ?? []), lib.id]);
    }
    const fnCount = new Map<string, number>();
    const picks: { sel: Selection; p: Prescription }[] = [];

    for (const slot of slots) {
      // 9) Trabajo indirecto y opcionales condicionados (señal, no contabilidad exacta).
      const k = fnCount.get(slot.fn) ?? 0;
      // Opcional condicionado que el usuario prefiere: se trata como pedido, no se recorta por tiempo.
      if (slot.optional && CONTEXT_GATED.includes(slot.fn) && likesFunction(slot.fn, ctx)) {
        Object.assign(slot, { optional: false, requested: true, added: 'preferencia del usuario' });
      }
      const gate = slot.optional && !slot.priorityCore && !slot.requested ? optionalGate(slot.fn, k, picks, ctx) : null;
      if (gate) { notes.push(`${FUNCTIONS[slot.fn].label} opcional omitido: ${gate}`); continue; }
      if (slot.optional && !slot.priorityCore && roles[i] === 'moderada' && FUNCTIONS[slot.fn].zone === 'inferior') {
        notes.push(`${FUNCTIONS[slot.fn].label} opcional omitido: sesión moderada por otros deportes`);
        continue;
      }
      const prevId = prevByFn.get(slot.fn)?.[k];
      const sel = selectForSlot(slot, ctx, prevId, `${input.userId ?? 'anon'}|${input.planVersion ?? 1}|${t.key}|${i}|${slot.fn}|${k}`);
      if (!sel) {
        if (!slot.optional) {
          const msg = `${t.name}: sin ejercicio válido para "${FUNCTIONS[slot.fn].label}" (filtros de seguridad/equipo)`;
          notes.push(msg);
          warnings.push(msg);
        }
        continue;
      }
      fnCount.set(slot.fn, k + 1);
      ctx.sessionPicks.push(sel.ex);
      picks.push({ sel, p: prescribe(sel.ex, slot, userLevel, input.goal) });
    }

    // 10) Presupuesto temporal: preservar lo principal; reducir dosis
    // secundaria antes que eliminar; no convertir en circuito.
    const timeNotes = fitToBudget(picks, budget);
    // Sin exceso de ejercicios: se recortan opcionales no prioritarios.
    const cap = MAX_EXERCISES[userLevel];
    for (let j = picks.length - 1; j >= 0 && picks.length > cap; j--) {
      if (picks[j].sel.slot.optional && !picks[j].sel.slot.priorityCore) {
        notes.push(`Omitido para no exceder ${cap} ejercicios: ${picks[j].sel.ex.name}`);
        picks.splice(j, 1);
      }
    }
    timeNotes.push(...fillDose(picks, budget, userLevel));
    notes.push(...timeNotes);
    const items = picks.map(toTimed);
    const seconds = sessionSeconds(items);
    if (seconds > minutes * 60 * 1.05) warnings.push(`${t.name}: estimada en ${Math.round(seconds / 60)} min para un presupuesto de ${minutes} min`);

    picks.forEach(pk => weekPicks.push(pk.sel.ex));
    const hasPrincipal = picks.some(pk => pk.sel.slot.role === 'principal');
    const exercises = picks.map((pk, idx) => {
      const essential = pk.sel.slot.role === "principal" || !!pk.sel.slot.priorityCore
        || (!hasPrincipal && idx === 0);
      const trimmed = timeNotes.some(n => n.includes(pk.sel.ex.name));
      return buildExercise(pk.sel, pk.p, input, userLevel, trimmed ? 'dosis ajustada al tiempo' : 'OK', essential, equipmentNote);
    });

    sessions.push({
      id: crypto.randomUUID(),
      sessionNumber: startFrom + i,
      name: t.name,
      targetMuscles: t.targetMuscles,
      duration: minutes,
      exercises,
      status: i === 0 ? 'available' : 'locked',
      dayOfWeek: input.customDays?.[i] ?? defaultDay(i, input.daysPerWeek),
      templateKey: t.key,
      motorTrace: {
        split: split.name,
        splitReason: split.reason,
        sessionRole: roles[i],
        estimatedMinutes: Math.round(seconds / 60),
        budgetMinutes: minutes,
        notes: [...(i === 0 ? planNotes : []), ...notes],
      },
    });
  });

  // 11) Validación semanal: cobertura mínima (avisa, no parchea en silencio).
  if (validate) warnings.push(...validateWeek(sessions, days));
  return { sessions, split: split.name, splitReason: split.reason, warnings };
}

// ── Motor V1 (Word del 20/11/2026): semana de 2 y 3 días ─────────────
// Flujo maestro del Word (§11): restricciones → situación → objetivo →
// deportes y prioridad → estructura → patrones, ejercicios y alternativas
// → volumen + matriz + cobertura directa → verificar tiempo según jerarquía.
// Los números del Word están en fitkSpecV1.ts; el reparto de volumen y el
// ajuste al tiempo, en fitkWeekV1.ts. Aquí se eligen los ejercicios.

interface V1Work {
  slot: SlotDef;
  group?: VolGroup;
  keep: number;
  /** Slot 'volume': solo entra si el grupo no alcanza su referencia con los anteriores. */
  optional: boolean;
  sel?: Selection;
  /** Variante con equipo portátil, usada solo si una biserie la necesita. */
  variantSel?: Selection | null;
  item?: V1Item;
}

/** Descanso según el Word §7, siempre dentro del rango de la ficha. */
function restV1(ex: LibraryExercise, role: SlotRole): number {
  const compound = role !== 'complementario' && ex.compatibleRoles.includes('Principal');
  const reference = !compound ? REST_SECONDS.accessory
    : level(ex.systemicDemand) >= 0.75 ? REST_SECONDS.heavyCompound : REST_SECONDS.compound;
  const lo = ex.restSpec.min ?? reference;
  const hi = ex.restSpec.max ?? reference;
  return Math.min(Math.max(reference, lo), hi);
}

/** Etiqueta interna de precaución (Word §8): mayor consecuencia potencial ante un fallo. */
const needsCaution = (ex: LibraryExercise) => level(ex.nearFailureSuitability) <= 0.5;

/** RIR de referencia (Word §8): sin buscar el fallo en ejercicios con etiqueta de precaución. */
function rirV1(ex: LibraryExercise, role: SlotRole, beginner: boolean): [number, number] {
  if (beginner || needsCaution(ex)) return [2, 3];
  return role === 'complementario' ? [1, 2] : [1, 3];
}

/** Lo que el modelo de tiempo necesita de un ejercicio (Word §7). */
function v1Variant(ex: LibraryExercise, role: SlotRole, beginner: boolean, goal?: string): V1Variant {
  const t = TIME_MODEL;
  const execLevel = level(ex.executionTimeCost);
  const perSet = ex.repSpec.unit === 'seconds'
    ? repTarget(ex, role, beginner, goal).target
    : execLevel <= 0.25 ? t.execSeconds.low : execLevel <= 0.6 ? t.execSeconds.medium : t.execSeconds.high;
  const setupLevel = level(ex.setupCost);
  return {
    name: ex.name,
    row: matrixOf(ex).row,
    rest: restV1(ex, role),
    exec: ex.repSpec.perSide ? perSet * 2 + 10 : perSet,
    setup: ex.setupCost === 'Mínimo' ? t.setupSeconds.minimal : setupLevel <= 0.25 ? t.setupSeconds.low : setupLevel <= 0.6 ? t.setupSeconds.medium : t.setupSeconds.high,
    block: ex.block,
    costlySetup: setupLevel >= 1,
    station: isPortable(ex) ? 'portable' : equipmentType(ex) === 'cable' ? 'cable' : 'fixed',
  };
}

/** Se puede hacer al lado de otro aparato: solo mancuernas, banda o el propio cuerpo, sin banco ni estación. */
const isPortable = (ex: LibraryExercise) => (ex.equipmentOptions[0] ?? []).every(item => item === 'mancuernas' || item === 'banda');

/** Segundos que cuesta un ejercicio de tres series: para comparar candidatos equivalentes. */
function v1TimeCost(ex: LibraryExercise, role: SlotRole): number {
  const v = v1Variant(ex, role, false);
  return v.setup + 3 * v.exec + 2 * v.rest;
}

/** Biserie: solo accesorios cuya ficha tiene buena aptitud de densidad. */
const fitsSuperset = (ex: LibraryExercise, role: SlotRole) => role === 'complementario' && level(ex.densitySuitability) >= 0.75;

function v1Item(w: V1Work, sel: Selection, key: string, order: number, beginner: boolean, goal?: string): V1Item {
  const role = w.slot.role;
  const min = role === 'principal' ? SETS.principalMin : SETS.min;
  return {
    ...v1Variant(sel.ex, role, beginner, goal),
    key, order, group: w.group, keep: w.keep, role,
    sets: min, min, max: SETS.max,
    priority: !!w.slot.priority,
    optional: w.optional,
    active: !w.optional,
    pairable: fitsSuperset(sel.ex, role),
  };
}

/**
 * Variante del mismo slot con equipo que se puede tener al lado (mancuernas
 * o peso corporal), por si hace falta para montar una biserie sin ocupar
 * dos aparatos. Mismos filtros que la elección normal.
 */
function pairVariantFor(w: V1Work, ctx: Context): Selection | null {
  const sel = w.sel as Selection;
  if (!fitsSuperset(sel.ex, w.slot.role) || isPortable(sel.ex)) return null;
  const used = new Set(ctx.sessionPicks.map(p => p.id));
  // La variante sustituye al ejercicio elegido: este no cuenta como repetido.
  const without: Context = { ...ctx, sessionPicks: ctx.sessionPicks.filter(p => p.id !== sel.ex.id), weekPicks: ctx.weekPicks.filter(p => p.id !== sel.ex.id) };
  const pool = LIBRARY.filter(e => !used.has(e.id)
    && (w.slot.accept ?? [w.slot.fn]).some(fn => FUNCTIONS[fn].matches(e))
    && (!w.slot.filter || w.slot.filter(e))
    && roleFits(e, w.slot.role)
    && hardFilterReason(e, ctx.input) === null
    && !matchesPref(e, ctx.input.preferences?.disliked)
    && !SPECIAL_STATIONS.includes(e.id)
    && isPortable(e)
    && fitsSuperset(e, w.slot.role));
  if (!pool.length) return null;
  // Lo más parecido al ejercicio elegido: misma familia antes que otra.
  const best = pool
    .map(e => ({ e, near: e.family === sel.ex.family ? 0 : e.substitutionFamily === sel.ex.substitutionFamily ? 1 : 2, score: scoreCandidate(e, w.slot, without).score }))
    .sort((a, b) => a.near - b.near || b.score - a.score || (a.e.id < b.e.id ? -1 : 1))[0];
  return { ex: best.e, slot: w.slot, score: best.score, alternative: sel.ex.name, redundancy: 'aceptable', history: 'sin datos',
    reason: `Variante de ${sel.ex.name} para hacer biserie sin ocupar dos aparatos` };
}

/**
 * Dos alternativas válidas (Word §4 y §9): mismo patrón y rol, pasan los
 * filtros del usuario, dan trabajo directo al mismo grupo y no repiten un
 * ejercicio de la sesión. En principiantes, primero las de menor
 * consecuencia ante un fallo (Word §8).
 */
function alternativesV1(ex: LibraryExercise, w: V1Work, ctx: Context, sessionIds: Set<string>, weekIds: Set<string>): string[] {
  const fn = functionOf(ex);
  const beginner = ctx.userLevel === 'beginner';
  const group = w.group;
  const accept = w.slot.accept ?? [fn];
  const pool = LIBRARY.filter(o => o.id !== ex.id
    && accept.some(f => FUNCTIONS[f].matches(o))
    && roleFits(o, w.slot.role)
    && hardFilterReason(o, ctx.input) === null
    && !sessionIds.has(o.id)
    && !matchesPref(o, ctx.input.preferences?.disliked)
    && !SPECIAL_STATIONS.includes(o.id)
    && (!w.slot.filter || w.slot.filter(o)));
  // Cercanía: misma familia, misma familia de sustitución, misma función u otra función que resuelve el slot.
  const tier = (o: LibraryExercise) => (o.family === ex.family ? 0 : o.substitutionFamily === ex.substitutionFamily ? 1 : functionOf(o) === fn ? 2 : 3);
  const key = (o: LibraryExercise): number[] => [
    beginner && needsCaution(o) ? 1 : 0,
    weekIds.has(o.id) ? 1 : 0,
    tier(o),
    // Equivalente también en cómo se carga: no cambiar un press con peso por flexiones.
    (o.loadSource === 'Externa') === (ex.loadSource === 'Externa') ? 0 : 1,
    // Si el ejercicio ocupa un aparato, mejor una alternativa con otro tipo de equipo (por si está ocupado).
    !isPortable(ex) && equipmentType(o) === equipmentType(ex) ? 1 : 0,
    -scoreCandidate(o, w.slot, ctx).score,
  ];
  return pool
    .map(o => ({ o, k: key(o) }))
    .sort((a, b) => {
      for (let i = 0; i < a.k.length; i++) if (a.k[i] !== b.k[i]) return a.k[i] - b.k[i];
      return a.o.id < b.o.id ? -1 : 1;
    })
    .slice(0, 2)
    .map(x => x.o.name);
}

function buildPlanV1(rawInput: MotorInput, structure: V1Structure, validate: boolean): PlanResult {
  const input: MotorInput = rawInput.exerciseHistory
    ? { ...rawInput, exerciseHistory: Object.fromEntries(Object.entries(rawInput.exerciseHistory).map(([id, st]) => [resolveLibraryId(id), st])) }
    : rawInput;
  const templates = structure.sessions;
  const days = templates.length;
  const minutes = durationMinutes(input.workoutDuration);
  const userLevel = input.level ?? 'beginner';
  const beginner = userLevel === 'beginner';
  // 2) Situación actual → tabla de volumen de referencia.
  const situation = input.situation ?? situationOf(userLevel, input.experienceLevel);
  const reference = VOLUME_REFERENCE[situation];
  const priorityKeys = prioritiesOf(input);
  const priorityGroups: VolGroup[] = priorityKeys.flatMap(k => PRIORITY_GROUPS[k] ?? []);
  const sportLoad = legSportLoad(input);
  const warnings: string[] = [];
  const planNotes: string[] = [
    `Situación: ${SITUATION_LABEL[situation]}. Techo de ${minutes} min por sesión; la primera semana apunta al mínimo de cada rango de volumen.`,
  ];
  if (sportLoad !== 'ninguna') planNotes.push(`Otros deportes con carga de piernas (${sportLoad}): se elige trabajo de pierna de menor demanda, sin restar series fijas.`);

  // 5-6) Patrones de cada sesión. El empuje vertical es contextual: entra
  // con prioridad de hombro o con objetivo de fuerza (Word §4).
  const verticalContext = priorityKeys.includes('shoulders') || input.goal === 'strength';
  const previousIdSet = new Set((input.previousPlan ?? []).flatMap(s => s.exercises.map(e => e.libraryId).filter(Boolean).map(id => resolveLibraryId(id as string))));
  // Algunas funciones solo entran si el usuario las prefiere o ya las hacía.
  const programmable = (e: LibraryExercise) => !ONLY_BY_PREFERENCE.includes(functionOf(e))
    || matchesPref(e, input.preferences?.liked) || previousIdSet.has(e.id);
  const work: V1Work[][] = templates.map(t => t.slots
    .filter(sp => sp.when !== 'context' || verticalContext)
    .map(sp => {
      const group = sp.group;
      const priority = !!group && priorityGroups.includes(group);
      return {
        slot: {
          fn: sp.fn[0], accept: sp.fn, role: sp.role, optional: sp.when === 'volume', priority, priorityCore: priority,
          // El ejercicio debe ser protagonista del grupo al que sirve el slot.
          filter: (e: LibraryExercise) => programmable(e) && (!group || (matrixOf(e).row[group] ?? 0) >= 1),
        },
        group, keep: sp.keep, optional: sp.when === 'volume',
      };
    }));

  // 4) Prioridad muscular: mejor colocación y volumen protegido.
  if (priorityGroups.length) {
    // Cada prioridad elegida recibe una segunda exposición si solo tenía una.
    for (const main of priorityKeys.map(k => PRIORITY_GROUPS[k]?.[0]).filter((g): g is VolGroup => !!g)) {
      const withMain = work.map(ws => ws.some(w => w.group === main && !w.optional));
      if (days < 3 || withMain.filter(Boolean).length !== 1) continue;
      const first = withMain.indexOf(true);
      // En la sesión con menos patrones fijos; a igualdad, la más alejada de la
      // primera exposición. Con 4 días, nunca en la sesión contigua si hay otra.
      const fixed = (i: number) => work[i].filter(w => !w.optional).length;
      const adjacent = (i: number) => (days >= 4 && Math.abs(i - first) === 1 ? 1 : 0);
      const target = work.map((_, i) => i).filter(i => i !== first)
        .sort((a, b) => adjacent(a) - adjacent(b) || fixed(a) - fixed(b) || Math.abs(b - first) - Math.abs(a - first) || a - b)[0];
      const dormant = work[target].find(w => w.group === main && w.optional);
      const fn = PRIORITY_EXTRA_FN[main];
      if (dormant) {
        dormant.optional = false;
        dormant.slot.optional = false;
        dormant.keep = 5;
      } else if (fn) {
        work[target].push({
          slot: { fn, accept: [fn], role: 'complementario', optional: false, priority: true, priorityCore: true, added: 'segunda exposición de la prioridad',
            filter: (e: LibraryExercise) => (matrixOf(e).row[main] ?? 0) >= 1 },
          group: main, keep: 5, optional: false,
        });
      }
      if (dormant || fn) planNotes.push(`Prioridad: ${GROUP_LABEL[main]} recibe una segunda exposición en ${templates[target].name}.`);
    }
    const rank: Record<SlotRole, number> = { principal: 0, secundario: 1, complementario: 2 };
    for (const ws of work) {
      const pri = ws.filter(w => w.slot.priority);
      if (pri.length && !pri.some(w => w.slot.role === 'principal')) {
        const promote = pri.find(w => w.slot.role === 'secundario');
        if (promote) promote.slot.role = 'principal';
      }
      const indexed = ws.map((w, i) => ({ w, i }));
      indexed.sort((a, b) => rank[a.w.slot.role] - rank[b.w.slot.role] || Number(!!b.w.slot.priority) - Number(!!a.w.slot.priority) || a.i - b.i);
      ws.splice(0, ws.length, ...indexed.map(x => x.w));
    }
  }

  // Si las referencias mínimas no caben en la semana, la eficiencia temporal
  // puntúa al elegir ("elegir ejercicios eficientes", Word §5 punto 4).
  const neededSets = VOL_GROUPS.reduce((sum, g) => sum + reference[g][0], 0);
  const timePressure = neededSets * TIME_MODEL.minutesPerSet > days * minutes;

  // 6) Patrón → ejercicio MOTOR. Primero los slots fijos de cada sesión y
  // después los opcionales, para que estos no condicionen a los fijos.
  const weekPicks: LibraryExercise[] = [];
  const allPreviousIds = previousIdSet;
  const previous = input.previousPlan ?? [];
  const contexts: Context[] = [];
  const week: V1Item[][] = templates.map((t, i) => {
    const ctx: Context = { input, userLevel, sportLoad, sessionPicks: [], weekPicks, previousIds: allPreviousIds, timePressure, avoidSpecial: true, efficiencyFirst: timePressure };
    contexts.push(ctx);
    // Continuidad: misma plantilla, mismo nombre o misma posición de la semana anterior.
    const prevSession = previous.find(s => s.templateKey === t.key) ?? previous.find(s => s.name === t.name)
      ?? (previous.length === days && !previous.some(s => s.templateKey) ? previous[i] : undefined);
    const prevByFn = new Map<string, string[]>();
    for (const e of prevSession?.exercises ?? []) {
      const lib = e.libraryId ? libraryById.get(resolveLibraryId(e.libraryId)) : undefined;
      if (!lib) continue;
      const fn = functionOf(lib);
      prevByFn.set(fn, [...(prevByFn.get(fn) ?? []), lib.id]);
    }
    const fnCount = new Map<string, number>();
    const ws = work[i];
    for (const w of [...ws.filter(x => !x.optional), ...ws.filter(x => x.optional)]) {
      const accept = w.slot.accept ?? [w.slot.fn];
      const prevId = accept.map(fn => prevByFn.get(fn)?.[fnCount.get(fn) ?? 0]).find(Boolean);
      const sel = selectForSlot(w.slot, ctx, prevId, `${input.userId ?? 'anon'}|${input.planVersion ?? 1}|${t.key}|${i}|${accept.join('+')}|${fnCount.get(accept[0]) ?? 0}`);
      if (!sel) {
        if (!w.optional) {
          const msg = `${t.name}: sin ejercicio válido para "${FUNCTIONS[w.slot.fn].label}" (filtros de seguridad/equipo)`;
          warnings.push(msg);
        }
        continue;
      }
      const fn = functionOf(sel.ex);
      w.slot.fn = fn; // el ejercicio elegido fija la función del slot
      fnCount.set(fn, (fnCount.get(fn) ?? 0) + 1);
      w.sel = sel;
      ctx.sessionPicks.push(sel.ex);
      if (!w.optional) weekPicks.push(sel.ex);
    }
    return ws.filter(w => w.sel).map((w, order) => {
      w.item = v1Item(w, w.sel as Selection, `${i}-${order}`, order, beginner, input.goal);
      w.variantSel = pairVariantFor(w, ctx);
      if (w.variantSel) w.item.pairVariant = v1Variant(w.variantSel.ex, w.slot.role, beginner, input.goal);
      return w.item;
    });
  });
  /** Ejercicio que queda en la tabla: el elegido o, si una biserie lo pidió, su variante. */
  const chosen = (it: V1Item): Selection => {
    const w = workByKey.get(it.key) as V1Work;
    return (it.usingVariant && w.variantSel ? w.variantSel : w.sel) as Selection;
  };
  const workByKey = new Map(work.flat().filter(w => w.item).map(w => [(w.item as V1Item).key, w]));

  // 7) Volumen + matriz + cobertura directa: tabla ideal sin mirar el reloj.
  distributeIdeal(week, reference);
  // 8) Verificar tiempo y optimizar según la jerarquía.
  const log: string[][] = templates.map(() => []);
  fitWeek(week, { budgetSeconds: minutes * 60, reference, log }, priorityGroups);

  const weekIds = new Set(week.flat().filter(it => it.active).map(it => chosen(it).ex.id));
  const startFrom = input.startFrom ?? 1;
  const equipmentNote = input.availableEquipment ? 'disponible en tu gimnasio' : 'gimnasio completo (sin perfil de equipo)';
  const sessions: WeeklySession[] = templates.map((t, i) => {
    const items = week[i].filter(it => it.active);
    const seconds = v1SessionSeconds(week[i]);
    if (seconds > minutes * 60 * (1 + TIME_MODEL.tolerance)) {
      warnings.push(`${t.name}: estimada en ${Math.round(seconds / 60)} min para un techo de ${minutes} min`);
    }
    const sessionIds = new Set(items.map(it => chosen(it).ex.id));
    const exercises = items.map(it => {
      const w = workByKey.get(it.key) as V1Work;
      const sel = chosen(it);
      const rep = repTarget(sel.ex, w.slot.role, beginner, input.goal);
      const p: Prescription = {
        sets: it.sets, repRange: rep.repRange, target: rep.target, rirTarget: rirV1(sel.ex, w.slot.role, beginner),
        restSeconds: it.rest, unit: sel.ex.repSpec.unit, perSide: sel.ex.repSpec.perSide,
      };
      const adjusted = log[i].some(n => n.includes(sel.ex.name));
      const exercise = buildExercise(sel, p, input, userLevel, adjusted ? 'ajustado al tiempo' : 'OK', it.keep <= 2 || it.priority, equipmentNote);
      exercise.alternatives = alternativesV1(sel.ex, w, contexts[i], sessionIds, weekIds);
      if (it.superset) exercise.superset = it.superset;
      exercise.reasonCodes = [...(exercise.reasonCodes ?? []), 'MOTOR_V1', matrixOf(sel.ex).source === 'word' ? 'MATRIX_WORD' : 'MATRIX_LIBRARY'];
      return exercise;
    });
    const estimated = Math.round(seconds / 60);
    return {
      id: crypto.randomUUID(),
      sessionNumber: startFrom + i,
      name: t.name,
      targetMuscles: t.targetMuscles,
      // Se muestra el tiempo que eligió el usuario; la estimación (siempre
      // dentro de ese techo) queda en motorTrace.estimatedMinutes.
      duration: minutes,
      exercises,
      status: i === 0 ? 'available' : 'locked',
      dayOfWeek: input.customDays?.[i] ?? defaultDay(i, input.daysPerWeek),
      templateKey: t.key,
      motorTrace: {
        split: structure.name,
        splitReason: structure.reason,
        sessionRole: 'principal',
        estimatedMinutes: estimated,
        budgetMinutes: minutes,
        notes: [...(i === 0 ? planNotes : []), ...log[i]],
      },
    };
  });

  const cov = weekCoverage(week, reference);
  const coverage: PlanCoverage[] = VOL_GROUPS.map(g => ({
    group: g, label: GROUP_LABEL[g],
    direct: cov[g].direct,
    equivalent: Math.round(cov[g].equivalent * 10) / 10,
    reference: reference[g],
    priority: priorityGroups.includes(g),
  }));
  if (validate) warnings.push(...validateWeek(sessions, days));
  return { sessions, split: structure.name, splitReason: structure.reason, warnings, coverage, situation };
}

// ── Sesión puntual pedida por el Coach (ARCH-COACH-001) ──────────────
// El Coach no inventa rutinas: elige un enfoque y el Motor construye la
// sesión con los mismos filtros, scoring, dosis y presupuesto de tiempo.
export const SESSION_FOCUS: Record<string, string> = {
  fullA: 'Cuerpo completo (sentadilla, empuje y tirón horizontal)',
  fullB: 'Cuerpo completo (bisagra, tirón vertical, empuje inclinado)',
  pechoTriceps: 'Pecho y tríceps',
  espaldaBiceps: 'Espalda y bíceps',
  piernaHombro: 'Pierna y hombro',
  push: 'Empuje: pecho, hombro, tríceps',
  pull: 'Tirón: espalda, bíceps, deltoide posterior',
  legs: 'Pierna completa',
  torsoA: 'Torso (pecho y espalda horizontal)',
  torsoB: 'Torso (espalda vertical y pecho inclinado)',
  piernaA: 'Pierna con énfasis en cuádriceps',
  piernaB: 'Pierna con énfasis en glúteo e isquios',
};

export function generateFocusSession(input: MotorInput, focus: string, extras: string[] = []): PlanResult | null {
  if (!TEMPLATES[focus]) return null;
  const requested = [...new Set(extras)].filter((fn): fn is SlotFn => fn in EXTRA_FUNCTIONS);
  const split: SplitDef = { name: 'Sesión puntual', reason: `Pedida al Coach: ${SESSION_FOCUS[focus] ?? focus}`, sessions: [focus] };
  // Pedir cuello al Coach es la única vía que lo desbloquea (MOTOR-NECK-OPTIN-094).
  const optInBlocks = requested.includes('cuello') ? [...(input.optInBlocks ?? []), 'Cuello'] : input.optInBlocks;
  const result = buildPlan({ ...input, customDays: undefined, optInBlocks }, split, false, requested);
  return result.sessions[0]?.exercises.length ? result : null;
}

/** Duración en minutos → valor de workoutDuration que entiende el Motor. */
export function durationFromMinutes(minutes?: number): string {
  if (!minutes) return '45min';
  return minutes <= 35 ? '30min' : minutes >= 55 ? '1hour' : '45min';
}

export function generatePlan(input: MotorInput): WeeklySession[] {
  return generatePlanWithTrace(input).sessions;
}

/** 3 y 4 días: los dos repartos (ninguno degradado). Resto: uno. */
export function generatePlanOptions(input: MotorInput): WeeklySession[][] {
  const count = planOptionCount(input.daysPerWeek);
  return Array.from({ length: count }, (_, i) => generatePlan({ ...input, planOption: i }));
}

function toTimed({ sel, p }: { sel: Selection; p: Prescription }): TimedItem {
  return { ex: sel.ex, sets: p.sets, restSeconds: p.restSeconds, perSide: p.perSide, unit: p.unit, target: p.target };
}

/**
 * Exposición que otras funciones de la sesión ya dan a estos músculos, según
 * la Matriz muscular: P = exposición principal, S = modula la dosis (½),
 * C/E no descuentan (MOTOR-MATRIX-CONSERVATIVE-103 / INDIRECT-098). Señal
 * contextual, no equivalencia rígida de series.
 */
function indirectSignal(picks: { sel: Selection; p: Prescription }[], fn: SlotFn, codes: string[]): 'bajo' | 'medio' | 'alto' {
  let total = 0;
  for (const { sel, p } of picks) {
    if (sel.slot.fn === fn) continue;
    const weight = Math.max(0, ...sel.ex.muscles.filter(c => codes.includes(c.code))
      .map(c => (c.level === 'P' ? 1 : c.level === 'S' ? 0.5 : 0)));
    total += weight * p.sets;
  }
  return total >= 6 ? 'alto' : total >= 3 ? 'medio' : 'bajo';
}

/**
 * Opcionales que solo entran si el contexto lo justifica. Devuelve el motivo
 * para omitir el slot, o null. Que el usuario prefiera un ejercicio de esa
 * función (MOTOR-PREF-030) siempre lo justifica.
 */
const CONTEXT_GATED: SlotFn[] = ['antebrazo', 'deltoide_anterior', 'flexores_cadera'];
const likesFunction = (fn: SlotFn, ctx: Context) =>
  LIBRARY.some(e => FUNCTIONS[fn].matches(e) && matchesPref(e, ctx.input.preferences?.liked));

function optionalGate(fn: SlotFn, k: number, picks: { sel: Selection; p: Prescription }[], ctx: Context): string | null {
  if (likesFunction(fn, ctx)) return null;
  switch (fn) {
    case 'triceps':
    case 'biceps': {
      if (k === 0) return null;
      const codes = fn === 'triceps' ? ['triceps'] : ['biceps_brachii', 'brachialis'];
      return indirectSignal(picks, fn, codes) === 'alto' ? 'trabajo indirecto alto (MOTOR-INDIRECT-021)' : null;
    }
    case 'antebrazo':
      return indirectSignal(picks, fn, ['brachioradialis', 'wrist_flexors', 'wrist_extensors']) === 'alto'
        ? 'curls y tirones ya aportan trabajo de antebrazo (MOTOR-FOREARM-CROSS-069)' : null;
    case 'deltoide_anterior':
      return indirectSignal(picks, fn, ['ant_delt']) !== 'bajo'
        ? 'los presses ya aportan deltoide anterior (MOTOR-SHOULDER-INDIRECT-059)' : null;
    case 'flexores_cadera':
      return ctx.sportLoad === 'ninguna' ? 'sin deporte ni preferencia que lo justifique (MOTOR-HIPFLEX-093)' : null;
    default:
      return null;
  }
}

function fitToBudget(picks: { sel: Selection; p: Prescription }[], budget: number): string[] {
  const notes: string[] = [];
  const over = () => sessionSeconds(picks.map(toTimed)) > budget;
  const protectedPick = (pk: { sel: Selection }) => pk.sel.slot.role === "principal" || !!pk.sel.slot.priorityCore || !!pk.sel.slot.requested;
  // 1) quitar opcionales no prioritarios (desde el final)
  for (let i = picks.length - 1; i >= 0 && over(); i--) {
    if (picks[i].sel.slot.optional && !protectedPick(picks[i])) {
      notes.push(`Omitido por tiempo: ${picks[i].sel.ex.name}`);
      picks.splice(i, 1);
    }
  }
  // 2) bajar dosis de complementarios y luego secundarios (mín. 2 series)
  for (const role of ['complementario', 'secundario'] as SlotRole[]) {
    for (let i = picks.length - 1; i >= 0 && over(); i--) {
      const pk = picks[i];
      if (pk.sel.slot.role === role && !protectedPick(pk) && pk.p.sets > 2) {
        pk.p.sets -= 1;
        notes.push(`Dosis reducida por tiempo: ${pk.sel.ex.name} a ${pk.p.sets} series`);
      }
    }
  }
  // 3) quitar complementarios no esenciales
  for (let i = picks.length - 1; i >= 0 && over(); i--) {
    if (picks[i].sel.slot.role === 'complementario' && !protectedPick(picks[i])) {
      notes.push(`Omitido por tiempo: ${picks[i].sel.ex.name}`);
      picks.splice(i, 1);
    }
  }
  // 4) quitar secundarios no prioritarios (los principales nunca)
  for (let i = picks.length - 1; i >= 0 && over(); i--) {
    if (picks[i].sel.slot.role === 'secundario' && !protectedPick(picks[i])) {
      notes.push(`Omitido por tiempo: ${picks[i].sel.ex.name}`);
      picks.splice(i, 1);
    }
  }
  // 5) último recurso: principales/prioritarios a 2 series
  for (let i = picks.length - 1; i >= 0 && over(); i--) {
    if (picks[i].p.sets > 2) {
      picks[i].p.sets -= 1;
      notes.push(`Dosis reducida por tiempo: ${picks[i].sel.ex.name} a ${picks[i].p.sets} series`);
    }
  }
  return notes;
}

/**
 * Sesión demasiado corta para el tiempo declarado: completar dosis con
 * prudencia (una serie cada vez, lo principal primero) hasta ~80 % del
 * presupuesto. "Conservadora pero suficiente para que la sesión se sienta
 * completa" — nunca se añaden ejercicios por rellenar.
 */
function fillDose(picks: { sel: Selection; p: Prescription }[], budget: number, userLevel: 'beginner' | 'advanced'): string[] {
  const notes: string[] = [];
  const maxSets: Record<SlotRole, number> = userLevel === 'beginner'
    ? { principal: 4, secundario: 4, complementario: 3 }
    : { principal: 5, secundario: 4, complementario: 4 };
  const seconds = () => sessionSeconds(picks.map(toTimed));
  let changed = true;
  while (changed && seconds() < budget * MIN_FILL) {
    changed = false;
    for (const role of ['principal', 'secundario', 'complementario'] as SlotRole[]) {
      for (const pk of picks) {
        if (seconds() >= budget * MIN_FILL) break;
        if (pk.sel.slot.role !== role || pk.p.sets >= maxSets[role]) continue;
        pk.p.sets += 1;
        if (seconds() > budget) { pk.p.sets -= 1; continue; }
        changed = true;
        notes.push(`Dosis completada: ${pk.sel.ex.name} a ${pk.p.sets} series`);
      }
    }
  }
  return notes;
}

function validateWeek(sessions: WeeklySession[], days: number): string[] {
  const fns = new Set(sessions.flatMap(s => s.exercises.map(e => e.slotFunction)));
  const has = (...f: SlotFn[]) => f.some(x => fns.has(x));
  const out: string[] = [];
  if (!has('empuje_horizontal', 'empuje_inclinado')) out.push('Semana sin empuje de pecho');
  if (!has('tiron_vertical', 'tiron_horizontal')) out.push('Semana sin tirón de espalda');
  if (!has('dominante_rodilla', 'unilateral_rodilla')) out.push('Semana sin trabajo dominante de rodilla');
  if (!has('bisagra', 'extension_cadera')) out.push('Semana sin bisagra/extensión de cadera');
  if (days >= 3 && !has('empuje_vertical', 'deltoide_lateral')) out.push('Semana sin trabajo de hombro');
  return out;
}

// ── Catálogo (búsquedas del Coach) ───────────────────────────────────
export function motorCatalog(): Exercise[] {
  return LIBRARY.map(ex => {
    const role: SlotRole = ex.compatibleRoles[0] === 'Principal' ? 'principal' : ex.compatibleRoles.includes('Principal') ? 'secundario' : 'complementario';
    const slot: SlotDef = { fn: functionOf(ex), role, optional: false };
    const sel: Selection = { ex, slot, score: 0, alternative: null, redundancy: '—', history: 'catálogo', reason: 'Entrada de catálogo' };
    const built = buildExercise(sel, prescribe(ex, slot, 'beginner'), {} as MotorInput, 'beginner', 'OK', role === 'principal', 'catálogo');
    // Descansos con la regla de la V1 (2:30 / 2:00 / 1:30), no el punto medio de la ficha.
    return { ...built, restSeconds: restV1(ex, role) };
  });
}

// ── Adaptación diaria: Session Instance ≠ Plan Base (sec. 10) ────────
export interface DailyAdapterInput {
  energy: EnergyLevel;
  minutesAvailable?: number;
}

function roleOf(e: Exercise): SlotRole {
  if (e.slotRole) return e.slotRole;
  const lib = e.libraryId ? libraryById.get(e.libraryId) : undefined;
  return lib?.compatibleRoles[0] === 'Principal' ? 'principal' : 'complementario';
}
const isEssential = (e: Exercise) => e.essential ?? roleOf(e) === 'principal';

function withSets(e: Exercise, sets: number, extraCode?: string): Exercise {
  const reps = Array.from({ length: sets }, (_, i) => e.reps[i] ?? e.reps[e.reps.length - 1] ?? 10);
  return { ...e, sets, reps, reasonCodes: extraCode ? [...(e.reasonCodes ?? []), extraCode] : e.reasonCodes };
}

const relaxRir = (e: Exercise): Exercise =>
  e.rirTarget ? { ...e, rirTarget: [e.rirTarget[0] + 1, e.rirTarget[1] + 1] } : e;

function exerciseTimed(e: Exercise): TimedItem {
  const lib = e.libraryId ? libraryById.get(e.libraryId) : undefined;
  const ex = lib ?? ({ executionTimeCost: 'Medio', setupCost: 'Medio', block: e.targetMuscle } as LibraryExercise);
  // Cardio continuo: los minutos cuentan como segundos de trabajo.
  if (e.repUnit === 'minutes') return { ex, sets: e.sets, restSeconds: e.restSeconds, perSide: false, unit: 'seconds', target: (e.reps[0] ?? 10) * 60 };
  return { ex, sets: e.sets, restSeconds: e.restSeconds, perSide: !!e.perSide, unit: e.repUnit ?? 'reps', target: e.reps[0] ?? 10 };
}

export function estimateSessionMinutes(session: WeeklySession): number {
  return Math.round(sessionSeconds(session.exercises.map(exerciseTimed)) / 60);
}

/**
 * Energía baja: mantener estructura y ejercicios; reducir dosis/esfuerzo.
 * Energía muy baja: versión esencial más corta. Energía alta: no añadir
 * trabajo. Poco tiempo: sesión esencial (MOTOR-ESSENTIAL-042).
 * Nunca muta el Plan Base: devuelve una copia (Session Instance).
 */
/**
 * Versión de hoy de una sesión del plan para otro tiempo (más o menos que el
 * elegido en el onboarding). El Motor rehace ese mismo día de la estructura
 * con el nuevo techo, manteniendo los ejercicios del plan (continuidad). Las
 * sesiones que no salen de la estructura (libres o del Coach) solo se ajustan
 * a la baja. El plan no se toca: la versión de hoy tiene id propio.
 */
export function sessionForMinutes(session: WeeklySession, input: MotorInput, minutes: number): WeeklySession {
  if (minutes === session.duration) return session;
  const baseSessionId = session.baseSessionId ?? session.id;
  const workoutDuration = `${minutes}min` as MotorInput['workoutDuration'];
  for (let option = 0; option < planOptionCount(input.daysPerWeek); option++) {
    const plan = generatePlan({ ...input, workoutDuration, planOption: option, startFrom: 1 });
    const match = plan.find(s => (session.templateKey && s.templateKey === session.templateKey) || s.name === session.name);
    if (match) {
      return {
        ...match, id: crypto.randomUUID(), baseSessionId, sessionNumber: session.sessionNumber,
        status: session.status, dayOfWeek: session.dayOfWeek, duration: minutes,
      };
    }
  }
  // Semana de 4 días que empezó con el reparto anterior a la V1.
  for (const split of clampDays(input.daysPerWeek) === 4 ? LEGACY_4_DAYS : []) {
    if (!splitSessionNames(split).includes(session.name)) continue;
    const match = buildPlan({ ...input, workoutDuration, startFrom: 1 }, split, false).sessions.find(s => s.name === session.name);
    if (match) {
      return {
        ...match, id: crypto.randomUUID(), baseSessionId, sessionNumber: session.sessionNumber,
        status: session.status, dayOfWeek: session.dayOfWeek, duration: minutes,
      };
    }
  }
  const trimmed = adaptSessionForToday(session, { energy: 'normal', minutesAvailable: minutes });
  return minutes > session.duration ? { ...trimmed, duration: session.duration } : trimmed;
}

/** Sesión mínima con energía muy baja: 2 ejercicios, 7 series (4 + 3). */
export const VERY_LOW_MIN = { exercises: 2, leadSets: 4, otherSets: 3 } as const;

export function adaptSessionForToday(session: WeeklySession, adapt: DailyAdapterInput): WeeklySession {
  let exercises = session.exercises.map(e => ({ ...e }));

  if (adapt.energy === 'low') {
    exercises = exercises.map(e => {
      const r = roleOf(e);
      if (r === 'principal' || isEssential(e)) return relaxRir(withSets(e, e.sets, 'ENERGY_LOW_DOSE'));
      return relaxRir(withSets(e, Math.max(r === 'secundario' ? 2 : 1, e.sets - 1), 'ENERGY_LOW_DOSE'));
    });
  } else if (adapt.energy === 'very-low') {
    // Mínimo útil para entrenar (decisión de producto, 25/11/2026): 2 ejercicios
    // y 7 series, el más importante con 4. Se quedan primero lo esencial y el
    // trabajo principal, en el orden del plan.
    const rank = (e: Exercise) => (isEssential(e) ? 0 : roleOf(e) === 'principal' ? 1 : roleOf(e) === 'secundario' ? 2 : 3);
    const picked = exercises.map((e, i) => ({ e, i }))
      .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i)
      .slice(0, VERY_LOW_MIN.exercises);
    const lead = picked[0]?.i;
    exercises = picked.sort((a, b) => a.i - b.i).map(({ e, i }) =>
      relaxRir(withSets(e, i === lead ? VERY_LOW_MIN.leadSets : VERY_LOW_MIN.otherSets, 'ENERGY_VERY_LOW_ESSENTIAL')));
  } else if (adapt.energy === 'high') {
    exercises = exercises.map(e => ({ ...e, reasonCodes: [...(e.reasonCodes ?? []), 'ENERGY_HIGH_PLANNED_PROGRESSION'] }));
  }

  if (adapt.minutesAvailable) {
    const budget = adapt.minutesAvailable * 60 * BUDGET_SHARE;
    const over = () => sessionSeconds(exercises.map(exerciseTimed)) > budget;
    const order: ((e: Exercise) => boolean)[] = [
      e => roleOf(e) === 'complementario' && !isEssential(e),
      e => roleOf(e) === 'secundario' && !isEssential(e),
    ];
    // Primero bajar dosis de lo no esencial, luego quitarlo; lo esencial se queda.
    for (const match of order) {
      for (let i = exercises.length - 1; i >= 0 && over() && adapt.energy !== 'very-low'; i--) {
        if (match(exercises[i]) && exercises[i].sets > 2) exercises[i] = withSets(exercises[i], exercises[i].sets - 1, 'TIME_ESSENTIAL_DOSE');
      }
      for (let i = exercises.length - 1; i >= 0 && over() && exercises.length > VERY_LOW_MIN.exercises; i--) {
        if (match(exercises[i])) exercises.splice(i, 1);
      }
    }
    for (let i = exercises.length - 1; i >= 0 && over() && adapt.energy !== 'very-low'; i--) {
      if (exercises[i].sets > 2) exercises[i] = withSets(exercises[i], exercises[i].sets - 1, 'TIME_ESSENTIAL_DOSE');
    }
  }

  // La versión de hoy tiene id propio, pero recuerda la sesión del plan: es
  // esa la que se marca como hecha y la que se busca al reanudar el entreno.
  const adapted: WeeklySession = { ...session, id: crypto.randomUUID(), baseSessionId: session.baseSessionId ?? session.id, exercises };
  adapted.duration = adapt.minutesAvailable
    ? Math.min(adapt.minutesAvailable, Math.max(5, estimateSessionMinutes(adapted)))
    : session.duration;
  return adapted;
}

// ── Sustitución (Nivel 2: cambia el ejercicio, mantiene la función) ──
export interface SubstitutionResult {
  session: WeeklySession;
  substitute: Exercise | null;
  /** Para persistir en el perfil cuando el motivo es preferencia. */
  preferenceUpdate?: { disliked: string };
  note: string;
}

/**
 * - 'equipo_ocupado': sustitución temporal; NO cambia el equipamiento permanente (MOTOR-TEMP-EQUIP-048).
 * - 'no_gusta': cambia si existe alternativa suficientemente buena y registra la preferencia.
 * - Molestia NO usa esta vía: Safety Flow sin sustitución automática (SAFE-001).
 */
export function substituteExercise(
  session: WeeklySession,
  exerciseId: string,
  reason: 'equipo_ocupado' | 'no_gusta',
  input: Partial<MotorInput> = {},
): SubstitutionResult {
  const idx = session.exercises.findIndex(e => e.id === exerciseId);
  const current = session.exercises[idx];
  const lib = current?.libraryId ? libraryById.get(current.libraryId) : undefined;
  if (!current || !lib) return { session, substitute: null, note: 'Ejercicio no encontrado en la sesión' };

  const fullInput: MotorInput = { daysPerWeek: 3, workoutDuration: '45min', ...input };
  if (reason === 'no_gusta') {
    fullInput.preferences = { ...fullInput.preferences, disliked: [...(fullInput.preferences?.disliked ?? []), lib.id] };
  }
  const slot: SlotDef = { fn: (current.slotFunction as SlotFn) ?? functionOf(lib), role: roleOf(current), optional: false, priority: current.priority };
  const others = session.exercises.filter((_, i) => i !== idx)
    .map(e => (e.libraryId ? libraryById.get(e.libraryId) : undefined)).filter(Boolean) as LibraryExercise[];
  const ctx: Context = {
    input: { ...fullInput, excludedExercises: [...(fullInput.excludedExercises ?? []), lib.id] },
    userLevel: fullInput.level ?? 'beginner', sportLoad: 'ninguna',
    sessionPicks: others, weekPicks: [], previousIds: new Set(), timePressure: true,
  };
  const sel = selectForSlot(slot, ctx, undefined, `sub|${session.id}|${lib.id}`);
  if (!sel) return { session, substitute: null, note: `No hay alternativa válida para ${FUNCTIONS[slot.fn].label}` };

  const p = prescribe(sel.ex, slot, ctx.userLevel, fullInput.goal);
  p.sets = current.sets; // misma dosis: es un cambio de ejercicio, no de programación
  const substitute = buildExercise(
    { ...sel, reason: reason === 'equipo_ocupado' ? 'Sustitución temporal: equipo ocupado' : 'Sustitución por preferencia del usuario' },
    p, fullInput, ctx.userLevel, 'recalculado tras sustitución', !!current.essential,
    reason === 'equipo_ocupado' ? 'temporal (no cambia tu gimnasio)' : 'disponible',
  );
  substitute.reasonCodes = [...(substitute.reasonCodes ?? []), reason === 'equipo_ocupado' ? 'TEMP_EQUIPMENT_SUBSTITUTION' : 'PREFERENCE_SUBSTITUTION'];
  const exercises = [...session.exercises];
  exercises[idx] = substitute;
  const updated: WeeklySession = { ...session, exercises };
  updated.duration = Math.max(session.duration, estimateSessionMinutes(updated)); // MOTOR-RECALC-001
  return {
    session: updated,
    substitute,
    preferenceUpdate: reason === 'no_gusta' ? { disliked: lib.id } : undefined,
    note: `${current.name} → ${substitute.name}`,
  };
}

// ── Modo debug (sec. 16) ─────────────────────────────────────────────
export function explainSession(session: WeeklySession): string {
  const t = session.motorTrace;
  const lines = [
    `## ${session.name}${t ? ` — ${t.sessionRole}, ~${t.estimatedMinutes}/${t.budgetMinutes} min` : ''}`,
    ...(t ? [`Split: ${t.split} (${t.splitReason})`, ...t.notes.map(n => `Nota: ${n}`)] : []),
  ];
  for (const e of session.exercises) {
    const tr = e.motorTrace;
    lines.push(`- ${e.name} — ${e.sets}x${e.repRange?.join('-') ?? e.reps[0]}${e.perSide ? '/lado' : ''}${e.repUnit === 'seconds' ? ' s' : ''} RIR ${e.rirTarget?.join('-') ?? '?'}${e.suggestedWeightKg ? ` · ~${e.suggestedWeightKg} kg` : ''}${e.essential ? ' · esencial' : ''}`);
    if (tr) {
      lines.push(`    Slot: ${tr.slot} | Hard Filters: ${tr.hardFilters} | Equipo: ${tr.equipment}`);
      lines.push(`    Prioridad: ${tr.priority} | Redundancia: ${tr.redundancy} | Tiempo: ${tr.timeBudget} | Historial: ${tr.history}`);
      lines.push(`    Alternativa: ${tr.alternative ?? '—'} | Score: ${tr.score} | Motivo: ${tr.reason}`);
    }
  }
  return lines.join('\n');
}
