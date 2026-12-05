import { DataTypes, Model, Sequelize } from 'sequelize';
import { DocumentAnnotation } from './DocumentAnnotation';
import { DocumentVersion } from './Document';
import { User } from './User';

export const remarkStatuses = ['open', 'awaiting_verification', 'closed'] as const;
export type RemarkStatus = typeof remarkStatuses[number];
export type RemarkEvent = {
  action: 'assigned' | 'correction_proposed' | 'closed' | 'reopened';
  actorId: number;
  at: string;
  assigneeId?: number;
  correctionVersionId?: number;
  correctionPage?: number;
  comment?: string;
};
interface Attributes {
  annotationId: number;
  assigneeId: number;
  status: RemarkStatus;
  correctionVersionId?: number | null;
  correctionPage?: number | null;
  correctionComment?: string | null;
  history: RemarkEvent[];
}
export class DocumentRemark extends Model<Attributes> implements Attributes {
  public annotationId!: number;
  public assigneeId!: number;
  public status!: RemarkStatus;
  public correctionVersionId!: number | null;
  public correctionPage!: number | null;
  public correctionComment!: string | null;
  public history!: RemarkEvent[];
  public static initialize(sequelize: Sequelize): void {
    DocumentRemark.init({
      annotationId: { type: DataTypes.INTEGER, primaryKey: true, field: 'annotation_id',
        references: { model: 'document_annotations', key: 'id' }, onDelete: 'CASCADE' },
      assigneeId: { type: DataTypes.INTEGER, allowNull: false, field: 'assignee_id' },
      status: { type: DataTypes.STRING(25), allowNull: false, defaultValue: 'open',
        validate: { isIn: [Array.from(remarkStatuses)] } },
      correctionVersionId: { type: DataTypes.INTEGER, allowNull: true, field: 'correction_version_id' },
      correctionPage: { type: DataTypes.INTEGER, allowNull: true, field: 'correction_page' },
      correctionComment: { type: DataTypes.TEXT, allowNull: true, field: 'correction_comment' },
      history: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    }, { sequelize, tableName: 'document_remarks', timestamps: true, underscored: true });
  }
  public static associate(): void {
    DocumentRemark.belongsTo(DocumentAnnotation, { foreignKey: 'annotationId', as: 'annotation' });
    DocumentAnnotation.hasOne(DocumentRemark, { foreignKey: 'annotationId', as: 'remark' });
    DocumentRemark.belongsTo(User, { foreignKey: 'assigneeId', as: 'assignee', onDelete: 'RESTRICT' });
    DocumentRemark.belongsTo(DocumentVersion, { foreignKey: 'correctionVersionId', as: 'correctionVersion', onDelete: 'RESTRICT' });
  }
}
