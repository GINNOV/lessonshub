// file: src/app/components/FlashcardPlayer.tsx
'use client';

import { useState, useMemo } from 'react';
import Image from 'next/image';
import { Assignment, Lesson, Flashcard as PrismaFlashcard } from '@prisma/client';
import { Button } from '@/components/ui/button';
import { RotateCw, Send, Check } from 'lucide-react';
import { toast } from 'sonner';
import { submitFlashcardAssignment } from '@/actions/lessonMutations';
import Rating from '@/app/components/Rating';
import { useRouter } from 'next/navigation';

type SerializableLesson = Omit<Lesson, 'price'> & {
  price: number;
};

type AssignmentWithFlashcards = Assignment & {
  lesson: SerializableLesson & {
    flashcards: PrismaFlashcard[];
  };
};

interface FlashcardPlayerProps {
  assignment: AssignmentWithFlashcards;
  isSubmissionLocked?: boolean;
  mode?: 'assignment' | 'practice';
  practiceExitHref?: string;
  copy?: FlashcardCopy;
}

type FlashcardCopy = {
  intro: string;
  start: string;
  deadlinePassed: string;
  submitSuccess: string;
  submitError: string;
  resultsTitle: string;
  correct: string;
  incorrect: string;
  rateLesson: string;
  restart: string;
  donePracticing: string;
  submitFinish: string;
  submitting: string;
  flip: string;
  notes: string;
  wasWrong: string;
  wasRight: string;
};

const defaultCopy: FlashcardCopy = {
  intro: 'Tap the card to flip between front and back. After flipping, choose whether you were right or wrong.',
  start: 'Start',
  deadlinePassed: 'The deadline has passed. Submissions are disabled for this lesson.',
  submitSuccess: 'Your results have been submitted!',
  submitError: 'Failed to submit your results.',
  resultsTitle: 'Results',
  correct: 'Correct',
  incorrect: 'Incorrect',
  rateLesson: 'Rate this lesson',
  restart: 'Restart',
  donePracticing: 'Done practicing',
  submitFinish: 'Submit & Finish',
  submitting: 'Submitting...',
  flip: 'Flip',
  notes: 'Notes',
  wasWrong: 'I was wrong',
  wasRight: 'I was right',
};

