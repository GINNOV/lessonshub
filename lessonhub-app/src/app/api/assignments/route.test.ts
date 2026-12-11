import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const { findLesson, createAssignments, deleteAssignments, transaction, sendEmail } = vi.hoisted(() => ({
  findLesson: vi.fn(),
  createAssignments: vi.fn(),
  deleteAssignments: vi.fn(),
  transaction: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: async () => ({ user: { id: "teacher-a", role: "TEACHER" } }),
}));
vi.mock("@/lib/prisma", () => ({
  default: {
    lesson: { findUnique: findLesson },
    assignment: { createMany: createAssignments, deleteMany: deleteAssignments },
    $transaction: transaction,
  },
}));
vi.mock("@/lib/email-templates.server", () => ({ sendEmail }));

function makeRequest(lessonId: unknown) {
  return new Request("http://localhost/api/assignments", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      lessonId,
      studentIdsToAssign: [{
        studentId: "new-student",
        startDate: "2026-12-11T09:00:00Z",
        deadline: "2026-12-12T09:00:00Z",
      }],
      studentIdsToUnassign: ["previous-student"],
      notificationOption: "none",
    }),
  });
}

describe("assignment PATCH ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findLesson.mockImplementation(async ({ where }) => {
      const owners: Record<string, string> = { "own-lesson": "teacher-a", "another-lesson": "teacher-b" };
      return owners[where.id] === where.teacherId ? { id: where.id } : null;
    });
    createAssignments.mockResolvedValue({ count: 1 });
    deleteAssignments.mockResolvedValue({ count: 1 });
  });

  it.each(["another-lesson", "missing-lesson"])("returns 404 without side effects for %s", async (lessonId) => {
    const response = await PATCH(makeRequest(lessonId));

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "Lesson not found." });
    expect(findLesson).toHaveBeenCalledWith({ where: { id: lessonId, teacherId: "teacher-a" }, select: { id: true } });
    expect(createAssignments).not.toHaveBeenCalled();
    expect(deleteAssignments).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("rejects a non-string lesson ID before querying Prisma", async () => {
    const response = await PATCH(makeRequest(123));

    expect(response.status).toBe(400);
    expect(findLesson).not.toHaveBeenCalled();
  });

  it("saves assignment changes for the lesson owner", async () => {
    const response = await PATCH(makeRequest("own-lesson"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(deleteAssignments).toHaveBeenCalledWith({
      where: { lessonId: "own-lesson", studentId: { in: ["previous-student"] } },
    });
    expect(createAssignments).toHaveBeenCalledWith({ data: [{
      lessonId: "own-lesson",
      studentId: "new-student",
      startDate: new Date("2026-12-11T09:00:00Z"),
      deadline: new Date("2026-12-12T09:00:00Z"),
      originalDeadline: new Date("2026-12-12T09:00:00Z"),
      notifyOnStartDate: false,
    }] });
  });
});
