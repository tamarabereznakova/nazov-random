-- Data only: no schema change, so `migrate dev` sees no drift.
--
-- Regenerating a module now restarts everyone's progress on it (see
-- generateModuleContent). Before that, progress outlived its content: a
-- regenerated quiz opened as already submitted, scored with the old answers
-- against the new questions, and could not be taken.
--
-- This removes the progress still stuck on content that has since been
-- replaced. A row last saved before the latest generation was created was
-- made on an older one. XP and mastery live in their own tables and are kept.
DELETE FROM "ModuleProgress" AS p
USING (
  SELECT "moduleInstanceId", MAX("createdAt") AS "latestAt"
  FROM "ModuleContent"
  GROUP BY "moduleInstanceId"
) AS latest
WHERE latest."moduleInstanceId" = p."moduleInstanceId"
  AND p."updatedAt" < latest."latestAt";
