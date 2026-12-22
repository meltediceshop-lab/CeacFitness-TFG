'use client';

import { useEffect, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { Button } from '@/components/ui/button';
import { motion } from 'framer-motion';
import { Sparkles, Heart, ChevronRight } from 'lucide-react';
import { STRUCTURE_COPY } from '@/lib/fitkSpecV1';
import { WEEKDAY_NAMES } from '@/lib/trainingOnboarding';
import { planShift, planWeekStart } from '@/lib/weekCalendar';

export function CheckInScreen() {
  const { user, setScreen } = useApp();
  const [showButton, setShowButton] = useState(false);

  useEffect(() => {
    // Show button after animation
    const timer = setTimeout(() => setShowButton(true), 1500);
    return () => clearTimeout(timer);
  }, []);

  const handleContinue = () => {
    setScreen('dashboard');
  };

  const sessions = user?.weeklySessions ?? [];
  const structure = STRUCTURE_COPY[sessions[0]?.motorTrace?.split ?? '']?.title;
  const start = planWeekStart();

  return (
    <div className="min-h-dvh glass-bg flex flex-col items-center justify-center px-6 py-12">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="max-w-md w-full text-center space-y-8"
      >
        {/* Celebration Icon */}
        <motion.div
          initial={{ scale: 0, rotate: -180 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ delay: 0.2, type: 'spring', stiffness: 200 }}
          className="w-24 h-24 mx-auto bg-emerald-500 rounded-3xl flex items-center justify-center shadow-xl"
        >
          <Heart className="w-12 h-12 text-white" />
        </motion.div>

        {/* Welcome Message */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.5 }}
          className="space-y-4"
        >
          <h1 className="text-3xl font-bold text-stone-900">
            Tu plan está listo
          </h1>
          <p className="text-stone-600 text-lg leading-relaxed text-balance">
            {user?.profile.name}, estas son tus {sessions.length} sesiones. Vamos paso a paso.
          </p>
        </motion.div>

        {sessions.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.65 }}
            className="glass-card rounded-2xl p-5 text-left space-y-3"
          >
            {structure && <p className="font-semibold text-stone-900">{structure}</p>}
            <ul className="space-y-2">
              {sessions.map(s => (
                <li key={s.id} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="text-stone-700">
                    {typeof s.dayOfWeek === 'number' && <span className="text-stone-500">{WEEKDAY_NAMES[s.dayOfWeek]} · </span>}
                    {s.name}
                  </span>
                  <span className="text-stone-500 tabular-nums flex-shrink-0">{s.duration} min</span>
                </li>
              ))}
            </ul>
            {planShift() === 1 && (
              <p className="text-sm text-emerald-700 dark:text-emerald-400">Empieza el lunes {start.getDate()}/{start.getMonth() + 1}</p>
            )}
          </motion.div>
        )}

        {/* Supportive message */}
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.8 }}
          className="glass-card rounded-2xl p-5"
        >
          <div className="flex items-center justify-center gap-2 text-emerald-700 mb-2">
            <Sparkles className="w-5 h-5" />
            <span className="font-medium">Recuerda</span>
          </div>
          <p className="text-stone-600 text-sm leading-relaxed">
            No importa si empiezas poco a poco.
            <br />
            Lo que importa es que aparezcas.
          </p>
        </motion.div>

        {/* Continue Button */}
        {showButton && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="pt-4"
          >
            <Button
              onClick={handleContinue}
              className="w-full h-12 rounded-full bg-emerald-500 text-lg font-semibold"
            >
              Ver mi plan
              <ChevronRight className="w-5 h-5 ml-2" />
            </Button>
          </motion.div>
        )}
      </motion.div>
    </div>
  );
}
