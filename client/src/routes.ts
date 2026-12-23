// A full navigation separates the two workspaces, including their request
// credentials. Workers have their own URL, so the tab passes its route.
export const ownerPage = typeof location !== 'undefined' && location.pathname === '/owner'
export function apiRoot(owner = ownerPage) {
  return owner ? '/owner/api/' : '/api/'
}
