// Keep the browser API and preview helpers out of the IRC and engine images.
export const ircPorts = [
  6697, 6660, 6661, 6662, 6663, 6664, 6665, 6666, 6667, 6668, 6669, 6698, 6699, 7000, 7001, 7070,
  9999, 443,
]

export function validNick(value: string): boolean {
  // EPIC5's check_nickname accepts the ASCII range 'A' through '}'.
  return /^[A-}][A-}0-9-]{0,29}$/.test(value)
}

export function validChannel(value: string): boolean {
  return /^[#&][^\s,:\x00-\x1f\x7f]+$/u.test(value) && new TextEncoder().encode(value).length <= 100
}

export function validScriptName(value: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,63}$/.test(value)
}

export function validHost(value: string): boolean {
  return (
    value.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i.test(value)
  )
}
