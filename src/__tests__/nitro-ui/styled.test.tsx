import { act, render } from "@testing-library/react-native";
import { registerCSS } from "react-native-css/jest";
import { styled } from "react-native-css/nitro-ui/runtime";

// Stands in for a NitroUI component, which can't render under Jest: records the props it gets.
let received: Record<string, unknown> = {};
function Probe(props: Record<string, unknown>) {
  received = props;
  return null;
}

const View = styled(Probe);
const Text = styled(Probe, undefined, { kind: "text" });
const Image = styled(Probe, undefined, { kind: "image" });

beforeEach(() => {
  received = {};
});

test("className becomes NitroUI's layout and style", () => {
  registerCSS(`.box { padding: 8px; background-color: red; opacity: 0.5; }`);
  render(<View className="box" />);

  expect(received.layout).toStrictEqual({ padding: 8 });
  expect(received.style).toStrictEqual({ background: "#f00", opacity: 0.5 });
  expect(received).not.toHaveProperty("className");
  expect(received).not.toHaveProperty("nitroCssStyle");
});

test("layout and style given directly win, and keep NitroUI's meaning", () => {
  registerCSS(`.box { padding: 8px; margin: 2px; opacity: 0.5; }`);
  render(
    <View className="box" layout={{ padding: 4 }} style={{ opacity: 1 }} />,
  );

  expect(received.layout).toStrictEqual({ padding: 4, margin: 2 });
  expect(received.style).toStrictEqual({ opacity: 1 });
});

test("a pressable's layout function is merged per state", () => {
  registerCSS(`.box { padding: 8px; }`);
  render(
    <View
      className="box"
      layout={({ pressed }: { pressed: boolean }) => ({
        margin: pressed ? 2 : 0,
      })}
    />,
  );

  const layout = received.layout as (state: { pressed: boolean }) => unknown;
  expect(layout({ pressed: true })).toStrictEqual({ padding: 8, margin: 2 });
});

test("text components get the text attributes as props", () => {
  registerCSS(`.t { color: red; font-size: 14px; font-weight: 600; }`);
  render(<Text className="t" fontSize={20} />);

  expect(received.color).toBe("#f00");
  expect(received.fontSize).toBe(20);
  expect(received.fontWeight).toBe("semibold");
});

test("views don't get text attributes", () => {
  registerCSS(`.t { color: red; }`);
  render(<View className="t" />);

  expect(received).not.toHaveProperty("color");
});

test("object-fit becomes an image's resizeMode", () => {
  registerCSS(`.fit { object-fit: fill; }`);
  render(<Image className="fit" />);

  expect(received.resizeMode).toBe("stretch");
  expect(received).not.toHaveProperty("contentFit");
});

test("display: none hides the view", () => {
  registerCSS(`.gone { display: none; }`);
  render(<View className="gone" />);

  expect(received.hidden).toBe(true);
});

// Stands in for the Pressable a View becomes: records its props, and lets a test press it.
let pressed: Record<string, unknown> = {};
function PressProbe(props: Record<string, unknown>) {
  pressed = props;
  return null;
}
const PressableView = styled(Probe, undefined, { pressable: PressProbe });

test("a view renders its pressable once it has press handlers", () => {
  pressed = {};
  render(<PressableView onPress={() => undefined} />);

  expect(pressed.onPress).toBeInstanceOf(Function);
  expect(received).toStrictEqual({});
});

test("active: makes a view pressable, and applies while pressed", () => {
  registerCSS(`.box { opacity: 1; } .box:active { opacity: 0.5; }`);
  pressed = {};
  const view = render(<PressableView className="box" />);

  expect(pressed.style).toStrictEqual({ opacity: 1 });
  act(() => {
    (pressed.onPressIn as (event: unknown) => void)({});
  });
  view.rerender(<PressableView className="box" />);
  expect(pressed.style).toStrictEqual({ opacity: 0.5 });
});
