import { ObjectSerializer } from '@rvoh/dream'
import UserHolder from '../../view-models/UserHolder.js'

// declares the user as an attribute rather than rendering it with rendersOne,
// which Dream's serializer renderer refuses when it renders
export default (data: UserHolder) => ObjectSerializer(data).attribute('user', { openapi: { type: 'object' } })
