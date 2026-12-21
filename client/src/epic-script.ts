export interface Token {
  kind?: 'comment' | 'command' | 'variable' | 'block' | 'string'
  text: string
}

// Only colour the visible lines. A valid file can have 131,072 lines or one
// very long command. Bound the number of rendered spans in both cases.
export function highlight(lines: string[], first: number, count: number) {
  let inComment = false
  let budget = 2048
  const visible = []
  for (let i = 0; i < Math.min(first + count, lines.length); i++) {
    const line = lines[i]!
    const block = inComment || /^\s*\/\*/.test(line)
    if (block) inComment = !line.includes('*/')
    if (i < first) continue
    const tokens: Token[] = []
    visible.push({ number: i + 1, tokens })
    if (block || /^\s*#/.test(line)) {
      tokens.push({ text: line, kind: 'comment' })
      continue
    }
    let end = 0
    let command = true
    // Split ordinary words before punctuation so that e.g. "$T}" includes
    // the closing brace. An unmatched double quote is just literal text.
    const words = /\\.|"(?:[^"\\]|\\.)*"|\$(?:[\w.]+|[-*#?!@~$])|[{};]|[^\s$"{};\\]+|\S/g
    for (const match of line.matchAll(words)) {
      if (budget <= 0) break
      const text = match[0]
      const index = match.index
      let kind: Token['kind']
      if (text.startsWith('"') && text.length > 1) kind = 'string'
      else if (text.startsWith('$')) kind = 'variable'
      else if ('{};'.includes(text)) kind = 'block'
      else if (command) kind = 'command'
      command = text === '{' || text === ';'
      if (!kind) continue
      if (index > end) tokens.push({ text: line.slice(end, index) })
      tokens.push({ text, kind })
      end = index + text.length
      budget--
    }
    if (end < line.length) tokens.push({ text: line.slice(end) })
  }
  return visible
}
