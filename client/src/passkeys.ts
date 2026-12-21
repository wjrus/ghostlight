import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
} from '@simplewebauthn/browser'
import { ApiError, post } from './api.ts'

export const canUsePasskeys =
  window.isSecureContext &&
  browserSupportsWebAuthn() &&
  !/^(?:\d+\.){3}\d+$|^\[/.test(location.hostname)

export async function signInWithPasskey() {
  const optionsJSON = await post('passkey-options')
  const response = await startAuthentication({ optionsJSON }).catch(() => {
    throw new ApiError(400, 'Passkey sign-in didn’t finish. Try again or use your password.')
  })
  return post('passkey', { response })
}

export async function registerPasskey(password: string) {
  const optionsJSON = await post('add-passkey-options', { password })
  const response = await startRegistration({ optionsJSON }).catch((error) => {
    throw new ApiError(
      400,
      error?.name === 'InvalidStateError'
        ? 'This passkey is already registered.'
        : 'Passkey setup didn’t finish. Try again with a device that supports user verification.',
    )
  })
  return post('add-passkey', { response })
}
