// B-60 de docs/calidad/revision-bugs. Los e2e cargan el .env local, que apunta a los servicios de staging: la configuración los
// reemplaza para que ninguna corrida pueda mandar mails, subir archivos ni llamar al asistente de verdad.
describe('los e2e no tocan servicios reales', () => {
  it('Supabase y el modelo del asistente quedan apuntando a ningún lado', () => {
    expect(process.env.SUPABASE_URL).toBe('http://127.0.0.1:9')
    expect(process.env.SUPABASE_SERVICE_ROLE_KEY).toBe('e2e-clave-falsa')
    expect(process.env.GOOGLE_GENERATIVE_AI_API_KEY).toBe('')
  })
})
