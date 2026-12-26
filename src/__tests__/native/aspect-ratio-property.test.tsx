import { render, screen } from "@testing-library/react-native";
import { vars } from "react-native-css";
import { View } from "react-native-css/components/View";
import { registerCSS, testID } from "react-native-css/jest";

test.each([
  ["aspect-ratio: 16 / 9; aspect-ratio: auto", { aspectRatio: undefined }],
  [
    "aspect-ratio: 16 / 9; aspect-ratio: auto; aspect-ratio: 4 / 3",
    { aspectRatio: "4/3" },
  ],
  [
    "opacity: 0.4; aspect-ratio: auto; aspect-ratio: 4 / 3",
    { opacity: 0.4, aspectRatio: "4/3" },
  ],
  ["aspect-ratio: auto 4 / 3", { aspectRatio: "4/3" }],
])("%s", (declarations, style) => {
  registerCSS(`.my-class { ${declarations} }`);

  render(<View testID={testID} className="my-class" />);

  expect(screen.getByTestId(testID).props.style).toStrictEqual(style);
});

// A variable left to runtime. Reanimated throws on "auto" and on a list
test.each([
  ["--r: auto", "var(--r)", undefined],
  ["--r: AUTO", "var(--r)", undefined],
  ["--r: auto 4 / 3", "var(--r)", "4 / 3"],
  ["--r: 4 / 3 auto", "var(--r)", "4 / 3"],
  ["--r: auto 2", "var(--r)", "2"],
  ["--r: 4 / 3", "var(--r)", "4 / 3"],
  ["--r: 2", "var(--r)", 2],
  ["--w: 4; --h: 3", "var(--w) / var(--h)", "4 / 3"],
  ["--w: 4", "var(--w) / var(--h)", undefined],
  ["--h: 3", "var(--w) / var(--h)", undefined],
])("%s; aspect-ratio: %s", (variables, value, aspectRatio) => {
  registerCSS(
    `.first { aspect-ratio: 1 } .second { ${variables}; aspect-ratio: ${value} }`,
    { inlineVariables: false },
  );

  render(<View testID={testID} className="first second" />);

  expect(screen.getByTestId(testID).props.style).toStrictEqual({ aspectRatio });
});

test.each([
  ["auto", undefined],
  ["auto 4/3", "4/3"],
])("vars() sets %s", (ratio, aspectRatio) => {
  registerCSS(`.my-class { aspect-ratio: var(--r) }`);

  render(
    <View
      testID={testID}
      className="my-class"
      style={vars({ "--r": ratio })}
    />,
  );

  expect(screen.getByTestId(testID).props.style).toStrictEqual({ aspectRatio });
});

test("a media query sets auto", () => {
  registerCSS(`
    .my-class { --r: 1; aspect-ratio: var(--r) }
    @media (min-width: 1px) { .my-class { --r: auto } }
  `);

  render(<View testID={testID} className="my-class" />);

  expect(screen.getByTestId(testID).props.style).toStrictEqual({
    aspectRatio: undefined,
  });
});
