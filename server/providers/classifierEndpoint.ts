/**
 * The Python classifier receives the current chat message. Resolve its endpoint only
 * from a local service URL, including an optional deployment path prefix.
 */
export function pythonClassifierEndpoint(): string | undefined {
  const configured = process.env.PYTHON_AI_SERVICE_URL?.trim();
  if (!configured) return;
  let url: URL;
  try {
    url = new URL(configured);
  } catch {
    return;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return;
  }
  url.pathname = url.pathname.replace(/\/+$/, '') + '/classify';
  return url.href;
}

export function isPythonClassifierConfigured(): boolean {
  return Boolean(pythonClassifierEndpoint());
}
