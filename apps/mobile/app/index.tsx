import { useProfessionalEntry } from "../src/marketplace/provider/navigation";
import { useState } from "react";
import { useSession } from "../src/auth/session";
import { StyleSheet, Text, View } from "react-native";
import { router, Redirect, usePathname } from "expo-router";
import {
  ScreenContainer,
  PrimaryButton,
  TextButton,
  DemoNotice,
  Feedback,
  ui,
} from "../src/components/ui";
import { BrandLogo } from "../src/components/Brand";
import { useMode } from "../src/mode";
import { theme } from "../src/theme";
export default function Welcome() {
  const { mode, setMode, setCatalogSource } = useMode();
  const { state, manager } = useSession();
  const openProfessional = useProfessionalEntry();
  const [exploring, setExploring] = useState(false);
  const pathname = usePathname();
  if (
    state.user &&
    state.status === "authenticated" &&
    pathname === "/" &&
    manager.entryNeedsLanding
  )
    return (
      <Redirect
        href={
          mode === "provider"
            ? "/provider"
            : mode === "client"
              ? "/client"
              : "/account"
        }
      />
    );
  return (
    <ScreenContainer dark compact centered>
      <View style={styles.logo}>
        <BrandLogo light width={148} />
      </View>
      <View style={styles.intro}>
        <Text accessibilityRole="header" style={styles.headline}>
          Tudo resolvido.{"\n"}
          <Text style={ui.onDarkMuted}>Sem dor de cabeça.</Text>
        </Text>
        <Text style={[ui.text, ui.onDarkMuted, styles.centerText]}>
          Profissionais de confiança para o seu dia a dia, perto de você.
        </Text>
      </View>
      <View style={ui.group}>
        {state.user ? (
          state.user.profiles.provider ? (
            <>
              <PrimaryButton
                title="Meu espaço profissional"
                onPress={openProfessional}
              />
              <TextButton
                title="Minha conta"
                light
                onPress={() => router.push("/account")}
              />
            </>
          ) : (
            <PrimaryButton
              title="Minha conta"
              onPress={() => router.push("/account")}
            />
          )
        ) : (
          <>
            <PrimaryButton
              title="Entrar na minha conta"
              onPress={() => router.push("/login")}
            />
            <PrimaryButton
              secondary
              title="Cadastrar no Omini"
              onPress={() => router.push("/register")}
            />
          </>
        )}
      </View>
      <View style={ui.group}>
        <TextButton
          title="Explorar Omini"
          light
          expanded={exploring}
          icon={exploring ? "chevron-up" : "chevron-down"}
          onPress={() => setExploring((value) => !value)}
        />
        {exploring && (
          <>
            {(!state.user || state.user.profiles.client) && (
              <TextButton
                light
                title="Buscar profissionais reais"
                onPress={() => {
                  setCatalogSource("real");
                  setMode("client");
                  router.replace("/client");
                }}
              />
            )}
            <DemoNotice dark />
            {(!state.user || state.user.profiles.client) && (
              <TextButton
                light
                title="Explorar como cliente"
                onPress={() => {
                  setCatalogSource("demo");
                  setMode("client");
                  router.replace("/client");
                }}
              />
            )}
            {(!state.user || state.user.profiles.provider) && (
              <TextButton
                light
                title="Conhecer o modo prestador"
                onPress={() => {
                  setCatalogSource("demo");
                  setMode("provider");
                  router.replace("/provider");
                }}
              />
            )}
          </>
        )}
      </View>
      {!!state.message && <Feedback message={state.message} />}
      {state.status === "offline" && (
        <PrimaryButton
          secondary
          title="Tentar restaurar sessão"
          onPress={() => void manager.restore()}
        />
      )}
    </ScreenContainer>
  );
}
const styles = StyleSheet.create({
  logo: { alignItems: "center", marginBottom: theme.space.sm },
  intro: { gap: theme.space.sm, marginBottom: theme.space.sm },
  centerText: { textAlign: "center" },
  headline: {
    alignSelf: "stretch",
    textAlign: "center",
    fontSize: theme.type.title,
    lineHeight: 40,
    letterSpacing: -0.8,
    fontFamily: theme.fonts.bold,
    color: theme.colors.onDark,
  },
});
