import { describe, expect, it } from 'vitest'
import { detectFileType, normalizeMime } from '../src/utils/fileSignature.js'

describe('detectFileType', () => {
    it('reconhece PDF, PNG e JPEG pela assinatura', () => {
        expect(detectFileType(Buffer.from('%PDF-1.7\n...'))).toBe('pdf')
        expect(detectFileType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe('png')
        expect(detectFileType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]))).toBe('jpeg')
    })

    it('TXT = UTF-8 válido sem NUL (inclusive acentos)', () => {
        expect(detectFileType(Buffer.from('Contrato de locação — cláusula 1ª', 'utf8'))).toBe('txt')
    })

    it('binário, UTF-8 inválido, NUL ou vazio → null', () => {
        expect(detectFileType(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).toBeNull() // zip/docx
        expect(detectFileType(Buffer.from([0xc3, 0x28]))).toBeNull()
        expect(detectFileType(Buffer.from('abc\u0000def'))).toBeNull()
        expect(detectFileType(Buffer.alloc(0))).toBeNull()
    })

    it('normalizeMime', () => {
        expect(normalizeMime('image/jpg')).toBe('image/jpeg')
        expect(normalizeMime('text/plain; charset=utf-8')).toBe('text/plain')
        expect(normalizeMime(undefined)).toBe('')
    })
})
