import { Redirect } from "expo-router";
import Demo from "../../src/demo/screens/Categories";
import { useMode } from "../../src/mode";
// Real categories are chips on the client home; keep older links working.
export default function Screen() {
  const { catalogSource } = useMode();
  return catalogSource === "demo" ? <Demo /> : <Redirect href="/client" />;
}
