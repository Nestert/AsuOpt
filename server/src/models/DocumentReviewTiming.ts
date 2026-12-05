import { DataTypes, Model, Sequelize } from 'sequelize';
import { DocumentVersion } from './Document';

// Start time is recorded at the actual transition, not inferred from updatedAt.
interface Attributes { versionId:number; startedAt:Date }
export class DocumentReviewTiming extends Model<Attributes> implements Attributes {
  public versionId!:number;
  public startedAt!:Date;
  public static initialize(sequelize:Sequelize):void {
    DocumentReviewTiming.init({
      versionId:{type:DataTypes.INTEGER,primaryKey:true,field:'version_id',
        references:{model:'document_versions',key:'id'},onDelete:'CASCADE'},
      startedAt:{type:DataTypes.DATE,allowNull:false,field:'started_at'},
    },{sequelize,tableName:'document_review_timings',timestamps:false});
  }
  public static associate():void {
    DocumentReviewTiming.belongsTo(DocumentVersion,{foreignKey:'versionId',as:'version'});
  }
}
