export const runtime = 'nodejs';

import { auth } from '@/auth';
import prisma from '@/lib/prisma';
import { AssignmentStatus, LessonType, Prisma, Role } from '@prisma/client';
import { NextResponse } from 'next/server';
import { assignmentSubmissionWhere, assertAssignmentSubmittable } from '@/lib/assignment-service';
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags';
import { computeLyricScore, prepareLyricLines, type LyricAttemptAnswers } from '@/lib/lyric-scoring';
import type { LyricLine, LyricLessonSettings } from '@/app/components/LyricLessonEditor';

function isLyricAttemptAnswers(value: unknown): value is LyricAttemptAnswers {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.values(value).every(words =>
      Array.isArray(words) && words.every(word => typeof word === 'string'),
    ));
}

function parseNonNegativeInt(value: unknown) {
  const numeric = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 2_147_483_647) return null;
  return Math.floor(numeric);
}

export async function POST(request: Request) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.STUDENT) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const studentId = session.user.id;
  const body = await request.json().catch(() => null);
  const { lessonId, answers, timeTakenSeconds, readModeSwitchesUsed } = body ?? {};
  if (typeof lessonId !== 'string' || !lessonId || !isLyricAttemptAnswers(answers)) {
    return NextResponse.json({ error: 'Lesson ID and answers are required.' }, { status: 400 });
  }

  try {
    const assignment = await prisma.assignment.findFirst({
      where: { lessonId, studentId, lesson: { type: LessonType.LYRIC } },
      include: { lesson: { select: { lyricConfig: true, teacherId: true } } },
    });
    if (!assignment?.lesson.lyricConfig) {
      return NextResponse.json({ error: 'Lyric assignment not found.' }, { status: 404 });
    }

    const validation = assertAssignmentSubmittable(assignment);
    if (!validation.ok) {
      return NextResponse.json(
        { error: validation.error },
        { status: validation.reason === 'status' ? 409 : 403 },
      );
    }

    const { lyricConfig, teacherId } = assignment.lesson;
    const settings = lyricConfig.settings as LyricLessonSettings | null;
    const lines = prepareLyricLines(lyricConfig.lines as LyricLine[], settings?.fillBlankDifficulty ?? 0.2);
    const { scorePercent } = computeLyricScore(lines, answers);

    const attempt = await prisma.$transaction(async tx => {
      await tx.assignment.update({
        where: assignmentSubmissionWhere(assignment.id, studentId),
        data: {
          status: AssignmentStatus.COMPLETED,
          score: Math.round(scorePercent / 10),
          lyricDraftAnswers: Prisma.DbNull,
          lyricDraftMode: null,
          lyricDraftReadSwitches: null,
          lyricDraftUpdatedAt: null,
        },
      });
      return tx.lyricLessonAttempt.create({
        data: {
          lessonId,
          studentId,
          scorePercent,
          timeTakenSeconds: parseNonNegativeInt(timeTakenSeconds),
          answers,
          readModeSwitchesUsed: parseNonNegativeInt(readModeSwitchesUsed),
        },
      });
    });

    revalidateStudentAssignmentViews({ assignmentId: assignment.id, studentId, lessonId, teacherId });
    return NextResponse.json(attempt, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return NextResponse.json({ error: 'The assignment can no longer be submitted.' }, { status: 409 });
    }
    console.error('LYRIC_ATTEMPT_CREATE_ERROR', error);
    return NextResponse.json({ error: 'Failed to record lyric lesson attempt' }, { status: 500 });
  }
}
