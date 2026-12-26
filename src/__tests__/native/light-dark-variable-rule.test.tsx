import { act, render, screen } from "@testing-library/react-native";
import { View } from "react-native-css/components/View";
import { registerCSS, testID } from "react-native-css/jest";
import { colorScheme } from "react-native-css/native";

test("a light-dark() var() applies only its dark value in dark mode", () => {
  registerCSS(`.c {
    color: light-dark(var(--none, red), blue);
    background-color: light-dark(var(--none, white), black);
  }`);
  render(<View testID={testID} className="c" />);

  act(() => {
    colorScheme.set("dark");
  });

  expect(screen.getByTestId(testID).props.style).toStrictEqual({
    color: "blue",
    backgroundColor: "black",
  });
});

test("a value after a light-dark() var() holds in dark mode", () => {
  registerCSS(`.c {
    opacity: 0.5;
    width: var(--none, 1px);
    color: light-dark(var(--none, red), blue);
    opacity: 1;
  }`);
  render(<View testID={testID} className="c" />);

  act(() => {
    colorScheme.set("dark");
  });

  expect(screen.getByTestId(testID).props.style).toStrictEqual({
    opacity: 1,
    width: 1,
    color: "blue",
  });
});
