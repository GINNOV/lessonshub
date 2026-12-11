import { randomUUID } from 'node:crypto';
import { AssignmentStatus, LessonType, PointReason, Role } from '@prisma/client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const testDatabase = process.env.GAME_REWARD_TEST_DATABASE_URL;

describe.skipIf(!testDatabase)('game rewards in PostgreSQL', () => {
  let db: typeof import('@/lib/prisma').default;
  let recordGameEvent: typeof import('./game-rewards').recordGameEvent;
  let completeArkaningRun: typeof import('./game-rewards').completeArkaningRun;
  const fixtures: { studentId: string; lessonId: string }[] = [];

  beforeAll(async () => {
    vi.stubEnv('DATABASE_URL', testDatabase);
    ({ default: db } = await import('@/lib/prisma'));
    ({ recordGameEvent, completeArkaningRun } = await import('./game-rewards'));
  });

  afterEach(async () => {
    for (const { studentId, lessonId } of fixtures.splice(0)) {
      await db.user.delete({ where: { id: studentId } });
      await db.lesson.delete({ where: { id: lessonId } });
    }
  });

  afterAll(async () => {
    await db?.$disconnect();
    vi.unstubAllEnvs();
  });

  async function assign(type: 'ARKANING' | 'FLIPPER') {
    const student = await db.user.create({
      data: { email: `${randomUUID()}@example.invalid`, role: Role.STUDENT },
    });
    const lesson = await db.lesson.create({
      data: type === LessonType.ARKANING
        ? {
            title: 'ArkanING fixture', type,
            arkaningConfig: {
              create: {
                pointsPerCorrect: 14, eurosPerCorrect: 7,
                questionBank: [
                  { prompt: 'I enjoy ___ (read)', answer: 'ing', reveal: 'reading' },
                  { prompt: 'I want ___ (read)', answer: 'not-ing', reveal: 'to read' },
                ],
              },
            },
          }
        : {
            title: 'Flipper fixture', type,
            flipperConfig: { create: { attemptsBeforePenalty: 3 } },
            flipperTiles: {
              create: ['Apple', 'Pear'].map(word => ({ word, imageUrl: '/tile.jpg' })),
            },
          },
      include: { flipperTiles: { orderBy: { word: 'asc' } } },
    });
    fixtures.push({ studentId: student.id, lessonId: lesson.id });
    const assignment = await db.assignment.create({
      data: {
        studentId: student.id, lessonId: lesson.id,
        startDate: new Date(Date.now() - 60_000),
        deadline: new Date(Date.now() + 60_000),
        notifyOnStartDate: false,
      },
    });
    return { lesson, assignmentId: assignment.id, studentId: student.id, runId: randomUUID() };
  }

  it('settles an ArkanING answer once across concurrent requests and fresh runs', async () => {
    const run = await assign(LessonType.ARKANING);
    const answer = { game: 'arkaning', questionIndex: 0, choice: 'ing' } as const;

    const first = await Promise.all([
      recordGameEvent(run, 0, answer),
      recordGameEvent(run, 0, answer),
    ]);
    expect(first[0]).toMatchObject({ ok: true, data: { correct: true, reveal: 'reading', credited: true, pointsDelta: 14, eurosDelta: 7 } });
    expect(first[1]).toEqual(first[0]);

    await expect(recordGameEvent(run, 0, { ...answer, choice: 'not-ing' }))
      .resolves.toMatchObject({ ok: false, status: 409 });
    await expect(recordGameEvent({ ...run, runId: randomUUID() }, 0, answer))
      .resolves.toMatchObject({ ok: true, data: { credited: false } });
    await expect(completeArkaningRun(run, 'win')).resolves.toMatchObject({ ok: false, status: 409 });

    const ledger = await db.pointTransaction.findMany({ where: { assignmentId: run.assignmentId } });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ reason: PointReason.ARKANING_GAME, points: 14 });
    expect(Number(ledger[0].amountEuro)).toBe(7);
    await expect(db.user.findUniqueOrThrow({ where: { id: run.studentId } }))
      .resolves.toMatchObject({ totalPoints: 14 });
  });

  it('settles a wrong ArkanING answer and its penalty once', async () => {
    const run = await assign(LessonType.ARKANING);
    const answer = { game: 'arkaning', questionIndex: 0, choice: 'not-ing' } as const;
    const responses = await Promise.all([recordGameEvent(run, 0, answer), recordGameEvent(run, 0, answer)]);
    expect(responses[0]).toMatchObject({ ok: true, data: { correct: false, pointsDelta: -50, eurosDelta: -50 } });
    expect(responses[1]).toEqual(responses[0]);
    expect(await db.pointTransaction.count({ where: { assignmentId: run.assignmentId } })).toBe(1);
  });

  it('counts Flipper mismatches once and credits a tile only once', async () => {
    const run = await assign(LessonType.FLIPPER);
    const [apple, pear] = run.lesson.flipperTiles;
    const compare = (first: string, second: string): Parameters<typeof recordGameEvent>[2] => ({
      game: 'flipper', cards: [{ tileId: first, side: 'image' }, { tileId: second, side: 'word' }],
    });
    const firstTurn = compare(apple.id, pear.id);
    const wrongTurns = await Promise.all([recordGameEvent(run, 0, firstTurn), recordGameEvent(run, 0, firstTurn)]);
    expect(wrongTurns[0]).toMatchObject({ ok: true, data: { correct: false, attempts: 1, credited: false } });
    expect(wrongTurns[1]).toEqual(wrongTurns[0]);

    const match = compare(apple.id, apple.id);
    const replay = await Promise.all([recordGameEvent(run, 1, match), recordGameEvent(run, 1, match)]);
    expect(replay[0]).toMatchObject({ ok: true, data: { correct: true, attempts: 2, eurosDelta: 5, credited: true } });
    expect(replay[1]).toEqual(replay[0]);

    await expect(recordGameEvent(run, 2, match)).resolves.toMatchObject({ ok: false, status: 409 });
    await expect(recordGameEvent({ ...run, runId: randomUUID() }, 0, match))
      .resolves.toMatchObject({ ok: true, data: { correct: true, credited: false } });
    let ledger = await db.pointTransaction.findMany({ where: { assignmentId: run.assignmentId } });
    expect(ledger).toHaveLength(1);
    expect(Number(ledger[0].amountEuro)).toBe(5);

    await expect(recordGameEvent(run, 2, compare(pear.id, pear.id)))
      .resolves.toMatchObject({ ok: true, data: { attempts: 1, eurosDelta: 10, credited: true } });
    ledger = await db.pointTransaction.findMany({ where: { assignmentId: run.assignmentId } });
    expect(ledger).toHaveLength(2);
    await expect(db.assignment.findUniqueOrThrow({ where: { id: run.assignmentId } }))
      .resolves.toMatchObject({ status: AssignmentStatus.COMPLETED, score: 10 });
  });
});
