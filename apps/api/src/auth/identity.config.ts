import { parseSqlServerUrl } from "../persistence/sqlserver-url";
/** "Omini <nao-responda@omini.cloud>": display name plus a domain address. */
export const RESEND_SENDER =
  /^[A-Za-zÀ-ÿ0-9 .-]{1,40} <[a-z0-9._-]{1,64}@(?:[a-z0-9-]+\.)+[a-z]{2,}>$/;
export function identityConfiguration(
  env: Record<string, unknown>,
  enabled: boolean,
) {
  const result: Record<string, unknown> = { IDENTITY_ENABLED: enabled };
  if (enabled) {
    let target: ReturnType<typeof parseSqlServerUrl>;
    try {
      target = parseSqlServerUrl(String(env.DATABASE_URL ?? ""));
    } catch {
      throw new Error("Identity requires the isolated test configuration.");
    }
    if (
      env.AUTH_ENABLED !== "true" ||
      env.PERSISTENCE_ENABLED !== "true" ||
      String(env.NODE_ENV ?? "development") === "production" ||
      Number(env.PORT ?? 3000) !== 3001 ||
      target.server !== "127.0.0.1" ||
      target.port !== 15433 ||
      target.database !== "OminiDB" ||
      target.user !== "omini_app" ||
      typeof env.IDENTITY_CHALLENGE_SECRET !== "string" ||
      Buffer.byteLength(env.IDENTITY_CHALLENGE_SECRET.trim()) < 48 ||
      env.IDENTITY_CHALLENGE_SECRET === env.JWT_ACCESS_SECRET
    )
      throw new Error(
        "Identity requires isolated test runtime and a separate secret of at least 48 bytes.",
      );
  }
  for (const channel of ["EMAIL", "SMS"]) {
    const name = `IDENTITY_${channel}`;
    const mode = String(env[`${name}_TRANSPORT`] ?? "disabled");
    const modes =
      channel === "EMAIL"
        ? ["disabled", "https", "resend"]
        : ["disabled", "https"];
    if (!modes.includes(mode))
      throw new Error("Invalid identity delivery configuration.");
    if (mode === "resend") {
      // Key and sender are checked by shape only; their values never appear
      // in errors or logs.
      if (
        !enabled ||
        typeof env.RESEND_API_KEY !== "string" ||
        !/^re_[A-Za-z0-9_-]{16,200}$/.test(env.RESEND_API_KEY) ||
        typeof env.IDENTITY_EMAIL_FROM !== "string" ||
        !RESEND_SENDER.test(env.IDENTITY_EMAIL_FROM)
      )
        throw new Error(
          "Invalid identity delivery configuration; details suppressed.",
        );
    }
    if (mode === "https") {
      let url: URL;
      try {
        url = new URL(String(env[`${name}_URL`] ?? ""));
      } catch {
        throw new Error("Incomplete identity delivery configuration.");
      }
      if (
        !enabled ||
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.hash ||
        url.search ||
        !url.hostname.includes(".") ||
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        typeof env[`${name}_TOKEN`] !== "string" ||
        String(env[`${name}_TOKEN`]).length < 32
      )
        throw new Error(
          "Invalid identity delivery configuration; details suppressed.",
        );
    }
    result[`${name}_TRANSPORT`] = mode;
  }
  return { ...result, IDENTITY_ENABLED: enabled };
}
