'use client';

import { useState } from 'react';
import { useApp } from '@/context/AppContext';
import { AnimatePresence } from 'framer-motion';
import { Calendar, CalendarDays, Clock } from 'lucide-react';
import {
  ADVANCED_GOALS, BEGINNER_GOALS, DIFFICULTIES, onboardingSteps, startWeekRule, type OnboardingStep,
} from '@/lib/trainingOnboarding';
import type { AdvancedOnboarding, Availability, BeginnerOnboarding, UserLevel, WorkoutDuration } from '@/types/user';
import { OnboardingHeader, OptionCard, StepPane, StepTitle, TileOption } from './OnboardingParts';
import { PriorityStep } from './PriorityStep';
import { DURATION_LABEL, DaySelectionStep, ScheduleSummaryStep } from './ScheduleSteps';

const EXPERIENCE: { id: BeginnerOnboarding['experienceLevel']; label: string }[] = [
  { id: 'never', label: 'Nunca he entrenado y quiero empezar desde cero' },
  { id: 'inconsistent', label: 'He entrenado otras veces, pero nunca he sido constante' },
];

const AVAILABILITY: { id: Availability; label: string }[] = [
  { id: 'stable', label: 'Bastante estable' },
  { id: 'variable', label: 'Cambia según la semana' },
  { id: 'depends-work', label: 'Depende mucho del trabajo o estudios' },
];

// Minutos por sesión: son el techo con el que el Motor construye la semana.
const DURATIONS: Record<UserLevel, { id: WorkoutDuration; description: string }[]> = {
  beginner: [
    { id: '30min', description: 'Sesiones cortas y efectivas' },
    { id: '40min', description: 'Lo justo para una sesión completa' },
    { id: '45min', description: 'Un buen equilibrio' },
    { id: '1hour', description: 'Sesiones más completas' },
    { id: 'depends', description: 'Lo ajustamos según tu tiempo' },
  ],
  advanced: [
    { id: '30min', description: 'Lo esencial, sin rodeos' },
    { id: '40min', description: 'Lo justo para una sesión completa' },
    { id: '45min', description: 'Un buen equilibrio' },
    { id: '1hour', description: 'Sesiones más completas' },
  ],
};

const DAYS_PER_WEEK: Record<UserLevel, number[]> = { beginner: [2, 3, 4], advanced: [3, 4, 5, 6] };

/**
 * Preguntas de entrenamiento de los dos recorridos. Las pantallas y su orden
 * salen de `onboardingSteps`; las respuestas se guardan al momento en el
 * contexto, así que volver atrás y cambiar una basta para que el plan la use.
 */
