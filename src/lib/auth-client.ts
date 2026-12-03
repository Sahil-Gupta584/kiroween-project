import { createAuthClient } from 'better-auth/react'
import { magicLinkClient } from 'better-auth/client/plugins'
import { GOOGLE_HEALTH_SCOPES } from '#/lib/health/types'

export const authClient = createAuthClient({ plugins: [magicLinkClient()] })

export const useSession = () => authClient.useSession()

export function signInWithGoogle(callbackURL = '/dashboard') {
  return authClient.signIn.social({ provider: 'google', callbackURL })
}

// Asks for the Google Health permissions on top of the login grant. Offline access gives a
// refresh token, which the daily cron needs to read vitals while the user is away. Login itself
// stays name-and-email only.
export function connectGoogleHealth(callbackURL = '/dashboard/sleep') {
  return authClient.linkSocial({
    provider: 'google',
    scopes: [...GOOGLE_HEALTH_SCOPES],
    callbackURL,
    additionalParams: { access_type: 'offline', prompt: 'consent' },
  })
}

export function sendMagicLinkEmail(email: string, name?: string, callbackURL = '/dashboard') {
  return authClient.signIn.magicLink({ email, name, callbackURL })
}

export function signOut() {
  return authClient.signOut()
}
