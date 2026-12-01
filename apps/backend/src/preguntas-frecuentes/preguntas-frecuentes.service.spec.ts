import { ConflictException } from '@nestjs/common'
import { MAX_PREGUNTAS_FRECUENTES } from '../asistente/contexto.service'
import { comoPrisma, crearPrismaMock, PrismaMock } from '../test/prisma-mock'
import { PreguntasFrecuentesService } from './preguntas-frecuentes.service'

// B-98 de docs/calidad/revision-bugs: las que pasaban de 30 nunca llegaban al asistente, y nadie lo avisaba.
describe('PreguntasFrecuentesService.crear', () => {
  let prisma: PrismaMock
  let servicio: PreguntasFrecuentesService
  const DTO = { pregunta: '¿Hay wifi?', respuesta: 'Sí.' }

  beforeEach(() => {
    prisma = crearPrismaMock()
    servicio = new PreguntasFrecuentesService(comoPrisma(prisma))
    prisma.preguntaFrecuente.create.mockResolvedValue({ id: 'p-1', ...DTO })
  })

  it('la última que entra al asistente se puede cargar', async () => {
    prisma.preguntaFrecuente.count.mockResolvedValue(MAX_PREGUNTAS_FRECUENTES - 1)

    await expect(servicio.crear('rest-1', DTO)).resolves.toMatchObject({ id: 'p-1' })
  })

  it('con el tope alcanzado responde 409 y dice cuántas se pueden', async () => {
    prisma.preguntaFrecuente.count.mockResolvedValue(MAX_PREGUNTAS_FRECUENTES)

    await expect(servicio.crear('rest-1', DTO)).rejects.toThrow(
      new ConflictException(`Podés cargar hasta ${MAX_PREGUNTAS_FRECUENTES} preguntas frecuentes. Borrá alguna para agregar otra.`),
    )
    expect(prisma.preguntaFrecuente.create).not.toHaveBeenCalled()
  })

  it('cuenta solo las del restaurante', async () => {
    prisma.preguntaFrecuente.count.mockResolvedValue(0)

    await servicio.crear('rest-1', DTO)

    expect(prisma.preguntaFrecuente.count).toHaveBeenCalledWith({ where: { restauranteId: 'rest-1' } })
  })
})
