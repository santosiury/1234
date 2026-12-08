import { useRequestUpdates } from "../../src/requests/notifications/provider";
import { theme } from "../../src/theme";
import { useSession } from "../../src/auth/session";
import { Redirect } from "expo-router";
import { Tabs } from "expo-router/js-tabs";
import { TabIcon, useTabBarOptions } from "../../src/components/TabIcon";
import { useMode } from "../../src/mode";
const hiddenTab = {
  tabBarButton: () => null,
  tabBarItemStyle: { display: "none" as const },
};
export default function Layout() {
  const tabBarOptions = useTabBarOptions();
  const { mode, catalogSource } = useMode();
  const { state: updates } = useRequestUpdates();
  const count = catalogSource === "real" ? updates.clientPending : null;
  const { state } = useSession();
  if (state.status === "loading") return null;
  if (mode !== "client")
    return (
      <Redirect
        href={
          mode === null
            ? state.user
              ? "/account"
              : state.status === "expired"
                ? "/login"
                : "/"
            : "/provider"
        }
      />
    );
  return (
    <Tabs screenOptions={tabBarOptions}>
      <Tabs.Screen
        name="index"
        options={{
          title: "Início",
          tabBarIcon: ({ focused, size }) => (
            <TabIcon name="home-outline" focused={focused} size={size} />
          ),
        }}
      />
      {/* Search and categories live on the home screen; these routes stay
          reachable for older links but are not tabs. */}
      {/* `href: null` would make these routes unreachable in js-tabs, so the
          tab button is hidden instead. */}
      <Tabs.Screen name="search" options={{ ...hiddenTab, title: "Buscar" }} />
      <Tabs.Screen
        name="categories"
        options={{ ...hiddenTab, title: "Categorias" }}
      />
      <Tabs.Screen
        name="requests"
        options={{
          title: "Solicitações",
          tabBarBadge:
            count && count > 0 ? (count > 99 ? "99+" : count) : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.colors.accent,
            color: theme.colors.ink,
            fontFamily: theme.fonts.semibold,
          },
          tabBarAccessibilityLabel:
            count && count > 0
              ? `Solicitações, ${count} aguardando sua confirmação`
              : "Solicitações",
          tabBarIcon: ({ focused, size }) => (
            <TabIcon name="chatbubbles-outline" focused={focused} size={size} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: "Perfil",
          tabBarIcon: ({ focused, size }) => (
            <TabIcon name="person-outline" focused={focused} size={size} />
          ),
        }}
      />
    </Tabs>
  );
}
