// file: src/app/api/assignments/route.tsx
import { auth } from "@/auth";
import { AssignmentStatus, Prisma, Role } from "@prisma/client";
import prisma from "@/lib/prisma";
import { createButton } from "@/lib/email-templates";
import { sendEmail } from "@/lib/email-templates.server";
import { getImmediateStartStudentIds } from "@/lib/assignmentNotifications";
import { lockTeacherLesson } from "@/lib/teacherLessonLock";

type AssignmentRequestPayload = {
  studentId: string;
  deadline: string;
  startDate: string;
};

const notificationRelations = {
  student: { select: { email: true, name: true, timeZone: true } },
  lesson: { select: { title: true, teacher: { select: { name: true } } } },
} satisfies Prisma.AssignmentInclude;

type AssignmentNotification = {
  assignment: Prisma.AssignmentGetPayload<{ include: typeof notificationRelations }>;
  clearStartNotification: boolean;
};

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

export async function PATCH(req: Request) {
  const session = await auth();
  const teacherId = session?.user?.id;
  if (!teacherId || session.user.role !== Role.TEACHER) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const {
      lessonId,
      studentIdsToAssign,
      studentIdsToUpdate,
      studentIdsToReassign,
      studentIdsToUnassign,
      notificationOption,
    } = await req.json();

    if (typeof lessonId !== "string" || !lessonId) {
      return Response.json({ error: "Lesson ID is required" }, { status: 400 });
    }

    const assignmentsToAssign: AssignmentRequestPayload[] = Array.isArray(studentIdsToAssign) ? studentIdsToAssign : [];
    const assignmentsToUpdate: AssignmentRequestPayload[] = Array.isArray(studentIdsToUpdate) ? studentIdsToUpdate : [];
    const assignmentsToReassign: AssignmentRequestPayload[] = Array.isArray(studentIdsToReassign) ? studentIdsToReassign : [];
    const studentsToUnassign: string[] = Array.isArray(studentIdsToUnassign) ? studentIdsToUnassign : [];

    if (assignmentsToAssign.some((item) => typeof item?.studentId !== 'string' || !item.studentId)) {
      return Response.json({ error: "A student ID is required for each new assignment." }, { status: 400 });
    }

    const notifyOnStartDate = notificationOption === 'on_start_date';
    const notifyImmediately = notificationOption === 'immediate';
    const disableStartNotifications = notificationOption === 'none';

    const result = await prisma.$transaction(async (tx) => {
      if (!(await lockTeacherLesson(tx, lessonId, teacherId))) {
        return { ok: false, error: 'Lesson not found.', status: 404 } as const;
      }

      const newStudentIds = [...new Set(assignmentsToAssign.map(({ studentId }) => studentId))];
      if (newStudentIds.length > 0) {
        const eligibleRecipients = await tx.$queryRaw<{ studentId: string }[]>`
          SELECT roster."studentId"
          FROM "TeachersForStudent" roster
          JOIN "User" student ON student.id = roster."studentId"
          WHERE roster."teacherId" = ${teacherId}
            AND roster."studentId" IN (${Prisma.join(newStudentIds)})
            AND student.role = 'STUDENT'
            AND NOT student."isTakingBreak"
          FOR KEY SHARE OF roster
        `;
        if (eligibleRecipients.length !== newStudentIds.length) {
          return { ok: false, error: 'New assignments can only go to students on your active roster.', status: 400 } as const;
        }
      }

      const now = new Date();
      const notifications: AssignmentNotification[] = [];

      if (studentsToUnassign.length > 0) {
        await tx.assignment.deleteMany({ where: { lessonId, studentId: { in: studentsToUnassign } } });
      }

      if (assignmentsToAssign.length > 0) {
        const data = assignmentsToAssign.map((item) => {
          const deadline = new Date(item.deadline);
          return {
            lessonId,
            studentId: item.studentId,
            deadline,
            originalDeadline: deadline,
            startDate: new Date(item.startDate),
            notifyOnStartDate,
          };
        });
        await tx.assignment.createMany({ data });

        const recipients = notifyImmediately
          ? newStudentIds
          : notifyOnStartDate ? getImmediateStartStudentIds(data, now) : [];
        if (recipients.length > 0) {
          const created = await tx.assignment.findMany({
            where: { lessonId, studentId: { in: recipients } },
            include: notificationRelations,
          });
          for (const assignment of created) {
            notifications.push({ assignment, clearStartNotification: notifyOnStartDate });
          }
        }
      }

      for (const item of assignmentsToReassign) {
        const where = { lessonId_studentId: { lessonId, studentId: item.studentId } };
        const existing = await tx.assignment.findUnique({
          where,
          select: { id: true, studentId: true, pointsAwarded: true, student: { select: { totalPoints: true } } },
        });
        if (!existing) continue;

        const pointsToRemove = existing.pointsAwarded ?? 0;
        if (pointsToRemove > 0) {
          const currentTotal = existing.student?.totalPoints ?? 0;
          await tx.user.update({
            where: { id: existing.studentId },
            data: { totalPoints: Math.max(0, currentTotal - pointsToRemove) },
          });
          await tx.pointTransaction.deleteMany({ where: { assignmentId: existing.id } });
        }

        const reassigned = await tx.assignment.update({
          where,
          data: {
            assignedAt: now,
            startDate: new Date(item.startDate),
            deadline: new Date(item.deadline),
            originalDeadline: new Date(item.deadline),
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
          },
          include: notificationRelations,
        });
        if (notifyImmediately || (reassigned.notifyOnStartDate && reassigned.startDate <= now)) {
          notifications.push({ assignment: reassigned, clearStartNotification: reassigned.notifyOnStartDate });
        }
      }

      if (assignmentsToUpdate.length > 0) {
        const existing = await tx.assignment.findMany({
          where: { lessonId, studentId: { in: assignmentsToUpdate.map(({ studentId }) => studentId) } },
          select: { studentId: true, notifyOnStartDate: true, deadline: true, originalDeadline: true },
        });
        const stateByStudent = new Map(existing.map((assignment) => [assignment.studentId, assignment]));

        for (const item of assignmentsToUpdate) {
          const previous = stateByStudent.get(item.studentId);
          const deadline = new Date(item.deadline);
          const originalDeadline = previous?.originalDeadline
            ?? (previous && deadline.getTime() !== previous.deadline.getTime() ? previous.deadline : undefined);
          const updated = await tx.assignment.update({
            where: { lessonId_studentId: { lessonId, studentId: item.studentId } },
            data: {
              deadline,
              startDate: new Date(item.startDate),
              originalDeadline,
              notifyOnStartDate: notifyOnStartDate || (!disableStartNotifications && (previous?.notifyOnStartDate ?? false)),
            },
            include: notificationRelations,
          });
          if (updated.notifyOnStartDate && updated.startDate <= now) {
            notifications.push({ assignment: updated, clearStartNotification: true });
          }
        }
      }

      return { ok: true, notifications } as const;
    }, { timeout: 30_000 });

    if (!result.ok) {
      return Response.json({ error: result.error }, { status: result.status });
    }

    const sentStartNotifications: { id: string; startDate: Date; assignedAt: Date }[] = [];
    for (const { assignment, clearStartNotification } of result.notifications) {
      const { student, lesson } = assignment;
      if (!student.email) continue;

      await sendEmail({
        to: student.email,
        templateName: 'new_assignment',
        data: {
          studentName: student.name || 'student',
          teacherName: lesson.teacher?.name || 'Your Teacher',
          lessonTitle: lesson.title,
          deadline: formatDeadline(assignment.deadline, student.timeZone),
          button: createButton('Start Lesson', `${process.env.AUTH_URL}/assignments/${assignment.id}`),
        },
      });
      if (clearStartNotification) {
        sentStartNotifications.push({ id: assignment.id, startDate: assignment.startDate, assignedAt: assignment.assignedAt });
      }
    }

    if (sentStartNotifications.length > 0) {
      await prisma.$transaction(async (tx) => {
        if (!(await lockTeacherLesson(tx, lessonId, teacherId))) return;
        await tx.assignment.updateMany({
          where: { lessonId, notifyOnStartDate: true, OR: sentStartNotifications },
          data: { notifyOnStartDate: false },
        });
      });
    }

    return Response.json({ success: true });
  } catch (error) {
    console.error("Failed to update assignments:", error);
    return Response.json({ error: "An internal server error occurred" }, { status: 500 });
  }
}