export function TrainingOnboarding({ level }: { level: UserLevel }) {
  const {
    setScreen, beginnerOnboarding, setBeginnerOnboarding, advancedOnboarding, setAdvancedOnboarding, resumeOnboarding, setResumeOnboarding,
  } = useApp();
  const beginner = level === 'beginner';
  const answers: Partial<BeginnerOnboarding> | Partial<AdvancedOnboarding> = beginner ? beginnerOnboarding : advancedOnboarding;
  const save = (patch: Partial<BeginnerOnboarding & AdvancedOnboarding>) => {
    if (beginner) setBeginnerOnboarding({ ...beginnerOnboarding, ...patch } as Partial<BeginnerOnboarding>);
    else setAdvancedOnboarding({ ...advancedOnboarding, ...patch } as Partial<AdvancedOnboarding>);
  };

  const daysPerWeek = answers.daysPerWeek ?? 3;
  const steps = onboardingSteps(level, daysPerWeek);
  // Al volver desde los datos del perfil se abre por el resumen, no por la primera pregunta.
  const [step, setStep] = useState<OnboardingStep>(resumeOnboarding && answers.trainingDays?.length ? 'summary' : steps[0]);
  const index = Math.max(0, steps.indexOf(step));

  /** Siguiente pantalla; `days` cuando la respuesta que se acaba de dar cambia el recorrido. */
  const next = (days = daysPerWeek) => {
    const list = onboardingSteps(level, days);
    setStep(list[list.indexOf(step) + 1]);
  };

  const goBack = () => {
    if (index > 0) setStep(steps[index - 1]);
    else {
      setResumeOnboarding(false);
      setScreen('onboarding-level');
    }
  };

  const chooseDaysPerWeek = (days: number) => {
    const rule = startWeekRule(days);
    save({
      daysPerWeek: days,
      // Los días marcados valían para otro número de sesiones.
      ...(days !== answers.daysPerWeek ? { trainingDays: [], startWeekPreference: undefined } : {}),
      ...(rule === 'ask' ? {} : { startWeekPreference: rule }),
    });
    next(days);
  };

  const nextWeek = answers.startWeekPreference === 'next-week';

  return (
    <div className="min-h-dvh glass-bg flex flex-col px-6 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <OnboardingHeader step={index + 1} total={steps.length} onBack={goBack} />

      <div className="flex-1 flex flex-col justify-center max-w-md mx-auto w-full">
        <AnimatePresence mode="wait">
          {step === 'experience' && (
            <StepPane key="experience">
              <StepTitle title="Respecto al gym, ahora mismo..." />
              <div className="space-y-3">
                {EXPERIENCE.map(o => (
                  <OptionCard key={o.id} label={o.label} selected={beginnerOnboarding.experienceLevel === o.id}
                    onClick={() => { save({ experienceLevel: o.id }); next(); }} />
                ))}
              </div>
            </StepPane>
          )}

          {step === 'goal' && (
            <StepPane key="goal">
              <StepTitle title="¿Qué te gustaría conseguir entrenando?" help="Elige lo que más te importa ahora mismo." />
              <div className="space-y-3">
                {(beginner ? BEGINNER_GOALS : ADVANCED_GOALS).map(o => (
                  <OptionCard key={o.id} label={o.label} description={o.description} selected={answers.goal === o.id}
                    onClick={() => { save({ goal: o.id } as Partial<BeginnerOnboarding & AdvancedOnboarding>); next(); }} />
                ))}
              </div>
            </StepPane>
          )}

          {step === 'difficulty' && (
            <StepPane key="difficulty">
              <StepTitle title="¿Qué te cuesta más al entrenar?" help="Elige lo que mejor te describa." />
              <div className="space-y-3">
                {DIFFICULTIES.map(o => (
                  <OptionCard key={o.id} label={o.label} selected={beginnerOnboarding.mainDifficulty === o.id}
                    onClick={() => { save({ mainDifficulty: o.id }); next(); }} />
                ))}
              </div>
            </StepPane>
          )}

          {step === 'priority' && (
            <StepPane key="priority">
              <PriorityStep
                value={answers.priorityMuscles}
                onChange={priorityMuscles => save({ priorityMuscles })}
                onContinue={() => { save({ priorityMuscles: answers.priorityMuscles ?? [] }); next(); }}
              />
            </StepPane>
          )}

          {step === 'availability' && (
            <StepPane key="availability">
              <StepTitle title="En una semana normal, tu disponibilidad para entrenar es..." />
              <div className="space-y-3">
                {AVAILABILITY.map(o => (
                  <OptionCard key={o.id} label={o.label} selected={advancedOnboarding.availability === o.id}
                    onClick={() => { save({ availability: o.id }); next(); }} />
                ))}
              </div>
            </StepPane>
          )}

          {step === 'days-per-week' && (
            <StepPane key="days-per-week">
              {beginner && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4">
                  <p className="text-emerald-800 text-sm leading-relaxed">
                    Para crear hábito suele funcionar bien empezar con pocos días. Siempre podemos ajustar después según cómo te vaya.
                  </p>
                </div>
              )}
              <StepTitle title={beginner ? '¿Con cuántos días te sentirías cómodo empezar?' : '¿Cuántos días entrenas normalmente?'} />
              <div className={`grid gap-3 ${beginner ? 'grid-cols-3' : 'grid-cols-2'}`}>
                {DAYS_PER_WEEK[level].map(days => (
                  <TileOption key={days} selected={answers.daysPerWeek === days} onClick={() => chooseDaysPerWeek(days)}>
                    <span className="block text-3xl font-bold text-emerald-600">{days}</span>
                    <span className="block text-stone-500 text-sm mt-1">{days === 6 ? 'o más' : 'días'}</span>
                  </TileOption>
                ))}
              </div>
              <p className="text-stone-400 text-sm text-center">Puedes cambiarlo en cualquier momento</p>
            </StepPane>
          )}

          {step === 'week-choice' && (
            <StepPane key="week-choice">
              <StepTitle title="¿Quieres empezar esta semana o la próxima?" help="Así puedes empezar a tu propio ritmo" />
              <div className="space-y-3">
                {([
                  { id: 'this-week', label: 'Empezar esta semana', description: 'Aprovecho lo que queda', Icon: Calendar },
                  { id: 'next-week', label: 'Empezar la próxima semana', description: 'Prefiero empezar con la semana completa', Icon: CalendarDays },
                ] as const).map(({ id, label, description, Icon }) => (
                  <OptionCard
                    key={id}
                    label={label}
                    description={description}
                    icon={<Icon className="w-6 h-6 text-stone-600" />}
                    selected={answers.startWeekPreference === id}
                    onClick={() => {
                      save({ startWeekPreference: id, ...(id !== answers.startWeekPreference ? { trainingDays: [] } : {}) });
                      next();
                    }}
                  />
                ))}
              </div>
            </StepPane>
          )}

          {step === 'day-selection' && (
            <StepPane key="day-selection">
              <DaySelectionStep
                daysPerWeek={daysPerWeek}
                nextWeek={nextWeek}
                notEnoughDays={startWeekRule(daysPerWeek) === 'next-week'}
                initial={answers.trainingDays ?? []}
                onConfirm={trainingDays => { save({ trainingDays }); next(); }}
              />
            </StepPane>
          )}

          {step === 'duration' && (
            <StepPane key="duration">
              <StepTitle
                title={beginner ? '¿Cuánto tiempo te gustaría dedicar a cada entreno?' : '¿Cuánto tiempo tienes para cada sesión?'}
                help={beginner ? 'Adaptaremos las sesiones a tu tiempo disponible' : 'Es un tope: la sesión nunca se alarga para rellenarlo.'}
              />
              <div className="space-y-3">
                {DURATIONS[level].map(o => (
                  <OptionCard key={o.id} label={DURATION_LABEL[o.id]} description={o.description} icon={<Clock className="w-6 h-6 text-stone-600" />}
                    selected={answers.workoutDuration === o.id} onClick={() => { save({ workoutDuration: o.id }); next(); }} />
                ))}
              </div>
            </StepPane>
          )}

          {step === 'summary' && (
            <StepPane key="summary">
              <ScheduleSummaryStep
                trainingDays={answers.trainingDays ?? []}
                nextWeek={nextWeek}
                duration={answers.workoutDuration ?? '45min'}
                onConfirm={() => { setResumeOnboarding(true); setScreen('profile-setup'); }}
              />
            </StepPane>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
