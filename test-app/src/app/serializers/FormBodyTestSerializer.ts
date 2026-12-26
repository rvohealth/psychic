import { ObjectSerializer } from '@rvoh/dream'

// read by no endpoint that is in one of the app's OpenAPI documents
export const UndocumentedArrayFieldSerializer = (data: { amenities: string[]; count: number }) =>
  ObjectSerializer(data)
    .attribute('amenities', { openapi: 'string[]' })
    .attribute('count', { openapi: 'integer', required: false })

export const ArrayFieldSerializer = (data: { amenities: string[]; count: number }) =>
  ObjectSerializer(data)
    .attribute('amenities', { openapi: 'string[]' })
    .attribute('count', { openapi: 'integer', required: false })
