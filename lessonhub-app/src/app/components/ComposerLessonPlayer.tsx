// file: src/app/components/ComposerLessonPlayer.tsx
'use client';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { Assignment, Lesson } from '@prisma/client';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import Rating from '@/app/components/Rating';
import { saveComposerAssignmentDraft, submitComposerAssignment } from '@/actions/lessonMutations';
import { hashComposerSeed, normalizeComposerWord, parseComposerSentence } from '@/lib/composer';
import { useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Terminal } from 'lucide-react';
import {
  clearAssignmentDraft,
  getAssignmentDraftKey,
  readAssignmentDraft,
  writeAssignmentDraft,
} from '@/app/components/assignmentDraftStorage';

type ComposerQuestion = {
  id: string;
  prompt: string;
  answer: string;
  maxTries?: number | null;
};

type SerializableLesson = Omit<Lesson, 'price'> & {
  price: number;
  composerConfig: {
    hiddenSentence: string;
    questionBank: ComposerQuestion[];
    maxTries?: number | null;
  } | null;
};

type ComposerAssignment = Omit<Assignment, 'lesson'> & {
  lesson: SerializableLesson;
  draftAnswers?: unknown;
  draftRating?: number | null;
  draftUpdatedAt?: string | Date | null;
};

interface ComposerLessonPlayerProps {
  assignment: ComposerAssignment;
  isSubmissionLocked?: boolean;
  autoSaveEnabled?: boolean;
  copy?: ComposerLessonCopy;
}

type ComposerLessonCopy = {
  neoTest: string;
  extraTriesNone: string;
  extraTriesWithCost: string;
  terminal: string;
  answered: string;
  questionProgress: string;
  tries: string;
  rateLesson: string;
  previous: string;
  next: string;
  saveDraft: string;
  saving: string;
  submit: string;
  submitting: string;
  deadlinePassed: string;
  missingSentence: string;
  answerAll: string;
  submitSuccess: string;
  submitError: string;
  draftSaved: string;
  draftError: string;
  missingConfig: string;
};

const defaultCopy: ComposerLessonCopy = {
  neoTest: 'NEO Test',
  extraTriesNone: 'Extra tries: 0',
  extraTriesWithCost: 'Extra tries: {count} · €{euros} + {points} pts',
  terminal: 'Terminal',
  answered: 'answered',
  questionProgress: 'Question {current} of {total}',
  tries: 'Tries:',
  rateLesson: 'Rate this lesson',
  previous: 'Previous',
  next: 'Next',
  saveDraft: 'Save Draft',
  saving: 'Saving...',
  submit: 'Submit assignment',
  submitting: 'Submitting...',
  deadlinePassed: 'The deadline has passed. Submissions are disabled for this lesson.',
  missingSentence: 'This composer lesson is missing a sentence.',
  answerAll: 'Answer every question to reveal the full sentence.',
  submitSuccess: 'Composer submitted! Your sentence is revealed.',
  submitError: 'There was an error submitting your assignment.',
  draftSaved: 'Draft saved.',
  draftError: 'Unable to save draft right now.',
  missingConfig: 'Composer lesson data is missing. Please contact support.',
};

