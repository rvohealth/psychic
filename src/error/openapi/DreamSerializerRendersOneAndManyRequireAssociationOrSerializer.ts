import { Dream } from '@rvoh/dream'

/**
 * Thrown while rendering OpenAPI (so at boot, and by sync) when a
 * DreamSerializer's `rendersOne` or `rendersMany` names something that is not
 * a registered association of its model, such as a getter, without saying
 * which serializer renders it. Not exported: an application fixes the
 * declaration rather than catching this.
 */
export default class DreamSerializerRendersOneAndManyRequireAssociationOrSerializer extends Error {
  constructor(
    private serializerName: string,
    private dreamClass: typeof Dream,
    private rendersOneOrMany: 'rendersOne' | 'rendersMany',
    private attributeName: string,
  ) {
    super()
  }

  public override get message() {
    return `
${this.serializerName} calls \`${this.rendersOneOrMany}('${this.attributeName}')\`, but no association
named \`${this.attributeName}\` is registered on the ${this.dreamClass.sanitizedName} model, so the serializer to render
it with cannot be inferred.

If \`${this.attributeName}\` is not an association, pass its serializer:

\`\`\`
.${this.rendersOneOrMany}('${this.attributeName}', { serializer: SomeSerializer })
\`\`\`
`
  }
}
