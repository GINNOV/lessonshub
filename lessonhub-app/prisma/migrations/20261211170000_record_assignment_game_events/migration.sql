CREATE TABLE "AssignmentGameEvent" (
    "assignmentId" TEXT NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL,
    "runId" UUID NOT NULL,
    "sequence" INTEGER NOT NULL,
    "action" TEXT NOT NULL,
    "itemKey" TEXT,
    "creditedKey" TEXT,
    "correct" BOOLEAN NOT NULL,
    "reveal" TEXT,
    "attempts" INTEGER NOT NULL,
    "pointsDelta" INTEGER NOT NULL,
    "eurosDelta" INTEGER NOT NULL,
    CONSTRAINT "AssignmentGameEvent_pkey" PRIMARY KEY ("assignmentId", "runId", "sequence"),
    CONSTRAINT "AssignmentGameEvent_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AssignmentGameEvent_assignmentId_assignedAt_creditedKey_key" ON "AssignmentGameEvent"("assignmentId", "assignedAt", "creditedKey");
