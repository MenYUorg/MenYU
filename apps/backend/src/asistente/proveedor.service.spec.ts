import { Logger } from '@nestjs/common'
import { MockLanguageModelV3 } from 'ai/test'
import { ProveedorService } from './proveedor.service'

// Un proveedor que se cuelga (B-96 de docs/calidad/revision-bugs): el cliente recibía un 200 con un `abort`, y nada en el log.

const USO = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
}

describe('ProveedorService: el tiempo máximo', () => {
  let advertencias: jest.SpyInstance

  beforeEach(() => {
    process.env.ASISTENTE_TIMEOUT_MS = '80'
    advertencias = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    delete process.env.ASISTENTE_TIMEOUT_MS
    jest.restoreAllMocks()
  })

  /** Un modelo que no contesta nunca, pero corta cuando se lo piden (como un fetch real). */
  const modeloColgado = () =>
    new MockLanguageModelV3({
      doStream: ({ abortSignal }: { abortSignal?: AbortSignal }) =>
        new Promise((_ok, mal) => { abortSignal?.addEventListener('abort', () => mal(abortSignal.reason)) }),
    } as never)

  it('si no responde antes del primer texto, es un error_del_asistente (no un stream que termina en abort)', async () => {
    const alTerminar = jest.fn()
    const servicio = new ProveedorService(modeloColgado() as never)

    const arranque = await servicio.responder('system', [{ rol: 'usuario', contenido: 'hola' }], alTerminar)

    expect(arranque.ok).toBe(false)
    if (!arranque.ok) expect(arranque.error.codigo).toBe('error_del_asistente')
    expect(alTerminar).not.toHaveBeenCalled()
    expect(advertencias).toHaveBeenCalledWith(expect.stringContaining('tiempo máximo'))
  })

  it('si se corta a mitad de la respuesta, el cliente ve el abort sin el motivo interno, y queda en el log', async () => {
    const modelo = new MockLanguageModelV3({
      doStream: async ({ abortSignal }: { abortSignal?: AbortSignal }) => ({
        stream: new ReadableStream({
          start(controlador) {
            controlador.enqueue({ type: 'text-start', id: 't1' })
            controlador.enqueue({ type: 'text-delta', id: 't1', delta: 'La provoleta' })
            abortSignal?.addEventListener('abort', () => controlador.error(abortSignal.reason))
          },
        }),
      }),
    } as never)
    const servicio = new ProveedorService(modelo as never)

    const arranque = await servicio.responder('system', [{ rol: 'usuario', contenido: 'hola' }], jest.fn())

    expect(arranque.ok).toBe(true)
    if (!arranque.ok) return
    const chunks: Array<Record<string, unknown>> = []
    const lector = arranque.stream.getReader()
    for (;;) {
      const { done, value } = await lector.read()
      if (done) break
      chunks.push(value as unknown as Record<string, unknown>)
    }
    expect(JSON.stringify(chunks)).not.toContain('timeout')
    expect(JSON.stringify(chunks)).not.toContain('"reason"')
    expect(chunks.some((c) => c.type === 'abort')).toBe(true)
    expect(advertencias).toHaveBeenCalledWith(expect.stringContaining('a mitad de la respuesta'))
  })

  it('una respuesta normal no deja avisos', async () => {
    const modelo = new MockLanguageModelV3({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controlador) {
            controlador.enqueue({ type: 'text-start', id: 't1' })
            controlador.enqueue({ type: 'text-delta', id: 't1', delta: 'Hola' })
            controlador.enqueue({ type: 'text-end', id: 't1' })
            controlador.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: USO })
            controlador.close()
          },
        }),
      }),
    } as never)

    const arranque = await new ProveedorService(modelo as never).responder('system', [{ rol: 'usuario', contenido: 'hola' }], jest.fn())

    expect(arranque.ok).toBe(true)
    expect(advertencias).not.toHaveBeenCalled()
  })
})
