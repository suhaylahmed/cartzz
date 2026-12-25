export function agentEndpoint(path: string) {
  const base = process.env.CARTFOLIO_AGENT_URL;
  const token = process.env.CARTFOLIO_AGENT_TOKEN;
  if (!base || !token || token.length < 32) return null;
  try {
    const url = new URL(base);
    const loopback = ["127.0.0.1", "localhost"].includes(url.hostname);
    const railwayPrivate = process.env.RAILWAY_ENVIRONMENT_ID && /^[a-z0-9-]+\.railway\.internal$/.test(url.hostname);
    if ((url.protocol !== "https:" && !(url.protocol === "http:" && (loopback || railwayPrivate))) ||
        url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { url: new URL(path, url), token };
  } catch { return null; }
}
