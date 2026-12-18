import type { LyricLine } from '@/app/components/LyricLessonEditor';

export type LyricAttemptAnswers = Record<string, string[]>;

type PreparedToken = {
  value: string;
  isWord: boolean;
  hidden: boolean;
  answerIndex: number | null;
};

export type PreparedLine = {
  id: string;
  text: string;
  startTime: number | null;
  endTime: number | null;
  tokens: PreparedToken[];
  hiddenWords: string[];
};

export const sanitizeWord = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/['’‘‛‵`´]/g, '')
    .replace(/[^a-z0-9]/gi, '')
    .toLowerCase();

const tokenizeLine = (text: string): { value: string; isWord: boolean }[] => {
  if (!text) return [];
  const tokens = text.match(/[\w']+|[^\w\s]+|\s+/g);
  if (!tokens) return [];
  return tokens.map((token) => ({
    value: token,
    isWord: /\w/.test(token),
  }));
};

const selectHiddenIndices = (line: LyricLine, tokens: { value: string; isWord: boolean }[], difficulty: number) => {
  const wordTokens = tokens
    .map((token, index) => ({ ...token, index }))
    .filter((token) => token.isWord && sanitizeWord(token.value).length >= 3);

  if (wordTokens.length === 0) return new Set<number>();

  const explicitWords = Array.isArray(line.hiddenWords) ? line.hiddenWords.map(sanitizeWord).filter(Boolean) : [];

  if (explicitWords.length > 0) {
    const explicitSet = new Set<number>();
    let cursor = 0;
    explicitWords.forEach((targetWord) => {
      for (let i = cursor; i < wordTokens.length; i += 1) {
        const tokenWord = sanitizeWord(wordTokens[i].value);
        if (tokenWord === targetWord && !explicitSet.has(wordTokens[i].index)) {
          explicitSet.add(wordTokens[i].index);
          cursor = i + 1;
          break;
        }
      }
    });
    if (explicitSet.size > 0) return explicitSet;
  }

  const targetCount = Math.max(1, Math.min(wordTokens.length, Math.round(wordTokens.length * difficulty)));
  const ranked = [...wordTokens].sort((a, b) => sanitizeWord(b.value).length - sanitizeWord(a.value).length);
  const selected = new Set<number>();
  for (const token of ranked) {
    if (selected.size >= targetCount) break;
    selected.add(token.index);
  }
  return selected;
};

export const prepareLyricLines = (lines: LyricLine[], difficulty: number): PreparedLine[] => {
  return lines.map((line) => {
    const tokens = tokenizeLine(line.text);
    const hiddenIndices = selectHiddenIndices(line, tokens, difficulty);

    const preparedTokens: PreparedToken[] = tokens.map((token, index) => ({
      value: token.value,
      isWord: token.isWord,
      hidden: token.isWord && hiddenIndices.has(index),
      answerIndex: token.isWord && hiddenIndices.has(index)
        ? Array.from(hiddenIndices).sort((a, b) => a - b).indexOf(index)
        : null,
    }));

    const hiddenWords = preparedTokens
      .filter((token) => token.hidden && token.answerIndex !== null)
      .map((token) => token.value);

    return {
      id: line.id,
      text: line.text,
      startTime: line.startTime,
      endTime: line.endTime,
      tokens: preparedTokens,
      hiddenWords,
    };
  });
};

export const computeLyricScore = (preparedLines: PreparedLine[], answers: LyricAttemptAnswers) => {
  let correct = 0;
  let total = 0;

  preparedLines.forEach((line) => {
    const userAnswers = answers[line.id] ?? [];
    line.hiddenWords.forEach((word, index) => {
      const expected = sanitizeWord(word);
      const actual = sanitizeWord(userAnswers[index] ?? '');
      if (expected) {
        total += 1;
        if (expected === actual) {
          correct += 1;
        }
      }
    });
  });

  const scorePercent = total > 0 ? Math.round((correct / total) * 1000) / 10 : 100;
  return { correct, total, scorePercent };
};
