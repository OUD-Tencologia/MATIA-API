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

// ─── Spec 007: áudio pelo conteúdo (research R4) ───
import { declaredAudioMatches, detectAudioType } from '../src/utils/fileSignature.js'

describe('detectAudioType (spec 007)', () => {
  const b = (...partes: Array<string | number[]>) =>
    Buffer.concat(partes.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))

  it('reconhece OGG/Opus, MP3 (ID3 e frame), M4A, WAV e WEBM', () => {
    expect(detectAudioType(b('OggS', [0, 2, 0, 0]))).toBe('ogg')
    expect(detectAudioType(b('ID3', [4, 0, 0, 0]))).toBe('mp3')
    expect(detectAudioType(b([0xff, 0xfb, 0x90, 0x44]))).toBe('mp3')
    expect(detectAudioType(b([0, 0, 0, 0x20], 'ftypM4A ', [0, 0, 0, 0]))).toBe('m4a')
    expect(detectAudioType(b([0, 0, 0, 0x18], 'ftypisom', [0, 0, 0, 0]))).toBe('m4a')
    expect(detectAudioType(b('RIFF', [0x24, 0, 0, 0], 'WAVEfmt '))).toBe('wav')
    expect(detectAudioType(b([0x1a, 0x45, 0xdf, 0xa3, 0x9f]))).toBe('webm')
  })

  it('recusa PDF renomeado para .mp3, texto, ZIP e arquivo curto', () => {
    expect(detectAudioType(b('%PDF-1.7\n'))).toBeNull()
    expect(detectAudioType(b('Olá, isto é texto'))).toBeNull()
    expect(detectAudioType(b([0x50, 0x4b, 0x03, 0x04]))).toBeNull()
    expect(detectAudioType(b('Og'))).toBeNull()
    expect(detectAudioType(b('RIFF', [0, 0, 0, 0], 'AVI '))).toBeNull()
  })

  it('confere o MIME declarado com o conteúdo (octet-stream e vazio aceitos)', () => {
    expect(declaredAudioMatches('ogg', 'audio/ogg; codecs=opus')).toBe(true)
    expect(declaredAudioMatches('ogg', 'application/octet-stream')).toBe(true)
    expect(declaredAudioMatches('ogg', undefined)).toBe(true)
    expect(declaredAudioMatches('mp3', 'audio/mpeg')).toBe(true)
    expect(declaredAudioMatches('m4a', 'audio/x-m4a')).toBe(true)
    expect(declaredAudioMatches('mp3', 'application/pdf')).toBe(false)
    expect(declaredAudioMatches('wav', 'audio/webm')).toBe(false)
  })
})
