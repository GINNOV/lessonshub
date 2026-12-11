import type { Prisma } from "@prisma/client";

export async function lockTeacherLesson(tx: Prisma.TransactionClient, lessonId: string, teacherId: string) {
  // Keep the owner stable until the assignment writes commit, without blocking foreign-key reads.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Lesson"
    WHERE id = ${lessonId} AND "teacherId" = ${teacherId}
    FOR NO KEY UPDATE
  `;
  return rows.length > 0;
}
