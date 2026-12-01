import { IsIn, IsOptional, IsUUID } from 'class-validator'

/**
 * Los motivos que puede mandar un comensal. "pedir_cuenta" no está a propósito: ese llamado lo crea el backend cuando se pide
 * pagar en efectivo (B-31: con texto libre se podía fingir ese aviso, o mandar un texto enorme a todo el salón).
 */
export const MOTIVOS_DE_LLAMADO = ['general'] as const

export class CreateWaiterCallDto {
  @IsUUID()
  sesionId!: string

  @IsOptional()
  @IsIn(MOTIVOS_DE_LLAMADO)
  motivo?: string
}
