import { expect, test } from "@playwright/test";
import { splitStepCustomer } from "../src/lib/services/splitstep/job-request";

test("a personal match is its creator's, whoever submitted the job", () => {
  expect(
    splitStepCustomer({ program_id: null, created_by: "u-player" }, "u-admin"),
  ).toEqual({ id: "u-player", type: "individual" });
});

test("a personal match whose creator was cleared falls back to the job's", () => {
  expect(
    splitStepCustomer({ program_id: null, created_by: null }, "u-player"),
  ).toEqual({ id: "u-player", type: "individual" });
});

test("a team whose kind could not be read keeps its id and claims no type", () => {
  expect(
    splitStepCustomer({ program_id: "p-1", created_by: "u-1" }, "u-1"),
  ).toEqual({ id: "p-1", type: undefined });
});
