import { act, fireEvent, render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { opcionesDeIngreso } from '../lib/destinos'
import { obtenerPerfil } from '@menyu/auth-client'
import { irA } from '../lib/navegar'
import { tomarVuelta } from '../lib/vuelta'
import { FUTURO_ROUTER } from '../test/router'
import { crearSupabaseSimulado, PERFIL_MOZO, sesion } from '../test/supabaseSimulado'
import { ElegirPage } from './ElegirPage'
import { OlvideContrasenaPage } from './OlvideContrasenaPage'
import { SinAccesoPage } from './SinAccesoPage'

const cliente = vi.hoisted(() => ({ actual: null as ReturnType<typeof crearSupabaseSimulado> | null }))
vi.mock('@menyu/auth-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@menyu/auth-client')>()),
  clienteAuth: () => cliente.actual,
  obtenerPerfil: vi.fn(),
}))
vi.mock('../lib/navegar', () => ({ irA: vi.fn() }))

function renderizar(ruta: string, pantalla: ReactNode, estado?: unknown) {
  render(
    <MemoryRouter initialEntries={[{ pathname: ruta, state: estado }]} future={FUTURO_ROUTER}>
      <Routes>
        <Route path={ruta} element={pantalla} />
        <Route path="/" element={<p>pantalla de ingreso</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  cliente.actual = crearSupabaseSimulado()
  cliente.actual.auth.getSession.mockResolvedValue({ data: { session: sesion('cliente@gmail.com') } })
})

describe('ElegirPage', () => {
  it('lleva a la app del lugar elegido', async () => {
    const opciones = opcionesDeIngreso({ ...PERFIL_MOZO, esRoot: true })
    renderizar('/elegir', <ElegirPage />, { opciones, usuario: 'uid-1' })

    fireEvent.click(await screen.findByRole('button', { name: /Restaurante/ }))

    expect(irA).toHaveBeenCalledWith('http://localhost:5175/mozo?restauranteId=rest-1')
  })

  // B-56: "atrás" hasta /elegir mostraba los lugares de la persona que había cerrado sesión
  it('sin sesión no muestra la lista guardada en el historial: va a ingresar', async () => {
    cliente.actual!.auth.getSession.mockResolvedValue({ data: { session: null } })
    renderizar('/elegir', <ElegirPage />, { opciones: opcionesDeIngreso(PERFIL_MOZO), usuario: 'uid-1' })

    expect(await screen.findByText('pantalla de ingreso')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Restaurante/ })).not.toBeInTheDocument()
  })

  it('si la sesión no se puede leer, no muestra la lista: lo dice y ofrece volver a ingresar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    cliente.actual!.auth.getSession.mockRejectedValue(new Error('cookie ilegible'))
    renderizar('/elegir', <ElegirPage />, { opciones: opcionesDeIngreso(PERFIL_MOZO), usuario: 'uid-1' })

    expect(await screen.findByRole('button', { name: 'Volver a ingresar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Restaurante/ })).not.toBeInTheDocument()
  })

  it('con la sesión de otra cuenta no muestra la lista anterior: pide la suya', async () => {
    vi.mocked(obtenerPerfil).mockResolvedValue({ tipo: 'error' })
    renderizar('/elegir', <ElegirPage />, { opciones: opcionesDeIngreso(PERFIL_MOZO), usuario: 'uid-de-otra' })

    expect(await screen.findByRole('button', { name: 'Volver a ingresar' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Restaurante/ })).not.toBeInTheDocument()
  })
})

describe('SinAccesoPage', () => {
  it('muestra con qué cuenta entró y cierra la sesión', async () => {
    renderizar('/sin-acceso', <SinAccesoPage />)

    expect(await screen.findByText('Entraste como cliente@gmail.com.')).toBeInTheDocument()
    expect(screen.getByText('Si te invitaron con otro email, cerrá sesión y entrá con ese.')).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    })

    expect(cliente.actual!.auth.signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(screen.getByText('pantalla de ingreso')).toBeInTheDocument()
  })

  it('a una cuenta de cliente le ofrece ir a web-cliente, sin cerrar la sesión (Fase 4b)', async () => {
    renderizar('/sin-acceso', <SinAccesoPage />)

    expect(await screen.findByRole('heading', { name: '¿Venís a pedir en un restaurante?' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Ir a MenYU' }))

    expect(irA).toHaveBeenCalledWith('http://localhost:5176/')
    expect(cliente.actual!.auth.signOut).not.toHaveBeenCalled()
  })
})

describe('OlvideContrasenaPage', () => {
  it('pide el mail y no dice si la cuenta existe', async () => {
    cliente.actual!.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    renderizar('/olvide-contrasena', <OlvideContrasenaPage />)

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: ' mozo@menyu.com ' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enviar el link' }))
    })

    expect(cliente.actual!.auth.resetPasswordForEmail).toHaveBeenCalledWith('mozo@menyu.com')
    expect(screen.getByRole('status')).toHaveTextContent('Si hay una cuenta con mozo@menyu.com')
  })
})

describe('OlvideContrasenaPage: recuerda adónde volver (B-55)', () => {
  beforeEach(() => localStorage.clear())

  it('con un redirect de MenYU, lo guarda para ese email', async () => {
    cliente.actual!.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
    render(
      <MemoryRouter initialEntries={[`/olvide-contrasena?redirect=${encodeURIComponent('https://mesa.menyu-app.com/restaurante/r-1')}`]} future={FUTURO_ROUTER}>
        <OlvideContrasenaPage />
      </MemoryRouter>,
    )

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'ana@menyu.com' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Enviar el link' }))
    })

    expect(tomarVuelta('ana@menyu.com')).toBe('https://mesa.menyu-app.com/restaurante/r-1')
  })
})
