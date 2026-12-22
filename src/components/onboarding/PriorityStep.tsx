'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { MAX_PRIORITY_MUSCLES, PRIORITY_MUSCLES, togglePriority, type PriorityMuscle } from '@/lib/trainingOnboarding';
import type { MuscleGroup } from '@/types/user';
import { StepTitle, TileOption } from './OnboardingParts';

/**
 * Prioridad muscular. La misma pantalla en los dos recorridos: uno o dos
 * grupos, o un plan equilibrado. `value` sin definir = todavía sin responder;
 * lista vacía = plan equilibrado.
 */
export function PriorityStep({ value, onChange, onContinue }: {
  value: MuscleGroup[] | undefined;
  onChange: (value: MuscleGroup[] | undefined) => void;
  onContinue: () => void;
}) {
  const [limitHit, setLimitHit] = useState(false);
  const selected = value ?? [];
  const full = selected.length >= MAX_PRIORITY_MUSCLES;

  const toggle = (id: PriorityMuscle) => {
    const next = togglePriority(selected, id);
    setLimitHit(full && !selected.includes(id));
    // Al quitar el último grupo la pregunta vuelve a quedar sin marcar.
    onChange(next.length ? next : undefined);
  };

  return (
    <>
      <StepTitle title="¿Qué grupos musculares te gustaría priorizar?" help="Puedes elegir hasta dos o seguir con un plan equilibrado." />

      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          {PRIORITY_MUSCLES.map(option => {
            const isSelected = selected.includes(option.id);
            return (
              <TileOption key={option.id} selected={isSelected} blocked={full && !isSelected} onClick={() => toggle(option.id)}>
                <span className="font-medium text-stone-800">{option.label}</span>
              </TileOption>
            );
          })}
        </div>
        <TileOption selected={value?.length === 0} onClick={() => { setLimitHit(false); onChange([]); }}>
          <span className="font-medium text-stone-800">Prefiero un plan equilibrado</span>
        </TileOption>
      </div>

      <p role="status" className="min-h-5 text-sm text-center text-stone-500">
        {limitHit ? 'Ya has elegido dos. Quita uno para cambiarlo.' : ''}
      </p>

      <Button onClick={onContinue} className="w-full h-12 rounded-full bg-emerald-500 text-base font-semibold">Continuar</Button>
    </>
  );
}
