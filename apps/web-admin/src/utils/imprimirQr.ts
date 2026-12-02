// La tarjeta del QR de una mesa, para imprimir y poner en un marco chico sobre la mesa (B-121).
// Antes "Imprimir QR" abría la imagen suelta en otra pestaña —que algunos navegadores bloquean y que, con un
// QR en `data:`, salía en blanco— y la hoja entera quedaba para un QR. Ahora se arma una tarjeta de 8 × 11 cm
// con el número de mesa arriba, el QR y, debajo, el PIN, y se imprime desde un iframe escondido.

export interface DatosDelQr {
  numero: number | string
  pin: string
  qrImage: string
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapar(texto: string): string {
  return texto.replace(/[&<>"']/g, (c) => ESCAPES[c])
}

/** El documento de la tarjeta: 8 × 11 cm, sin márgenes. */
export function armarTarjetaDelQr({ numero, pin, qrImage }: DatosDelQr): string {
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Mesa ${escapar(String(numero))}</title>
<style>
  @page { size: 8cm 11cm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; }
  body {
    width: 8cm; height: 11cm;
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.5cm;
    font-family: Arial, Helvetica, sans-serif; color: #000;
    -webkit-print-color-adjust: exact; print-color-adjust: exact;
  }
  h1 { margin: 0; font-size: 30pt; line-height: 1; font-weight: 700; }
  img { width: 6cm; height: 6cm; display: block; image-rendering: pixelated; }
  p { margin: 0; font-size: 20pt; line-height: 1; font-weight: 700; letter-spacing: 0.08em; }
</style>
</head>
<body>
<h1>Mesa ${escapar(String(numero))}</h1>
<img src="${escapar(qrImage)}" alt="QR de la mesa ${escapar(String(numero))}">
<p>PIN: ${escapar(pin)}</p>
</body>
</html>`
}

/** Si el navegador no avisa que terminó de imprimir (`afterprint`), el iframe se saca igual pasado este tiempo. */
const LIMPIEZA_DE_RESPALDO_MS = 60_000

/**
 * Imprime la tarjeta del QR desde un iframe escondido: no abre pestañas (que el navegador puede bloquear) y la
 * imagen ya está cargada cuando se imprime. Imprimir de nuevo reemplaza el iframe anterior.
 */
export function imprimirQr(datos: DatosDelQr): void {
  document.querySelectorAll('iframe[data-imprimir-qr]').forEach((anterior) => anterior.remove())

  const marco = document.createElement('iframe')
  marco.setAttribute('data-imprimir-qr', '')
  marco.setAttribute('aria-hidden', 'true')
  marco.tabIndex = -1
  marco.title = `Tarjeta del QR de la mesa ${datos.numero}`
  marco.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden'

  let limpieza: ReturnType<typeof setTimeout> | undefined
  const sacar = () => {
    if (limpieza !== undefined) clearTimeout(limpieza)
    marco.remove()
  }

  marco.addEventListener('load', () => {
    const ventana = marco.contentWindow
    if (!ventana) { sacar(); return }
    ventana.addEventListener('afterprint', sacar)
    limpieza = setTimeout(sacar, LIMPIEZA_DE_RESPALDO_MS)
    ventana.focus()
    ventana.print()
  })

  marco.srcdoc = armarTarjetaDelQr(datos)
  document.body.appendChild(marco)
}
