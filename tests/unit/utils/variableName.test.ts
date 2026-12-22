import { expect, it } from "vitest";

import { getVariableBasename, getVariableGroup } from "@/utils/variableName.ts";

it.each([
  ["foo", "", "foo"],
  ["/foo", "", "foo"],
  ["a/foo", "a", "foo"],
  ["a/b/foo", "a/b", "foo"],
  ["/a/foo", "/a", "foo"],
  ["", "", ""],
])("splits %j into group %j and basename %j", (name, group, basename) => {
  expect(getVariableGroup(name)).toBe(group);
  expect(getVariableBasename(name)).toBe(basename);
});
