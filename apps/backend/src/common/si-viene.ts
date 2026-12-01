import { ValidateIf } from 'class-validator'

/**
 * Para un campo que puede faltar pero no puede ser `null`: sin mandarlo no cambia (o vale el que pone la base) y, si
 * viene, se valida entero. Con `@IsOptional()` un `null` pasaba y la base lo rechazaba con un 500 (B-75 de
 * docs/calidad/revision-bugs).
 */
export const SiViene = (): PropertyDecorator => ValidateIf((_dto, valor: unknown) => valor !== undefined)
