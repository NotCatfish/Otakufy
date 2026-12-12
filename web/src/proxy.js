import { createServerClient } from '@supabase/ssr'
import { NextResponse } from 'next/server'

export async function proxy(request) {
  const { pathname } = request.nextUrl
  const isDynamicSsrRoute =
    pathname.startsWith('/practice/') ||
    pathname.startsWith('/dictionary/') ||
    pathname.startsWith('/profile/')

  const nonce = isDynamicSsrRoute ? Buffer.from(crypto.randomUUID()).toString('base64') : null
  const requestHeaders = new Headers(request.headers)
  if (nonce) {
    requestHeaders.set('x-nonce', nonce)
  }

  let supabaseResponse = NextResponse.next({
    request: { headers: requestHeaders },
  })

  const protectedPaths = ['/profile', '/friends']
  const isProtectedRoute = protectedPaths.some(p => pathname.startsWith(p))
  const isLoginRoute = pathname.startsWith('/login')

  if (isProtectedRoute || isLoginRoute) {
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      {
        cookies: {
          getAll() {
            return request.cookies.getAll()
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
            supabaseResponse = NextResponse.next({
              request: { headers: requestHeaders },
            })
            cookiesToSet.forEach(({ name, value, options }) =>
              supabaseResponse.cookies.set(name, value, options)
            )
          },
        },
      }
    )

    let user = null
    try {
      const { data } = await supabase.auth.getUser()
      user = data?.user || null
    } catch (err) {
      console.error('Proxy auth check error:', err)
    }

    if (isProtectedRoute && !user) {
      const redirectUrl = new URL('/login', request.url)
      redirectUrl.searchParams.set('redirect', pathname)
      return NextResponse.redirect(redirectUrl)
    }

    const isResetFlow = request.nextUrl.searchParams.get('reset') === 'true'
    const isOAuthLogin = request.nextUrl.searchParams.get('oauth_login') === '1'
    if (isLoginRoute && user && !isResetFlow && !isOAuthLogin) {
      return NextResponse.redirect(new URL('/', request.url))
    }
  }

  // Attach enterprise HTTP security headers to every response
  supabaseResponse.headers.set('X-Frame-Options', 'DENY')
  supabaseResponse.headers.set('X-Content-Type-Options', 'nosniff')
  supabaseResponse.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  supabaseResponse.headers.set(
    'Strict-Transport-Security',
    'max-age=63072000; includeSubDomains; preload'
  )
  const isDev = process.env.NODE_ENV !== 'production'
  const scriptPolicy = nonce
    ? `'self' 'nonce-${nonce}'`
    : `'self' 'unsafe-inline'`
  const scriptSrc = isDev
    ? `${scriptPolicy} 'unsafe-eval' https://*.supabase.co https://*.sentry.io https://challenges.cloudflare.com`
    : `${scriptPolicy} https://*.supabase.co https://*.sentry.io https://challenges.cloudflare.com`
  // style-src retains 'unsafe-inline' because React runtime style={} props and GPU View Transitions inject inline style attributes.
  supabaseResponse.headers.set(
    'Content-Security-Policy',
    `default-src 'self'; script-src ${scriptSrc}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://*.supabase.co https://*.sentry.io https://*.googleusercontent.com; media-src 'self' blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.sentry.io https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self';`
  )

  return supabaseResponse
}

export default proxy

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|api/|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
