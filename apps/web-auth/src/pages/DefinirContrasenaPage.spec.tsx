import { obtenerPerfil } from '@menyu/auth-client'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { irA } from '../lib/navegar'
import { recordarVuelta } from '../lib/vuelta'
import { FUTURO_ROUTER } from '../test/router'
import { crearSupabaseSimulado, PERFIL_MOZO, sesion } from '../test/supabaseSimulado'
import { DefinirContrasenaPage } from './DefinirContrasenaPage'

const cliente = vi.hoisted(() => ({ actual: null as ReturnType<typeof crearSupabaseSimulado> | null }))
vi.mock('@menyu/auth-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@menyu/auth-client')>()),
  clienteAuth: () => cliente.actual,
  obtenerPerfil: vi.fn(),
}))
vi.mock('../lib/navegar', () => ({ irA: vi.fn() }))

function renderizar(url: string) {
  render(
    <MemoryRouter initialEntries={[url]} future={FUTURO_ROUTER}>
      <Routes>
        <Route path="/invitacion" element={<DefinirContrasenaPage modo="invitacion" />} />
        <Route path="/restablecer-contrasena" element={<DefinirContrasenaPage modo="recuperacion" />} />
      </Routes>
    </MemoryRouter>,
  )
}

async function guardar(contrasena: string) {
  fireEvent.change(screen.getByLabelText('Contraseña'), { target: { value: contrasena } })
  fireEvent.change(screen.getByLabelText('Repetí la contraseña'), { target: { value: contrasena } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Guardar y entrar' }))
  })
}

