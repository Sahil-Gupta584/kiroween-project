import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState } from 'react'
import {
  ChevronDown,
  History,
  LayoutDashboard,
  LogOut,
  Moon,
  Settings,
  Utensils,
} from 'lucide-react'
import { signOut } from '#/lib/auth-client'
import { cn } from '#/lib/utils'

type ProfileUser = { name?: string | null; email?: string | null; image?: string | null }

// The header nav. Hidden on small screens, where the profile menu lists the same items.
export const APP_NAV = [
  { label: 'Dashboard', to: '/dashboard', icon: LayoutDashboard },
  { label: 'Calories', to: '/dashboard/calories', icon: Utensils },
  { label: 'Sleep', to: '/dashboard/sleep', icon: Moon },
] as const

// Always in the profile menu, on every screen size.
const ACCOUNT_LINKS = [
  { label: 'History', to: '/history', icon: History },
  { label: 'Settings', to: '/settings', icon: Settings },
] as const

function initialsOf(user: ProfileUser): string {
  const fromName = (user.name ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
  return (fromName || user.email?.[0] || 'U').toUpperCase()
}

function Avatar({ user, size }: { user: ProfileUser; size: 'sm' | 'md' }) {
  const [failed, setFailed] = useState(false)
  const dimensions = size === 'md' ? 'size-9 text-sm' : 'size-8 text-xs'
  if (user.image && !failed) {
    return (
      <img
        src={user.image}
        alt=""
        // Google profile photos can refuse requests that send a Referer.
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn(dimensions, 'shrink-0 rounded-full object-cover')}
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        dimensions,
        'grid shrink-0 place-items-center rounded-full bg-[#2b66f2]/12 font-bold text-[#2b66f2]',
      )}
    >
      {initialsOf(user)}
    </span>
  )
}

export function ProfileMenu({ user }: { user: ProfileUser }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()
  const displayName = user.name || user.email || 'Your account'

  function items(): HTMLElement[] {
    return Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
  }

  function close(returnFocus: boolean) {
    setOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  function onMenuKeyDown(event: React.KeyboardEvent) {
    const list = items()
    const index = list.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      list[(index + 1) % list.length]?.focus()
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      list[(index - 1 + list.length) % list.length]?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      list[0]?.focus()
    } else if (event.key === 'End') {
      event.preventDefault()
      list[list.length - 1]?.focus()
    } else if (event.key === 'Tab') {
      close(false)
    }
  }

  async function handleSignOut() {
    setSigningOut(true)
    setError(null)
    try {
      await signOut()
      void navigate({ to: '/' })
    } catch (cause) {
      console.error('[profile] sign out failed:', cause)
      setError('Sign out failed. Check your connection and try again.')
      setSigningOut(false)
    }
  }

  const itemClass =
    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-[#0d1b2a] outline-none hover:bg-[#eef3fb] focus-visible:bg-[#eef3fb] focus-visible:ring-2 focus-visible:ring-[#2b66f2]/40'

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault()
            setOpen(true)
          }
        }}
        className="flex items-center gap-2 rounded-xl px-1.5 py-1 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2b66f2]/40"
      >
        <Avatar user={user} size="sm" />
        <span className="hidden max-w-[140px] truncate text-sm font-semibold text-[#0d1b2a] sm:inline">
          {displayName}
        </span>
        <ChevronDown
          className={cn('size-4 text-[#5a6678] motion-safe:transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
        <span className="sr-only">Account menu</span>
      </button>

      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKeyDown}
          className="absolute right-0 top-full z-40 mt-2 w-64 rounded-2xl border border-[#0d1b2a14] bg-white p-1.5 shadow-[0_12px_32px_rgba(13,27,42,0.14)]"
        >
          <div className="flex items-center gap-2.5 px-2.5 py-2">
            <Avatar user={user} size="md" />
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[#0d1b2a]">{displayName}</p>
              {user.email && user.email !== displayName ? (
                <p className="truncate text-xs text-[#5a6678]">{user.email}</p>
              ) : null}
            </div>
          </div>

          {/* The header nav is hidden below sm, so the menu carries it there. */}
          <div className="my-1 border-t border-[#0d1b2a0d] pt-1 sm:hidden">
            {APP_NAV.map(({ label, to, icon: Icon }) => (
              <Link key={to} to={to} role="menuitem" className={itemClass} onClick={() => close(false)}>
                <Icon className="size-4 text-[#5a6678]" aria-hidden="true" />
                {label}
              </Link>
            ))}
          </div>

          <div className="my-1 border-t border-[#0d1b2a0d] pt-1">
            {ACCOUNT_LINKS.map(({ label, to, icon: Icon }) => (
              <Link key={to} to={to} role="menuitem" className={itemClass} onClick={() => close(false)}>
                <Icon className="size-4 text-[#5a6678]" aria-hidden="true" />
                {label}
              </Link>
            ))}
          </div>

          <div className="my-1 border-t border-[#0d1b2a0d] pt-1">
            <button
              type="button"
              role="menuitem"
              disabled={signingOut}
              onClick={() => void handleSignOut()}
              className={cn(itemClass, 'text-rose-600 hover:bg-rose-50 focus-visible:bg-rose-50')}
            >
              <LogOut className="size-4" aria-hidden="true" />
              {signingOut ? 'Signing out…' : 'Log out'}
            </button>
          </div>
          {error ? (
            <p role="alert" className="px-2.5 pb-1.5 text-xs font-semibold text-rose-700">
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
