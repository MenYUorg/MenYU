import { api } from '../services/api'
import { useComensalStore } from './comensalStore'
import { useSessionStore } from './sessionStore'

vi.mock('../services/api', () => ({
  api: { comensales: { crear: vi.fn(), reclamar: vi.fn() } },
}))

const crear = vi.mocked(api.comensales.crear)
const reclamar = vi.mocked(api.comensales.reclamar)

const conStatus = (mensaje: string, status: number) => Object.assign(new Error(mensaje), { status })

describe('comensalStore', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    sessionStorage.clear()
    useComensalStore.getState().reset()
    useSessionStore.setState({ jwt: 'jwt-mesa' })
  })

  describe('crearComensal', () => {
    it('guarda el comensal en el store y en la sesión del navegador', async () => {
      crear.mockResolvedValue({ id: 'c-1', nombre: 'Ana' } as never)

      await useComensalStore.getState().crearComensal('ses-1', 'Ana', true)

      expect(crear).toHaveBeenCalledWith('jwt-mesa', 'ses-1', 'Ana', true)
      expect(useComensalStore.getState()).toMatchObject({ comensalId: 'c-1', nombre: 'Ana', error: null })
      expect(sessionStorage.getItem('menyu_comensal_id')).toBe('c-1')
    })

    it('sin sesión no llama al servidor', async () => {
      useSessionStore.setState({ jwt: null })

      await useComensalStore.getState().crearComensal('ses-1', 'Ana', false)

      expect(crear).not.toHaveBeenCalled()
      expect(useComensalStore.getState().error).toBe('No hay sesión activa')
    })

    it('si el servidor lo rechaza guarda el mensaje y el status', async () => {
      crear.mockRejectedValue(conStatus('Ya existe un comensal con ese nombre en esta sesión', 409))

      await useComensalStore.getState().crearComensal('ses-1', 'Ana', false)

      expect(useComensalStore.getState()).toMatchObject({
        comensalId: null,
        error: 'Ya existe un comensal con ese nombre en esta sesión',
        errorStatus: 409,
      })
    })

    it('un error que no es un Error dice que no se pudo registrar, sin status', async () => {
      crear.mockRejectedValue('raro')

      await useComensalStore.getState().crearComensal('ses-1', 'Ana', false)

      expect(useComensalStore.getState()).toMatchObject({ error: 'Error al registrar el comensal', errorStatus: null })
    })
  })

  // B-114: recuperar el nombre con el PIN de la mesa
  describe('reclamarComensal', () => {
    it('con el PIN correcto vuelve a ser ese comensal y queda guardado', async () => {
      reclamar.mockResolvedValue({ id: 'c-ana', nombre: 'Ana' } as never)

      await useComensalStore.getState().reclamarComensal('ses-1', 'Ana', '1234')

      expect(reclamar).toHaveBeenCalledWith('jwt-mesa', 'ses-1', 'Ana', '1234')
      expect(useComensalStore.getState()).toMatchObject({ comensalId: 'c-ana', nombre: 'Ana', error: null })
      expect(sessionStorage.getItem('menyu_comensal_id')).toBe('c-ana')
      expect(sessionStorage.getItem('menyu_comensal_nombre')).toBe('Ana')
    })

    it('sin sesión no llama al servidor', async () => {
      useSessionStore.setState({ jwt: null })

      await useComensalStore.getState().reclamarComensal('ses-1', 'Ana', '1234')

      expect(reclamar).not.toHaveBeenCalled()
      expect(useComensalStore.getState().error).toBe('No hay sesión activa')
    })

    it('con un PIN malo guarda lo que contesta el servidor y no entra', async () => {
      reclamar.mockRejectedValue(conStatus('PIN incorrecto o el comensal no existe en esta sesión', 403))

      await useComensalStore.getState().reclamarComensal('ses-1', 'Ana', '0000')

      expect(useComensalStore.getState()).toMatchObject({
        comensalId: null,
        error: 'PIN incorrecto o el comensal no existe en esta sesión',
        errorStatus: 403,
      })
      expect(sessionStorage.getItem('menyu_comensal_id')).toBeNull()
    })

    it('un error que no es un Error dice que no se pudo recuperar el nombre', async () => {
      reclamar.mockRejectedValue('raro')

      await useComensalStore.getState().reclamarComensal('ses-1', 'Ana', '1234')

      expect(useComensalStore.getState()).toMatchObject({ error: 'No se pudo recuperar el nombre', errorStatus: null })
    })

    it('un intento nuevo limpia el error del anterior', async () => {
      reclamar.mockRejectedValueOnce(conStatus('PIN incorrecto', 403)).mockResolvedValueOnce({ id: 'c-ana', nombre: 'Ana' } as never)
      await useComensalStore.getState().reclamarComensal('ses-1', 'Ana', '0000')
      expect(useComensalStore.getState().error).toBe('PIN incorrecto')

      await useComensalStore.getState().reclamarComensal('ses-1', 'Ana', '1234')

      expect(useComensalStore.getState()).toMatchObject({ error: null, errorStatus: null, comensalId: 'c-ana' })
    })
  })
})
