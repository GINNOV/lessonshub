import { Prisma } from '@prisma/client'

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
