/**
 * Request URLs are logged, so secrets carried in them are removed first: every query value (OAuth codes, states, reset
 * tokens) and the token segment of invitation and public-profile links.
 */
export function redactUrl(url: string | undefined) {
  if (!url) return url;
  const [path = '', query] = url.split('?', 2);
  const safePath = path.replace(/(\/api\/(?:invitations|recruiter-invitations|public\/profiles|public\/offers\/verify)\/)[^/]+/i, '$1[redacted]');
  return query === undefined ? safePath : `${safePath}?${query.split('&').map((p) => `${p.split('=')[0]}=[redacted]`).join('&')}`;
}
