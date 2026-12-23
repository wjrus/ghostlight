import { isIP } from 'node:net'
import { distinct, pin, validateName } from './friend-identity.ts'

export type Member = { name: string; sid: string; key: string; linkHost?: string }
export type Report = { from: string; to: string; ms: number }

// Every server computes the same tree from the same snapshot. Sort by ASCII
// name first so ties never depend on local collation or the order of arrivals.
export function routes(self: string, members: Member[], reports: Report[]) {
  const nodes = [...members].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  const names = nodes.map((node) => node.name)
  const local = names.indexOf(self)
  if (local < 0 || nodes.length > 9) throw new Error('Invalid network membership.')
  distinct(nodes)

  // A missing direction costs twice the longest valid measurement. Any
  // fully measured pair wins over a pair measured in just one direction.
  const missing = 60_000
  const times = nodes.map(() => Array<number>(nodes.length).fill(missing))
  for (const { from, to, ms } of reports) {
    const a = names.indexOf(from)
    const b = names.indexOf(to)
    if (a < 0 || b < 0 || a === b) continue
    if (!Number.isInteger(ms) || ms < 1 || ms > 30_000 || times[a][b] !== missing)
      throw new Error('Invalid or duplicate link measurement.')
    times[a][b] = ms
  }
  const cost = (a: number, b: number) => (times[a][b] + times[b][a]) / 2

  // Prim's algorithm. There are at most 36 candidate edges.
  const ids = nodes.map((_, i) => i)
  const edges = ids.flatMap((a) => ids.slice(a + 1).map((b) => ({ a, b, ms: cost(a, b) })))
  edges.sort((x, y) => x.ms - y.ms)
  const tree = nodes.map(() => [] as number[])
  const included = new Set([0])
  while (included.size < nodes.length) {
    const { a, b } = edges.find((edge) => included.has(edge.a) !== included.has(edge.b))!
    tree[a].push(b)
    tree[b].push(a)
    included.add(a).add(b)
  }

  // Choose the root with the least total travel time along the tree.
  function distances(root: number) {
    const result: number[] = []
    function visit(node: number, parent: number, ms: number) {
      result[node] = ms
      for (const next of tree[node]) if (next !== parent) visit(next, node, ms + cost(node, next))
    }
    visit(root, -1, 0)
    return result
  }
  const total = (row: number[]) => row.reduce((sum, ms) => sum + ms, 0)
  const distance = ids.map(distances).sort((a, b) => total(a) - total(b))[0]

  // Each pair has one dialer, including backup links. UnrealIRCd skips
  // servers already reachable through another member and retries after a split.
  const dial = (i: number) => {
    if ((times[local][i] === missing) !== (times[i][local] === missing))
      return times[local][i] !== missing
    return distance[local] > distance[i] || (distance[local] === distance[i] && local > i)
  }
  const primary = (i: number) => tree[local].includes(i)
  const order = (i: number) => (!dial(i) ? 2 : primary(i) ? 0 : 1)
  return ids
    .filter((i) => i !== local)
    .sort((a, b) => order(a) - order(b) || cost(local, a) - cost(local, b))
    .map((i) => ({ peer: nodes[i], dial: dial(i), primary: primary(i) }))
}

export function linkBlocks(
  self: string,
  members: Member[],
  reports: Report[],
  addresses: ReadonlyMap<string, string>,
): string[] {
  return routes(self, members, reports).map(({ peer, dial }) => {
    const ip = dial ? addresses.get(peer.name) : undefined
    validateName(peer.name, peer.sid)
    const block = ['link ' + peer.name + ' {', '  incoming { mask *; }']
    if (ip !== undefined) {
      if (!isIP(ip) || ip.includes('%')) throw new Error('Expected a resolved address.')
      block.push('  outgoing { hostname ' + ip + '; port 6900; options { tls; autoconnect; } }')
    }
    block.push('  password "' + pin(peer) + '" { spkifp; }', '  hub *;', '  class friends;', '}')
    return block.join('\n')
  })
}
