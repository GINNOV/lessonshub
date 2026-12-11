// file: src/app/api/assignments/[assignmentId]/news-article/route.ts
import { auth } from '@/auth';
import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { LessonType, PointReason, Role } from '@prisma/client';
import {
  NEWS_ARTICLE_BASE_EUROS,
  NEWS_ARTICLE_BASE_POINTS,
  NEWS_ARTICLE_REPEAT_EUROS,
  NEWS_ARTICLE_REPEAT_POINTS,
  formatNewsArticleTapNote,
} from '@/lib/newsArticle';
import { validateAssignmentForSubmission } from '@/lib/assignmentValidation';
import { lockAssignment } from '@/lib/assignment-lock';
import { recordPointsDelta } from '@/lib/assignment-service';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ assignmentId: string }> },
) {
  const session = await auth();
  const studentId = session?.user?.id;
  if (!studentId || session.user.role !== Role.STUDENT) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { assignmentId } = await params;
  const body = await request.json().catch(() => ({}));
  const tapNote = typeof body?.word === 'string' ? formatNewsArticleTapNote(body.word) : null;
  if (!tapNote) return NextResponse.json({ error: 'Invalid word tap.' }, { status: 400 });

  try {
    const result = await prisma.$transaction(async (tx) => {
      if (!(await lockAssignment(tx, { id: assignmentId, studentId }))) {
        return { status: 404, body: { error: 'News article assignment not found.' } };
      }
      const assignment = await tx.assignment.findUniqueOrThrow({
        where: { id: assignmentId },
        include: { lesson: { select: { type: true, newsArticleConfig: { select: { maxWordTaps: true } } } } },
      });
      const config = assignment.lesson.newsArticleConfig;
      if (assignment.lesson.type !== LessonType.NEWS_ARTICLE || !config) {
        return { status: 404, body: { error: 'News article assignment not found.' } };
      }

      const validation = validateAssignmentForSubmission(assignment);
      if (!validation.ok) {
        return { status: validation.reason === 'deadline' ? 403 : 400, body: { error: validation.error } };
      }
      if (config.maxWordTaps && config.maxWordTaps > 0 && assignment.newsArticleTapCount >= config.maxWordTaps) {
        return { status: 400, body: { error: 'Tap limit reached.', tapCount: assignment.newsArticleTapCount } };
      }

      const existing = await tx.pointTransaction.findFirst({
        where: {
          assignmentId,
          userId: studentId,
          reason: PointReason.NEWS_ARTICLE_TAP,
          note: { equals: tapNote, mode: 'insensitive' },
        },
        select: { id: true },
      });
      const pointsDelta = existing ? NEWS_ARTICLE_REPEAT_POINTS : NEWS_ARTICLE_BASE_POINTS;
      const eurosDelta = existing ? NEWS_ARTICLE_REPEAT_EUROS : NEWS_ARTICLE_BASE_EUROS;
      const { newsArticleTapCount: tapCount } = await tx.assignment.update({
        where: { id: assignmentId },
        data: { newsArticleTapCount: { increment: 1 } },
        select: { newsArticleTapCount: true },
      });
      const totalPoints = await recordPointsDelta({
        tx, userId: studentId, assignmentId, pointsDelta, amountEuro: eurosDelta,
        reason: PointReason.NEWS_ARTICLE_TAP, note: tapNote,
      });
      return { status: 200, body: { tapCount, pointsDelta, eurosDelta, totalPoints } };
    });

    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error('NEWS_ARTICLE_TAP_ERROR', error);
    return NextResponse.json({ error: 'Failed to record word tap.' }, { status: 500 });
  }
}
