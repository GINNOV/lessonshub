import { beforeEach, describe, expect, it, vi } from "vitest";
import { Role } from "@prisma/client";
import { assignStudentsToTeacher, reassignLesson, updateUserRole } from "./adminActions";

const { auth, updateLesson, updateUser, transaction, deleteStudents, createStudents, revalidateAdminLessonViews, revalidateAdminUserViews, revalidatePath } = vi.hoisted(() => ({
  auth: vi.fn(),
  updateLesson: vi.fn(),
  updateUser: vi.fn(),
  transaction: vi.fn(),
  deleteStudents: vi.fn(),
  createStudents: vi.fn(),
  revalidateAdminLessonViews: vi.fn(),
  revalidateAdminUserViews: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/prisma", () => ({
  default: { lesson: { update: updateLesson }, user: { update: updateUser }, $transaction: transaction },
}));
vi.mock("@/lib/cache-tags", () => ({ revalidateAdminLessonViews, revalidateAdminUserViews }));
vi.mock("@/lib/dailyLessonAutomation", () => ({ runDailyLessonAutomations: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath, unstable_cache: vi.fn() }));

const unauthorizedSessions = [
  { name: "signed-out caller", session: null },
  { name: "teacher without admin access", session: { user: { id: "teacher-a", role: Role.TEACHER } } },
];

const authorizedUsers = [
  { id: "admin-a", role: Role.ADMIN },
  { id: "teacher-admin-a", role: Role.TEACHER, hasAdminPortalAccess: true },
];

beforeEach(() => vi.resetAllMocks());

describe("updateUserRole", () => {
  it.each(unauthorizedSessions)("rejects a $name before changing a role", async ({ session }) => {
    auth.mockResolvedValue(session);

    expect(await updateUserRole("user-a", Role.TEACHER)).toEqual({ success: false, error: "Unauthorized" });
    expect(updateUser).not.toHaveBeenCalled();
    expect(revalidateAdminUserViews).not.toHaveBeenCalled();
  });

  it.each(authorizedUsers)("lets an authorized $role update a user's role", async (user) => {
    auth.mockResolvedValue({ user });

    expect(await updateUserRole("user-a", Role.TEACHER)).toEqual({ success: true });
    expect(updateUser).toHaveBeenCalledWith({ where: { id: "user-a" }, data: { role: Role.TEACHER } });
    expect(revalidateAdminUserViews).toHaveBeenCalledWith("user-a");
  });
});

describe("assignStudentsToTeacher", () => {
  beforeEach(() => {
    transaction.mockImplementation((work) => work({
      teachersForStudent: { deleteMany: deleteStudents, createMany: createStudents },
    }));
  });

  it.each(unauthorizedSessions)("rejects a $name before replacing the roster", async ({ session }) => {
    auth.mockResolvedValue(session);

    expect(await assignStudentsToTeacher("teacher-a", ["student-a"])).toEqual({ success: false, error: "Unauthorized" });
    expect(transaction).not.toHaveBeenCalled();
    expect(deleteStudents).not.toHaveBeenCalled();
    expect(createStudents).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(authorizedUsers)("lets an authorized $role replace a teacher's roster", async (user) => {
    auth.mockResolvedValue({ user });

    expect(await assignStudentsToTeacher("teacher-a", ["student-a"])).toEqual({ success: true });
    expect(transaction).toHaveBeenCalledOnce();
    expect(deleteStudents).toHaveBeenCalledWith({ where: { teacherId: "teacher-a" } });
    expect(createStudents).toHaveBeenCalledWith({ data: [{ teacherId: "teacher-a", studentId: "student-a" }] });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/teachers/teacher-a");
  });

  it("lets an admin clear a teacher's roster", async () => {
    auth.mockResolvedValue({ user: authorizedUsers[0] });

    expect(await assignStudentsToTeacher("teacher-a", [])).toEqual({ success: true });
    expect(deleteStudents).toHaveBeenCalledWith({ where: { teacherId: "teacher-a" } });
    expect(createStudents).not.toHaveBeenCalled();
  });
});

describe("reassignLesson", () => {
  it.each([null, { user: { id: "teacher-a", role: "TEACHER" } }])(
    "rejects a caller without admin privileges before changing the owner",
    async (session) => {
      auth.mockResolvedValue(session);

      expect(await reassignLesson("lesson-a", "teacher-b")).toEqual({ success: false, error: "Unauthorized" });
      expect(updateLesson).not.toHaveBeenCalled();
      expect(revalidateAdminLessonViews).not.toHaveBeenCalled();
    },
  );

  it.each([
    { role: "ADMIN", lessonOwner: "teacher-b" },
    { role: "TEACHER", hasAdminPortalAccess: true, lessonOwner: null },
  ])("lets an authorized $role manage lesson ownership", async ({ lessonOwner, ...admin }) => {
    auth.mockResolvedValue({ user: { id: "admin-actor", ...admin } });

    expect(await reassignLesson("lesson-a", lessonOwner)).toEqual({ success: true });
    expect(updateLesson).toHaveBeenCalledWith({ where: { id: "lesson-a" }, data: { teacherId: lessonOwner } });
    expect(revalidateAdminLessonViews).toHaveBeenCalledOnce();
  });
});
