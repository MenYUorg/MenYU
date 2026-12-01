import { describe, expect, it } from 'vitest'
import admin from '../../web-admin/vercel.json?raw'
import cliente from '../../web-cliente/vercel.json?raw'
import staff from '../../web-staff/vercel.json?raw'
import auth from '../vercel.json?raw'

// B-57: sin esta cabecera, otro sitio puede cargar la app en un iframe invisible y hacer que alguien con la sesión abierta
// toque botones sin verlos.
describe('ninguna app se puede cargar dentro de otro sitio', () => {
  it.each(Object.entries({ 'web-admin': admin, 'web-auth': auth, 'web-cliente': cliente, 'web-staff': staff }))('%s lo prohíbe', (_app, texto) => {
    const { headers } = JSON.parse(texto) as { headers?: { source: string; headers: { key: string; value: string }[] }[] }
    const deTodas = headers?.find((h) => h.source === '/(.*)')?.headers ?? []

    expect(deTodas).toEqual(
      expect.arrayContaining([
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        { key: 'X-Frame-Options', value: 'DENY' },
      ]),
    )
  })
})