describe('DefinirContrasenaPage (invitación)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    cliente.actual = crearSupabaseSimulado()
  })

  it('canjea el link al guardar la contraseña y sigue a la app del rol', async () => {
    const auth = cliente.actual!.auth
    auth.verifyOtp.mockResolvedValue({ data: { user: sesion().user, session: sesion() }, error: null })
    auth.updateUser.mockResolvedValue({ data: { user: sesion().user }, error: null })
    auth.getSession.mockResolvedValue({ data: { session: sesion() } })
    vi.mocked(obtenerPerfil).mockResolvedValue({ tipo: 'ok', perfil: PERFIL_MOZO })

    renderizar('/invitacion?token_hash=hash-1&type=invite')
    expect(screen.getByText('Creá tu contraseña')).toBeInTheDocument()
    expect(auth.verifyOtp).not.toHaveBeenCalled() // abrir el link no lo gasta

    await guardar('una-contrasena')

    expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: 'hash-1', type: 'invite' })
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'una-contrasena' })
    expect(irA).toHaveBeenCalledWith('http://localhost:5175/mozo?restauranteId=rest-1')
  })

  it('con un link vencido lo explica y saca el formulario', async () => {
    cliente.actual!.auth.verifyOtp.mockResolvedValue({
      data: { user: null, session: null },
      error: new AuthApiError('Email link is invalid or has expired', 403, 'otp_expired'),
    })

    renderizar('/invitacion?token_hash=hash-vencido&type=invite')
    await guardar('una-contrasena')

    expect(screen.getByRole('alert')).toHaveTextContent('El link venció o ya se usó.')
    expect(screen.queryByRole('button', { name: 'Guardar y entrar' })).not.toBeInTheDocument()
  })

  it('sin conexión deja el formulario para reintentar', async () => {
    cliente.actual!.auth.verifyOtp.mockResolvedValue({
      data: { user: null, session: null },
      error: new AuthRetryableFetchError('Failed to fetch', 0),
    })

    renderizar('/invitacion?token_hash=hash-2&type=invite')
    await guardar('una-contrasena')

    expect(screen.getByRole('alert')).toHaveTextContent('No pudimos conectarnos')
    expect(screen.getByRole('button', { name: 'Guardar y entrar' })).toBeEnabled()
  })

  it('con Google sale a Supabase sin gastar el link', async () => {
    renderizar('/invitacion?token_hash=hash-3&type=invite')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }))
    })

    expect(cliente.actual!.auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/google`, queryParams: { prompt: 'select_account' } },
    })
    expect(cliente.actual!.auth.verifyOtp).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Guardar y entrar' })).toBeDisabled()
  })
})

describe('DefinirContrasenaPage (invitación sin token en la URL)', () => {
  it('pide abrir de nuevo el link del mail en vez de uno nuevo', () => {
    cliente.actual = crearSupabaseSimulado()
    renderizar('/invitacion') // por ejemplo, al volver atrás desde Google

    expect(screen.getByText('Abrí el link del mail')).toBeInTheDocument()
    expect(screen.queryByText('Pedir un link nuevo')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ingresar' })).toHaveAttribute('href', '/')
  })
})

describe('DefinirContrasenaPage (recuperación sin token en la URL)', () => {
  // B-151: al recargar la página el token ya no está en la barra, y decía "Este link ya no sirve" aunque no se había usado
  it('pide abrir de nuevo el link del mail, sin decir que ya no sirve, y ofrece pedir uno nuevo', () => {
    cliente.actual = crearSupabaseSimulado()
    renderizar('/restablecer-contrasena')

    expect(screen.getByRole('heading', { name: 'Abrí el link del mail' })).toBeInTheDocument()
    expect(screen.queryByText('Este link ya no sirve')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Pedir un link nuevo' })).toHaveAttribute('href', '/olvide-contrasena')
    expect(screen.getByRole('link', { name: 'Ingresar' })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: 'Guardar y entrar' })).not.toBeInTheDocument()
  })

  it('con el link del mail sigue mostrando el formulario', () => {
    cliente.actual = crearSupabaseSimulado()
    renderizar('/restablecer-contrasena?token_hash=hash-9&type=recovery')

    expect(screen.queryByText('Abrí el link del mail')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Guardar y entrar' })).toBeInTheDocument()
  })
})

describe('DefinirContrasenaPage (recuperación)', () => {
  it('no ofrece Google', () => {
    cliente.actual = crearSupabaseSimulado()
    renderizar('/restablecer-contrasena?token_hash=hash-4&type=recovery')

    expect(screen.getByText('Elegí una contraseña nueva')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Continuar con Google' })).not.toBeInTheDocument()
  })
})

// B-55: el link del mail no trae el `redirect`: un cliente que recuperaba la contraseña terminaba en "Tu cuenta no tiene acceso"
describe('después de recuperar la contraseña se vuelve adonde se estaba (B-55)', () => {
  const CARTA = 'https://mesa.menyu-app.com/restaurante/r-1'
  afterEach(() => vi.useRealTimers())

  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    cliente.actual = crearSupabaseSimulado()
    const auth = cliente.actual.auth
    auth.verifyOtp.mockResolvedValue({ data: { user: sesion('cliente@gmail.com').user, session: sesion('cliente@gmail.com') }, error: null })
    auth.updateUser.mockResolvedValue({ data: { user: sesion('cliente@gmail.com').user }, error: null })
    auth.getSession.mockResolvedValue({ data: { session: sesion('cliente@gmail.com') } })
    vi.mocked(obtenerPerfil).mockResolvedValue({ tipo: 'sin-acceso' })
  })

  it('la cuenta que lo pidió desde la carta vuelve a la carta', async () => {
    recordarVuelta('Cliente@gmail.com', CARTA)
    renderizar('/restablecer-contrasena?token_hash=hash-5&type=recovery')

    await guardar('una-contrasena')

    expect(irA).toHaveBeenCalledWith(CARTA)
  })

  it.each([
    ['el pedido fue de otro email', () => recordarVuelta('otra@gmail.com', CARTA)],
    ['pasó más de una hora', () => { vi.useFakeTimers({ toFake: ['Date'] }); recordarVuelta('cliente@gmail.com', CARTA); vi.setSystemTime(Date.now() + 61 * 60_000) }],
    ['lo guardado no es de MenYU', () => localStorage.setItem('menyu_auth_vuelta', JSON.stringify({ email: 'cliente@gmail.com', redirect: 'https://evil.test/', hasta: Date.now() + 60_000 }))],
    ['no hay nada guardado', () => undefined],
  ])('si %s, no se usa', async (_caso, preparar) => {
    preparar()
    renderizar('/restablecer-contrasena?token_hash=hash-6&type=recovery')

    await guardar('una-contrasena')

    expect(irA).not.toHaveBeenCalled()
  })
})
