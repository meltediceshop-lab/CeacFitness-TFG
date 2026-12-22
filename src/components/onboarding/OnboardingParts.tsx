'use client';

import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { ArrowLeft, Check } from 'lucide-react';

/** Cabecera común del onboarding: volver, barra de progreso y paso. */
export function OnboardingHeader({ step, total, onBack }: { step: number; total: number; onBack: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} className="flex items-center gap-4 mb-8">
      <button type="button" aria-label="Volver" onClick={onBack} className="w-9 h-9 flex items-center justify-center rounded-full glass-btn">
        <ArrowLeft className="w-5 h-5 text-stone-600" />
      </button>
      <div className="flex-1">
        <div className="h-1.5 bg-stone-200 rounded-full overflow-hidden">
          <motion.div
            className="h-full bg-emerald-500 rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${(step / total) * 100}%` }}
            transition={{ duration: 0.3 }}
          />
        </div>
      </div>
      <span className="text-sm text-stone-400 font-medium tabular-nums">{step}/{total}</span>
    </motion.div>
  );
}

/** Animación de entrada y salida de cada pregunta. */
export function StepPane({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} className="space-y-6">
      {children}
    </motion.div>
  );
}

export function StepTitle({ title, help }: { title: string; help?: string }) {
  return (
    <div className="space-y-2">
      <h2 className="text-2xl font-bold text-stone-900 text-balance">{title}</h2>
      {help && <p className="text-stone-500">{help}</p>}
    </div>
  );
}

// Contorno y no borde: el borde de `glass-card` lo pone el cristal y manda sobre el de Tailwind.
const optionClass = (selected: boolean) =>
  `lg-keep glass-card w-full text-left rounded-2xl outline outline-2 -outline-offset-2 transition-colors ${
    selected ? 'outline-emerald-500' : 'outline-transparent hover:outline-emerald-300'}`;

/** Respuesta de una pregunta de elección única: al tocarla se pasa a la siguiente pantalla. */
export function OptionCard({ label, description, icon, selected, onClick }: {
  label: string; description?: string; icon?: ReactNode; selected: boolean; onClick: () => void;
}) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick} className={`${optionClass(selected)} p-5 flex items-center gap-4`}>
      {icon && <span className="w-12 h-12 rounded-xl bg-stone-100 flex items-center justify-center flex-shrink-0">{icon}</span>}
      <span className="flex-1 min-w-0">
        <span className="block font-medium text-stone-800">{label}</span>
        {description && <span className="block text-stone-500 text-sm mt-0.5">{description}</span>}
      </span>
      {selected && <Check className="w-5 h-5 text-emerald-600 flex-shrink-0" aria-hidden />}
    </button>
  );
}

/** Opción compacta y centrada: número de días o grupo muscular. */
export function TileOption({ selected, blocked, onClick, children }: {
  selected: boolean;
  /** No se puede marcar ahora (ya hay dos grupos elegidos); al tocarla se explica por qué. */
  blocked?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-disabled={blocked || undefined}
      onClick={onClick}
      className={`${optionClass(selected)} relative !text-center p-5 ${blocked ? 'opacity-50' : ''}`}
    >
      {children}
      {selected && <Check className="absolute top-2 right-2 w-4 h-4 text-emerald-600" aria-hidden />}
    </button>
  );
}
