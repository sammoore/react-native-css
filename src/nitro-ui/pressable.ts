/**
 * @nitro-ui-native-components/pressable with its `Pressable` taking className. Resolving a library's
 * imports of the package here gives it a className-aware `Pressable`, as react-native-css's Metro
 * resolver does for React Native's. Imports from react-native-css itself, and the package's own,
 * must keep resolving to the package.
 */
export * from "@nitro-ui-native-components/pressable";
export { Pressable } from "./components/Pressable";
