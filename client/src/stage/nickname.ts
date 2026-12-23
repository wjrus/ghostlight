// Account names are more restrictive than IRC nicknames. Generated guest
// names never become suggestions for a permanent sign-in name.
export function signupName(nick = '') {
  return /^[a-z][a-z0-9_-]{2,23}$/i.test(nick) && !/^ghost[0-9a-f]{8}$/i.test(nick) ? nick : ''
}
