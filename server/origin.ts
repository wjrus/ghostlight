export function publicOrigin(value: string): URL {
  const url = new URL(value)
  if (
    url.origin !== value ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    )
  ) {
    throw new Error(
      'Set ORIGIN to an HTTPS origin or a local HTTP origin, without a trailing slash.',
    )
  }
  return url
}
