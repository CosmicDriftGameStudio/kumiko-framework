type Send = (path: string, init: RequestInit) => Promise<Response>;

export function createKumikoClient(
  send: Send = (path, init) => fetch(path, init),
  cookies: () => string = () => document.cookie,
) {
  // Secure deployments prefix the cookie name with __Host-.
  const csrfToken = () => {
    const jar = new Map(
      cookies()
        .split("; ")
        .map((pair) => {
          const [name, value = ""] = pair.split("=");
          return [name, value] as const;
        }),
    );
    return decodeURIComponent(jar.get("__Host-kumiko_csrf") ?? jar.get("kumiko_csrf") ?? "");
  };

  async function post<T>(path: string, body: unknown): Promise<T> {
    const response = await send(path, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken() },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path} failed with ${response.status}`);
    return (await response.json()) as T;
  }

  return {
    login: (email: string, password: string) => post("/api/auth/login", { email, password }),
    query: async <T>(type: string, payload: unknown) =>
      (await post<{ data: T }>("/api/query", { type, payload })).data,
    write: async <T>(type: string, payload: unknown) =>
      (await post<{ data: T }>("/api/write", { type, payload })).data,
  };
}
