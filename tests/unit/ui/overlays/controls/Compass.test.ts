import { createPinia, setActivePinia } from "pinia";
import { expect, it, vi } from "vitest";
import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";

import { useGlobeControlStore } from "@/store/store.ts";
import Compass from "@/ui/overlays/controls/Compass.vue";

vi.stubGlobal("localStorage", { getItem: () => null });

it("shows the bearing in [-180, 180] and holds it north up while locked", async () => {
  setActivePinia(createPinia());
  const store = useGlobeControlStore();
  store.northLocked = false;
  store.bearing = 190.34;
  let html = await renderToString(createSSRApp(Compass));
  expect(html).toContain('value="-169.7"');
  // the dial turns its north to north
  expect(html).toContain("rotate(169.7deg)");
  expect(html).toContain('aria-pressed="false"');
  expect(html).toContain("fa-lock-open");
  expect(html).not.toContain("readonly");
  expect(html).not.toContain("disabled");

  store.toggleNorthLock();
  html = await renderToString(createSSRApp(Compass));
  expect(html).toContain('value="0"');
  expect(html).toContain("rotate(0deg)");
  expect(html).toContain('aria-pressed="true"');
  expect(html).toContain("is-info");
  expect(html).toContain("readonly");
  expect(html).toContain("disabled");
});
