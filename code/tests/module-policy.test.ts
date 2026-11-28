import { describe, expect, it } from "vitest";
import {
  canManageModule,
  canRecordProgress,
  canViewModule,
  visibilityForCreator,
  visibleModulesWhere,
  type ModuleAccessInput,
} from "@/lib/modules/policy";

/**
 * The access matrix for study material. These are the rules that decide whether
 * one student can see another's private module, so they are asserted
 * exhaustively rather than by example.
 */

const OWNER = "student-a";
const OTHER_STUDENT = "student-b";
const TEACHER = "teacher-1";
const ADMIN = "admin-1";

type Viewer = Pick<ModuleAccessInput, "viewerId" | "viewerRole" | "viewerCanTeach">;

const owner: Viewer = { viewerId: OWNER, viewerRole: "STUDENT", viewerCanTeach: false };
const otherStudent: Viewer = {
  viewerId: OTHER_STUDENT,
  viewerRole: "STUDENT",
  viewerCanTeach: false,
};
const teacher: Viewer = { viewerId: TEACHER, viewerRole: "TEACHER", viewerCanTeach: true };
const admin: Viewer = { viewerId: ADMIN, viewerRole: "ADMIN", viewerCanTeach: true };

const privateStudentModule = { createdById: OWNER, visibility: "PRIVATE" as const };
const sharedTeacherModule = { createdById: TEACHER, visibility: "SHARED" as const };

const input = (v: Viewer, m: typeof privateStudentModule | typeof sharedTeacherModule) => ({
  ...v,
  ...m,
});

describe("canViewModule", () => {
  it("lets a student open their own private module", () => {
    expect(canViewModule(input(owner, privateStudentModule))).toBe(true);
  });

  it("hides a private module from every other student", () => {
    expect(canViewModule(input(otherStudent, privateStudentModule))).toBe(false);
  });

  it("lets a teacher open any student's private module", () => {
    expect(canViewModule(input(teacher, privateStudentModule))).toBe(true);
  });

  it("lets an admin open any private module", () => {
    expect(canViewModule(input(admin, privateStudentModule))).toBe(true);
  });

  it("shows shared material to every member of the course", () => {
    for (const viewer of [owner, otherStudent, teacher, admin]) {
      expect(canViewModule(input(viewer, sharedTeacherModule))).toBe(true);
    }
  });

  it("does not treat a teacher in ANOTHER course as able to view", () => {
    // requireCourseAccess is what supplies viewerCanTeach, scoped per course;
    // a platform TEACHER enrolled as a student elsewhere arrives as false
    const teacherAsStudentElsewhere: Viewer = {
      viewerId: TEACHER,
      viewerRole: "TEACHER",
      viewerCanTeach: false,
    };
    expect(canViewModule(input(teacherAsStudentElsewhere, privateStudentModule))).toBe(
      false,
    );
  });
});

describe("canManageModule (regenerate / delete)", () => {
  it("lets the creator manage their own module", () => {
    expect(canManageModule(input(owner, privateStudentModule))).toBe(true);
  });

  it("lets an admin manage anything", () => {
    expect(canManageModule(input(admin, privateStudentModule))).toBe(true);
    expect(canManageModule(input(admin, sharedTeacherModule))).toBe(true);
  });

  it("forbids a teacher from altering a student's module — read-only means read-only", () => {
    expect(canViewModule(input(teacher, privateStudentModule))).toBe(true);
    expect(canManageModule(input(teacher, privateStudentModule))).toBe(false);
  });

  it("forbids another student, even on shared material", () => {
    expect(canManageModule(input(otherStudent, privateStudentModule))).toBe(false);
    expect(canManageModule(input(otherStudent, sharedTeacherModule))).toBe(false);
  });

  it("lets a teacher manage the shared material they created", () => {
    expect(canManageModule(input(teacher, sharedTeacherModule))).toBe(true);
  });

  it("does not let a student manage a teacher's shared module", () => {
    expect(canManageModule(input(owner, sharedTeacherModule))).toBe(false);
  });
});

describe("canRecordProgress", () => {
  it("lets the owner record progress on their private module", () => {
    expect(canRecordProgress(input(owner, privateStudentModule))).toBe(true);
  });

  it("blocks a teacher writing progress onto a student's private module", () => {
    // the client-side readOnly flag does not stop a hand-crafted server call,
    // so this is what actually protects the student's progress record
    expect(canRecordProgress(input(teacher, privateStudentModule))).toBe(false);
  });

  it("blocks an admin too", () => {
    expect(canRecordProgress(input(admin, privateStudentModule))).toBe(false);
  });

  it("blocks another student on a private module", () => {
    expect(canRecordProgress(input(otherStudent, privateStudentModule))).toBe(false);
  });

  it("lets everyone keep their own progress on shared material", () => {
    for (const viewer of [owner, otherStudent, teacher, admin]) {
      expect(canRecordProgress(input(viewer, sharedTeacherModule))).toBe(true);
    }
  });
});

describe("visibilityForCreator", () => {
  it("makes student-created material private and teacher-created material shared", () => {
    expect(visibilityForCreator(false)).toBe("PRIVATE");
    expect(visibilityForCreator(true)).toBe("SHARED");
  });
});

describe("visibleModulesWhere", () => {
  it("applies no filter for someone who can teach the course", () => {
    expect(visibleModulesWhere({ viewerId: TEACHER, viewerCanTeach: true })).toEqual({});
  });

  it("restricts a student to their own modules plus shared ones", () => {
    expect(visibleModulesWhere({ viewerId: OWNER, viewerCanTeach: false })).toEqual({
      OR: [{ createdById: OWNER }, { visibility: "SHARED" }],
    });
  });

  it("agrees with canViewModule for every combination", () => {
    // The list filter and the detail-page check must never disagree, or a
    // module could be listed but 404, or hidden from the list but reachable.
    const viewers: Viewer[] = [owner, otherStudent, teacher, admin];
    const modules = [privateStudentModule, sharedTeacherModule];

    for (const viewer of viewers) {
      const where = visibleModulesWhere({
        viewerId: viewer.viewerId,
        viewerCanTeach: viewer.viewerCanTeach,
      });
      for (const m of modules) {
        const listed =
          !("OR" in where) ||
          where.OR.some((clause) =>
            "createdById" in clause
              ? clause.createdById === m.createdById
              : clause.visibility === m.visibility,
          );
        expect(listed).toBe(canViewModule(input(viewer, m)));
      }
    }
  });
});
