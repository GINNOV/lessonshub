import { POINT_TO_EURO_RATE } from './points';

export type ArkaningChoice = 'ing' | 'not-ing';

export function normalizeArkaningQuestions(value: unknown): {
  prompt: string; reveal: string; answer: ArkaningChoice;
}[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap<{ prompt: string; reveal: string; answer: ArkaningChoice }>((item: unknown) => {
    if (!item || typeof item !== 'object' ||
        !('prompt' in item) || typeof item.prompt !== 'string' ||
        !('reveal' in item) || typeof item.reveal !== 'string' ||
        !('answer' in item) || typeof item.answer !== 'string') return [];
    const prompt = item.prompt.trim();
    const reveal = item.reveal.trim();
    const answer = item.answer.trim().toLowerCase();
    if (!prompt || !reveal) return [];
    if (answer === 'ing' || answer === '-ing') return [{ prompt, reveal, answer: 'ing' as const }];
    if (['not-ing', 'not ing', 'not-ing.'].includes(answer)) {
      return [{ prompt, reveal, answer: 'not-ing' as const }];
    }
    return [];
  });
}

export function arkaningScore(correct: boolean, pointsPerCorrect: number, eurosPerCorrect: number) {
  return {
    pointsDelta: correct ? pointsPerCorrect : -50,
    eurosDelta: correct ? eurosPerCorrect : -50,
  };
}

export function flipperScore(attempts: number, attemptsBeforePenalty: number) {
  const threshold = Math.max(3, attemptsBeforePenalty);
  const eurosDelta = attempts === 1 ? 10 : attempts === 2 ? 5 : attempts <= threshold ? 1 : -5 * (attempts - threshold);
  return { eurosDelta, pointsDelta: Math.round(eurosDelta / POINT_TO_EURO_RATE) };
}

export type FlipperSelection = { tileId: string; side: 'image' | 'word' };

export type GameEventResult = {
  correct: boolean;
  reveal: string | null;
  credited: boolean;
  attempts: number;
  pointsDelta: number;
  eurosDelta: number;
};
