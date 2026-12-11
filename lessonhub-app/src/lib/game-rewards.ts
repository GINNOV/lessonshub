import { AssignmentStatus, LessonType, PointReason, Prisma, type AssignmentGameEvent } from '@prisma/client';
import prisma from '@/lib/prisma';
import { recordPointsDelta } from '@/lib/assignment-service';
import {
  arkaningScore, flipperScore, normalizeArkaningQuestions,
  type ArkaningChoice, type FlipperSelection, type GameEventResult,
} from '@/lib/game-scoring';

type Run = { assignmentId: string; studentId: string; runId: string };
type Action =
  | { game: 'arkaning'; questionIndex: number; choice: ArkaningChoice }
  | { game: 'flipper'; cards: [FlipperSelection, FlipperSelection] };

type Outcome<T> = { ok: true; data: T } | { ok: false; status: number; error: string };

export const isGameRunId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(value);

export function readFlipperSelection(value: unknown): FlipperSelection | null {
  if (!value || typeof value !== 'object' ||
      !('tileId' in value) || typeof value.tileId !== 'string' || !value.tileId || value.tileId.length > 128 ||
      !('side' in value) || (value.side !== 'image' && value.side !== 'word')) return null;
  return { tileId: value.tileId, side: value.side };
}

function eventResult(event: AssignmentGameEvent): GameEventResult {
  return {
    correct: event.correct,
    reveal: event.reveal,
    credited: event.creditedKey !== null,
    attempts: event.attempts,
    pointsDelta: event.pointsDelta,
    eurosDelta: event.eurosDelta,
  };
}

function reject(status: number, error: string) {
  return { ok: false, status, error } as const;
}

