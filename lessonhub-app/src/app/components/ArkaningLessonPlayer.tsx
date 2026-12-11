'use client';

import { useMemo } from 'react';
import ArkaningGame from '@/app/games/arkaning/ArkaningGame';

import { normalizeArkaningQuestions } from '@/lib/game-scoring';

type ArkaningLessonConfig = {
  questionBank?: unknown;
  roundsPerCorrect?: number | null;
  pointsPerCorrect?: number | null;
  eurosPerCorrect?: number | null;
  lives?: number | null;
  loseLifeOnWrong?: boolean | null;
  wrongsPerLife?: number | null;
};

export default function ArkaningLessonPlayer({
  config,
  assignmentId,
  assignedPrompts,
}: {
  config: ArkaningLessonConfig | null;
  assignmentId?: string;
  assignedPrompts?: string[];
}) {
  const questions = useMemo(
    () => assignedPrompts ? assignedPrompts.map(prompt => ({ prompt })) : normalizeArkaningQuestions(config?.questionBank),
    [assignedPrompts, config?.questionBank],
  );
  const settings = useMemo(
    () => ({
      roundsPerCorrect: Number(config?.roundsPerCorrect ?? 3),
      pointsPerCorrect: Number(config?.pointsPerCorrect ?? 10),
      eurosPerCorrect: Number(config?.eurosPerCorrect ?? 5),
      lives: Number(config?.lives ?? 5),
      loseLifeOnWrong: Boolean(config?.loseLifeOnWrong ?? true),
      wrongsPerLife: Number(config?.wrongsPerLife ?? 1),
    }),
    [
      config?.roundsPerCorrect,
      config?.pointsPerCorrect,
      config?.eurosPerCorrect,
      config?.lives,
      config?.loseLifeOnWrong,
      config?.wrongsPerLife,
    ],
  );

  if (!questions.length) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-6 text-center text-sm text-slate-300">
        This ArkanING lesson is missing its question bank. Please contact support.
      </div>
    );
  }

  return (
    <ArkaningGame
      questions={questions}
      settings={settings}
      embedded={true}
      assignmentId={assignmentId}
    />
  );
}