export default function ComposerLessonPlayer({
  assignment,
  isSubmissionLocked = false,
  autoSaveEnabled = true,
  copy,
}: ComposerLessonPlayerProps) {
  const t = copy ?? defaultCopy;
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<number, string>>(() => {
    if (!assignment.draftAnswers || typeof assignment.draftAnswers !== 'object') return {};
    const draft = assignment.draftAnswers as Record<string, unknown>;
    if (draft.answers && typeof draft.answers === 'object') {
      return draft.answers as Record<number, string>;
    }
    return draft as Record<number, string>;
  });
  const [tries, setTries] = useState<Record<number, number>>(() => {
    if (!assignment.draftAnswers || typeof assignment.draftAnswers !== 'object') return {};
    const draft = assignment.draftAnswers as Record<string, unknown>;
    if (draft.tries && typeof draft.tries === 'object') {
      return draft.tries as Record<number, number>;
    }
    return {};
  });
  const [rating, setRating] = useState<number>(assignment.draftRating ?? 0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const didAutoSaveInitRef = useRef(false);
  const saveInFlightRef = useRef(false);
  const draftKey = getAssignmentDraftKey('composer', assignment.id);
  const restoredFromLocalRef = useRef(false);
  const shownRestoreToastRef = useRef(false);
  const draftRef = useRef<{ answers: Record<number, string>; tries: Record<number, number>; rating: number }>({
    answers: {},
    tries: {},
    rating: assignment.draftRating ?? 0,
  });
  const neoTestRef = useRef<HTMLDivElement | null>(null);

  const composerConfig = assignment.lesson.composerConfig;
  const sentence = composerConfig?.hiddenSentence ?? '';
  const questionBank = useMemo(() => composerConfig?.questionBank ?? [], [composerConfig?.questionBank]);
  const maxTries = composerConfig?.maxTries ?? 1;
  const { tokens, words, uniqueWords } = useMemo(() => parseComposerSentence(sentence), [sentence]);
  const sortedOptions = useMemo(
    () => [...uniqueWords].sort((a, b) => a.localeCompare(b)),
    [uniqueWords],
  );
  const questionsByWord = useMemo(() => {
    const map = new Map<string, ComposerQuestion[]>();
    questionBank.forEach((question) => {
      const key = normalizeComposerWord(question.answer);
      if (!map.has(key)) map.set(key, []);
      map.get(key)?.push(question);
    });
    return map;
  }, [questionBank]);

  const wordQuestions = useMemo(() => {
    return words.map((word, index) => {
      const key = normalizeComposerWord(word);
      const candidates = questionsByWord.get(key) ?? [];
      if (candidates.length === 0) {
        return {
          index,
          word,
          prompt: `Select the word that matches: "${word}".`,
          maxTries: null,
        };
      }
      const seed = hashComposerSeed(`${assignment.id}-${word}-${index}`);
      const selection = candidates[seed % candidates.length];
      return {
        index,
        word,
        prompt: selection.prompt,
        maxTries: selection.maxTries ?? null,
      };
    });
  }, [assignment.id, questionsByWord, words]);

  const totalExtraTries = useMemo(() => {
    return wordQuestions.reduce((sum, question) => {
      const value = Number(tries?.[question.index] ?? 0);
      const questionMax = question.maxTries ?? maxTries;
      if (!Number.isFinite(value) || value <= questionMax) return sum;
      return sum + (value - questionMax);
    }, 0);
  }, [tries, maxTries, wordQuestions]);

  const answeredCount = useMemo(
    () => Object.keys(answers).filter((key) => answers[Number(key)]?.trim()).length,
    [answers],
  );

  const playFeedbackTone = (isCorrect: boolean) => {
    try {
      if (!audioContextRef.current) {
        audioContextRef.current = new AudioContext();
      }
      const audioContext = audioContextRef.current;
      if (audioContext.state === 'suspended') {
        audioContext.resume();
      }
      const now = audioContext.currentTime;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = isCorrect ? 'triangle' : 'square';
      oscillator.frequency.setValueAtTime(isCorrect ? 880 : 220, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(isCorrect ? 0.15 : 0.2, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(now);
      oscillator.stop(now + 0.3);
    } catch (error) {
      console.warn('Composer feedback sound failed', error);
    }
  };

  const handleSelect = (index: number, value: string) => {
    setAnswers((prev) => ({ ...prev, [index]: value }));
    setTries((prev) => ({ ...prev, [index]: (prev[index] ?? 0) + 1 }));
    const expected = wordQuestions[index]?.word ?? '';
    const isCorrect = normalizeComposerWord(value) === normalizeComposerWord(expected);
    playFeedbackTone(isCorrect);
    if (neoTestRef.current) {
      neoTestRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (isCorrect) {
      setCurrentQuestionIndex((prev) => Math.min(prev + 1, wordQuestions.length - 1));
    }
  };

  const handleSubmit = async () => {
    if (isSubmissionLocked) {
      toast.error(t.deadlinePassed);
      return;
    }
    if (words.length === 0) {
      toast.error(t.missingSentence);
      return;
    }
    if (answeredCount !== words.length) {
      toast.error(t.answerAll);
      return;
    }
    setIsSubmitting(true);
    const payload = wordQuestions.map((question) => ({
      index: question.index,
      word: answers[question.index] ?? '',
      prompt: question.prompt,
    }));
    const result = await submitComposerAssignment(assignment.id, assignment.studentId, {
      answers: payload,
      tries,
      rating: rating > 0 ? rating : undefined,
    });
    if (result.success) {
      toast.success(t.submitSuccess);
      clearAssignmentDraft(draftKey);
      router.refresh();
    } else {
      toast.error(result.error || t.submitError);
      setIsSubmitting(false);
    }
  };

  const saveDraft = useCallback(
    async ({
      showToast = false,
      showSpinner = false,
      refresh = false,
    }: {
      showToast?: boolean;
      showSpinner?: boolean;
      refresh?: boolean;
    }) => {
      if (isSubmissionLocked || assignment.status !== 'PENDING') return false;
      if (saveInFlightRef.current) return false;
      saveInFlightRef.current = true;
      if (showSpinner) setIsSavingDraft(true);
      const snapshot = draftRef.current;
      const result = await saveComposerAssignmentDraft(assignment.id, assignment.studentId, {
        answers: snapshot.answers,
        tries: snapshot.tries,
        rating: snapshot.rating > 0 ? snapshot.rating : undefined,
      });
      if (showSpinner) setIsSavingDraft(false);
      saveInFlightRef.current = false;
      if (result.success) {
        writeAssignmentDraft(draftKey, snapshot);
        if (showToast) {
          toast.success(t.draftSaved);
        }
        if (refresh) {
          router.refresh();
        }
      } else if (showToast) {
        toast.error(result.error || t.draftError);
      }
      return result.success;
    },
    [
      assignment.id,
      assignment.status,
      assignment.studentId,
      draftKey,
      isSubmissionLocked,
      router,
      t.draftError,
      t.draftSaved,
    ],
  );

  const handleSaveDraft = async () => {
    await saveDraft({ showToast: true, showSpinner: true, refresh: true });
  };

  useEffect(() => {
    if (assignment.status !== 'PENDING') {
      clearAssignmentDraft(draftKey);
      return;
    }
    const serverUpdatedAt = assignment.draftUpdatedAt
      ? new Date(assignment.draftUpdatedAt).getTime()
      : 0;
    const localDraft = autoSaveEnabled
      ? readAssignmentDraft<{ answers: Record<number, string>; tries: Record<number, number>; rating: number }>(draftKey)
      : null;
    const shouldUseLocal = localDraft && localDraft.updatedAt > serverUpdatedAt;
    if (shouldUseLocal) {
      restoredFromLocalRef.current = true;
      setAnswers({ ...localDraft.data.answers });
      setTries({ ...localDraft.data.tries });
      setRating(typeof localDraft.data.rating === 'number' ? localDraft.data.rating : 0);
    }
  }, [assignment.draftUpdatedAt, assignment.status, autoSaveEnabled, draftKey]);

  useEffect(() => {
    if (assignment.status !== 'PENDING') return;
    draftRef.current = {
      answers,
      tries,
      rating,
    };
    if (autoSaveEnabled) {
      writeAssignmentDraft(draftKey, draftRef.current);
    }
  }, [answers, assignment.status, autoSaveEnabled, draftKey, rating, tries]);

  useEffect(() => {
    if (!autoSaveEnabled || isSubmissionLocked || assignment.status !== 'PENDING') return;
    if (!didAutoSaveInitRef.current) {
      didAutoSaveInitRef.current = true;
      return;
    }
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      saveDraft({ showToast: false, showSpinner: false, refresh: false });
    }, 2000);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
  }, [answers, assignment.status, autoSaveEnabled, isSubmissionLocked, rating, saveDraft, tries]);

  useEffect(() => {
    if (!autoSaveEnabled) return;
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        writeAssignmentDraft(draftKey, draftRef.current);
        saveDraft({ showToast: false, showSpinner: false, refresh: false });
      } else if (
        document.visibilityState === 'visible' &&
        restoredFromLocalRef.current &&
        !shownRestoreToastRef.current
      ) {
        toast('Draft restored from this device. Tap Save Draft to sync.');
        shownRestoreToastRef.current = true;
      }
    };
    window.addEventListener('pagehide', handleVisibility);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', handleVisibility);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [autoSaveEnabled, draftKey, saveDraft]);

  const isGraded = assignment.status === 'GRADED' || assignment.status === 'FAILED';
  const correctCount = wordQuestions.reduce((count, question) => {
    const selected = answers[question.index] ?? '';
    if (normalizeComposerWord(selected) === normalizeComposerWord(question.word)) {
      return count + 1;
    }
    return count;
  }, 0);
  const revealedWords = isGraded ? correctCount : answeredCount;

  if (!composerConfig) {
    return (
      <div className="rounded-2xl border border-rose-400/40 bg-rose-500/10 p-4 text-rose-100">
        {t.missingConfig}
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div
        ref={neoTestRef}
        className="rounded-3xl border border-emerald-400/40 bg-gradient-to-b from-slate-900 via-emerald-950/20 to-slate-950 p-3 sm:p-6 shadow-[0_20px_60px_rgba(0,0,0,0.45)]"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs uppercase tracking-[0.2em] text-emerald-200/70">
          <span className="font-semibold">{t.neoTest}</span>
          <span className="text-emerald-200/60">
            {totalExtraTries > 0
              ? t.extraTriesWithCost
                  .replace('{count}', totalExtraTries.toString())
                  .replace('{euros}', (totalExtraTries * 50).toString())
                  .replace('{points}', (totalExtraTries * 50).toString())
              : t.extraTriesNone}
          </span>
        </div>
        <div className="relative overflow-hidden rounded-2xl border border-emerald-400/30 bg-black/70 p-6 shadow-inner">
          <div className="absolute inset-0 bg-[linear-gradient(rgba(34,197,94,0.08)_1px,transparent_1px)] bg-[size:100%_6px] opacity-40" />
          <div className="relative z-10 font-mono text-lg leading-relaxed text-emerald-100">
            {tokens.map((token, idx) => {
              if (token.type === 'separator') {
                return <span key={`sep-${idx}`}>{token.value}</span>;
              }
              const answer = answers[token.index ?? 0] ?? '';
              const isCorrect = normalizeComposerWord(answer) === normalizeComposerWord(token.value);
              const showWord = Boolean(answer) && isCorrect;
              const showWrongFlash = Boolean(answer) && !isCorrect;
              return (
                <span
                  key={`word-${idx}`}
                  className={`inline-block min-w-[0.5rem] transition-opacity duration-500 ${
                    showWord ? 'opacity-100' : 'opacity-30'
                  } ${
                    showWrongFlash ? 'animate-pulse text-rose-300/90 drop-shadow-[0_0_8px_rgba(248,113,113,0.65)]' : ''
                  }`}
                >
                  {showWord ? token.value : '▮▮▮'}
                </span>
              );
            })}
          </div>
        </div>
      </div>

      <div className="rounded-3xl border border-slate-800/70 bg-slate-950/80 p-3 sm:p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-slate-100">
            <Terminal className="h-5 w-5" aria-hidden="true" />
            <span className="text-lg font-semibold">{t.terminal}</span>
          </div>
          <p className="text-xs text-slate-400">{answeredCount} / {words.length} {t.answered}</p>
        </div>
        {wordQuestions.length > 0 && (() => {
          const question = wordQuestions[currentQuestionIndex];
          return (
            <div className="rounded-2xl border border-slate-800/70 bg-slate-900/70 p-3 sm:p-4">
              <div className="mb-3 flex items-center justify-between text-xs text-slate-400">
                <Button
                  type="button"
                  onClick={() => setCurrentQuestionIndex((prev) => Math.max(prev - 1, 0))}
                  disabled={currentQuestionIndex === 0}
                  className="border border-emerald-400/60 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30"
                >
                  <span className="hidden sm:inline">{t.previous}</span>
                  <ChevronLeft className="h-4 w-4 sm:hidden" aria-hidden="true" />
                </Button>
                <span>
                  {t.questionProgress
                    .replace('{current}', (currentQuestionIndex + 1).toString())
                    .replace('{total}', wordQuestions.length.toString())}
                </span>
                <Button
                  type="button"
                  onClick={() =>
                    setCurrentQuestionIndex((prev) => Math.min(prev + 1, wordQuestions.length - 1))
                  }
                  disabled={currentQuestionIndex >= wordQuestions.length - 1}
                  className="border border-emerald-400/60 bg-emerald-500/20 text-emerald-100 hover:bg-emerald-500/30"
                >
                  <span className="hidden sm:inline">{t.next}</span>
                  <ChevronRight className="h-4 w-4 sm:hidden" aria-hidden="true" />
                </Button>
              </div>
              <p className="text-sm font-semibold text-slate-200">
                {question.index + 1}. {question.prompt}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {t.tries} {tries[question.index] ?? 0} / {maxTries}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {sortedOptions.map((option) => {
                  const selected = answers[question.index] === option;
                  const isCorrectSelection =
                    selected &&
                    normalizeComposerWord(option) === normalizeComposerWord(question.word);
                  return (
                    <button
                      key={`${question.index}-${option}`}
                      type="button"
                      onClick={() => handleSelect(question.index, option)}
                      className={`rounded-xl border px-3 py-2 text-sm font-semibold transition ${
                        selected
                          ? isCorrectSelection
                            ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-100'
                            : 'border-rose-400/70 bg-rose-500/20 text-rose-100'
                          : 'border-slate-800 bg-slate-950/70 text-slate-200 hover:border-emerald-300/50'
                      }`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })()}

        <div className="mt-6 border-t border-slate-800/70 pt-6">
          <h4 className="text-sm font-semibold text-slate-200">{t.rateLesson}</h4>
          <div className="mt-2">
            <Rating initialRating={rating} onRatingChange={setRating} />
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button type="button" variant="outline" onClick={handleSaveDraft} disabled={isSavingDraft}>
            {isSavingDraft ? t.saving : t.saveDraft}
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={isSubmitting}>
            {isSubmitting ? t.submitting : t.submit}
          </Button>
        </div>
      </div>
    </div>
  );
}
