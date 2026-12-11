import { randomUUID } from 'node:crypto'
import { AssignmentStatus, LessonType, PointReason, Role } from '@prisma/client'
import { NextRequest } from 'next/server'
import type { Pool } from 'pg'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { gradeAssignment } from '@/actions/lessonActions'
import { PATCH as editAssignments } from '@/app/api/assignments/route'
import { POST as tapWord } from '@/app/api/assignments/[assignmentId]/news-article/route'
import { POST as submitAssignment } from '@/app/api/assignments/[assignmentId]/submit/route'
import { applyAutomationAssignments } from '@/lib/automationAssignments'
import db from '@/lib/prisma'

const database = vi.hoisted(() => ({
  url: process.env.ASSIGNMENT_TEST_DATABASE_URL,
  label: `lessonhub-assignment-tests-${process.pid}`,
  pool: null as Pool | null,
  auth: vi.fn(),
}))

vi.unmock('@/actions/lessonActions')
vi.mock('@/auth', () => ({ auth: database.auth }))
vi.mock('@/actions/adminActions', () => ({ getEmailTemplateByName: vi.fn() }))
vi.mock('@/actions/studentActions', () => ({ checkAndSendMilestoneEmail: vi.fn() }))
vi.mock('@/lib/email-templates.server', () => ({ sendEmail: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: vi.fn() }))
vi.mock('@/lib/prisma', async () => {
  const { PrismaClient } = await import('@prisma/client')
  const { PrismaPg } = await import('@prisma/adapter-pg')
  const { Pool } = await import('pg')
  database.pool = new Pool({ connectionString: database.url, application_name: database.label })
  return { default: new PrismaClient({ adapter: new PrismaPg(database.pool) }) }
})

const users: string[] = []
const lessons: string[] = []

async function fixture(totalPoints = 200, type: LessonType = LessonType.NEWS_ARTICLE) {
  const teacher = await db.user.create({ data: { email: `${randomUUID()}@example.test`, role: Role.TEACHER } })
  users.push(teacher.id)
  const student = await db.user.create({ data: { email: `${randomUUID()}@example.test`, totalPoints } })
  users.push(student.id)
  await db.teachersForStudent.create({ data: { studentId: student.id, teacherId: teacher.id } })
  const lesson = await db.lesson.create({
    data: {
      title: 'Concurrency regression fixture', teacherId: teacher.id, price: 10, type,
      newsArticleConfig: type === LessonType.NEWS_ARTICLE ? { create: { markdown: 'Alpha' } } : undefined,
    },
  })
  lessons.push(lesson.id)
  const assignment = await db.assignment.create({
    data: { studentId: student.id, lessonId: lesson.id, deadline: new Date(Date.now() + 86_400_000) },
  })
  return { teacher, student, lesson, assignment }
}

function studentRequest(action: typeof submitAssignment | typeof tapWord, assignmentId: string, body: object) {
  return action(new NextRequest('http://localhost/assignments', { method: 'POST', body: JSON.stringify(body) }), {
    params: Promise.resolve({ assignmentId }),
  })
}

function dashboardReassign(lessonId: string, studentId: string, startDate: Date, deadline: Date | string) {
  return editAssignments(new Request('http://localhost/api/assignments', {
    method: 'PATCH',
    body: JSON.stringify({
      lessonId, studentIdsToReassign: [{ studentId, startDate, deadline }], notificationOption: 'none',
    }),
  }))
}

async function race<T, U>(table: 'Assignment' | 'User', id: string, first: () => Promise<T>, second: () => Promise<U>) {
  const pool = database.pool
  if (!pool) throw new Error('Test PostgreSQL pool is unavailable')
  const blocker = await pool.connect()
  const waiting = (count: number) => vi.waitFor(async () => {
    const { rows } = await pool.query<{ count: number }>(`
      SELECT count(*)::int AS count FROM pg_stat_activity
      WHERE application_name = $1 AND wait_event_type = 'Lock'
    `, [database.label])
    expect(rows[0].count).toBeGreaterThanOrEqual(count)
  }, { timeout: 2_500, interval: 20 })

  let firstResult: Promise<T> | undefined
  let secondResult: Promise<U> | undefined
  try {
    await blocker.query('BEGIN')
    await blocker.query(`SELECT id FROM "${table}" WHERE id = $1 FOR NO KEY UPDATE`, [id])
    firstResult = first()
    await waiting(1)
    secondResult = second()
    await waiting(2)
  } finally {
    try {
      await blocker.query('ROLLBACK')
    } finally {
      blocker.release()
      await Promise.allSettled([firstResult, secondResult])
    }
  }
  return Promise.all([firstResult, secondResult])
}

