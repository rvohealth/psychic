import { DreamSerializers } from '@rvoh/dream/types'
import ApplicationModel from '../models/ApplicationModel.js'
import User from '../models/User.js'

// a view model whose serializer sends the user it holds unrendered, used by
// spec/unit/scenarios/serializing/unrendered-response-data.spec.ts
export default class UserHolder {
  constructor(public user: User) {}

  public get serializers(): DreamSerializers<ApplicationModel> {
    return {
      default: 'ViewModels/UserHolderSerializer',
    }
  }
}
