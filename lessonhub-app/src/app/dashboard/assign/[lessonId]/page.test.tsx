import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AssignPage from "./page";

const { findLesson, findAssignments, getStudents, getClasses } = vi.hoisted(() => ({
  findLesson: vi.fn(),
  findAssignments: vi.fn(),
  getStudents: vi.fn(),
  getClasses: vi.fn(),
}));

vi.mock("@/auth", () => ({
  auth: async () => ({ user: { id: "teacher-a", role: "TEACHER" } }),
}));
vi.mock("next/navigation", async (importOriginal) => importOriginal());
vi.mock("@/lib/prisma", () => ({
  default: { lesson: { findUnique: findLesson }, assignment: { findMany: findAssignments } },
}));
vi.mock("@/actions/lessonActions", () => ({ getStudentsWithStats: getStudents }));
vi.mock("@/actions/classActions", () => ({ getClassesForTeacher: getClasses }));
vi.mock("@/app/components/AssignLessonForm", () => ({
  default: () => <form aria-label="Assignment editor" />,
}));
vi.mock("@/app/components/LessonDifficultySelector", () => ({ LessonDifficultyIndicator: () => null }));
vi.mock("@/app/components/BackButton", () => ({ default: () => null }));

describe("assignment editor ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    findLesson.mockImplementation(async ({ where }) => {
      const owner = where.id === "own-lesson" ? "teacher-a" : "teacher-b";
      return where.teacherId === owner
        ? { id: where.id, title: "My lesson", price: { toNumber: () => 10 } }
        : null;
    });
    findAssignments.mockResolvedValue([]);
    getStudents.mockResolvedValue([]);
    getClasses.mockResolvedValue([]);
  });

  it("returns not found before loading editor data for another teacher's lesson", async () => {
    await expect(AssignPage({ params: Promise.resolve({ lessonId: "another-lesson" }) }))
      .rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });

    expect(findLesson).toHaveBeenCalledWith({ where: { id: "another-lesson", teacherId: "teacher-a" } });
    expect(findAssignments).not.toHaveBeenCalled();
    expect(getStudents).not.toHaveBeenCalled();
    expect(getClasses).not.toHaveBeenCalled();
  });

  it("renders the assignment editor for the lesson owner", async () => {
    render(await AssignPage({ params: Promise.resolve({ lessonId: "own-lesson" }) }));

    expect(screen.getByRole("heading", { name: "My lesson" })).toBeVisible();
    expect(screen.getByRole("form", { name: "Assignment editor" })).toBeVisible();
  });
});
