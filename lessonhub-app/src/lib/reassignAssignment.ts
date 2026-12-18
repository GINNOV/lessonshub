import { AssignmentStatus, PointReason, Prisma } from '@prisma/client'
import { lockAssignment } from './assignment-lock'

type Reassignment = {
  lessonId: string
  studentId: string
  assignedAt: Date
  startDate: Date
  deadline: Date
  notifyOnStartDate: boolean
}

export async function reassignAssignment(tx: Prisma.TransactionClient, change: Reassignment) {
  const { lessonId, studentId, assignedAt, startDate, deadline, notifyOnStartDate } = change
  const assignmentId = await lockAssignment(tx, { lessonId, studentId })
  if (!assignmentId) return null

  const { pointsAwarded } = await tx.assignment.findUniqueOrThrow({
    where: { id: assignmentId },
    select: { pointsAwarded: true },
  })
  const { _sum: { points: articlePoints } } = await tx.pointTransaction.aggregate({
    where: { assignmentId, userId: studentId, reason: PointReason.NEWS_ARTICLE_TAP },
    _sum: { points: true },
  })

  const pointsToReverse = pointsAwarded + (articlePoints ?? 0)
  if (pointsToReverse !== 0) {
    await tx.user.update({
      where: { id: studentId },
      data: { totalPoints: { decrement: pointsToReverse } },
    })
  }

  await tx.pointTransaction.deleteMany({
    where: {
      assignmentId,
      userId: studentId,
      reason: { in: [PointReason.ASSIGNMENT_GRADED, PointReason.NEWS_ARTICLE_TAP] },
    },
  })

  return tx.assignment.update({
    where: { id: assignmentId },
    data: {
      assignedAt,
      startDate,
      deadline,
      originalDeadline: deadline,
      status: AssignmentStatus.PENDING,
      score: null,
      gradedAt: null,
      studentNotes: null,
      rating: null,
      answers: Prisma.DbNull,
      draftAnswers: Prisma.DbNull,
      draftStudentNotes: null,
      draftRating: null,
      draftUpdatedAt: null,
      teacherComments: null,
      teacherAnswerComments: Prisma.DbNull,
      pointsAwarded: 0,
      extraPoints: 0,
      reminderSentAt: null,
      milestoneNotified: false,
      notifyOnStartDate,
      pastDueWarningSentAt: null,
      gradedByTeacher: false,
      lyricDraftAnswers: Prisma.DbNull,
      lyricDraftMode: null,
      lyricDraftReadSwitches: null,
      lyricDraftUpdatedAt: null,
      newsArticleTapCount: 0,
    },
  })
}
