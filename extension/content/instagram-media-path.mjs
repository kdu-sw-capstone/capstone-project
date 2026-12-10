// Instagram links to the same public media both with and without the author's handle.
const prefixedMedia = /^\/([a-z\d._]{1,30})(\/(?:p|reel)\/[\w-]+(?:\/c\/\d+(?:\/r\/\d+)?)?\/?)$/i;
const reserved = new Set(['accounts', 'api', 'auth', 'challenge', 'developer', 'developers',
  'direct', 'directory', 'emails', 'explore', 'graphql', 'legal', 'login', 'oauth', 'p',
  'reel', 'reels', 'settings', 'stories', 'two_factor', 'web']);

export function canonicalInstagramMediaPath(pathname) {
  const parts = prefixedMedia.exec(pathname);
  return parts && !reserved.has(parts[1].toLowerCase()) ? parts[2] : pathname;
}
