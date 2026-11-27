// Test bundle: everything that stores data per student or per Neptun install,
// from ONE module graph, so the test reads the storage state it wrote.
export * from "../src/modules/courseWatch";
export * as planner from "../src/modules/examPlanner";
export * as logins from "../src/modules/autoLogin";
export * as lastPage from "../src/modules/backToLastPage";
export * as base from "../src/core/base";
export * as storage from "../src/core/storage";
export * as user from "../src/core/user";
