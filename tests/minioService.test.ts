import { describe, expect, it } from 'vitest'
import { contentDisposition } from '../src/services/Minioservice.js'

describe('MinioService.contentDisposition', () => {
  it('mantém o nome em UTF-8 e dá um fallback ASCII sem acento', () => {
    const cd = contentDisposition('contestação – processo 123.docx')
    expect(cd).toContain('attachment; filename="contestacao _ processo 123.docx"')
    expect(cd).toContain("filename*=UTF-8''contesta%C3%A7%C3%A3o%20%E2%80%93%20processo%20123.docx")
  })

  it('remove aspas que quebrariam o header', () => {
    expect(contentDisposition('a"b.docx')).toContain('filename="ab.docx"')
  })
})
