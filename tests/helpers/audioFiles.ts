/** Spec 007 — arquivos de áudio mínimos gerados em memória para os testes. */

/** WAV PCM mono 8 bits com `segundos` de silêncio (8.000 bytes por segundo na taxa padrão). */
export function wav(segundos: number, taxa = 8000, semente = 0): Buffer {
  const dados = Math.round(segundos * taxa)
  const b = Buffer.alloc(44 + dados, 128)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + dados, 4)
  b.write('WAVE', 8)
  b.write('fmt ', 12)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(1, 20) // PCM
  b.writeUInt16LE(1, 22) // mono
  b.writeUInt32LE(taxa, 24)
  b.writeUInt32LE(taxa, 28) // byte rate
  b.writeUInt16LE(1, 32) // block align
  b.writeUInt16LE(8, 34) // bits
  b.write('data', 36)
  b.writeUInt32LE(dados, 40)
  // varia um byte para gerar hashes diferentes quando preciso
  if (semente && dados > 0) b[44] = semente % 256
  return b
}

/** Começa como MP3 (ID3) mas o resto é lixo: tipo aceito, duração ilegível. */
export function mp3Corrompido(): Buffer {
  return Buffer.concat([Buffer.from('ID3\x04\x00\x00\x00\x00\x00\x00', 'binary'), Buffer.alloc(2000, 0)])
}

/** PNG com extensão de áudio. */
export function pngDisfarcado(): Buffer {
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)])
}
