import { DataTypes, Model, Sequelize } from 'sequelize';
import { DocumentVersion } from './Document';

export const reviewStatuses = ['draft', 'in_review', 'returned', 'approved'] as const;
export type ReviewStatus = typeof reviewStatuses[number];

export type ReviewDecision = { reviewerId: number; decision: "approved" | "returned"; comment: string; decidedAt: string };

interface Attributes {
  versionId: number;
  revisionLabel: string;
  dueDate: string | null;
  executorIds: number[];
  reviewerIds: number[];
  status: ReviewStatus;
  decisions?: ReviewDecision[];
}

export class DocumentReview extends Model<Attributes> implements Attributes {
  public versionId!: number;
  public revisionLabel!: string;
  public dueDate!: string | null;
  public executorIds!: number[];
  public reviewerIds!: number[];
  public status!: ReviewStatus;
  public decisions!: ReviewDecision[];

  public static initialize(sequelize: Sequelize): void {
    DocumentReview.init({
      versionId: { type: DataTypes.INTEGER, primaryKey: true, field: 'version_id',
        references: { model: 'document_versions', key: 'id' }, onDelete: 'CASCADE' },
      revisionLabel: { type: DataTypes.STRING(50), allowNull: false, field: 'revision_label' },
      dueDate: { type: DataTypes.DATEONLY, allowNull: true, field: 'due_date' },
      executorIds: { type: DataTypes.JSON, allowNull: false, field: 'executor_ids' },
      reviewerIds: { type: DataTypes.JSON, allowNull: false, field: 'reviewer_ids' },
      decisions: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
      status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'draft',
        validate: { isIn: [Array.from(reviewStatuses)] } },
    }, { sequelize, tableName: 'document_reviews', timestamps: true, underscored: true });
  }

  public static associate(): void {
    DocumentReview.belongsTo(DocumentVersion, { foreignKey: 'versionId', as: 'version' });
    DocumentVersion.hasOne(DocumentReview, { foreignKey: 'versionId', as: 'review' });
  }
}
