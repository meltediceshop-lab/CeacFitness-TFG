'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { motion, AnimatePresence } from 'framer-motion';
import { Sun, Sunset, Moon, Clock, Calendar, CalendarDays, Check, ChevronDown } from 'lucide-react';
import { WEEK_DAYS, remainingWeekDays } from '@/lib/trainingOnboarding';
import { weekStart } from '@/lib/weekCalendar';
import type { DayOfWeek, TimeOfDay, TrainingDay, WorkoutDuration } from '@/types/user';
import { StepTitle } from './OnboardingParts';

const DAY_LABEL: Record<DayOfWeek, { label: string; short: string }> = {
  monday: { label: 'Lunes', short: 'L' }, tuesday: { label: 'Martes', short: 'M' }, wednesday: { label: 'Miércoles', short: 'X' },
  thursday: { label: 'Jueves', short: 'J' }, friday: { label: 'Viernes', short: 'V' }, saturday: { label: 'Sábado', short: 'S' },
  sunday: { label: 'Domingo', short: 'D' },
};

const TIMES: { id: TimeOfDay; label: string; icon: typeof Sun }[] = [
  { id: 'morning', label: 'Mañana', icon: Sun },
  { id: 'afternoon', label: 'Tarde', icon: Sunset },
  { id: 'evening', label: 'Noche', icon: Moon },
];

export const DURATION_LABEL: Record<WorkoutDuration, string> = {
  '30min': '30 minutos', '40min': '40 minutos', '45min': '45 minutos', '1hour': '1 hora', depends: 'Depende del día',
};

