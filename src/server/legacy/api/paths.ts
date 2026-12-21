const API_PREFIXES = ['/action', '/file', '/files', '/readfile']

export function isApiLikePath(pathname: string): boolean {
  return API_PREFIXES.some(prefix => (
    pathname === prefix || pathname.startsWith(`${prefix}/`)
  ))
}
