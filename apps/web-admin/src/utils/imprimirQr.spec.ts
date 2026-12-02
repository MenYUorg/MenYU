import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { armarTarjetaDelQr, imprimirQr } from './imprimirQr'

const MESA = { numero: 12, pin: '4815', qrImage: 'data:image/png;base64,AAAA' }

describe('armarTarjetaDelQr', () => {
  it('es una tarjeta de 8 × 11 cm, sin márgenes de hoja', () => {
    const html = armarTarjetaDelQr(MESA)

    expect(html).toContain('@page')
    expect(html).toContain('size: 8cm 11cm')
    expect(html).toContain('margin: 0')
  })

  it('lleva solo el número de mesa arriba, el QR abajo y el PIN debajo del QR', () => {
    const html = armarTarjetaDelQr(MESA)

    const mesa = html.indexOf('Mesa 12')
    const qr = html.indexOf('<img')
    const pin = html.indexOf('PIN: 4815')
    expect(mesa).toBeGreaterThan(-1)
    expect(qr).toBeGreaterThan(mesa)
    expect(pin).toBeGreaterThan(qr)
    expect(html).toContain('src="data:image/png;base64,AAAA"')
    // nada más: ni el nombre del local ni instrucciones
    expect(html.match(/<img/g)).toHaveLength(1)
  })

  it('escapa lo que viene de afuera para que no se cuele HTML', () => {
    const html = armarTarjetaDelQr({
      numero: 3,
      pin: '<script>alert(1)</script>',
      qrImage: 'x" onerror="alert(1)',
    })

    expect(html).not.toContain('<script>')
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('" onerror="')
    expect(html).toContain('&quot; onerror=&quot;')
  })
})

describe('imprimirQr', () => {
  let imprimir: ReturnType<typeof vi.fn>
  let escuchas: Record<string, () => void>

  beforeEach(() => {
    vi.useFakeTimers()
    imprimir = vi.fn()
    escuchas = {}
    // jsdom no imprime: la ventana del iframe se reemplaza por una de mentira
    vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockReturnValue({
      focus: vi.fn(),
      print: imprimir,
      addEventListener: (evento: string, fn: () => void) => { escuchas[evento] = fn },
    } as unknown as Window)
  })

  afterEach(() => {
    document.querySelectorAll('iframe').forEach((f) => f.remove())
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  const iframe = () => document.querySelector('iframe[data-imprimir-qr]') as HTMLIFrameElement | null

  it('arma un iframe escondido con la tarjeta y la imprime cuando carga', () => {
    imprimirQr(MESA)

    const f = iframe()
    expect(f).not.toBeNull()
    expect(f!.getAttribute('aria-hidden')).toBe('true')
    expect(f!.srcdoc).toContain('Mesa 12')
    expect(f!.srcdoc).toContain('PIN: 4815')
    expect(imprimir).not.toHaveBeenCalled()

    f!.dispatchEvent(new Event('load'))

    expect(imprimir).toHaveBeenCalledTimes(1)
  })

  it('saca el iframe cuando termina de imprimir', () => {
    imprimirQr(MESA)
    iframe()!.dispatchEvent(new Event('load'))

    escuchas.afterprint()

    expect(iframe()).toBeNull()
  })

  it('si el navegador no avisa que terminó, lo saca igual pasado un rato', () => {
    imprimirQr(MESA)
    iframe()!.dispatchEvent(new Event('load'))

    vi.advanceTimersByTime(120_000)

    expect(iframe()).toBeNull()
  })

  it('imprimir otra vez no deja iframes de más', () => {
    imprimirQr(MESA)
    imprimirQr({ ...MESA, numero: 13 })

    expect(document.querySelectorAll('iframe[data-imprimir-qr]')).toHaveLength(1)
    expect(iframe()!.srcdoc).toContain('Mesa 13')
  })
})
