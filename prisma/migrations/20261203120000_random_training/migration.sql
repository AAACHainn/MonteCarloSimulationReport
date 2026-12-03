CREATE TABLE "RandomTrainingRound" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "replaySessionId" TEXT NOT NULL,
    "projectionId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "tradingDay" TEXT NOT NULL,
    "startSequence" INTEGER NOT NULL,
    "endSequence" INTEGER,
    "requestId" TEXT,
    "previousVersion" INTEGER,
    "previousProjectionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RandomTrainingRound_replaySessionId_fkey" FOREIGN KEY ("replaySessionId") REFERENCES "ReplaySession" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RandomTrainingRound_projectionId_fkey" FOREIGN KEY ("projectionId") REFERENCES "ReplayProjection" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RandomTrainingRound_projectionId_key" ON "RandomTrainingRound"("projectionId");
CREATE UNIQUE INDEX "RandomTrainingRound_replaySessionId_number_key" ON "RandomTrainingRound"("replaySessionId", "number");
CREATE UNIQUE INDEX "RandomTrainingRound_replaySessionId_requestId_key" ON "RandomTrainingRound"("replaySessionId", "requestId");
ALTER TABLE "MarketDrawing" ADD COLUMN "randomRoundId" TEXT REFERENCES "RandomTrainingRound" ("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "MarketDrawing_randomRoundId_pane_createdAt_idx" ON "MarketDrawing"("randomRoundId", "pane", "createdAt");
