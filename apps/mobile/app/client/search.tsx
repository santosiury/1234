import { Redirect, useLocalSearchParams } from "expo-router";
import Demo from "../../src/demo/screens/Search";
import { useMode } from "../../src/mode";
// Real search results live on /catalog/results; this route only keeps older
// links (and the category filter they carry) working.
export default function Screen() {
  const { catalogSource } = useMode();
  const { category } = useLocalSearchParams<{ category?: string }>();
  if (catalogSource === "demo") return <Demo />;
  return (
    <Redirect
      href={{
        pathname: "/catalog/results",
        params: category ? { category } : {},
      }}
    />
  );
}