// Set ASSIGNMENT_TEST_DATABASE_URL to a disposable PostgreSQL database with the Prisma schema applied.
describe.skipIf(!database.url)('concurrent assignment requests in PostgreSQL', () => {
  afterAll(async () => {
    try {
      await db.lesson.deleteMany({ where: { id: { in: lessons } } })
      await db.user.deleteMany({ where: { id: { in: users } } })
    } finally {
      await db.$disconnect()
      await database.pool?.end()
    }
  })

  it('completes two concurrent submissions once and records one penalty', async () => {
    const { student, assignment } = await fixture()
    database.auth.mockResolvedValue({ user: student })
    const submit = () => studentRequest(submitAssignment, assignment.id, { rating: 4 })

    const responses = await race('Assignment', assignment.id, submit, submit)

    expect(responses.map(({ status }) => status)).toEqual([200, 400])
    expect(await db.assignment.findUnique({ where: { id: assignment.id } })).toMatchObject({ status: 'COMPLETED', rating: 4 })
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: 195 })
    const ledger = await db.pointTransaction.findMany({ where: { assignmentId: assignment.id } })
    expect(ledger).toMatchObject([{ points: -5, reason: 'NEWS_ARTICLE_TAP' }])
    expect(ledger[0].amountEuro?.toNumber()).toBe(-0.05)
  })

  it.each([true, false])('uses lock order for a tap racing submission (tap first: %s)', async (tapFirst) => {
    const { student, assignment } = await fixture()
    database.auth.mockResolvedValue({ user: student })
    const tap = () => studentRequest(tapWord, assignment.id, { word: 'Alpha' })
    const submit = () => studentRequest(submitAssignment, assignment.id, {})

    const responses = await race('Assignment', assignment.id, tapFirst ? tap : submit, tapFirst ? submit : tap)

    expect(responses.map(({ status }) => status)).toEqual(tapFirst ? [200, 200] : [200, 400])
    const ledger = await db.pointTransaction.findMany({ where: { assignmentId: assignment.id }, orderBy: { points: 'asc' } })
    expect(ledger.map(({ points }) => points)).toEqual(tapFirst ? [-2000, 50] : [-5])
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: tapFirst ? -1750 : 195 })
    expect(await db.assignment.findUnique({ where: { id: assignment.id } })).toMatchObject({
      status: 'COMPLETED', newsArticleTapCount: tapFirst ? 1 : 0,
    })
  })

  it('awards the repeat rate for the second simultaneous tap of the same word', async () => {
    const { student, assignment } = await fixture()
    database.auth.mockResolvedValue({ user: student })
    const tap = () => studentRequest(tapWord, assignment.id, { word: 'Alpha' })

    const responses = await race('Assignment', assignment.id, tap, tap)

    expect(responses.map(({ status }) => status)).toEqual([200, 200])
    const results = await Promise.all(responses.map((response) => response.json()))
    expect(results).toMatchObject([{ tapCount: 1, pointsDelta: 50 }, { tapCount: 2, pointsDelta: 5 }])
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: 255 })
  })

  it('reverses grade and article points once across dashboard and automation reassignment', async () => {
    const { teacher, student, lesson, assignment } = await fixture(-1710)
    database.auth.mockResolvedValue({ user: teacher })
    await db.assignment.update({
      where: { id: assignment.id },
      data: { pointsAwarded: 30, newsArticleTapCount: 1, status: AssignmentStatus.GRADED, score: 3 },
    })
    await db.pointTransaction.createMany({ data: [
      { points: 30, reason: PointReason.ASSIGNMENT_GRADED },
      { points: 50, reason: PointReason.NEWS_ARTICLE_TAP, amountEuro: 0.5 },
      { points: -2000, reason: PointReason.NEWS_ARTICLE_TAP, amountEuro: -20 },
      { points: 20, reason: PointReason.BADGE_BONUS },
      { points: -10, reason: PointReason.MANUAL_ADJUSTMENT },
    ].map((entry) => ({ ...entry, userId: student.id, assignmentId: assignment.id })) })
    const startDate = new Date()

    const [dashboard, automation] = await race('Assignment', assignment.id,
      () => dashboardReassign(lesson.id, student.id, startDate, assignment.deadline),
      () => applyAutomationAssignments({
        lessonId: lesson.id, lessonTitle: lesson.title, teacher,
        assignment: {
          studentIds: [student.id], classIds: [], startDate, deadline: assignment.deadline,
          reassignExisting: true, notificationOption: 'none',
        },
      }),
    )

    expect(dashboard.status).toBe(200)
    expect(automation).toMatchObject({ ok: true, reassignedCount: 1 })
    expect(await db.assignment.findUnique({ where: { id: assignment.id } })).toMatchObject({
      status: 'PENDING', pointsAwarded: 0, newsArticleTapCount: 0, score: null,
    })
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: 210 })
    const ledger = await db.pointTransaction.findMany({ where: { assignmentId: assignment.id }, orderBy: { points: 'asc' } })
    expect(ledger.map(({ reason }) => reason)).toEqual([PointReason.MANUAL_ADJUSTMENT, PointReason.BADGE_BONUS])
  })

  it('keeps a tap award when a different lesson is reassigned for the same student', async () => {
    const { teacher, student, assignment: article } = await fixture(230)
    const lesson = await db.lesson.create({ data: { teacherId: teacher.id, title: 'Another lesson' } })
    lessons.push(lesson.id)
    const graded = await db.assignment.create({
      data: {
        lessonId: lesson.id, studentId: student.id, deadline: article.deadline,
        pointsAwarded: 30, status: AssignmentStatus.GRADED,
      },
    })
    await db.pointTransaction.create({
      data: { assignmentId: graded.id, userId: student.id, reason: PointReason.ASSIGNMENT_GRADED, points: 30 },
    })
    database.auth.mockResolvedValue({ user: student })

    const [tap, reassignment] = await race('User', student.id,
      () => studentRequest(tapWord, article.id, { word: 'Alpha' }),
      () => applyAutomationAssignments({
        lessonId: lesson.id, lessonTitle: lesson.title, teacher,
        assignment: {
          studentIds: [student.id], classIds: [], startDate: new Date(), deadline: article.deadline,
          reassignExisting: true, notificationOption: 'none',
        },
      }),
    )

    expect(tap.status).toBe(200)
    expect(reassignment).toMatchObject({ ok: true, reassignedCount: 1 })
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: 250 })
    expect(await db.pointTransaction.findMany({ where: { userId: student.id } }))
      .toMatchObject([{ assignmentId: article.id, points: 50 }])
  })

  it('grades from the reset award when reassignment wins the lock', async () => {
    const { teacher, student, lesson, assignment } = await fixture(230, LessonType.STANDARD)
    database.auth.mockResolvedValue({ user: teacher })
    await db.assignment.update({
      where: { id: assignment.id }, data: { pointsAwarded: 30, status: AssignmentStatus.GRADED, score: 3 },
    })
    await db.pointTransaction.create({
      data: { assignmentId: assignment.id, userId: student.id, reason: PointReason.ASSIGNMENT_GRADED, points: 30 },
    })

    const [reassignment, grade] = await race('Assignment', assignment.id,
      () => dashboardReassign(lesson.id, student.id, new Date(), assignment.deadline),
      () => gradeAssignment(assignment.id, { score: 6, teacherComments: '' }),
    )

    expect(reassignment.status).toBe(200)
    expect(grade.success).toBe(true)
    const updated = await db.assignment.findUniqueOrThrow({ where: { id: assignment.id } })
    expect(updated).toMatchObject({ status: 'GRADED', score: 6 })
    expect(updated.pointsAwarded).toBeGreaterThan(0)
    const ledger = await db.pointTransaction.findMany({ where: { assignmentId: assignment.id } })
    const badgePoints = ledger.filter(({ reason }) => reason === PointReason.BADGE_BONUS).reduce((sum, row) => sum + row.points, 0)
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: 200 + updated.pointsAwarded + badgePoints })
    expect(ledger.filter(({ reason }) => reason === PointReason.ASSIGNMENT_GRADED)).toMatchObject([{ points: updated.pointsAwarded }])
  })

  it('rolls back the balance and ledger when the assignment reset fails', async () => {
    const { teacher, student, lesson, assignment } = await fixture(230, LessonType.STANDARD)
    database.auth.mockResolvedValue({ user: teacher })
    await db.assignment.update({
      where: { id: assignment.id }, data: { pointsAwarded: 30, status: AssignmentStatus.GRADED, score: 3 },
    })
    await db.pointTransaction.create({
      data: { assignmentId: assignment.id, userId: student.id, reason: PointReason.ASSIGNMENT_GRADED, points: 30 },
    })
    const report = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const response = await dashboardReassign(lesson.id, student.id, new Date(), 'invalid')
      expect(response.status).toBe(500)
    } finally {
      report.mockRestore()
    }

    expect(await db.assignment.findUnique({ where: { id: assignment.id } })).toMatchObject({ status: 'GRADED', pointsAwarded: 30, score: 3 })
    expect(await db.user.findUnique({ where: { id: student.id } })).toMatchObject({ totalPoints: 230 })
    expect(await db.pointTransaction.findMany({ where: { assignmentId: assignment.id } })).toMatchObject([{ points: 30 }])
  })
})
