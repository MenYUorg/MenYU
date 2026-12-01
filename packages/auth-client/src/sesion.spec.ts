import { AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clienteAuth } from './cliente'
import { renovarSesion, tokenDeAcceso } from './sesion'
import { crearAuthSimulado, sesion, type AuthSimulado } from './test/authSimulado'

vi.mock('./cliente', () => ({ clienteAuth: vi.fn() }))

let auth: AuthSimulado

beforeEach(() => {
  auth = crearAuthSimulado()
  vi.mocked(clienteAuth).mockReturnValue({ auth } as never)
})

describe('tokenDeAcceso', () => {
  it('sin sesión es null', async () => {
    expect(await tokenDeAcceso()).toBeNull()
  })

  it('con sesión es su access token, leído en cada llamada', async () => {
    auth.sesion = sesion('uid-1', 'token-1')
    expect(await tokenDeAcceso()).toBe('token-1')
    auth.sesion = sesion('uid-1', 'token-2')
    expect(await tokenDeAcceso()).toBe('token-2')
  })
})

describe('renovarSesion', () => {
  it('devuelve el token nuevo', async () => {
    auth.refreshSession.mockResolvedValueOnce({ data: { session: sesion('uid-1', 'nuevo') }, error: null })
    expect(await renovarSesion()).toBe('nuevo')
  })

  it('si Supabase no la renueva, null', async () => {
    auth.refreshSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('refresh token vencido') } as never)
    expect(await renovarSesion()).toBeNull()
  })

  // B-44: sin red no se sabe si la sesión sirve: no es lo mismo que perderla
  it('si falla por la red, avisa con un error en vez de dar la sesión por perdida', async () => {
    auth.refreshSession.mockResolvedValueOnce({ data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0) } as never)

    await expect(renovarSesion()).rejects.toThrow('Sin conexión: no pudimos renovar la sesión. Probá de nuevo en un momento.')
  })

  it('sin error pero sin sesión, null', async () => {
    expect(await renovarSesion()).toBeNull()
  })
})
