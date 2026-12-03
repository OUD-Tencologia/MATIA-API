/** Corpo multipart/form-data para app.inject (sem depender de lib). */
export function multipart(
  fields: Record<string, string>,
  files: Record<string, { buffer: Buffer; filename: string; contentType?: string }> = {}
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----matia${Math.random().toString(16).slice(2)}`
  const partes: Buffer[] = []
  for (const [k, v] of Object.entries(fields)) {
    partes.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`))
  }
  for (const [k, f] of Object.entries(files)) {
    partes.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${k}"; filename="${f.filename}"\r\nContent-Type: ${f.contentType ?? 'application/octet-stream'}\r\n\r\n`
      ),
      f.buffer,
      Buffer.from('\r\n')
    )
  }
  partes.push(Buffer.from(`--${boundary}--\r\n`))
  return { payload: Buffer.concat(partes), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}
