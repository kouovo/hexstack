export type SessionCookieOptions = {
  /** Adds `Secure` and uses the `__Host-` prefix. Keep true in production; Safari needs false for plain-http localhost. */
  readonly secure: boolean;
};

export interface SessionCookie {
  readonly name: string;
  serialize(token: string, expiresAt: Date, now?: Date): string;
  clear(): string;
  read(cookieHeader: string | null | undefined): string | undefined;
}

/**
 * Creates a cookie codec bound to an explicit `secure` setting (no module-level env reads).
 * `__Host-` prevents subdomains from injecting a Domain cookie with the same name; plain-HTTP
 * local development falls back to `app_session`.
 */
export function createSessionCookie({ secure }: SessionCookieOptions): SessionCookie {
  const name = secure ? "__Host-app_session" : "app_session";

  const attributes = (maxAgeSeconds: number): string =>
    ["Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`, ...(secure ? ["Secure"] : [])].join("; ");

  return {
    name,
    serialize(token: string, expiresAt: Date, now = new Date()): string {
      const maxAge = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
      return `${name}=${token}; ${attributes(maxAge)}`;
    },
    clear(): string {
      return `${name}=; ${attributes(0)}`;
    },
    read(cookieHeader: string | null | undefined): string | undefined {
      if (!cookieHeader) return undefined;
      for (const part of cookieHeader.split(";")) {
        const [partName, ...value] = part.trim().split("=");
        if (partName === name) return value.join("=") || undefined;
      }
      return undefined;
    },
  };
}

/** Secure-by-default cookie codec for callers that do not override `SESSION_COOKIE_SECURE`. */
export const defaultSessionCookie = createSessionCookie({ secure: true });
