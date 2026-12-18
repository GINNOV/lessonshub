import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'

type AssignmentKey = { id: string; studentId: string } | { lessonId: string; studentId: string } | { id: string; teacherId: string }

export async function lockAssignment(tx: Prisma.TransactionClient, key: AssignmentKey) {
  const assignment = 'id' in key ? Prisma.sql`id = ${key.id}` : Prisma.sql`"lessonId" = ${key.lessonId}`
  const owner = 'studentId' in key
    ? Prisma.sql`"studentId" = ${key.studentId}`
    : Prisma.sql`EXISTS (SELECT 1 FROM "Lesson" WHERE id = "Assignment"."lessonId" AND "teacherId" = ${key.teacherId})`
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Assignment" WHERE ${assignment} AND ${owner} FOR NO KEY UPDATE
  `
  return row?.id ?? null
}

export async function runAssignmentTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>, timeout?: number) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout })
    } catch (error) {
      // A row lock can still hit a serialization failure when the transaction's snapshot is stale.
      if (!isAssignmentWriteConflict(error) || attempt === 3) throw error
    }
  }
}

export function isAssignmentWriteConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  if (error.code === 'P2034') return true
  if (error.code !== 'P2010') return false
  if (error.meta?.code === '40001') return true

  const adapter = error.meta?.driverAdapterError
  if (!adapter || typeof adapter !== 'object' || !('cause' in adapter)) return false
  const { cause } = adapter
  return Boolean(cause && typeof cause === 'object' && 'kind' in cause && cause.kind === 'TransactionWriteConflict')
}
