import { isUtf8 } from 'node:buffer'
import { MAX_PASTE_BYTES, pasteName } from '../contract.ts'
import { ExpiringFiles } from './uploads.ts'
import { check } from './validation.ts'

export class Pastes extends ExpiringFiles {
  constructor(directory: string) {
    super(directory, {
      label: 'Paste',
      name: pasteName,
      fileBytes: MAX_PASTE_BYTES,
      maxCount: 256,
      maxBytes: 16 * 1024 * 1024,
    })
  }

  async save(data: Buffer, hours: number, active: () => boolean) {
    check(data.length <= MAX_PASTE_BYTES, 'Paste exceeds 128 KiB.', 413)
    check(isUtf8(data), 'Share a UTF-8 text or code snippet.', 415)
    const text = data.toString('utf8')
    check(text.trim(), 'Enter some text to share.')
    // Preserve indentation and line endings. Reject binary data, terminal
    // escape sequences and direction controls that can disguise source code.
    check(
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\p{Bidi_Control}]/u.test(text),
      'Remove control characters before sharing this paste.',
      415,
    )
    return this.publish(data, 'txt', hours, active)
  }

  protected mimeType() {
    return 'text/plain; charset=utf-8'
  }
}
