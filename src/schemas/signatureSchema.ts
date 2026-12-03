/** Esquemas de resposta de /api/signature (contracts/api.md §2). */
export const signatureSchema = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    display_name: { type: 'string' },
    qualification: { type: 'string' },
    oab_number: { type: 'string' },
    oab_uf: { type: 'string' },
    city: { type: ['string', 'null'] },
    closing_text: { type: ['string', 'null'] },
    image_url: { type: ['string', 'null'] },
    formatted_line: { type: 'string' },
    warnings: { type: 'array', items: { type: 'string' } },
  },
} as const

const envelope = (data: object) => ({
  type: 'object',
  properties: { success: { type: 'boolean' }, message: { type: 'string' }, data },
})

export const signatureResponse = { 200: envelope({ anyOf: [signatureSchema, { type: 'null' }] }) }
