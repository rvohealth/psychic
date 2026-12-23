import { DreamSerializers } from '@rvoh/dream/types'
import ApplicationModel from '../models/ApplicationModel.js'
import User from '../models/User.js'

// a view model whose serializer declares the user it holds as an attribute,
// which Dream's serializer renderer refuses to render, used by
// spec/unit/scenarios/serializing/unrendered-response-data.spec.ts
export default class UserHolder {
  constructor(public user: User) {}

  public get serializers(): DreamSerializers<ApplicationModel> {
    return {
      default: 'ViewModels/UserHolderSerializer',
    }
  }
}
