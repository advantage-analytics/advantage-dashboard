import { expect, test } from "@playwright/test";

import { trayFailureReason } from "@/components/dashboard/activity/tray-failure";
import {
  CAMERA_ANGLE_COPY,
  byClass,
  failureCopy,
} from "@/components/dashboard/matches/analysis-failure-copy";
import {
  CAMERA_ANGLE_CODE,
  INPUT_REJECTED_CATEGORY,
  classifyFailure,
  showsStoredNote,
} from "@/lib/data/match-analysis";
import { analysisFailedEmail } from "@/lib/services/email/templates/analysis";
import {
  MIN_PLAYER_DETECTION_SCORE,
  checkCamera,
} from "@/lib/services/splitstep/camera-check";

/** The camera angle check: which completions fail, and what the player reads. */

const completed = (player: unknown, court: unknown = 0.9) => ({
  status: "job_completed",
  player_detection_score: player,
  homography_score: court,
});

test("only a very low player score is unusable", () => {
  expect(checkCamera([completed(0.012, null)])).toEqual({
    usable: false,
    playerScore: 0.012,
    courtScore: null,
  });
  expect(checkCamera([completed(0)]).usable).toBe(false);
  expect(checkCamera([completed(MIN_PLAYER_DETECTION_SCORE)]).usable).toBe(
    true,
  );
  expect(checkCamera([completed(0.437)]).usable).toBe(true);
});

test("a court that was not found does not fail tracked players", () => {
  expect(checkCamera([completed(0.787, null)]).usable).toBe(true);
});

test("no readable score never fails a match", () => {
  for (const deliveries of [
    null,
    undefined,
    [],
    {},
    [null, "x"],
    [completed(null)],
    [completed("0.01")],
    [{ status: "job_completed" }],
  ]) {
    expect(checkCamera(deliveries).usable).toBe(true);
  }
});

test("reads the latest completion, never the queued delivery", () => {
  const queued = { status: "queued", player_detection_score: 0 };
  expect(checkCamera([queued]).usable).toBe(true);
  expect(checkCamera([completed(0.9), queued]).playerScore).toBe(0.9);
  expect(checkCamera([completed(0.01), completed(0.9)]).usable).toBe(true);
});

test("the row it writes asks for a new recording, never a retry", () => {
  expect(
    classifyFailure({
      dbStatus: "failed",
      errorCode: CAMERA_ANGLE_CODE,
      errorCategory: INPUT_REJECTED_CATEGORY,
      errorStep: null,
      hasVideo: true,
      hasResults: true,
      attemptsUsed: 1,
      stalledSubmit: false,
    }),
  ).toBe("fix_recording");
  expect(showsStoredNote(CAMERA_ANGLE_CODE)).toBe(false);
});

test("the copy names the camera; other rejected recordings keep theirs", () => {
  expect(failureCopy("fix_recording", CAMERA_ANGLE_CODE)).toBe(
    CAMERA_ANGLE_COPY,
  );
  expect(failureCopy("fix_recording", "VIDEO_FRAME_RATE_TOO_LOW")).toBe(
    byClass.fix_recording,
  );
  expect(
    trayFailureReason({
      recovery: "fix_recording",
      errorCode: CAMERA_ANGLE_CODE,
      attemptsUsed: 1,
    }),
  ).toBe("Camera angle didn't show the court");
});

test("the email says it too, without the raw scores", () => {
  const mail = analysisFailedEmail({
    to: "player@example.com",
    matchId: "m-1",
    matchTitle: "A vs. B",
    matchContext: "Practice",
    failureClass: "fix_recording",
    errorCode: CAMERA_ANGLE_CODE,
    errorMessage: "players could not be tracked: player score 0.012",
  });
  expect(mail.text).toContain("behind the back fence");
  expect(mail.text).not.toContain("0.012");
});
