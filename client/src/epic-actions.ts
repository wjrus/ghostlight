import type { EpicRuntime } from '../../contract.ts'
type Form = NonNullable<EpicRuntime['forms']>[number]

// One literal argument or phrase. EPIC5 aliases can evaluate input, so keep
// expressions, separators, quotes and control bytes out of generated commands.
export function formArgument(form: Form, raw: string) {
  const value = raw.trim()
  if (value.length > 120 || !/^[\p{L}\p{N}\p{M} _.,#@?!-]+$/u.test(value)) return
  if (form.type === 'number' && !/^-?[0-9]{1,12}(?:\.[0-9]{1,6})?$/.test(value)) return
  if (form.type === 'choice' && !form.choices?.includes(value)) return
  return value
}
