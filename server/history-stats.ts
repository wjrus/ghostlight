import type { DatabaseSync } from 'node:sqlite'
import type { ChannelStats } from '../contract.ts'
import { validChannel } from '../irc-rules.ts'
import { fold } from './irc.ts'
import { check, HttpError, string, targetName } from './validation.ts'

const hour = 3_600_000
const day = 24 * hour

// Represent the browser's wall clock on a UTC scale so calendar arithmetic
// never depends on the host time zone. Keep milliseconds for boundary checks.
function clock(timeZone: string) {
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    })
  } catch {
    throw new HttpError(400, 'Invalid time zone.')
  }
  return (time: number) => {
    const local = Object.fromEntries(
      format.formatToParts(time).map(({ type, value }) => [type, Number(value)]),
    )
    return Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      local.second,
      time % 1000,
    )
  }
}

function firstMatch(low: number, high: number, matches: (time: number) => boolean) {
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (matches(mid)) high = mid
    else low = mid + 1
  }
  return low
}

// Sample the zone once per day and locate offset transitions precisely.
// SQLite can then group a whole span of messages at the same offset. Repeated
// hours contribute to one local bucket and skipped hours stay empty.
function* spans(local: (time: number) => number, start: number, end: number) {
  while (start < end) {
    const offset = local(start) - start
    const changed = (time: number) => local(time) - time !== offset
    let edge = start
    while (edge + day < end && !changed(edge + day)) edge += day
    const stop = firstMatch(edge + 1, Math.min(edge + day, end), changed)
    yield { start, stop, offset }
    start = stop
  }
}

function calendar(start: number, today: number, counts: Map<number, number>) {
  const month = (date: Date) => 12 * date.getUTCFullYear() + date.getUTCMonth()
  const interval: ChannelStats['interval'] =
    today - start < 90 * day
      ? 'day'
      : month(new Date(today)) - month(new Date(start)) < 120
        ? 'month'
        : 'year'
  const length = { day: 10, month: 7, year: 4 }[interval]
  const activity: ChannelStats['activity'] = []
  for (let time = start; time <= today; time += day) {
    const date = new Date(time).toISOString().slice(0, length)
    const messages = counts.get(time) ?? 0
    const last = activity.at(-1)
    if (last?.date === date) last.messages += messages
    else activity.push({ date, messages })
  }
  return { interval, activity }
}

export function channelStats(db: DatabaseSync, params: URLSearchParams): ChannelStats {
  const network = string(params.get('networkId'), 'network', 100)
  const target = targetName(params.get('target'))
  const range = params.get('stats')
  check(validChannel(target), 'Statistics require a channel.')
  check(
    params.size === 4 && range && ['7', '30', '90', 'all'].includes(range),
    'Invalid statistics range.',
  )
  const local = clock(string(params.get('timeZone'), 'time zone', 64))
  const key = fold(target, 'ascii')
  // A web update may run against an older IRC service and schema.
  check(
    db.prepare("SELECT 1 FROM pragma_table_info('history_policy') WHERE name='permanent'").get() &&
      db
        .prepare(
          `SELECT 1 FROM chats c JOIN history_policy p USING(network,key)
      WHERE c.network=? AND c.key=? AND c.hidden=0 AND p.permanent=1 AND p.sensitive=0`,
        )
        .get(network, key),
    'Enable permanent logging in an open channel to see statistics.',
    409,
  )

  const now = Date.now()
  const today = Math.floor(local(now) / day) * day
  const start = range === 'all' ? undefined : today - (Number(range) - 1) * day
  const since =
    start === undefined
      ? 0
      : firstMatch(Math.max(0, start - day), start + day, (time) => local(time) >= start)
  const where = `FROM messages WHERE network=? AND key=? AND time>=? AND time<?
    AND kind IN ('message','action')`
  // SQLite NOCASE folds only ASCII letters, matching the stored chat keys.
  // Window totals include every participant before the leaderboard is limited.
  const top = db
    .prepare(
      `SELECT min(nick) AS nick, count(*) AS total,
      count(*) OVER () AS participants, sum(count(*)) OVER () AS messages,
      min(min(time)) OVER () AS firstAt, max(max(time)) OVER () AS lastAt
    ${where} GROUP BY nick COLLATE NOCASE
    ORDER BY total DESC, nick COLLATE NOCASE LIMIT 10`,
    )
    .all(network, key, since, now + 1)
  const hours = Array<number>(24).fill(0)
  const counts = new Map<number, number>()
  if (!top.length)
    return {
      messages: 0,
      participants: 0,
      speakers: [],
      hours,
      ...calendar(start ?? today, today, counts),
    }
  const firstAt = Number(top[0].firstAt)
  const lastAt = Number(top[0].lastAt)
  const hourly = db.prepare(`SELECT floor((time+?)/3600000.0) AS bucket, count(*) AS total
    ${where} GROUP BY bucket`)
  for (const span of spans(local, firstAt, lastAt + 1)) {
    for (const row of hourly.iterate(span.offset, network, key, span.start, span.stop)) {
      const bucket = Number(row.bucket)
      const date = Math.floor(bucket / 24) * day
      const total = Number(row.total)
      hours[(bucket + 24) % 24] += total
      counts.set(date, (counts.get(date) ?? 0) + total)
    }
  }
  return {
    messages: Number(top[0].messages),
    participants: Number(top[0].participants),
    speakers: top.map((row) => ({ nick: String(row.nick), messages: Number(row.total) })),
    firstAt,
    lastAt,
    hours,
    ...calendar(start ?? Math.floor(local(firstAt) / day) * day, today, counts),
  }
}
