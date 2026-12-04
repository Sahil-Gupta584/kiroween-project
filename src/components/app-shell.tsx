import { Link, useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useSession } from '#/lib/auth-client'
import { cn } from '#/lib/utils'
import { BrandMark } from '#/components/brand-mark'
import { APP_NAV, ProfileMenu } from '#/components/profile-menu'

function isActive(pathname: string, to: string): boolean {
  // /dashboard is also the parent of /dashboard/food and /dashboard/sleep.
  return to === '/dashboard'
    ? pathname === '/dashboard' || pathname === '/dashboard/'
    : pathname.startsWith(to)
}

export function AppShell({ children }: { children: ReactNode }) {
  const { data: session } = useSession()
  const pathname = useRouterState({ select: (routerState) => routerState.location.pathname })

  return (
    <div className="relative flex min-h-dvh flex-col bg-[#faf8f5] text-[#0d1b2a]">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-[#0d1b2a14] bg-[#faf8f5]/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
          <Link to="/dashboard" className="group flex shrink-0 items-center gap-2.5">
            <BrandMark className="size-7 text-[#2b66f2] transition-transform duration-300 group-hover:rotate-[-6deg]" />
            <span className="font-display text-lg font-bold leading-none tracking-tight text-[#0d1b2a]">
              StakeFit
            </span>
          </Link>

          <nav aria-label="Main" className="hidden items-center gap-1 sm:flex">
            {APP_NAV.map(({ label, to }) => {
              const active = isActive(pathname, to)
              return (
                <Link
                  key={to}
                  to={to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'rounded-xl px-3 py-1.5 text-xs font-bold transition-colors',
                    active
                      ? 'bg-[#2b66f2]/10 text-[#2b66f2]'
                      : 'text-[#5a6678] hover:bg-white hover:text-[#0d1b2a]',
                  )}
                >
                  {label}
                </Link>
              )
            })}
          </nav>

          {session ? <ProfileMenu user={session.user} /> : <span className="size-8" aria-hidden="true" />}
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-3xl flex-1 px-4 pt-7 pb-12 sm:px-6 sm:pt-10"
      >
        {children}
      </main>
    </div>
  )
}
