import { auth } from '@/auth';
import { Prisma, Role } from '@prisma/client';
import prisma from '@/lib/prisma';
import { createButton } from '@/lib/email-templates';
import { sendEmail } from '@/lib/email-templates.server';
import { revalidateStudentAssignmentViews } from '@/lib/cache-tags';
import { lockTeacherLesson } from '@/lib/teacherLessonLock';
import { isAssignmentWriteConflict, runAssignmentTransaction } from '@/lib/assignment-lock';
import { reassignAssignment } from '@/lib/reassignAssignment';

const assignmentEmailFields = {
  id: true,
  studentId: true,
  startDate: true,
  assignedAt: true,
  deadline: true,
  notifyOnStartDate: true,
  student: { select: { name: true, email: true, timeZone: true } },
} satisfies Prisma.AssignmentSelect;

type AssignmentEmail = Prisma.AssignmentGetPayload<{ select: typeof assignmentEmailFields }>;

function readSchedules(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;

  const schedules: { studentId: string; startDate: Date; deadline: Date }[] = [];
  for (const entry of value) {
    if (!entry || typeof entry.studentId !== 'string' || !entry.studentId ||
        typeof entry.startDate !== 'string' || typeof entry.deadline !== 'string') return null;
    const startDate = new Date(entry.startDate);
    const deadline = new Date(entry.deadline);
    if (!(startDate <= deadline)) return null;
    schedules.push({ studentId: entry.studentId, startDate, deadline });
  }
  return schedules;
}

function formatDeadline(deadline: Date, timeZone?: string | null) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timeZone || undefined,
    }).format(deadline);
  } catch {
    return deadline.toLocaleString();
  }
}

