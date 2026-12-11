import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const { tx, transaction, sendEmail, reassignAssignment } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    lesson: { findUniqueOrThrow: vi.fn() },
    assignment: {
      create: vi.fn(),
      deleteMany: vi.fn(),
      findMany: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  transaction: vi.fn(),
  sendEmail: vi.fn(),
  reassignAssignment: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: async () => ({ user: { id: "teacher-a", role: "TEACHER" } }),
}));
vi.mock("@/lib/prisma", () => ({ default: { $transaction: transaction } }));
vi.mock("@/lib/email-templates.server", () => ({ sendEmail }));
vi.mock("@/lib/cache-tags", () => ({ revalidateStudentAssignmentViews: vi.fn() }));
vi.mock("@/lib/reassignAssignment", () => ({ reassignAssignment }));

const startDate = "2026-12-11T09:00:00Z";
const deadline = "2026-12-12T09:00:00Z";
const newAssignment = { studentId: "new-student", startDate, deadline };
const createdAssignment = {
  id: "new-assignment",
  studentId: newAssignment.studentId,
  startDate: new Date(startDate),
  deadline: new Date(deadline),
  assignedAt: new Date(startDate),
  notifyOnStartDate: false,
  student: { email: "student@example.test", name: "Student", timeZone: "UTC" },
};

function makeRequest(lessonId: unknown, changes: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/assignments", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lessonId,
      studentIdsToAssign: [newAssignment],
      studentIdsToUnassign: ["previous-student"],
      notificationOption: "none",
      ...changes,
    }),
  });
}

