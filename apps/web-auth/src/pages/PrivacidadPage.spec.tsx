import { obtenerPerfil } from '@menyu/auth-client'
import { act, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../App'
import { irA } from '../lib/navegar'
import { crearSupabaseSimulado, sesion } from '../test/supabaseSimulado'

const cliente = vi.hoisted(() => ({ actual: null as ReturnType<typeof crearSupabaseSimulado> | null }))
vi.mock('@menyu/auth-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@menyu/auth-client')>()),
  clienteAuth: () => cliente.actual,
  obtenerPerfil: vi.fn(),
}))
vi.mock('../lib/navegar', () => ({ irA: vi.fn() }))

// La App entera, para comprobar también la ruta: Google y su bot la visitan sin sesión, y no tiene que redirigir a nadie.
function abrir(ruta: string) {
  window.history.pushState({}, '', ruta)
  render(<App />)
}

describe('/privacidad', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cliente.actual = crearSupabaseSimulado()
  })

  it('se ve sin sesión, sin revisar la sesión ni llamar a /auth/me', () => {
    cliente.actual!.auth.getSession.mockResolvedValue({ data: { session: null } })
    abrir('/privacidad')

    expect(screen.getByRole('heading', { level: 1, name: 'Política de privacidad' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Qué datos recibimos' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Volver' })).toHaveAttribute('href', '/')
    expect(cliente.actual!.auth.getSession).not.toHaveBeenCalled()
    expect(obtenerPerfil).not.toHaveBeenCalled()
  })

  // B-94: lo que se le escribe al asistente sale hacia Gemini y se guarda: la política lo tiene que decir.
  it('dice que lo que se le escribe al asistente se envía a Gemini, que se guarda y cuándo se borra', () => {
    cliente.actual!.auth.getSession.mockResolvedValue({ data: { session: null } })
    abrir('/privacidad')

    expect(screen.getByText(/Si usás el asistente de la carta/)).toBeInTheDocument()
    expect(screen.getByText(/Google \(Gemini\)/)).toBeInTheDocument()
    expect(screen.getByText(/Google puede usar ese contenido para mejorar sus productos/)).toBeInTheDocument()
    expect(screen.getByText(/se borran solas a los 90 días/)).toBeInTheDocument()
  })

  it('con una sesión abierta tampoco la lee ni redirige', async () => {
    cliente.actual!.auth.getSession.mockResolvedValue({ data: { session: sesion() } })
    abrir('/privacidad')
    // Que termine cualquier efecto asincrónico que pudiera redirigir antes de mirar.
    await act(async () => {
      await new Promise((resolver) => setTimeout(resolver, 0))
    })

    expect(screen.getByRole('heading', { level: 1, name: 'Política de privacidad' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/privacidad')
    expect(cliente.actual!.auth.getSession).not.toHaveBeenCalled()
    expect(obtenerPerfil).not.toHaveBeenCalled()
    expect(irA).not.toHaveBeenCalled()
  })
})
