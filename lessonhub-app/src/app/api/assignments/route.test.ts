import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const { tx, transaction, sendEmail, reassignAssignment } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    assignment: {
      createMany: vi.fn(),
      deleteMany: vi.fn(),
      findMany: vi.fn(),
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
vi.mock("@/lib/reassignAssignment", () => ({ reassignAssignment }));

const startDate = "2026-12-11T09:00:00Z";
const deadline = "2026-12-12T09:00:00Z";
const newAssignment = { studentId: "new-student", startDate, deadline };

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
    tx.assignment.createMany.mockResolvedValue({ count: 1 });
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
    expect(tx.assignment.createMany).not.toHaveBeenCalled();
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
      studentIdsToUpdate: [newAssignment],
      studentIdsToReassign: [newAssignment],
      notificationOption: "immediate",
    }));

    expect(response.status).toBe(400);
    const [sql, teacher, students] = tx.$queryRaw.mock.calls[1];
    expect(sql.join("?")).toContain('roster."teacherId" = ?');
    expect(sql.join("?")).toContain('FOR KEY SHARE OF roster');
    expect(teacher).toBe("teacher-a");
    expect(students.values).toEqual(["new-student", "unlisted-student"]);
    expect(tx.assignment.deleteMany).not.toHaveBeenCalled();
    expect(tx.assignment.createMany).not.toHaveBeenCalled();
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
    expect(tx.assignment.createMany).toHaveBeenCalledWith({ data: [{
      lessonId: "own-lesson",
      studentId: "new-student",
      startDate: new Date(startDate),
      deadline: new Date(deadline),
      originalDeadline: new Date(deadline),
      notifyOnStartDate: false,
    }] });
  });

  it("lets the owner update and reassign existing students without a current roster link", async () => {
    reassignAssignment.mockResolvedValue({ id: "existing", notifyOnStartDate: false });
    tx.assignment.findMany.mockResolvedValue([]);
    tx.assignment.update.mockResolvedValue({ notifyOnStartDate: false });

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
    const assignment = {
      id: "new-assignment",
      startDate: new Date(0),
      deadline: new Date(deadline),
      assignedAt: new Date(0),
      student: { email: "student@example.test", name: "Student", timeZone: "UTC" },
      lesson: { title: "Lesson", teacher: { name: "Teacher" } },
    };
    tx.assignment.findMany.mockResolvedValue([assignment]);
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
});
