import { test } from "bun:test";
import { runWithIsolatedSessions } from "./helpers/isolated-sessions";

test("container listings paginate only from ILIAS' own offered page links", async () => {
  await runWithIsolatedSessions("tests/helpers/container-pagination.ts");
});