const dateOf = (day: DayOfWeek, nextWeek: boolean): Date => {
  const date = weekStart();
  date.setDate(date.getDate() + WEEK_DAYS.indexOf(day) + (nextWeek ? 7 : 0));
  return date;
};
const short = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}`;
const byWeekday = (a: DayOfWeek, b: DayOfWeek) => WEEK_DAYS.indexOf(a) - WEEK_DAYS.indexOf(b);

function weekInfo(nextWeek: boolean) {
  return { label: nextWeek ? 'Próxima semana' : 'Esta semana', start: short(dateOf('monday', nextWeek)), end: short(dateOf('sunday', nextWeek)) };
}

function CalendarMiniView({ days, nextWeek }: { days: DayOfWeek[]; nextWeek: boolean }) {
  const week = weekInfo(nextWeek);
  const available = nextWeek ? WEEK_DAYS : remainingWeekDays();
  return (
    <div className="glass-card rounded-2xl p-4">
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm font-medium text-stone-600">{week.label}</span>
        <span className="text-xs text-stone-400">{week.start} - {week.end}</span>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WEEK_DAYS.map(day => {
          const isSelected = days.includes(day);
          return (
            <div
              key={day}
              className={`text-center py-2 rounded-lg ${
                isSelected ? 'bg-emerald-500 text-white' : available.includes(day) ? 'bg-stone-100 text-stone-600' : 'bg-stone-50 text-stone-300'}`}
            >
              <p className="text-xs font-medium">{DAY_LABEL[day].short}</p>
              <p className={`text-sm ${isSelected ? 'font-bold' : ''}`}>{dateOf(day, nextWeek).getDate()}</p>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Calendario y horario: tantos días como sesiones tendrá el plan, cada uno con su franja. */
export function DaySelectionStep({ daysPerWeek, nextWeek, notEnoughDays, initial, onConfirm }: {
  daysPerWeek: number;
  nextWeek: boolean;
  /** A esta semana no le quedan días suficientes, así que el plan empieza la próxima. */
  notEnoughDays: boolean;
  initial: TrainingDay[];
  onConfirm: (days: TrainingDay[]) => void;
}) {
  const availableDays = nextWeek ? WEEK_DAYS : remainingWeekDays();
  const valid = initial.length === daysPerWeek && initial.every(d => availableDays.includes(d.day));
  const [selectedDays, setSelectedDays] = useState<DayOfWeek[]>(valid ? initial.map(d => d.day) : []);
  const [dayTimes, setDayTimes] = useState<Partial<Record<DayOfWeek, TimeOfDay>>>(
    valid ? Object.fromEntries(initial.map(d => [d.day, d.timeOfDay])) : {});
  const [showCalendar, setShowCalendar] = useState(false);
  const [expandedDay, setExpandedDay] = useState<DayOfWeek | null>(null);

  const week = weekInfo(nextWeek);
  const missingDays = daysPerWeek - selectedDays.length;
  const missingTimes = selectedDays.filter(d => !dayTimes[d]).length;

  const toggleDay = (day: DayOfWeek) => {
    if (selectedDays.includes(day)) {
      setSelectedDays(selectedDays.filter(d => d !== day));
      setDayTimes(({ [day]: _removed, ...rest }) => rest);
      if (expandedDay === day) setExpandedDay(null);
    } else if (missingDays > 0) {
      setSelectedDays([...selectedDays, day].sort(byWeekday));
      setExpandedDay(day); // se abre para elegir la hora
    }
  };

  const chooseTime = (day: DayOfWeek, time: TimeOfDay) => {
    const next = { ...dayTimes, [day]: time };
    setDayTimes(next);
    setExpandedDay(selectedDays.find(d => !next[d]) ?? null);
  };

  return (
    <>
      <div className="flex justify-center">
        <div className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-100 text-emerald-700 rounded-full text-sm font-medium">
          <Calendar className="w-4 h-4" />
          <span>{week.label}</span>
          <span className="text-emerald-600">({week.start} - {week.end})</span>
        </div>
      </div>

      <div className="space-y-3">
        <h2 className="text-2xl font-bold text-stone-900 text-balance">
          {nextWeek
            ? '¿Qué días te vendrían bien para entrenar la próxima semana?'
            : 'Mirando lo que queda de esta semana, ¿qué días te vendrían bien para entrenar?'}
        </h2>
        <p className="text-stone-500 text-sm">
          {notEnoughDays
            ? `A esta semana ya no le quedan ${daysPerWeek} días, así que empezamos el lunes ${week.start}.`
            : nextWeek
              ? 'Elige los días que mejor te encajen. Siempre puedes cambiarlos después.'
              : 'Si algún día no te va bien después, podemos mover o quitar la sesión. Sin problema.'}
        </p>
      </div>

      <div className="space-y-3">
        <p className="text-stone-600 text-sm font-medium">Selecciona {daysPerWeek} días</p>
        <div className="flex flex-wrap gap-2">
          {availableDays.map(day => {
            const isSelected = selectedDays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={isSelected}
                disabled={!isSelected && missingDays === 0}
                onClick={() => toggleDay(day)}
                className={`px-4 py-3 rounded-full font-medium relative disabled:opacity-40 ${
                  isSelected ? 'bg-emerald-500 text-white' : 'bg-[rgba(118,118,128,0.12)] text-stone-600'}`}
              >
                <span>{DAY_LABEL[day].label}</span>
                <span className="text-xs ml-1 opacity-70">{dateOf(day, nextWeek).getDate()}</span>
              </button>
            );
          })}
        </div>
      </div>

      {selectedDays.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowCalendar(v => !v)}
            aria-expanded={showCalendar}
            className="w-full py-3 text-emerald-600 text-sm font-medium flex items-center justify-center gap-2"
          >
            <CalendarDays className="w-4 h-4" />
            {showCalendar ? 'Ocultar calendario' : 'Ver en calendario'}
          </button>
          <AnimatePresence>
            {showCalendar && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                <CalendarMiniView days={selectedDays} nextWeek={nextWeek} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      {selectedDays.length > 0 && (
        <div className="space-y-3">
          <div className="space-y-1">
            <p className="text-stone-700 font-medium">¿A qué hora entrenas cada día?</p>
            <p className="text-stone-400 text-sm">Te enviaremos un recordatorio antes de cada sesión</p>
          </div>

          <div className="space-y-2">
            {selectedDays.map(day => {
              const time = TIMES.find(t => t.id === dayTimes[day]);
              const Icon = time?.icon ?? Clock;
              const isExpanded = expandedDay === day;
              return (
                <div key={day} className="glass-card rounded-xl overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => setExpandedDay(isExpanded ? null : day)}
                    className="lg-keep w-full px-4 py-3 flex items-center justify-between"
                  >
                    <span className="flex items-center gap-3">
                      <span className={`w-10 h-10 rounded-lg flex items-center justify-center ${time ? 'bg-emerald-100' : 'bg-stone-100'}`}>
                        <Icon className={`w-5 h-5 ${time ? 'text-emerald-600' : 'text-stone-400'}`} />
                      </span>
                      <span className="text-left">
                        <span className="block font-medium text-stone-800">
                          {DAY_LABEL[day].label} <span className="text-stone-400 font-normal">{short(dateOf(day, nextWeek))}</span>
                        </span>
                        {time && <span className="block text-sm text-emerald-600">{time.label}</span>}
                      </span>
                    </span>
                    <span className="flex items-center gap-2">
                      {time && <Check className="w-5 h-5 text-emerald-500" />}
                      <ChevronDown className={`w-5 h-5 text-stone-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                    </span>
                  </button>

                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }} className="overflow-hidden">
                        <div className="px-4 pb-4 pt-1 flex gap-2">
                          {TIMES.map(({ id, label, icon: TimeIcon }) => (
                            <button
                              key={id}
                              type="button"
                              aria-pressed={dayTimes[day] === id}
                              onClick={() => chooseTime(day, id)}
                              className={`flex-1 min-w-0 py-3 px-2 rounded-full text-sm font-medium flex items-center justify-center gap-1.5 ${
                                dayTimes[day] === id ? 'bg-emerald-500 text-white' : 'bg-stone-100 text-stone-600'}`}
                            >
                              <TimeIcon className="w-4 h-4 flex-shrink-0" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-3">
        {(missingDays > 0 || missingTimes > 0) && (
          <p role="status" className="text-amber-700 dark:text-amber-400 text-sm text-center">
            {missingDays > 0
              ? `Elige ${missingDays} día${missingDays > 1 ? 's' : ''}${selectedDays.length ? ' más' : ''}`
              : `Elige la hora de ${missingTimes} día${missingTimes > 1 ? 's' : ''}`}
          </p>
        )}
        <Button
          onClick={() => onConfirm(selectedDays.map(day => ({ day, timeOfDay: dayTimes[day] ?? 'afternoon' })))}
          disabled={missingDays > 0 || missingTimes > 0}
          className="w-full h-12 rounded-full bg-emerald-500 text-base font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Continuar
        </Button>
      </div>
    </>
  );
}

/** Resumen de días, horario y duración, antes de los datos del perfil. El plan todavía no existe. */
export function ScheduleSummaryStep({ trainingDays, nextWeek, duration, onConfirm }: {
  trainingDays: TrainingDay[];
  nextWeek: boolean;
  duration: WorkoutDuration;
  onConfirm: () => void;
}) {
  const week = weekInfo(nextWeek);
  return (
    <>
      <div className="text-center">
        <div className="w-16 h-16 mx-auto bg-emerald-100 rounded-2xl flex items-center justify-center mb-4">
          <Check className="w-8 h-8 text-emerald-600" />
        </div>
        <StepTitle title="Así queda tu horario" help="Revisa los detalles antes de continuar" />
      </div>

      <div className="space-y-4">
        <Card className="p-4 bg-emerald-50 border-emerald-200 rounded-2xl">
          <div className="flex items-center gap-3">
            <Calendar className="w-5 h-5 text-emerald-600" />
            <div>
              <p className="font-medium text-emerald-800">{week.label}</p>
              <p className="text-emerald-700 text-sm">Del {week.start} al {week.end}</p>
            </div>
          </div>
        </Card>

        <CalendarMiniView days={trainingDays.map(d => d.day)} nextWeek={nextWeek} />

        <Card className="glass-card p-4 rounded-2xl space-y-3">
          <div className="flex justify-between items-center">
            <span className="text-stone-500">Días de entreno</span>
            <span className="font-medium text-stone-900">{trainingDays.length} días</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-stone-500">Horario preferido</span>
            <div className="flex flex-wrap gap-2">
              {trainingDays.map(({ day, timeOfDay }) => (
                <span key={day} className="font-medium text-stone-900 bg-stone-100 rounded px-2 py-1 text-xs">
                  {DAY_LABEL[day].label} {short(dateOf(day, nextWeek))}: {TIMES.find(t => t.id === timeOfDay)?.label}
                </span>
              ))}
            </div>
          </div>
          <div className="flex justify-between items-center">
            <span className="text-stone-500">Duración por sesión</span>
            <span className="font-medium text-stone-900">{DURATION_LABEL[duration]}</span>
          </div>
        </Card>
      </div>

      <div className="space-y-3">
        <Button onClick={onConfirm} className="w-full h-12 rounded-full bg-emerald-500 text-base font-semibold">Confirmar y continuar</Button>
        <p className="text-stone-400 text-sm text-center">Podrás cambiar estos ajustes en cualquier momento</p>
      </div>
    </>
  );
}