export async function PATCH(request: Request) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.TEACHER) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const teacherId = session.user.id;

  const body = await request.json().catch(() => null);
  if (!body || typeof body.lessonId !== 'string' || !body.lessonId) {
    return Response.json({ error: 'Lesson ID is required.' }, { status: 400 });
  }
  const { lessonId, notificationOption } = body;
  const creates = readSchedules(body.studentIdsToAssign);
  const updates = readSchedules(body.studentIdsToUpdate);
  const resets = readSchedules(body.studentIdsToReassign);
  const removals: unknown = body.studentIdsToUnassign ?? [];
  if (!creates || !updates || !resets || !Array.isArray(removals) ||
      !removals.every(id => typeof id === 'string' && id.length > 0) ||
      (notificationOption !== undefined && !['immediate', 'none', 'on_start_date'].includes(notificationOption))) {
    return Response.json({ error: 'Invalid assignment schedule.' }, { status: 400 });
  }

  const scheduled = [...creates, ...updates, ...resets];
  const changeIds = [...scheduled.map(entry => entry.studentId), ...removals];
  if (new Set(changeIds).size !== changeIds.length) {
    return Response.json({ error: 'Each student can appear only once.' }, { status: 400 });
  }

  const notifyOnStartDate = notificationOption === 'on_start_date';
  const immediate = notificationOption === 'immediate';
  try {
    const result = await runAssignmentTransaction(async tx => {
      if (!(await lockTeacherLesson(tx, lessonId, teacherId))) {
        return { status: 404, error: 'Lesson not found.' } as const;
      }

      const newStudentIds = creates.map(entry => entry.studentId);
      if (newStudentIds.length) {
        const eligibleRecipients = await tx.$queryRaw<{ studentId: string }[]>`
          SELECT roster."studentId"
          FROM "TeachersForStudent" roster
          JOIN "User" student ON student.id = roster."studentId"
          WHERE roster."teacherId" = ${teacherId}
            AND roster."studentId" IN (${Prisma.join(newStudentIds)})
            AND student.role = 'STUDENT'
            AND NOT student."isTakingBreak"
            AND NOT student."isSuspended"
          FOR KEY SHARE OF roster
        `;
        if (eligibleRecipients.length !== newStudentIds.length) {
          return { status: 403, error: 'Some students are unavailable or outside your roster.' } as const;
        }
      }

      const lesson = await tx.lesson.findUniqueOrThrow({
        where: { id: lessonId },
        select: { title: true },
      });

      const previous = await tx.assignment.findMany({
        where: { lessonId, studentId: { in: changeIds } },
        select: {
          id: true, studentId: true, deadline: true, originalDeadline: true,
        },
      });
      const byStudent = new Map(previous.map(assignment => [assignment.studentId, assignment]));
      if (creates.some(entry => byStudent.has(entry.studentId)) ||
          [...updates, ...resets].some(entry => !byStudent.has(entry.studentId))) {
        return { status: 409, error: 'Assignments have changed. Reload and try again.' } as const;
      }

      if (removals.length) {
        await tx.assignment.deleteMany({ where: { lessonId, studentId: { in: removals } } });
      }
      const changed: { assignment: AssignmentEmail; notifyImmediately: boolean }[] = [];
      for (const entry of creates) {
        const assignment = await tx.assignment.create({
          data: { ...entry, lessonId, originalDeadline: entry.deadline, notifyOnStartDate },
          select: assignmentEmailFields,
        });
        changed.push({ assignment, notifyImmediately: immediate });
      }
      for (const { studentId, deadline, startDate } of updates) {
        const existing = byStudent.get(studentId);
        const assignment = await tx.assignment.update({
          where: { lessonId_studentId: { lessonId, studentId } },
          data: {
            deadline,
            startDate,
            originalDeadline: existing?.originalDeadline ?? existing?.deadline,
            notifyOnStartDate: notifyOnStartDate ? true : notificationOption === 'none' ? false : undefined,
          },
          select: assignmentEmailFields,
        });
        changed.push({ assignment, notifyImmediately: false });
      }
      for (const { studentId, deadline, startDate } of resets.sort((a, b) => a.studentId.localeCompare(b.studentId))) {
        const reassigned = await reassignAssignment(tx, {
          lessonId, studentId, assignedAt: new Date(), startDate, deadline, notifyOnStartDate,
        });
        if (!reassigned) continue;
        const assignment = await tx.assignment.findUniqueOrThrow({
          where: { id: reassigned.id },
          select: assignmentEmailFields,
        });
        changed.push({ assignment, notifyImmediately: immediate });
      }
      return { lesson, changed, removed: previous.filter(entry => removals.includes(entry.studentId)) };
    }, 30_000);

    if ('error' in result) return Response.json({ error: result.error }, { status: result.status });

    for (const { id, studentId } of result.removed) {
      revalidateStudentAssignmentViews({ assignmentId: id, studentId, lessonId, teacherId });
    }
    const sentStartNotifications: Pick<AssignmentEmail, 'id' | 'startDate' | 'assignedAt'>[] = [];
    for (const { assignment, notifyImmediately } of result.changed) {
      const { id, student, studentId, startDate, assignedAt, deadline } = assignment;
      revalidateStudentAssignmentViews({ assignmentId: id, studentId, lessonId, teacherId });
      const scheduledNow = assignment.notifyOnStartDate && startDate <= new Date();
      if (!student.email || (!notifyImmediately && !scheduledNow)) continue;

      const delivered = await sendEmail({
        to: student.email,
        templateName: 'new_assignment',
        data: {
          studentName: student.name || 'student',
          teacherName: session.user.name || 'Your Teacher',
          lessonTitle: result.lesson.title,
          deadline: formatDeadline(deadline, student.timeZone),
          button: createButton('Start Lesson', `${process.env.AUTH_URL}/assignments/${id}`),
        },
      });
      if (delivered && scheduledNow) sentStartNotifications.push({ id, startDate, assignedAt });
    }

    if (sentStartNotifications.length) {
      await prisma.$transaction(async tx => {
        if (!(await lockTeacherLesson(tx, lessonId, teacherId))) return;
        await tx.assignment.updateMany({
          where: { lessonId, notifyOnStartDate: true, OR: sentStartNotifications },
          data: { notifyOnStartDate: false },
        });
      });
    }

    return Response.json({ success: true });
  } catch (error) {
    if (isAssignmentWriteConflict(error) || (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
      return Response.json({ error: 'Assignments have changed. Reload and try again.' }, { status: 409 });
    }
    console.error('Failed to update assignments:', error);
    return Response.json({ error: 'An internal server error occurred' }, { status: 500 });
  }
}
