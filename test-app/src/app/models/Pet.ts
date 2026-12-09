import { Decorators } from '@rvoh/dream'
import { DreamColumn, DreamSerializers } from '@rvoh/dream/types'
import ApplicationModel from './ApplicationModel.js'
import User from './User.js'

const deco = new Decorators<typeof Pet>()

export default class Pet extends ApplicationModel {
  public override get table() {
    return 'pets' as const
  }

  public get serializers(): DreamSerializers<Pet> {
    return {
      default: 'PetSerializer',
      summary: 'PetSummarySerializer',
      additional: 'PetAdditionalSerializer',
      withAssociation: 'PetWithAssociationSerializer',
      withFlattenedAssociation: 'PetWithFlattenedAssociationSerializer',
    }
  }

  public id: DreamColumn<Pet, 'id'>
  public name: DreamColumn<Pet, 'name'>
  public species: DreamColumn<Pet, 'species'>
  public nonNullSpecies: DreamColumn<Pet, 'nonNullSpecies'>
  public favoriteTreat: DreamColumn<Pet, 'favoriteTreat'>
  public favoriteTreats: DreamColumn<Pet, 'favoriteTreats'>
  public nonNullFavoriteTreats: DreamColumn<Pet, 'nonNullFavoriteTreats'>
  public collarCount: DreamColumn<Pet, 'collarCount'>
  public collarCountInt: DreamColumn<Pet, 'collarCountInt'>
  public collarCountNumeric: DreamColumn<Pet, 'collarCountNumeric'>
  public requiredCollarCount: DreamColumn<Pet, 'requiredCollarCount'>
  public requiredCollarCountInt: DreamColumn<Pet, 'requiredCollarCountInt'>
  public requiredCollarCountNumeric: DreamColumn<Pet, 'requiredCollarCountNumeric'>
  public likesWalks: DreamColumn<Pet, 'likesWalks'>
  public likesTreats: DreamColumn<Pet, 'likesTreats'>
  public lastSeenAt: DreamColumn<Pet, 'lastSeenAt'>
  public lastHeardAt: DreamColumn<Pet, 'lastHeardAt'>
  public createdAt: DreamColumn<Pet, 'createdAt'>
  public updatedAt: DreamColumn<Pet, 'updatedAt'>

  @deco.BelongsTo('User')
  public user: User
  public userId: DreamColumn<Pet, 'userId'>

  // a Dream-typed getter, not an association
  public get owner(): User {
    return this.user
  }

  // this will fail if we mistakenly decide to double-serialize
  // something that has already been serialized.
  public customAttributeTest() {
    return 'hello world'
  }
}