export default function FlashcardPlayer({
  assignment,
  isSubmissionLocked = false,
  mode = 'assignment',
  practiceExitHref,
  copy,
}: FlashcardPlayerProps) {
  const t = copy ?? defaultCopy;
  const router = useRouter();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [answers, setAnswers] = useState<Record<string, 'correct' | 'incorrect'>>({});
  const [showResults, setShowResults] = useState(false);
  const [isStarted, setIsStarted] = useState(false);
  const [rating, setRating] = useState<number | undefined>(undefined);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isPractice = mode === 'practice';

  const flashcards = useMemo(() => {
    return [...assignment.lesson.flashcards].sort(() => Math.random() - 0.5);
  }, [assignment.lesson.flashcards]);

  // Audio material support (SoundCloud or YouTube) using the lesson.soundcloud_url field
  const audioUrl = assignment.lesson.soundcloud_url || '';
  const isYouTubeUrl = (url: string) => /(?:youtube\.com|youtu\.be)\//i.test(url);
  const getYouTubeId = (url: string): string | null => {
    try {
      const u = new URL(url);
      if (u.hostname.includes('youtu.be')) return u.pathname.replace('/', '');
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts[0] === 'embed' || parts[0] === 'shorts') return parts[1] || null;
      return null;
    } catch { return null; }
  };

  const handleFlip = () => {
    setIsFlipped(!isFlipped);
  };

  const handleAnswer = (isCorrect: boolean) => {
    setAnswers(prev => ({ ...prev, [flashcards[currentIndex].id]: isCorrect ? 'correct' : 'incorrect' }));
    handleNext();
  };

  const handleNext = () => {
    if (currentIndex < flashcards.length - 1) {
      setCurrentIndex(currentIndex + 1);
      setIsFlipped(false);
    } else {
      setShowResults(true);
    }
  };

  const handlePrev = () => {
    if (currentIndex > 0) {
      setCurrentIndex(currentIndex - 1);
      setIsFlipped(false);
    }
  };

  const handleRestart = () => {
    setCurrentIndex(0);
    setIsFlipped(false);
    setAnswers({});
    setShowResults(false);
    setIsStarted(true);
    setRating(undefined);
  };
  
  const handleSubmit = async () => {
    if (isPractice) {
      return;
    }
    if (isSubmissionLocked) {
      toast.error(t.deadlinePassed);
      return;
    }
    setIsSubmitting(true);
    const result = await submitFlashcardAssignment(assignment.id, answers, rating);
    if (result.success) {
      toast.success(t.submitSuccess);
      router.push('/my-lessons');
      router.refresh();
    } else {
      toast.error(result.error || t.submitError);
      setIsSubmitting(false);
    }
  };

  const handlePracticeFinish = () => {
    if (practiceExitHref) {
      router.push(practiceExitHref);
      return;
    }
    router.refresh();
  };

  const correctCount = Object.values(answers).filter(a => a === 'correct').length;
  const incorrectCount = Object.values(answers).filter(a => a === 'incorrect').length;

  if (!isStarted) {
    return (
      <div className="space-y-6">
        {audioUrl && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3 shadow-lg">
            {isYouTubeUrl(audioUrl) ? (
              (() => {
                const vid = getYouTubeId(audioUrl);
                if (!vid) return null as any;
                const ytSrc = `https://www.youtube.com/embed/${vid}?rel=0`;
                return (
                  <iframe
                    title={`YouTube player for ${assignment.lesson.title}`}
                    width="100%"
                    height="200"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    frameBorder="0"
                    src={ytSrc}
                  />
                );
              })()
            ) : (
              <iframe
                title={`SoundCloud player for ${assignment.lesson.title}`}
                width="100%"
                height="120"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                scrolling="no"
                frameBorder="0"
                allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                src={`https://w.soundcloud.com/player/?url=${encodeURIComponent(audioUrl)}&color=%23ff5500&auto_play=false&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true&visual=false`}
              />
            )}
          </div>
        )}
        <p className="text-sm text-slate-400">
          {t.intro}
        </p>
        <Button onClick={() => setIsStarted(true)} className="w-full">{t.start}</Button>
      </div>
    );
  }

  if (showResults) {
    return (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-100 shadow-xl">
            <h2 className="mb-4 text-2xl font-bold">{t.resultsTitle}</h2>
            <p className="font-semibold text-emerald-300">{t.correct}: {correctCount}</p>
            <p className="font-semibold text-rose-300">{t.incorrect}: {incorrectCount}</p>
            {!isPractice && (
              <div className="mt-6">
                <h3 className="mb-2 text-lg font-semibold">{t.rateLesson}</h3>
                <div className="flex justify-center">
                  <Rating onRatingChange={setRating} disabled={isSubmissionLocked} />
                </div>
              </div>
            )}
            <div className="mt-6 flex flex-wrap justify-center gap-4">
              <Button onClick={handleRestart} variant="outline">
                  <RotateCw className="mr-2 h-4 w-4" /> {t.restart}
              </Button>
              {isPractice ? (
                <Button onClick={handlePracticeFinish}>
                  <Check className="mr-2 h-4 w-4" /> {t.donePracticing}
                </Button>
              ) : (
                <Button onClick={handleSubmit} disabled={isSubmitting || isSubmissionLocked}>
                    <Send className="mr-2 h-4 w-4" /> {isSubmitting ? t.submitting : t.submitFinish}
                </Button>
              )}
            </div>
        </div>
    );
  }

  return (
    <div className="space-y-6">
        {audioUrl && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3 shadow-lg">
            {isYouTubeUrl(audioUrl) ? (
              (() => {
                const vid = getYouTubeId(audioUrl);
                if (!vid) return null as any;
                const ytSrc = `https://www.youtube.com/embed/${vid}?rel=0`;
                return (
                  <iframe
                    title={`YouTube player for ${assignment.lesson.title}`}
                    width="100%"
                    height="200"
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    frameBorder="0"
                    src={ytSrc}
                  />
                );
              })()
            ) : (
              <iframe
                title={`SoundCloud player for ${assignment.lesson.title}`}
                width="100%"
                height="120"
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                scrolling="no"
                frameBorder="0"
                allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                src={`https://w.soundcloud.com/player/?url=${encodeURIComponent(audioUrl)}&color=%23ff5500&auto_play=false&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true&visual=false`}
              />
            )}
          </div>
        )}
        <div className="relative h-96 w-full cursor-pointer [perspective:1000px]" onClick={handleFlip}>
            <div className={`relative h-full w-full rounded-lg transition-transform duration-500 [transform-style:preserve-3d] ${isFlipped ? '[transform:rotateY(180deg)]' : ''}`}>
                <div className="absolute flex h-full w-full flex-col rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-slate-100 shadow-lg [backface-visibility:hidden]">
                    {flashcards[currentIndex].termImageUrl ? (
                      <>
                        <div className="relative flex-grow w-full">
                          <Image 
                            src={flashcards[currentIndex].termImageUrl!} 
                            alt={flashcards[currentIndex].term} 
                            fill 
                            className="object-contain rounded-md" 
                          />
                        </div>
                        <p className="text-xl font-semibold text-center mt-2 flex-shrink-0">{flashcards[currentIndex].term}</p>
                      </>
                    ) : (
                      <div className="flex h-full w-full justify-center items-center">
                          <p className="text-xl font-semibold text-center">{flashcards[currentIndex].term}</p>
                      </div>
                    )}
                </div>
                <div className="absolute flex h-full w-full flex-col rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-slate-100 shadow-lg [backface-visibility:hidden] [transform:rotateY(180deg)]">
                  {flashcards[currentIndex].definitionImageUrl ? (
                    <>
                      <div className="relative flex-grow w-full">
                        <Image 
                          src={flashcards[currentIndex].definitionImageUrl!} 
                          alt={flashcards[currentIndex].definition} 
                          fill 
                          className="object-contain rounded-md"
                        />
                      </div>
                      <p className="text-center mt-2 flex-shrink-0">{flashcards[currentIndex].definition}</p>
                    </>
                  ) : (
                     <div className="flex h-full w-full justify-center items-center">
                        <p className="text-center">{flashcards[currentIndex].definition}</p>
                    </div>
                  )}
                </div>
            </div>
        </div>
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={handleFlip}
            aria-label={t.flip}
            className="border-slate-700 bg-slate-900/70 text-slate-100 hover:border-teal-400/60 hover:text-white"
          >
            {t.flip}
          </Button>
        </div>
        {assignment.lesson.notes && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 text-sm text-slate-200 shadow-lg">
            <h3 className="font-semibold mb-1">{t.notes}</h3>
            <p>{assignment.lesson.notes}</p>
          </div>
        )}
        <div className="flex items-center justify-center text-sm text-slate-400">
            <span>{currentIndex + 1} / {flashcards.length}</span>
        </div>
         {isFlipped && (
            <div className="flex justify-center gap-4 border-t border-slate-800 pt-4">
                <Button onClick={() => handleAnswer(false)} variant="destructive">{t.wasWrong}</Button>
                <Button onClick={() => handleAnswer(true)} className="bg-green-600 hover:bg-green-700">{t.wasRight}</Button>
            </div>
        )}
    </div>
  );
}
