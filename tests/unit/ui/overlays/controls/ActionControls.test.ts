import { createPinia, setActivePinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

import { PROJECTION_TYPES } from "@/lib/projection/projectionUtils.ts";
import { useGlobeControlStore } from "@/store/store.ts";
import ActionControls from "@/ui/overlays/controls/ActionControls.vue";

vi.stubGlobal("localStorage", { getItem: () => null });
vi.mock("@/ui/common/viewConstants.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ui/common/viewConstants.ts")>()),
  isMobileDevice: () => false,
}));

/** The `North` action as rendered: the button that has `label`. */
async function renderNorthAction(label: string) {
  const html = await renderToString(createSSRApp(ActionControls));
  const buttons = html.match(/<button[^>]*>(?:(?!<\/button>)[\s\S])*/g)!;
  return buttons.filter((button) =>
    new RegExp(`>\\s*${label}\\s*<`).test(button)
  );
}

it("names the next step of the north action: north up, lock, unlock", async () => {
  setActivePinia(createPinia());
  const store = useGlobeControlStore();
  store.bearing = 40;
  const [north] = await renderNorthAction("North");
  expect(north).toContain("fa-compass");
  expect(north).not.toContain("disabled");
  // the label says what a press does: no toggle state for a screen reader
  expect(north).not.toContain("aria-pressed");

  store.bearing = 0;
  expect(await renderNorthAction("North")).toHaveLength(0);
  expect((await renderNorthAction("Lock north"))[0]).toContain("fa-lock");

  store.toggleNorthLock();
  const [unlock] = await renderNorthAction("Unlock");
  expect(unlock).toContain("fa-unlock");
  expect(unlock).not.toContain("aria-pressed");

  // a flat projection has no north to turn up, but a lock to take off
  store.projectionMode = PROJECTION_TYPES.EQUIRECTANGULAR;
  expect((await renderNorthAction("Unlock"))[0]).not.toContain("disabled");
  store.stepNorthAction();
  expect(store.northLocked).toBe(false);
  expect((await renderNorthAction("Lock north"))[0]).toContain("disabled");
});
