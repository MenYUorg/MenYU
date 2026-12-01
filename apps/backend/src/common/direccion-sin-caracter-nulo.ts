import type { NextFunction, Request, Response } from 'express'

/**
 * PostgreSQL no acepta el carácter nulo: en la dirección (un parámetro o la query) llegaba hasta la base, a veces ya desde
 * un guard, y respondía 500 (B-75 de docs/calidad/revision-bugs). Los textos del body los rechazan sus DTOs.
 */
export function rechazarCaracterNuloEnLaDireccion(req: Request, res: Response, next: NextFunction): void {
  if (!req.originalUrl.includes('%00')) return next()
  res.status(400).json({ statusCode: 400, message: 'La dirección tiene caracteres no válidos', error: 'Bad Request' })
}
