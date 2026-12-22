import { ApiError, get, post } from './api.ts'
import type { Address } from './chat.ts'

// A failed request may already have reached EPIC5. Check the receipt instead
// of retrying a command. Acceptance does not confirm an IRC server response.
export async function sendInput(
  address: Address,
  text: string,
  sensitive = false,
  guard?: { connectedAt?: number; automatic?: number },
): Promise<void> {
  if (guard && !guard.connectedAt) throw new ApiError(409, 'Wait for the network to reconnect.')
  const sendId = crypto.randomUUID()
  try {
    await post('input', {
      networkId: address.networkId,
      target: address.target,
      text,
      sendId,
      ...guard,
      ...(sensitive && { private: true }),
    })
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) throw error
    const receipt = await get('input-status', { networkId: address.networkId, sendId }).catch(
      () => undefined,
    )
    if (!receipt?.accepted)
      throw new ApiError(503, 'Delivery uncertain. Check the conversation before trying again.')
  }
}