describe("assignment PATCH ownership", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    transaction.mockImplementation((work) => work(tx));
    tx.$queryRaw.mockResolvedValueOnce([{ id: "own-lesson" }]);
    tx.$queryRaw.mockResolvedValueOnce([{ studentId: "new-student" }]);
    tx.lesson.findUniqueOrThrow.mockResolvedValue({ title: "Lesson" });
    tx.assignment.findMany.mockResolvedValue([]);
    tx.assignment.create.mockResolvedValue(createdAssignment);
    sendEmail.mockResolvedValue(true);
    tx.assignment.deleteMany.mockResolvedValue({ count: 1 });
  });

  it.each(["another-lesson", "missing-lesson", "transferred-lesson"])("returns 404 without side effects for %s", async (lessonId) => {
    tx.$queryRaw.mockReset().mockResolvedValueOnce([]);

    const response = await PATCH(makeRequest(lessonId));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Lesson not found." });
    expect(transaction).toHaveBeenCalledTimes(1);
    const [sql, id, teacher] = tx.$queryRaw.mock.calls[0];
    expect(sql.join("?")).toContain('WHERE id = ? AND "teacherId" = ?\n    FOR NO KEY UPDATE');
    expect([id, teacher]).toEqual([lessonId, "teacher-a"]);
    expect(tx.assignment.create).not.toHaveBeenCalled();
    expect(tx.assignment.deleteMany).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("rejects a non-string lesson ID before starting a transaction", async () => {
    const response = await PATCH(makeRequest(123));

    expect(response.status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects an invalid new student ID before starting a transaction", async () => {
    const response = await PATCH(makeRequest("own-lesson", {
      studentIdsToAssign: [{ ...newAssignment, studentId: 123 }],
    }));

    expect(response.status).toBe(400);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("rejects the whole batch when any new recipient is outside the teacher's active roster", async () => {
    const response = await PATCH(makeRequest("own-lesson", {
      studentIdsToAssign: [newAssignment, { ...newAssignment, studentId: "unlisted-student" }],
      studentIdsToUpdate: [{ ...newAssignment, studentId: "existing-student" }],
      studentIdsToReassign: [{ ...newAssignment, studentId: "reset-student" }],
      notificationOption: "immediate",
    }));

    expect(response.status).toBe(403);
    const [sql, teacher, students] = tx.$queryRaw.mock.calls[1];
    expect(sql.join("?")).toContain('roster."teacherId" = ?');
    expect(sql.join("?")).toContain('FOR KEY SHARE OF roster');
    expect(sql.join("?")).toContain('AND NOT student."isSuspended"');
    expect(teacher).toBe("teacher-a");
    expect(students.values).toEqual(["new-student", "unlisted-student"]);
    expect(tx.assignment.deleteMany).not.toHaveBeenCalled();
    expect(tx.assignment.create).not.toHaveBeenCalled();
    expect(tx.assignment.update).not.toHaveBeenCalled();
    expect(reassignAssignment).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("saves assignment changes for the lesson owner after checking the roster", async () => {
    const response = await PATCH(makeRequest("own-lesson"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(tx.$queryRaw.mock.invocationCallOrder[1]).toBeLessThan(tx.assignment.deleteMany.mock.invocationCallOrder[0]);
    expect(tx.assignment.deleteMany).toHaveBeenCalledWith({
      where: { lessonId: "own-lesson", studentId: { in: ["previous-student"] } },
    });
    expect(tx.assignment.create).toHaveBeenCalledWith(expect.objectContaining({ data: {
      lessonId: "own-lesson",
      studentId: "new-student",
      startDate: new Date(startDate),
      deadline: new Date(deadline),
      originalDeadline: new Date(deadline),
      notifyOnStartDate: false,
    } }));
  });

  it("lets the owner update and reassign existing students without a current roster link", async () => {
    tx.assignment.findMany.mockResolvedValue([
      { id: "existing-a", studentId: "past-student-a", pointsAwarded: 0 },
      { id: "existing-b", studentId: "past-student-b", pointsAwarded: 0 },
    ]);
    tx.assignment.update.mockResolvedValue(createdAssignment);
    tx.assignment.findUniqueOrThrow.mockResolvedValue(createdAssignment);
    reassignAssignment.mockResolvedValue({ id: "existing-b" });

    const response = await PATCH(makeRequest("own-lesson", {
      studentIdsToAssign: [],
      studentIdsToUpdate: [{ ...newAssignment, studentId: "past-student-a" }],
      studentIdsToReassign: [{ ...newAssignment, studentId: "past-student-b" }],
    }));

    expect(response.status).toBe(200);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(tx.assignment.update).toHaveBeenCalledOnce();
    expect(tx.assignment.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { lessonId_studentId: { lessonId: "own-lesson", studentId: "past-student-a" } },
    }));
    expect(reassignAssignment).toHaveBeenCalledWith(tx, expect.objectContaining({
      lessonId: "own-lesson", studentId: "past-student-b",
    }));
  });

  it.each([{ stillOwner: true }, { stillOwner: false }])("sends start notifications after commit and checks ownership before clearing the flag ($stillOwner)", async ({ stillOwner }) => {
    const assignment = { ...createdAssignment, startDate: new Date(0), notifyOnStartDate: true };
    tx.assignment.create.mockResolvedValue(assignment);
    tx.$queryRaw.mockResolvedValueOnce(stillOwner ? [{ id: "own-lesson" }] : []);
    transaction.mockImplementationOnce(async (work) => {
      const result = await work(tx);
      expect(sendEmail).not.toHaveBeenCalled();
      return result;
    });

    const response = await PATCH(makeRequest("own-lesson", {
      studentIdsToAssign: [{ ...newAssignment, startDate: assignment.startDate.toISOString() }],
      notificationOption: "on_start_date",
    }));

    expect(response.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "student@example.test" }));
    expect(transaction).toHaveBeenCalledTimes(2);
    if (stillOwner) {
      expect(tx.assignment.updateMany).toHaveBeenCalledWith({
        where: {
          lessonId: "own-lesson",
          notifyOnStartDate: true,
          OR: [{ id: assignment.id, startDate: assignment.startDate, assignedAt: assignment.assignedAt }],
        },
        data: { notifyOnStartDate: false },
      });
    } else {
      expect(tx.assignment.updateMany).not.toHaveBeenCalled();
    }
  });

  it("keeps the start notification scheduled when email delivery fails", async () => {
    const assignment = { ...createdAssignment, startDate: new Date(0), notifyOnStartDate: true };
    tx.assignment.create.mockResolvedValue(assignment);
    sendEmail.mockResolvedValue(false);

    const response = await PATCH(makeRequest("own-lesson", {
      studentIdsToAssign: [{ ...newAssignment, startDate: assignment.startDate.toISOString() }],
      notificationOption: "on_start_date",
    }));

    expect(response.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledOnce();
    expect(transaction).toHaveBeenCalledOnce();
    expect(tx.assignment.updateMany).not.toHaveBeenCalled();
  });
});
