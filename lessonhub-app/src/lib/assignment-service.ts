import { AssignmentStatus, LessonType, Prisma, PointReason } from '@prisma/client'
import prisma from '@/lib/prisma'
import { validateAssignmentForSubmission } from '@/lib/assignmentValidation'
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags'

export async function findStudentAssignment<T extends Prisma.AssignmentFindFirstArgs>(
  studentId: string,
  assignmentId: string,
  args?: T
): Promise<Prisma.AssignmentGetPayload<T> | null> {
  const where = {
    ...args?.where,
    id: assignmentId,
    studentId,
  }
  const { where: _ignoredWhere, ...rest } = args ?? {}

  return prisma.assignment.findFirst({
    ...rest,
    where,
  } as Prisma.AssignmentFindFirstArgs) as Promise<Prisma.AssignmentGetPayload<T> | null>
}

export function assertAssignmentSubmittable(
  assignment: Parameters<typeof validateAssignmentForSubmission>[0] | null
) {
  if (!assignment) {
    return { ok: false, error: 'Assignment not found or unauthorized.', reason: 'status' } as const
  }
  return validateAssignmentForSubmission(assignment)
}

export function assignmentSubmissionWhere(id: string, studentId: string) {
  const now = new Date()
  return {
    id,
    studentId,
    status: AssignmentStatus.PENDING,
    startDate: { lte: now },
    deadline: { gte: now },
  }
}

type SaveDraftParams = {
  assignmentId: string
  studentId: string
  lessonType: LessonType
  data: Prisma.AssignmentUpdateInput
}

export async function saveAssignmentDraft({ assignmentId, studentId, lessonType, data }: SaveDraftParams) {
  const assignment = await prisma.assignment.update({
    where: {
      ...assignmentSubmissionWhere(assignmentId, studentId),
      lesson: { type: lessonType },
    },
    data,
    select: { lessonId: true },
  })

  revalidateStudentAssignmentViews({
    assignmentId,
    studentId,
    lessonId: assignment.lessonId,
  })

  return { success: true } as const
}

type RecordPointsDeltaParams = {
  tx: Prisma.TransactionClient
  userId: string
  assignmentId?: string
  pointsDelta: number
  amountEuro?: Prisma.Decimal | number
  reason: PointReason
  note: string
}

export async function recordPointsDelta({
  tx,
  userId,
  assignmentId,
  pointsDelta,
  amountEuro,
  reason,
  note,
}: RecordPointsDeltaParams) {
  const updatedUser = await tx.user.update({
    where: { id: userId },
    data: { totalPoints: { increment: pointsDelta } },
    select: { totalPoints: true },
  })

  await tx.pointTransaction.create({
    data: {
      userId,
      assignmentId,
      points: pointsDelta,
      amountEuro,
      reason,
      note,
    },
  })

  return updatedUser.totalPoints
}
