import { render, screen } from "@testing-library/react-native";
import { compile } from "react-native-css/compiler";
import { View } from "react-native-css/components/View";
import { registerCSS, testID } from "react-native-css/jest";

function styleOf(css: string, inlineVariables?: false) {
  registerCSS(css, { inlineVariables });
  render(<View testID={testID} className="c" />);
  return screen.getByTestId(testID).props.style as Record<string, unknown>;
}

// The leading declaration is what gave the rule's plain values a place before the var()
describe.each([
  ["inlined", undefined],
  ["kept", false as const],
])("declaration order within a rule, variables %s", (_, inlineVariables) => {
  test.each([
    ["height", "var(--none, 5px)", "2px", 2],
    ["opacity", "var(--none, .5)", "1", 1],
    ["font-size", "var(--none, 10px)", "20px", 20],
    ["z-index", "var(--none, 2)", "3", 3],
    ["line-height", "var(--none, 10px)", "20px", 20],
    ["font-weight", "var(--none, 700)", "400", 400],
  ])("a later %s beats an earlier var()", (property, first, second, value) => {
    const style = styleOf(
      `.c { width: 1px; ${property}: ${first}; ${property}: ${second}; }`,
      inlineVariables,
    );
    const key = property.replace(/-./g, (x) => x.charAt(1).toUpperCase());

    expect(style[key]).toStrictEqual(value);
  });

  test.each([
    [
      "border-color beats an earlier border",
      "border: var(--none, 1px solid red); border-color: blue",
      { borderColor: "#00f", borderWidth: 1, borderStyle: "solid" },
    ],
    [
      "border-inline-start-color beats an earlier border-inline",
      "border-inline: var(--none, 1px solid red); border-inline-start-color: blue",
      { borderStartColor: "#00f", borderEndColor: "red" },
    ],
    [
      "a later font-family beats an earlier var()",
      "font-family: var(--none, serif); font-family: monospace",
      { fontFamily: "monospace" },
    ],
  ])("%s", (_, declarations, expected) => {
    expect(
      styleOf(`.c { z-index: 1; ${declarations}; }`, inlineVariables),
    ).toMatchObject(expected);
  });

  test("a later var() still beats an earlier value", () => {
    expect(
      styleOf(
        ".c { width: 1px; opacity: 1; opacity: var(--none, .5); }",
        inlineVariables,
      ),
    ).toStrictEqual({ width: 1, opacity: 0.5 });
  });

  test("an !important var() still beats a later value", () => {
    expect(
      styleOf(
        ".c { width: 1px; opacity: var(--none, .5) !important; opacity: 1; }",
        inlineVariables,
      ),
    ).toStrictEqual([{ width: 1, opacity: 1 }, { opacity: 0.5 }]);
  });
});

test("plain values around a var() keep their order in the output", () => {
  const { s } = compile(
    ".c { width: 1px; opacity: var(--a); opacity: 1; height: 2px; }",
    { inlineVariables: false },
  ).stylesheet();

  expect(s?.[0]?.[1][0]?.d).toStrictEqual([
    { width: 1 },
    [[{}, "var", "a", 1], "opacity", 1],
    { opacity: 1, height: 2 },
  ]);
});