async function lockGameAssignment(tx: Prisma.TransactionClient, { assignmentId, studentId }: Run) {
  // Lock the assignment so progress, the unique reward record and the balance change commit together.
  const [locked] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Assignment" WHERE id = ${assignmentId} AND "studentId" = ${studentId} FOR UPDATE
  `;
  if (!locked) return null;
  return tx.assignment.findUnique({
    where: { id: locked.id },
    select: {
      assignedAt: true, startDate: true, deadline: true, status: true,
      lesson: {
        select: {
          type: true,
          arkaningConfig: true,
          flipperConfig: true,
          flipperTiles: { select: { id: true, word: true, imageUrl: true } },
        },
      },
      pointTransactions: { where: { reason: PointReason.MARKETPLACE_PURCHASE }, take: 1, select: { id: true } },
    },
  });
}

export async function recordGameEvent(
  run: Run,
  sequence: number,
  action: Action,
): Promise<Outcome<GameEventResult>> {
  const { assignmentId, studentId, runId } = run;
  const actionKey = JSON.stringify(action);

  return prisma.$transaction(async tx => {
    const assignment = await lockGameAssignment(tx, run);
    const expectedType = action.game === 'arkaning' ? LessonType.ARKANING : LessonType.FLIPPER;
    if (assignment?.lesson.type !== expectedType) return reject(404, 'Game assignment not found.');

    const { assignedAt, lesson } = assignment;
    const eventArgs = { assignmentId, runId, sequence };
    const previous = await tx.assignmentGameEvent.findFirst({
      where: { assignmentId, runId },
      orderBy: { sequence: 'desc' },
    });
    if (previous && previous.assignedAt.getTime() !== assignedAt.getTime()) {
      return reject(409, 'This game belongs to an earlier assignment. Reload the lesson.');
    }
    if (previous && sequence <= previous.sequence) {
      const existing = await tx.assignmentGameEvent.findUnique({
        where: { assignmentId_runId_sequence: eventArgs },
      });
      return existing?.action === actionKey
        ? { ok: true, data: eventResult(existing) }
        : reject(409, 'This turn was already recorded.');
    }
    if (sequence !== (previous?.sequence ?? -1) + 1) return reject(409, 'Earlier turns are missing.');
    if (assignment.startDate > new Date()) return reject(403, 'This assignment is not available yet.');

    let correct: boolean;
    let itemKey: string | null;
    let attempts = 0;
    let reveal: string | null = null;
    let note: string;
    let score: { pointsDelta: number; eurosDelta: number };
    let matchCompletesGame = false;

    if (action.game === 'arkaning') {
      const config = lesson.arkaningConfig;
      const questions = normalizeArkaningQuestions(config?.questionBank);
      const question = questions[action.questionIndex];
      if (!config || !question || sequence >= questions.length) return reject(400, 'Invalid question.');
      if (previous && action.questionIndex !== (Number(previous.itemKey) + 1) % questions.length) {
        return reject(409, 'This is not the next question.');
      }
      correct = question.answer === action.choice;
      itemKey = String(action.questionIndex);
      reveal = question.reveal;
      score = arkaningScore(correct, config.pointsPerCorrect, config.eurosPerCorrect);
      note = correct ? 'ArkanING correct' : 'ArkanING wrong';
    } else {
      const config = lesson.flipperConfig;
      const tiles = lesson.flipperTiles.filter(tile => tile.word.trim() && tile.imageUrl.trim());
      const [first, second] = action.cards;
      const tile = tiles.find(entry => entry.id === first.tileId);
      if (!config || !tile || !tiles.some(entry => entry.id === second.tileId) ||
          (first.tileId === second.tileId && first.side === second.side)) {
        return reject(400, 'Invalid cards.');
      }
      const matched = await tx.assignmentGameEvent.findMany({
        where: { assignmentId, runId, correct: true },
        select: { itemKey: true },
      });
      if (matched.some(entry => entry.itemKey === first.tileId || entry.itemKey === second.tileId)) {
        return reject(409, 'A selected card was already matched.');
      }

      attempts = (previous && !previous.correct ? previous.attempts : 0) + 1;
      correct = first.tileId === second.tileId;
      itemKey = correct ? first.tileId : null;
      score = correct ? flipperScore(attempts, config.attemptsBeforePenalty) : { pointsDelta: 0, eurosDelta: 0 };
      note = `Flipper match: ${tile.word.trim()}`;
      matchCompletesGame = correct && matched.length + 1 === tiles.length;
    }

    const purchased = assignment.pointTransactions.length > 0;
    const open = assignment.status === AssignmentStatus.PENDING && assignment.deadline >= new Date();
    const earlierCredit = itemKey && (open || purchased) && await tx.assignmentGameEvent.findUnique({
      where: { assignmentId_assignedAt_creditedKey: { assignmentId, assignedAt, creditedKey: itemKey } },
      select: { creditedKey: true },
    });
    const creditedKey = (open || purchased) && !earlierCredit ? itemKey : null;
    const event = await tx.assignmentGameEvent.create({
      data: { ...eventArgs, assignedAt, action: actionKey, itemKey, creditedKey, correct, reveal, attempts, ...score },
    });

    if (creditedKey !== null) {
      await recordPointsDelta({
        tx, userId: studentId, assignmentId, pointsDelta: score.pointsDelta, amountEuro: score.eurosDelta,
        reason: action.game === 'arkaning' ? PointReason.ARKANING_GAME : PointReason.FLIPPER_MATCH,
        note,
      });
    }
    if (matchCompletesGame && open && !purchased) {
      await tx.assignment.update({
        where: { id: assignmentId },
        data: { status: AssignmentStatus.COMPLETED, score: 10, gradedAt: new Date() },
      });
    }
    return { ok: true, data: eventResult(event) };
  });
}

export async function completeArkaningRun(run: Run, outcome: 'win' | 'lose'): Promise<Outcome<null>> {
  const { assignmentId, runId } = run;
  return prisma.$transaction(async tx => {
    const assignment = await lockGameAssignment(tx, run);
    if (assignment?.lesson.type !== LessonType.ARKANING) return reject(404, 'Game assignment not found.');
    if (assignment.status !== AssignmentStatus.PENDING || assignment.pointTransactions.length) {
      return { ok: true, data: null };
    }
    if (assignment.startDate > new Date() || assignment.deadline < new Date()) {
      return reject(403, 'This assignment is outside its submission window.');
    }
    const questionCount = normalizeArkaningQuestions(assignment.lesson.arkaningConfig?.questionBank).length;
    const answers = await tx.assignmentGameEvent.findMany({
      where: { assignmentId, runId, assignedAt: assignment.assignedAt },
      select: { correct: true },
    });
    const hasWrongAnswer = answers.some(answer => !answer.correct);
    const valid = outcome === 'win' ? answers.length === questionCount && questionCount > 0 && !hasWrongAnswer : hasWrongAnswer;
    if (!valid) return reject(409, 'The recorded answers do not support this result.');

    await tx.assignment.update({
      where: { id: assignmentId },
      data: {
        status: outcome === 'win' ? AssignmentStatus.COMPLETED : AssignmentStatus.FAILED,
        score: outcome === 'win' ? 10 : -1,
        gradedAt: new Date(),
      },
    });
    return { ok: true, data: null };
  });
}
