import { Role, requireRole } from "@/lib/auth/guards";
import { PageHeader } from "@/components/ui";
import { CourseForm } from "../course-form";

export default async function NewCoursePage() {
  await requireRole(Role.TEACHER, Role.ADMIN);

  return (
    <div className="max-w-xl">
      <PageHeader
        title="New course"
        description="Courses hold uploaded material, the knowledge base built from it, and learning modules."
      />
      <CourseForm mode="create" />
    </div>
  );
}
