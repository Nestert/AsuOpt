import { DataTypes, Model, Sequelize } from 'sequelize';
import { DocumentVersion } from './Document';
import { User } from './User';

export type Point = { x: number; y: number };
export type AnnotationShape = 'rectangle' | 'stroke';
interface Attributes {
  id?: number; versionId: number; page: number; shape: AnnotationShape;
  points: Point[]; comment: string; authorId: number;
}

export class DocumentAnnotation extends Model<Attributes> implements Attributes {
  public id!: number;
  public versionId!: number;
  public page!: number;
  public shape!: AnnotationShape;
  public points!: Point[];
  public comment!: string;
  public authorId!: number;
  public readonly createdAt!: Date;
  public static initialize(sequelize: Sequelize): void {
    DocumentAnnotation.init({
      id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
      versionId: { type: DataTypes.INTEGER, allowNull: false, field: 'version_id',
        references: { model: 'document_versions', key: 'id' }, onDelete: 'CASCADE' },
      page: { type: DataTypes.INTEGER, allowNull: false },
      shape: { type: DataTypes.STRING(15), allowNull: false },
      points: { type: DataTypes.JSON, allowNull: false },
      comment: { type: DataTypes.TEXT, allowNull: false },
      authorId: { type: DataTypes.INTEGER, allowNull: false, field: 'author_id' },
    }, { sequelize, tableName: 'document_annotations', timestamps: true, updatedAt: false, underscored: true,
      indexes: [{ fields: ['version_id', 'page'] }] });
  }
  public static associate(): void {
    DocumentAnnotation.belongsTo(DocumentVersion, { foreignKey: 'versionId', as: 'version' });
    DocumentAnnotation.belongsTo(User, { foreignKey: 'authorId', as: 'author', onDelete: 'RESTRICT' });
  }
}
