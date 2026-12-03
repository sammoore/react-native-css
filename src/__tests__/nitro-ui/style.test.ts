import { splitStyle } from "react-native-css/nitro-ui/runtime";

/** Values react-native-css can emit that React Native's style types don't allow. */
type Loose = Parameters<typeof splitStyle>[0];

const assert = {
  deepEqual: (a: unknown, b: unknown) => {
    expect(a).toEqual(b);
  },
  equal: (a: unknown, b: unknown) => {
    expect(a).toBe(b);
  },
};

beforeAll(() => {
  // The dev warnings are expected here
  jest.spyOn(console, "warn").mockImplementation(() => undefined);
});

test("geometry goes to layout, drawing to style, typography to text", () => {
  const r = splitStyle({
    flex: 1,
    padding: 8,
    backgroundColor: "red",
    opacity: 0.5,
    color: "blue",
    fontSize: 14,
    fontWeight: "600",
  });
  assert.deepEqual(r.layout, { flex: 1, padding: 8 });
  assert.deepEqual(r.style, { background: "red", opacity: 0.5 });
  assert.deepEqual(r.text, {
    color: "blue",
    fontSize: 14,
    fontWeight: "semibold",
  });
});

test("style arrays flatten, later entries winning, falsy entries skipped", () => {
  const r = splitStyle([
    { width: 10, opacity: 1 },
    false,
    null,
    [{ width: 20 }],
  ]);
  assert.deepEqual(r.layout, { width: 20 });
  assert.deepEqual(r.style, { opacity: 1 });
});

test("'auto' is dropped except on margins; non-percent strings are dropped", () => {
  const r = splitStyle({
    width: "auto",
    marginLeft: "auto",
    maxWidth: "none",
    height: "50%",
  } as unknown as Loose);
  assert.deepEqual(r.layout, { marginLeft: "auto", height: "50%" });
});

test("keyword layout values pass through", () => {
  const r = splitStyle({
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    alignSelf: "flex-end",
    position: "relative",
    overflow: "hidden",
    flexWrap: "wrap",
  });
  assert.deepEqual(r.layout, {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    alignSelf: "flex-end",
    position: "relative",
    overflow: "hidden",
    flexWrap: "wrap",
  });
});

test("object colours (PlatformColor) are dropped instead of reaching NitroUI", () => {
  const r = splitStyle({
    backgroundColor: { semantic: ["label"] },
    color: { semantic: ["label"] },
    borderColor: "#000",
  } as unknown as Loose);
  assert.deepEqual(r.style, { borderColor: "#000" });
  assert.equal(r.text?.color, undefined);
});

test("logical edges, inset and aspect ratio strings resolve", () => {
  const r = splitStyle({
    marginStart: 4,
    paddingEnd: 2,
    inset: 0,
    aspectRatio: "16/9",
  });
  const layout = r.layout ?? {};
  assert.equal(layout.marginLeft, 4);
  assert.equal(layout.paddingRight, 2);
  assert.deepEqual(
    [layout.top, layout.right, layout.bottom, layout.left],
    [0, 0, 0, 0],
  );
  assert.equal(layout.aspectRatio, 16 / 9);
});

test("transforms map to translate, scale and rotate in degrees", () => {
  const r = splitStyle({
    transform: [{ translateX: 5 }, { scale: 2 }, { rotate: "90deg" }],
  });
  assert.deepEqual(r.style, { translateX: 5, scale: 2, rotate: 90 });
});

test("equal per-corner radii become cornerRadius plus maskedCorners", () => {
  const r = splitStyle({ borderTopLeftRadius: 8, borderTopRightRadius: 8 });
  assert.deepEqual(r.style, {
    cornerRadius: 8,
    maskedCorners: ["topLeft", "topRight"],
  });
  assert.deepEqual(splitStyle({ borderRadius: 6 }).style, { cornerRadius: 6 });
});

test("display: 'none' and pointerEvents are reported, unsupported keys dropped", () => {
  const r = splitStyle({
    display: "none",
    pointerEvents: "none",
    zIndex: 3,
    shadowRadius: 2,
  });
  assert.equal(r.hidden, true);
  assert.equal(r.pointerEvents, "none");
  assert.equal(r.layout, undefined);
  assert.equal(r.style, undefined);
});

test("letterSpacing goes to the text props", () => {
  const r = splitStyle({ letterSpacing: 1.5, fontSize: 12 });
  expect(r.text).toEqual({ letterSpacing: 1.5, fontSize: 12 });
});

test("a numeric zero flexBasis with flexGrow becomes the flex shorthand", () => {
  const r = splitStyle({ flexGrow: 1, flexShrink: 1, flexBasis: 0 });
  assert.deepEqual(r.layout, { flexGrow: 1, flexShrink: 1, flex: 1 });
});

test("flex-1's '0%' basis is left out (auto against an indefinite size)", () => {
  const r = splitStyle({ flexGrow: 1, flexShrink: 1, flexBasis: "0%" });
  assert.deepEqual(r.layout, { flexGrow: 1, flexShrink: 1 });
});
