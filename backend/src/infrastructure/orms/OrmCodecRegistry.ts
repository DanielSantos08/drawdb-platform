import type {
  DatabaseDialect,
  DiagramDocument,
} from "../../domain/entities/diagram.js";
import { DjangoOrmCodec } from "./DjangoOrmCodec.js";
import { DrizzleOrmCodec } from "./DrizzleOrmCodec.js";
import { PrismaOrmCodec } from "./PrismaOrmCodec.js";
import { SqlAlchemyOrmCodec } from "./SqlAlchemyOrmCodec.js";
import { importOrmSchema } from "./ormImporters.js";
import type { IOrmCodec, OrmFormat } from "./types.js";

export class OrmCodecRegistry {
  private readonly codecs = new Map<OrmFormat, IOrmCodec>();

  constructor(customCodecs?: IOrmCodec[]) {
    const defaults: IOrmCodec[] = [
      new PrismaOrmCodec(),
      new DrizzleOrmCodec(),
      new SqlAlchemyOrmCodec(),
      new DjangoOrmCodec(),
    ];
    for (const codec of customCodecs ?? defaults) {
      this.register(codec);
    }
  }

  register(codec: IOrmCodec): void {
    this.codecs.set(codec.format, codec);
  }

  get(format: OrmFormat): IOrmCodec {
    const codec = this.codecs.get(format);
    if (!codec) {
      throw new Error(`Unsupported ORM format "${format}".`);
    }
    return codec;
  }

  isOrmFormat(format: string): format is OrmFormat {
    return this.codecs.has(format as OrmFormat);
  }

  listFormats(): OrmFormat[] {
    return Array.from(this.codecs.keys());
  }

  importOrm(
    format: OrmFormat,
    sourceCode: string,
    dialect: DatabaseDialect,
  ): DiagramDocument {
    return importOrmSchema(format, sourceCode, dialect);
  }
}

export const defaultOrmCodecRegistry = new OrmCodecRegistry();
