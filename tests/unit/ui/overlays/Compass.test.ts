import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { compile, effectScope, nextTick, proxyRefs, type Ref } from "vue";

vi.mock("vue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("vue")>()),
  useSSRContext: () => ({}),
}));
vi.stubGlobal("localStorage", { getItem: () => null });

type TClick = { shiftKey?: boolean; detail: number };

const { createPinia, setActivePinia } = await import("pinia");
const { useGlobeControlStore } = await import("@/store/store.ts");
const { default: Compass } = await import("@/ui/overlays/Compass.vue");
// The test build has the template rendered to a string only: compiled here,
// it gives the button with the listeners the template binds.
const renderCompass = compile(
  /<template>([\s\S]*)<\/template>/.exec(
    readFileSync("src/ui/overlays/Compass.vue", "utf8")
  )![1]
) as unknown as (
  ctx: object,
  cache: unknown[]
) => { props: Record<string, unknown> & { onClick: (event: TClick) => void } };

beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
});

afterEach(() => vi.useRealTimers());

async function setupCompass() {
  const scope = effectScope();
  const compass = scope.run(() =>
    Compass.setup!({}, { expose: vi.fn(), attrs: {}, slots: {}, emit: vi.fn() })
  ) as { button: Ref<EventTarget> };
  const button = new EventTarget();
  compass.button.value = button;
  await nextTick();
  const cache: unknown[] = [];
  const props = () => renderCompass(proxyRefs(compass), cache).props;
  /** A click as the template's `@click` gets it; `detail` 0 from a key. */
  const click = (event: TClick) => props().onClick(event);
  const pointer = (type: string, x = 0, mouseButton = 0) =>
    button.dispatchEvent(
      Object.assign(new Event(type), { x, y: 0, button: mouseButton })
    );
  /** A press for `ms`, and the click its release makes. */
  const press = (ms: number, shiftKey = false) => {
    pointer("pointerdown");
    vi.advanceTimersByTime(ms);
    pointer("pointerup");
    click({ shiftKey, detail: 1 });
  };
  return { scope, store: useGlobeControlStore(), pointer, press, click, props };
}

it("turns north up on a click and toggles the north lock on a shift click", async () => {
  const { scope, store, press } = await setupCompass();
  press(80);
  expect(store.northResetRequest).toBe(1);
  expect(store.northLocked).toBe(false);

  // locking turns north up as well
  press(80, true);
  expect(store.northLocked).toBe(true);
  expect(store.northResetRequest).toBe(2);
  press(80);
  expect(store.northResetRequest).toBe(3);
  expect(store.northLocked).toBe(true);
  press(80, true);
  expect(store.northLocked).toBe(false);
  expect(store.northResetRequest).toBe(3);
  scope.stop();
});

it("toggles the north lock on a long press, whose release is no click", async () => {
  const { scope, store, pointer, press, click } = await setupCompass();
  press(600);
  expect(store.northLocked).toBe(true);
  expect(store.northResetRequest).toBe(1);
  press(600);
  expect(store.northLocked).toBe(false);
  expect(store.northResetRequest).toBe(1);

  // released away from the compass there is no click: the next one counts
  pointer("pointerdown");
  vi.advanceTimersByTime(600);
  pointer("pointerup");
  expect(store.northLocked).toBe(true);
  expect(store.northResetRequest).toBe(2);
  press(80);
  expect(store.northResetRequest).toBe(3);

  // a press that slides off the compass is none
  pointer("pointerdown");
  pointer("pointermove", 30);
  vi.advanceTimersByTime(600);
  pointer("pointerup");
  click({ detail: 1 });
  expect(store.northLocked).toBe(true);
  expect(store.northResetRequest).toBe(4);
  scope.stop();
});

it("takes a key after a long press that made no click, and no long press of another button", async () => {
  const { scope, store, pointer, click, props } = await setupCompass();
  // a long touch: no click follows its release
  pointer("pointerdown");
  vi.advanceTimersByTime(600);
  pointer("pointerup");
  expect(store.northLocked).toBe(true);
  expect(store.northResetRequest).toBe(1);
  // Enter or Space on the focused compass
  click({ detail: 0 });
  expect(store.northResetRequest).toBe(2);

  pointer("pointerdown", 0, 2);
  vi.advanceTimersByTime(600);
  pointer("pointerup", 0, 2);
  expect(store.northLocked).toBe(true);

  // the state is in the label; the compass is no toggle to a screen reader
  expect(props()["aria-label"]).toContain("locked");
  expect(props()).not.toHaveProperty("aria-pressed");
  scope.stop();
});
