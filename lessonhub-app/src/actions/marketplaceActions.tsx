'use server';

import { auth } from '@/auth';
import prisma from '@/lib/prisma';
import { AssignmentStatus, PointReason, Prisma, Role } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { getStudentStats } from '@/actions/lessonActions';
import { createButton } from '@/lib/email-templates';
import { sendEmail } from '@/lib/email-templates.server';
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags';

const MARKETPLACE_FOREVER_DEADLINE = new Date('2099-12-31T23:59:59.000Z');

export async function purchaseMarketplaceLesson(assignmentId: string) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.STUDENT) {
    return { success: false, error: 'Unauthorized.' };
  }
  if (!assignmentId) return { success: false, error: 'Missing assignment.' };
  const studentId = session.user.id;

  try {
    const purchase = await prisma.$transaction(async tx => {
      const assignment = await tx.assignment.findFirst({
        where: { id: assignmentId, studentId },
        select: {
          lessonId: true,
          status: true,
          deadline: true,
          lesson: { select: { title: true, price: true } },
          student: { select: { name: true, email: true } },
        },
      });
      if (!assignment) return { success: false, error: 'Assignment not found.' } as const;

      const isPastDuePending = assignment.status === AssignmentStatus.PENDING && assignment.deadline <= new Date();
      if (!isPastDuePending && assignment.status !== AssignmentStatus.FAILED) {
        return { success: false, error: 'Only failed or past-due lessons are available in the marketplace.' } as const;
      }

      const existing = await tx.pointTransaction.findFirst({
        where: { assignmentId, userId: studentId, reason: PointReason.MARKETPLACE_PURCHASE },
        select: { id: true },
      });
      if (existing) return { success: false, error: 'This lesson was already purchased.' } as const;

      const price = assignment.lesson.price.toNumber();
      const { totalValue } = await getStudentStats(studentId, tx);
      if (price > Math.max(0, totalValue)) {
        return { success: false, error: 'Not enough savings to purchase this lesson.' } as const;
      }

      await tx.pointTransaction.create({
        data: {
          userId: studentId,
          assignmentId,
          points: 0,
          amountEuro: assignment.lesson.price.negated(),
          reason: PointReason.MARKETPLACE_PURCHASE,
          note: `Marketplace purchase: ${assignment.lesson.title}`,
        },
      });
      await tx.assignment.update({
        where: { id: assignmentId },
        data: {
          status: AssignmentStatus.PENDING,
          deadline: MARKETPLACE_FOREVER_DEADLINE,
          score: null,
          gradedAt: null,
          teacherComments: null,
          teacherAnswerComments: Prisma.DbNull,
          answers: Prisma.DbNull,
          draftAnswers: Prisma.DbNull,
          draftStudentNotes: null,
          draftRating: null,
          draftUpdatedAt: null,
          lyricDraftAnswers: Prisma.DbNull,
          lyricDraftMode: null,
          lyricDraftReadSwitches: null,
          lyricDraftUpdatedAt: null,
          studentNotes: null,
          rating: null,
          pointsAwarded: 0,
          extraPoints: 0,
          reminderSentAt: null,
          pastDueWarningSentAt: null,
          gradedByTeacher: false,
        },
      });
      return { success: true, assignment, price } as const;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    if (!purchase.success) return purchase;
    const { assignment, price } = purchase;
    if (assignment.student.email) {
      const button = createButton('Open Lesson', `${process.env.AUTH_URL}/assignments/${assignmentId}`, '#f59e0b');
      await sendEmail({
        to: assignment.student.email,
        templateName: 'marketplace_purchase',
        data: {
          studentName: assignment.student.name || 'student',
          lessonTitle: assignment.lesson.title,
          lessonPrice: `€${price.toFixed(2)}`,
          button,
        },
      });
    }
    revalidateStudentAssignmentViews({ assignmentId, studentId, lessonId: assignment.lessonId });
    revalidatePath('/marketplace');
    return { success: true };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      return { success: false, error: 'Your savings or assignment changed. Refresh and try again.' };
    }
    console.error('Failed to purchase marketplace lesson', error);
    return { success: false, error: 'Unable to complete purchase.' };
  }
}
